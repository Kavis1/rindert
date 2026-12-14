import { z } from 'zod';

const maxStuds = 100_000;
const maxParts = 256;
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);
const coordinates = z.number().min(-maxStuds).max(maxStuds);
const dimension = z.number().min(0.05).max(2048);
const degrees = z.number().min(-360).max(360);

export const mapPartSchema = z
  .object({
    id,
    shape: z.enum(['block', 'ball', 'cylinder']),
    position: z.tuple([coordinates, coordinates, coordinates]),
    size: z.tuple([dimension, dimension, dimension]),
    rotation: z.tuple([degrees, degrees, degrees]),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
  })
  .strict();

const revision = z.number().int().nonnegative().safe();
export const mapSceneSchema = z
  .object({
    version: z.literal(1),
    revision,
    parts: z.array(mapPartSchema).max(maxParts),
  })
  .strict()
  .refine(({ parts }) => new Set(parts.map((part) => part.id)).size === parts.length);

export const mapEditSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('put'), revision, part: mapPartSchema }).strict(),
  z.object({ action: z.literal('remove'), revision, id }).strict(),
]);

export const conflictSchema = z.object({ partId: id, otherId: z.string().min(1) });
export type MapPart = z.infer<typeof mapPartSchema>;
export type MapScene = z.infer<typeof mapSceneSchema>;
export type MapEdit = z.infer<typeof mapEditSchema>;
export type MapConflict = z.infer<typeof conflictSchema>;
export type MapEditResult =
  | { status: 'saved'; revision: number }
  | { status: 'conflict'; revision: number; conflicts: MapConflict[] }
  | { status: 'stale'; revision: number }
  | { status: 'missing'; revision: number }
  | { status: 'invalid'; revision: number }
  | { status: 'studio_unavailable'; revision: number };

export interface MapState {
  scene: MapScene;
  lastResult?: MapEditResult;
}
