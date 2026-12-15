import type { Buffer } from 'node:buffer';
import { RobloxAssetError } from './robloxDelivery';

export interface RobloxGeometry {
  positions: Float32Array;
  normals: Float32Array;
  uv: Float32Array;
  indices: Uint32Array;
  colors?: Uint8Array;
}

const maxVertices = 150_000;
const maxFaces = 300_000;

export function decodeRobloxMesh(bytes: Buffer): RobloxGeometry {
  const offset = bytes.indexOf(10) + 1;
  const version = /^version ([2-5])\.0[01]$/.exec(bytes.toString('ascii', 0, offset - 1));
  if (!version || bytes.length < offset + 12) throw new RobloxAssetError('unsupported');

  const major = Number(version[1]);
  const headerSize = bytes.readUInt16LE(offset);
  const oldLayout = major <= 3;
  const stride = oldLayout ? bytes[offset + 2] : 40;
  const countOffset = major === 3 ? 8 : 4;
  if (headerSize < countOffset + 8 || offset + headerSize > bytes.length || stride < 32) {
    throw new RobloxAssetError('unsupported');
  }
  const vertices = bytes.readUInt32LE(offset + countOffset);
  const faces = bytes.readUInt32LE(offset + countOffset + 4);
  const lods =
    major === 3 ? bytes.readUInt16LE(offset + 6) : major >= 4 ? bytes.readUInt16LE(offset + 12) : 0;
  if (major >= 4 && (headerSize < 24 || bytes.readUInt16LE(offset + 14) !== 0)) {
    throw new RobloxAssetError('unsupported');
  }
  const vertexOffset = offset + headerSize;
  const faceOffset = vertexOffset + vertices * stride;
  const lodOffset = faceOffset + faces * 12;
  if (
    !vertices ||
    vertices > maxVertices ||
    !faces ||
    faces > maxFaces ||
    lodOffset + lods * 4 > bytes.length
  ) {
    throw new RobloxAssetError('unsupported');
  }

  const faceCount = lods > 1 ? bytes.readUInt32LE(lodOffset + 4) : faces;
  if (!faceCount || faceCount > faces) throw new RobloxAssetError('unsupported');
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const uv = new Float32Array(vertices * 2);
  const colors = stride >= 40 ? new Uint8Array(vertices * 4) : undefined;
  for (let i = 0; i < vertices; i++) {
    const start = vertexOffset + i * stride;
    for (let component = 0; component < 3; component++) {
      positions[i * 3 + component] = bytes.readFloatLE(start + component * 4);
      normals[i * 3 + component] = bytes.readFloatLE(start + 12 + component * 4);
    }
    colors?.set(bytes.subarray(start + 36, start + 40), i * 4);
    uv[i * 2] = bytes.readFloatLE(start + 24);
    uv[i * 2 + 1] = 1 - bytes.readFloatLE(start + 28);
  }
  if (![positions, normals, uv].every((values) => values.every(Number.isFinite))) {
    throw new RobloxAssetError('unsupported');
  }

  const indices = new Uint32Array(faceCount * 3);
  for (let i = 0; i < indices.length; i++) {
    const index = bytes.readUInt32LE(faceOffset + i * 4);
    if (index >= vertices) throw new RobloxAssetError('unsupported');
    indices[i] = index;
  }
  return { positions, normals, uv, indices, colors };
}
