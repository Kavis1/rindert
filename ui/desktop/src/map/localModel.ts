import { open, realpath } from 'node:fs/promises';
import type { Buffer } from 'node:buffer';
import { inspectGlb } from './localModelInfo';
export { inspectGlb } from './localModelInfo';
import path from 'node:path';
import { z } from 'zod';
import { mapPositionSchema, mapRotationSchema } from './schema';

const file = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_./-]{0,180}\.glb$/)
  .refine((value) => !value.split('/').includes('..'));

export const localModelRefSchema = z.object({ file }).strict();
export const localPlacementSchema = z
  .object({
    file,
    id: z.string(),
    position: mapPositionSchema,
    rotation: mapRotationSchema,
  })
  .strict();

const maxGlbBytes = 32 * 1024 * 1024;

function projectGlbPath(directory: string, relative: string): string {
  const parsed = file.parse(relative);
  const root = path.resolve(directory);
  const full = path.resolve(root, ...parsed.split('/'));
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error('outside');
  }
  return full;
}

export async function readProjectGlb(directory: string, relative: string): Promise<Buffer> {
  const root = await realpath(directory);
  const target = await realpath(projectGlbPath(root, relative));
  const child = path.relative(root, target);
  if (!child || child === '..' || child.startsWith('..' + path.sep) || path.isAbsolute(child)) {
    throw new Error('outside');
  }
  const handle = await open(target, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxGlbBytes) throw new Error('glb-size');
    const data = await handle.readFile();
    if (data.length > maxGlbBytes) throw new Error('glb-size');
    inspectGlb(data);
    return data;
  } finally {
    await handle.close();
  }
}

export function reviewObjectFacing(
  position: [number, number, number],
  rotation: [number, number, number],
  target: [number, number, number]
) {
  const yaw = (rotation[1] * Math.PI) / 180;
  const forward: [number, number, number] = [-Math.sin(yaw), 0, -Math.cos(yaw)];
  const dx = target[0] - position[0];
  const dz = target[2] - position[2];
  const length = Math.hypot(dx, dz);
  if (length < 1e-4) return { status: 'invalid' as const };
  const dot = Math.min(1, Math.max(-1, (forward[0] * dx + forward[2] * dz) / length));
  const degreesOff = (Math.acos(dot) * 180) / Math.PI;
  return {
    status: 'ok' as const,
    forward,
    degreesOff,
    facesTarget: degreesOff <= 15,
  };
}
