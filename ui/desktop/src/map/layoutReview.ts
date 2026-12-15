import { z } from 'zod';
import { mapCoordinateSchema, mapPartSchema, mapPositionSchema, maxParts } from './schema';

const divisions = 4;
const axis = mapCoordinateSchema;
export const layoutReviewSchema = z.object({
  zone: z.object({ min: z.tuple([axis, axis]), max: z.tuple([axis, axis]) }).strict(),
  points: z
    .array(z.object({ id: mapPartSchema.shape.id, position: mapPositionSchema }).strict())
    .min(1)
    .max(maxParts),
});

export function reviewMapLayout({ zone, points }: z.infer<typeof layoutReviewSchema>) {
  const [minX, minZ] = zone.min;
  const [maxX, maxZ] = zone.max;
  const width = maxX - minX;
  const depth = maxZ - minZ;
  if (width <= 0 || depth <= 0) return { status: 'invalid_zone' } as const;

  const cells = Array.from({ length: divisions }, () => Array<number>(divisions).fill(0));
  const inside = [];
  const outsideIds = [];
  for (const point of points) {
    const [x, , z] = point.position;
    if (x < minX || x > maxX || z < minZ || z > maxZ) {
      outsideIds.push(point.id);
      continue;
    }
    inside.push({ x, z });
    const column = Math.min(divisions - 1, Math.floor(((x - minX) / width) * divisions));
    const row = Math.min(divisions - 1, Math.floor(((z - minZ) / depth) * divisions));
    cells[row][column]++;
  }

  const xs = inside.map(({ x }) => x);
  const zs = inside.map(({ z }) => z);
  const occupiedCells = cells.flat().filter(Boolean).length;
  return {
    status: 'ok',
    cells,
    occupiedCells,
    outsideIds,
    coverage: {
      x: xs.length ? (Math.max(...xs) - Math.min(...xs)) / width : 0,
      z: zs.length ? (Math.max(...zs) - Math.min(...zs)) / depth : 0,
    },
  } as const;
}
