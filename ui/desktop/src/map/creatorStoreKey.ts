import { safeStorage } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';

export async function readRobloxKey(path: string): Promise<string | undefined> {
  const encrypted = await readFile(path).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (encrypted) {
    requireEncryption();
    return safeStorage.decryptString(encrypted);
  }
  return undefined;
}

function requireEncryption(): void {
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  ) {
    throw new Error('Secure storage is unavailable');
  }
}

export async function updateRobloxKey(path: string, value: unknown): Promise<boolean> {
  if (value === null) {
    await rm(path, { force: true });
    return false;
  }
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(value)) {
    throw new Error('Invalid Roblox API key');
  }
  requireEncryption();
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, safeStorage.encryptString(value), { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
    return true;
  } finally {
    await rm(temporary, { force: true });
  }
}
