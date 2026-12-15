import { Buffer } from 'node:buffer';
import { BasePart, MeshPart, Part, RobloxFile, SurfaceAppearance } from 'rbxm-parser';
import { Box3, Matrix4, Vector3 } from 'three';
import { downloadRobloxAsset, robloxContentId, RobloxAssetError } from './robloxDelivery';
import { decodeRobloxMesh, type RobloxGeometry } from './robloxMesh';
import type { RobloxModelRef } from './schema';

type Vec = [number, number, number];
type ImageMaps = Partial<Record<'color' | 'normal' | 'roughness' | 'metalness', string>>;
type Solid = 'block' | 'ball' | 'cylinder';

export interface RobloxVisual {
  matrix: number[];
  color: Vec;
  opacity: number;
  doubleSided: boolean;
  alpha: boolean;
  mesh: RobloxGeometry | Solid;
  maps: ImageMaps;
}

export interface RobloxModel {
  size: Vec;
  center: Vec;
  visuals: RobloxVisual[];
}

const maxParts = 128;
const maxDecodedModelBytes = 48 * 1024 * 1024;
const maxResourcesBytes = 32 * 1024 * 1024;
const memoryCacheSize = 8;
const unitBounds = new Box3(new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5));

function vector(value: unknown): Vec {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
    throw new RobloxAssetError('unsupported');
  }
  return value as Vec;
}

function readParts(bytes: Buffer): BasePart[] {
  if (bytes.subarray(0, 8).toString() !== '<roblox!') {
    throw new RobloxAssetError('unsupported');
  }

  let expanded = 0;
  for (let offset = 32; offset + 16 <= bytes.length;) {
    const compressed = bytes.readUInt32LE(offset + 4);
    const uncompressed = bytes.readUInt32LE(offset + 8);
    expanded += uncompressed;
    if (
      expanded > maxDecodedModelBytes ||
      offset + 16 + (compressed || uncompressed) > bytes.length
    ) {
      throw new RobloxAssetError('unsupported');
    }
    offset += 16 + (compressed || uncompressed);
  }

  let model: RobloxFile | null;
  try {
    model = RobloxFile.ReadFromBuffer(bytes);
  } catch {
    throw new RobloxAssetError('unsupported');
  }
  if (!model) throw new RobloxAssetError('unsupported');
  const pending = [...model.Roots];
  const parts: BasePart[] = [];
  while (pending.length) {
    const node = pending.pop()!;
    if (node instanceof BasePart) parts.push(node);
    pending.push(...node.Children);
  }
  return parts;
}

function xyz(value: { X: number; Y: number; Z: number }): Vec {
  return vector([value.X, value.Y, value.Z]);
}

function geoFromMesh(mesh: RobloxGeometry): Box3 {
  const box = new Box3();
  const point = new Vector3();
  for (const index of mesh.indices) {
    box.expandByPoint(point.fromArray(mesh.positions, index * 3));
  }
  return box;
}

function frameMatrix(value: unknown): Matrix4 {
  if (!Array.isArray(value) || value.length !== 12 || !value.every(Number.isFinite)) {
    throw new RobloxAssetError('unsupported');
  }
  const [x, y, z, a, b, c, d, e, f, g, h, i] = value;
  return new Matrix4().set(a, b, c, x, d, e, f, y, g, h, i, z, 0, 0, 0, 1);
}

function asImage(bytes: Buffer): string {
  const png =
    bytes.length > 24 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  const jpeg = bytes.length > 4 && bytes[0] === 255 && bytes[1] === 216;
  if (!png && !jpeg) throw new RobloxAssetError('unsupported');
  if (png && (bytes.readUInt32BE(16) > 4096 || bytes.readUInt32BE(20) > 4096)) {
    throw new RobloxAssetError('unsupported');
  }
  return `data:image/${png ? 'png' : 'jpeg'};base64,${bytes.toString('base64')}`;
}

export class RobloxModels {
  private readonly models = new Map<string, Promise<RobloxModel>>();

  constructor(private readonly readKey: () => Promise<string | undefined>) {}

