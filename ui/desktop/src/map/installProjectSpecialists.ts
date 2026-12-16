import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { projectSpecialists } from '../acp/projectSpecialists';

export async function installProjectSpecialists(engineRoot: string): Promise<void> {
  const directory = join(engineRoot, 'config', 'agents');
  await mkdir(directory, { recursive: true });
  await Promise.all(
    Object.entries(projectSpecialists).map(async ([name, role]) => {
      const file = join(directory, `${name}.md`);
      const content = `---\nname: ${name}\ndescription: ${JSON.stringify(role.trigger)}\n---\n${role.instructions}\n`;
      const existing = await readFile(file, 'utf8').catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (existing === content) return;
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, content, { flag: 'wx' });
        await rename(temporary, file);
      } finally {
        await rm(temporary, { force: true });
      }
    })
  );
}
