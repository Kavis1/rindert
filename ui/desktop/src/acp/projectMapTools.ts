import type { McpServer } from '@agentclientprotocol/sdk/unstable';
import {
  addSessionExtension,
  getSessionExtensions,
  type SessionExtension,
} from './session-extensions';

const name = 'rindert_map';

function supportsLocalMap(): boolean {
  return (
    typeof window.electron?.getProjectMapEndpoint === 'function' &&
    window.appConfig?.get('GOOSE_EXTERNAL_BACKEND') !== true
  );
}

function hasManagedMap(extensions: SessionExtension[]) {
  return extensions.find(
    (extension) => extension.name === name && extension.type === 'streamable_http'
  );
}

export async function resolveRestoredProjectMapServer(
  sessionId: string,
  directory: string
): Promise<McpServer[]> {
  if (!supportsLocalMap()) return [];
  try {
    const existing = hasManagedMap(await getSessionExtensions(sessionId));
    if (!existing) return [];
    const url = await window.electron.getProjectMapEndpoint(directory);
    return [{ type: 'http' as const, name, url, headers: [] }];
  } catch {
    // An unavailable map must not prevent a chat from opening.
    return [];
  }
}

export async function ensureProjectMapTools(
  sessionId: string,
  directory: string,
  install = false,
  extensions?: SessionExtension[]
): Promise<boolean> {
  try {
    return await bindProjectMapTools(sessionId, directory, install, extensions);
  } catch (error) {
    // The local map bridge is optional for chat. A later turn can retry binding it.
    console.warn(
      'Could not bind project map tools:',
      error instanceof Error ? error.name : 'unknown'
    );
    return false;
  }
}

async function bindProjectMapTools(
  sessionId: string,
  directory: string,
  install = false,
  extensions?: SessionExtension[]
): Promise<boolean> {
  if (!supportsLocalMap()) return false;

  const enabled = extensions ?? (await getSessionExtensions(sessionId));
  const existing = hasManagedMap(enabled);
  if (!existing && !install) return false;

  const uri = await window.electron.getProjectMapEndpoint(directory);
  if (existing?.type === 'streamable_http' && existing.uri === uri) return true;
  await addSessionExtension(sessionId, {
    type: 'streamable_http',
    name,
    description: 'Rindert project map operations and local collision validation',
    uri,
  });
  return true;
}
