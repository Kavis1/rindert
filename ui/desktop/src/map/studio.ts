import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

export async function studioCommand(): Promise<string> {
  if (process.platform === 'darwin') {
    const command = '/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP';
    if (!(await stat(command)).isFile()) throw new Error('Roblox Studio MCP executable not found');
    return command;
  }
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) {
    throw new Error('Roblox Studio MCP is unavailable on this platform');
  }

  const root = join(process.env.LOCALAPPDATA, 'Roblox');
  const batch = await readFile(join(root, 'mcp.bat'), 'utf8').catch(() => '');
  const preferred = batch.match(/(?:^|[\\/])(version-[a-f0-9]+)[\\/]StudioMCP\.exe/im)?.[1];
  const versions = await readdir(join(root, 'Versions'), { withFileTypes: true });
  const commands = await Promise.all(
    versions
      .filter((version) => version.isDirectory() && /^version-[a-f0-9]+$/i.test(version.name))
      .map(async (version) => {
        const command = join(root, 'Versions', version.name, 'StudioMCP.exe');
        const info = await stat(command).catch(() => null);
        return info?.isFile()
          ? { command, modified: info.mtimeMs, preferred: version.name === preferred }
          : null;
      })
  );
  const executable = commands
    .filter((command) => command !== null)
    .sort((a, b) => Number(b.preferred) - Number(a.preferred) || b.modified - a.modified)[0];
  if (!executable) throw new Error('Roblox Studio MCP executable not found');
  return executable.command;
}
