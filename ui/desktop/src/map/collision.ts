import { Ball, ConvexPolyhedron, Cuboid, Cylinder, init } from '@dimforge/rapier3d-compat';
import { CylinderGeometry, Euler, MathUtils, Quaternion, SphereGeometry, Vector3 } from 'three';
import type { MapConflict, MapPart } from './schema';

const origin = { x: 0, y: 0, z: 0 };
// Allow touching faces and small numerical errors in the f32 collision engine.
const penetrationTolerance = 0.001;
let ready: Promise<void> | undefined;

function collider(part: MapPart) {
  const [x, y, z] = part.size.map((extent) => extent / 2);
  const [rx, ry, rz] = part.rotation.map(MathUtils.degToRad);
  const rotation = new Quaternion().setFromEuler(new Euler(rx, ry, rz, 'XYZ'));

  if (part.shape === 'block') return { shape: new Cuboid(x, y, z), rotation };
  if (part.shape === 'ball' && x === y && y === z) {
    return { shape: new Ball(x), rotation };
  }
  if (part.shape === 'cylinder' && y === z) {
    const nativeToMap = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
    return { shape: new Cylinder(x, y), rotation: rotation.multiply(nativeToMap) };
  }

  // Rapier's native sphere and cylinder are circular. For non-uniform sizes,
  // derive a convex collider from the same tessellation as the viewport.
  const geometry =
    part.shape === 'ball'
      ? new SphereGeometry(0.5, 24, 16)
      : new CylinderGeometry(0.5, 0.5, 1, 24).rotateZ(Math.PI / 2);
  geometry.scale(...part.size);
  const vertices = new Float32Array(geometry.getAttribute('position').array);
  geometry.dispose();
  return { shape: new ConvexPolyhedron(vertices), rotation };
}

export function findMapConflicts(candidate: MapPart, parts: readonly MapPart[]) {
  return findMapBatchConflicts([candidate], parts);
}

export async function findMapBatchConflicts(
  candidates: readonly MapPart[],
  unchanged: readonly MapPart[]
): Promise<MapConflict[]> {
  if (!candidates.length) return [];
  await (ready ??= init().catch((error) => {
    ready = undefined;
    throw error;
  }));

  const describe = (part: MapPart) => ({
    part,
    radius: Math.hypot(...part.size) / 2,
    collider: undefined as ReturnType<typeof collider> | undefined,
  });
  const targets = unchanged.map(describe);
  const conflicts: MapConflict[] = [];
  for (const candidate of candidates) {
    const source = describe(candidate);
    const [x, y, z] = candidate.position;
    for (const target of targets) {
      if (target.part.id === candidate.id) continue;
      // Relative coordinates keep precision when editing far from the map origin.
      const [ox, oy, oz] = target.part.position;
      const delta = { x: ox - x, y: oy - y, z: oz - z };
      if (Math.hypot(delta.x, delta.y, delta.z) > source.radius + target.radius) continue;
      const from = (source.collider ??= collider(candidate));
      const to = (target.collider ??= collider(target.part));
      const contact = from.shape.contactShape(
        origin,
        from.rotation,
        to.shape,
        delta,
        to.rotation,
        0
      );
      if (contact && contact.distance < -penetrationTolerance) {
        conflicts.push({ partId: candidate.id, otherId: target.part.id });
      }
    }
    targets.push(source);
  }
  return conflicts;
}
