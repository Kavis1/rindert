import {
  addSessionExtension,
  getSessionExtensions,
  type SessionExtension,
} from './session-extensions';

const name = 'rindert_map';

export async function ensureProjectMapTools(
  sessionId: string,
  directory: string,
  install = false,
  extensions?: SessionExtension[]
): Promise<void> {
  if (
    !window.electron?.getProjectMapEndpoint ||
    window.appConfig?.get('GOOSE_EXTERNAL_BACKEND') === true
  )
    return;

  const enabled = extensions ?? (await getSessionExtensions(sessionId));
  const existing = enabled.find(
    (extension) => extension.name === name && extension.type === 'streamable_http'
  );
  if (!existing && !install) return;

  const uri = await window.electron.getProjectMapEndpoint(directory);
  if (existing?.type === 'streamable_http' && existing.uri === uri) return;
  await addSessionExtension(sessionId, {
    type: 'streamable_http',
    name,
    description: 'Rindert project map operations and Roblox Studio collision validation',
    uri,
  });
}
