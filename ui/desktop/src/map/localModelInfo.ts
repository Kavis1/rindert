import { Box3, Matrix4, Quaternion, Vector3 } from 'three';

export interface LocalModelInfo {
  size: [number, number, number];
  center: [number, number, number];
  emissive: { index: number; factor: [number, number, number] }[];
}

export function inspectGlb(bytes: Uint8Array): LocalModelInfo {
  if (bytes.byteLength < 20) throw new Error('glb');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== bytes.byteLength ||
    view.getUint32(16, true) !== 0x4e4f534a
  ) {
    throw new Error('glb');
  }
  const jsonLength = view.getUint32(12, true);
  if (jsonLength > bytes.byteLength - 20) throw new Error('glb');
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))) as {
    materials?: {
      emissiveFactor?: number[];
      extensions?: { KHR_materials_emissive_strength?: { emissiveStrength?: number } };
    }[];
    meshes?: { primitives?: { attributes?: { POSITION?: number } }[] }[];
    accessors?: { min?: number[]; max?: number[] }[];
    buffers?: { uri?: string }[];
    images?: { uri?: string }[];
    scene?: number;
    scenes?: { nodes?: number[] }[];
    nodes?: {
      mesh?: number;
      children?: number[];
      matrix?: number[];
      translation?: number[];
      rotation?: number[];
      scale?: number[];
    }[];
  };

  if (
    [...(json.buffers ?? []), ...(json.images ?? [])].some(
      ({ uri }) => uri && !uri.startsWith('data:')
    )
  ) {
    throw new Error('external-glb-resource');
  }

  const meshBounds = (json.meshes ?? []).map((mesh) => {
    const bounds = new Box3();
    for (const primitive of mesh.primitives ?? []) {
      const accessor = json.accessors?.[primitive.attributes?.POSITION ?? -1];
      if (
        !accessor?.min ||
        !accessor.max ||
        accessor.min.length !== 3 ||
        accessor.max.length !== 3 ||
        ![...accessor.min, ...accessor.max].every(Number.isFinite)
      )
        continue;
      bounds.union(
        new Box3(new Vector3().fromArray(accessor.min), new Vector3().fromArray(accessor.max))
      );
    }
    return bounds;
  });
  const bounds = new Box3();
  const scene = json.scenes?.[json.scene ?? 0];
  const visit = (index: number, parent: Matrix4, lineage: Set<number>) => {
    const node = json.nodes?.[index];
    if (!node || lineage.has(index) || lineage.size > 128) throw new Error('glb-node');
    const transform = node.matrix
      ? new Matrix4().fromArray(node.matrix)
      : new Matrix4().compose(
          new Vector3().fromArray(node.translation ?? [0, 0, 0]),
          new Quaternion().fromArray(node.rotation ?? [0, 0, 0, 1]),
          new Vector3().fromArray(node.scale ?? [1, 1, 1])
        );
    transform.premultiply(parent);
    const mesh = node.mesh === undefined ? undefined : meshBounds[node.mesh];
    if (mesh && !mesh.isEmpty()) bounds.union(mesh.clone().applyMatrix4(transform));
    lineage.add(index);
    for (const child of node.children ?? []) visit(child, transform, lineage);
    lineage.delete(index);
  };
  if (scene) {
    for (const root of scene.nodes ?? []) visit(root, new Matrix4(), new Set());
  } else {
    for (const mesh of meshBounds) bounds.union(mesh);
  }
  if (bounds.isEmpty() || ![...bounds.min, ...bounds.max].every(Number.isFinite))
    throw new Error('bounds');

  const emissive = (json.materials ?? []).flatMap((material, index) => {
    const factor = material.emissiveFactor;
    const strength = material.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
    if (!factor || factor.length < 3 || strength === 0) return [];
    const scaled = factor.slice(0, 3).map((channel) => channel * strength) as [
      number,
      number,
      number,
    ];
    if (scaled.every((channel) => channel === 0)) return [];
    return [{ index, factor: scaled }];
  });

  return {
    size: bounds
      .getSize(new Vector3())
      .toArray()
      .map((size) => Math.max(0.05, size)) as [number, number, number],
    center: bounds.getCenter(new Vector3()).toArray(),
    emissive,
  };
}
