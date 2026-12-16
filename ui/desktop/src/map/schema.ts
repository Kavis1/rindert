import { z } from 'zod';

const maxStuds = 100_000;
export const maxParts = 256;
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);
export const mapCoordinateSchema = z.number().min(-maxStuds).max(maxStuds);
const dimension = z.number().min(0.05).max(2048);
const degrees = z.number().min(-360).max(360);

export const robloxModelRefSchema = z
  .object({
    assetId: z.string().regex(/^[1-9]\d{0,19}$/),
    version: z.number().int().positive().safe(),
  })
  .strict();

export type RobloxModelRef = z.infer<typeof robloxModelRefSchema>;
export const mapPositionSchema = z.tuple([
  mapCoordinateSchema,
  mapCoordinateSchema,
  mapCoordinateSchema,
]);
export const mapRotationSchema = z.tuple([degrees, degrees, degrees]);

export const mapPartSchema = z
  .object({
    id,
    shape: z.enum(['block', 'ball', 'cylinder']),
    position: mapPositionSchema,
    size: z.tuple([dimension, dimension, dimension]),
    rotation: mapRotationSchema,
    robloxModel: robloxModelRefSchema.optional(),
    localModel: z.object({ file: z.string() }).strict().optional(),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
  })
  .strict()
  .refine((part) => !part.robloxModel || part.shape === 'block')
  .refine((part) => !part.localModel || part.shape === 'block')
  .refine((part) => !(part.robloxModel && part.localModel));

export const mapRevisionSchema = z.number().int().nonnegative().safe();
export const mapSceneSchema = z
  .object({
    version: z.literal(1),
    revision: mapRevisionSchema,
    parts: z.array(mapPartSchema).max(maxParts),
  })
  .strict()
  .refine(({ parts }) => new Set(parts.map((part) => part.id)).size === parts.length);

export const mapEditSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('put'), revision: mapRevisionSchema, part: mapPartSchema }).strict(),
  z.object({ action: z.literal('remove'), revision: mapRevisionSchema, id }).strict(),
]);

export const mapBatchSchema = z
  .object({
    revision: mapRevisionSchema,
    remove: z.array(id).max(maxParts),
    put: z.array(mapPartSchema).max(maxParts),
  })
  .strict();

export type MapBatch = z.infer<typeof mapBatchSchema>;
export type MapPart = z.infer<typeof mapPartSchema>;
export type MapScene = z.infer<typeof mapSceneSchema>;
export type MapEdit = z.infer<typeof mapEditSchema>;
export type MapConflict = { partId: string; otherId: string };
export type MapEditResult =
  | { status: 'saved'; revision: number }
  | { status: 'conflict'; revision: number; conflicts: MapConflict[] }
  | { status: 'stale'; revision: number }
  | { status: 'missing'; revision: number }
  | { status: 'invalid'; revision: number }
  | { status: 'validation_unavailable'; revision: number };

export interface MapState {
  scene: MapScene;
  lastResult?: MapEditResult;
}
