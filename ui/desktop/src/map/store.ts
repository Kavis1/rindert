import { randomUUID } from 'node:crypto';
import { lstat, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  mapEditSchema,
  mapSceneSchema,
  type MapConflict,
  type MapEdit,
  type MapEditResult,
  type MapPart,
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

  constructor(private readonly validate: (parts: MapPart[]) => Promise<MapConflict[]>) {}

  async read(directory: string): Promise<MapState> {
    const project = await canonicalMapProject(directory);
    const scene = await loadScene(project);
    const lastResult = this.feedback.get(project);
    return { scene, lastResult: lastResult?.revision === scene.revision ? lastResult : undefined };
  }

  edit(directory: string, input: MapEdit): Promise<MapEditResult> {
    const request = mapEditSchema.parse(input);
    // Studio validates against one edit session. Do not mix temporary collision probes.
    const job = this.queue.then(async () => {
      const project = await canonicalMapProject(directory);
      const result = await this.apply(project, request);
      this.feedback.set(project, result);
      return result;
    });
    this.queue = job.catch(() => {});
    return job;
  }

  private async apply(project: string, request: MapEdit): Promise<MapEditResult> {
    const scene = await loadScene(project);
    const { revision } = scene;
    if (request.revision !== revision) return { status: 'stale', revision };

    const id = request.action === 'put' ? request.part.id : request.id;
    const existing = scene.parts.findIndex((part) => part.id === id);
    const parts = [...scene.parts];
    if (request.action === 'remove') {
      if (existing < 0) return { status: 'missing', revision };
      parts.splice(existing, 1);
    } else if (existing >= 0) {
      parts[existing] = request.part;
    } else {
      parts.push(request.part);
    }

    const next = mapSceneSchema.safeParse({ ...scene, parts, revision: revision + 1 });
    if (!next.success) return { status: 'invalid', revision };
    if (request.action === 'put') {
      const conflicts = await this.validate(parts).catch(() => null);
      if (!conflicts) return { status: 'studio_unavailable', revision };
      if (conflicts.length) return { status: 'conflict', revision, conflicts };
    }
    const current = await loadScene(project);
    if (JSON.stringify(current) !== JSON.stringify(scene)) {
      return { status: 'stale', revision: current.revision };
    }
    await writeScene(project, next.data);
    return { status: 'saved', revision: next.data.revision };
  }
}
