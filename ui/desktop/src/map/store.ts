import { findMapBatchConflicts } from './collision';
import { randomUUID } from 'node:crypto';
import { lstat, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  mapBatchSchema,
  mapEditSchema,
  mapSceneSchema,
  type MapBatch,
  type MapEdit,
  type MapEditResult,
  type MapScene,
  type MapState,
} from './schema';

const mapFilename = 'rindert.map.json';
const maxFileBytes = 512 * 1024;

export async function canonicalMapProject(directory: string): Promise<string> {
  if (!isAbsolute(directory)) throw new Error('Expected an absolute project path');
  const project = await realpath(directory);
  if (!(await stat(project)).isDirectory()) throw new Error('Expected a project directory');
  return project;
}

async function loadScene(project: string): Promise<MapScene> {
  const filename = join(project, mapFilename);
  const info = await lstat(filename).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  });
  if (!info) return { version: 1, revision: 0, parts: [] };
  if (!info.isFile() || info.size > maxFileBytes) throw new Error('Invalid map file');
  return mapSceneSchema.parse(JSON.parse(await readFile(filename, 'utf8')));
}

async function writeScene(project: string, scene: MapScene): Promise<void> {
  const temporary = join(project, `.${mapFilename}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(scene, null, 2) + '\n', { flag: 'wx' });
    await rename(temporary, join(project, mapFilename));
  } finally {
    await rm(temporary, { force: true });
  }
}

export class ProjectMapStore {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly feedback = new Map<string, MapEditResult>();

  async read(directory: string): Promise<MapState> {
    const project = await canonicalMapProject(directory);
    const scene = await loadScene(project);
    const lastResult = this.feedback.get(project);
    return { scene, lastResult: lastResult?.revision === scene.revision ? lastResult : undefined };
  }

  edit(directory: string, input: MapEdit): Promise<MapEditResult> {
    const edit = mapEditSchema.parse(input);
    return this.editBatch(directory, {
      revision: edit.revision,
      remove: edit.action === 'remove' ? [edit.id] : [],
      put: edit.action === 'put' ? [edit.part] : [],
    });
  }

  editBatch(directory: string, input: MapBatch): Promise<MapEditResult> {
    const request = mapBatchSchema.parse(input);
    // Serialize edits so concurrent requests cannot both commit the same revision.
    const job = this.queue.then(async () => {
      const project = await canonicalMapProject(directory);
      const result = await this.apply(project, request);
      this.feedback.set(project, result);
      return result;
    });
    this.queue = job.catch(() => {});
    return job;
  }

  private async apply(project: string, request: MapBatch): Promise<MapEditResult> {
    const scene = await loadScene(project);
    const { revision } = scene;
    if (request.revision !== revision) return { status: 'stale', revision };

    const removed = new Set(request.remove);
    const changed = new Set(request.put.map((part) => part.id));
    if (
      (!removed.size && !changed.size) ||
      removed.size !== request.remove.length ||
      changed.size !== request.put.length ||
      request.remove.some((id) => changed.has(id))
    ) {
      return { status: 'invalid', revision };
    }

    const remaining = new Map(scene.parts.map((part) => [part.id, part]));
    for (const id of removed) {
      if (!remaining.delete(id)) return { status: 'missing', revision };
    }
    const unchanged = [...remaining.values()].filter((part) => !changed.has(part.id));
    for (const part of request.put) remaining.set(part.id, part);

    const next = mapSceneSchema.safeParse({
      ...scene,
      parts: [...remaining.values()],
      revision: revision + 1,
    });
    if (!next.success) return { status: 'invalid', revision };
    const conflicts = await findMapBatchConflicts(request.put, unchanged).catch(() => null);
    if (!conflicts) return { status: 'validation_unavailable', revision };
    if (conflicts.length) return { status: 'conflict', revision, conflicts };

    const current = await loadScene(project);
    if (JSON.stringify(current) !== JSON.stringify(scene)) {
      return { status: 'stale', revision: current.revision };
    }
    await writeScene(project, next.data);
    return { status: 'saved', revision: next.data.revision };
  }
}