  load(ref: RobloxModelRef): Promise<RobloxModel> {
    const id = `${ref.assetId}:${ref.version}`;
    const existing = this.models.get(id);
    if (existing) return existing;
    const pending = this.download(ref).catch((error: unknown) => {
      if (this.models.get(id) === pending) this.models.delete(id);
      if (error instanceof RobloxAssetError) throw error;
      throw new RobloxAssetError('unavailable');
    });
    this.models.set(id, pending);
    if (this.models.size > memoryCacheSize) {
      this.models.delete(this.models.keys().next().value!);
    }
    return pending;
  }

  clear() {
    this.models.clear();
  }

  private async download(ref: RobloxModelRef): Promise<RobloxModel> {
    const key = await this.readKey();
    if (!key) throw new RobloxAssetError('key_missing');
    const parts = readParts(await downloadRobloxAsset(key, ref.assetId, ref.version));
    if (!parts.length || parts.length > maxParts) throw new RobloxAssetError('unsupported');

    const resources = new Map<string, Promise<Buffer>>();
    let resourceBytes = 0;
    const fetchResource = (id: string) => {
      const cached = resources.get(id);
      if (cached) return cached;
      const promise = downloadRobloxAsset(key, id).then((resource) => {
        resourceBytes += resource.byteLength;
        if (resourceBytes > maxResourcesBytes) throw new RobloxAssetError('unsupported');
        return resource;
      });
      resources.set(id, promise);
      return promise;
    };
    const bounds = new Box3();
    const visuals: RobloxVisual[] = [];
    for (const part of parts) {
      const opacity = 1 - Number(part.Transparency ?? 0);
      if (!Number.isFinite(opacity)) throw new RobloxAssetError('unsupported');
      const children = part.Children;
      if (children.some((child) => ['SpecialMesh', 'Decal', 'Texture'].includes(child.ClassName))) {
        throw new RobloxAssetError('unsupported');
      }
      if (opacity <= 0) continue;
      const scale = new Vector3(...xyz(part.Size));
      const matrix = frameMatrix([...xyz(part.CFrame.Position), ...part.CFrame.Orientation]);
      let mesh: RobloxVisual['mesh'];
      let local = unitBounds;
      if (part instanceof MeshPart) {
        const id = robloxContentId(part.MeshId || part.MeshID || part.MeshContent);
        if (!id || part.HasSkinnedMesh) throw new RobloxAssetError('unsupported');
        mesh = decodeRobloxMesh(await fetchResource(id));
        local = geoFromMesh(mesh);
        const nativeSize = new Vector3(...xyz(part.InitialSize));
        if (nativeSize.toArray().some((extent) => extent <= 0))
          throw new RobloxAssetError('unsupported');
        scale.divide(nativeSize);
      } else if (part instanceof Part && part.Shape.Value <= 2) {
        mesh = part.Shape.Value === 0 ? 'ball' : part.Shape.Value === 2 ? 'cylinder' : 'block';
      } else {
        throw new RobloxAssetError('unsupported');
      }
      matrix.scale(scale);
      bounds.union(local.clone().applyMatrix4(matrix));
      const surface = children.find(
        (child): child is SurfaceAppearance => child instanceof SurfaceAppearance
      );
      const paths = {
        color:
          surface?.ColorMap ||
          surface?.ColorMapContent ||
          (part instanceof MeshPart ? part.TextureID || part.TextureContent : undefined),
        normal: surface?.NormalMap || surface?.NormalMapContent,
        metalness: surface?.MetalnessMap || surface?.MetalnessMapContent,
        roughness: surface?.RoughnessMap || surface?.RoughnessMapContent,
      };
      const maps: ImageMaps = {};
      for (const channel of Object.keys(paths) as (keyof ImageMaps)[]) {
        const path = paths[channel];
        if (!path) continue;
        const id = robloxContentId(path);
        if (!id) throw new RobloxAssetError('unsupported');
        maps[channel] = asImage(await fetchResource(id));
      }
      const color = surface?.Color ?? part.Color3uint8;
      visuals.push({
        matrix: matrix.toArray(),
        mesh,
        color: vector([color.R, color.G, color.B]),
        opacity,
        doubleSided: part instanceof MeshPart && part.DoubleSided,
        alpha: surface?.AlphaMode.Value === 1,
        maps,
      });
    }
    if (!visuals.length) throw new RobloxAssetError('unsupported');
    return {
      visuals,
      size: bounds.getSize(new Vector3()).toArray(),
      center: bounds.getCenter(new Vector3()).toArray(),
    };
  }
}
