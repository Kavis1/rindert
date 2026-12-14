import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { setTimeout as delay } from 'node:timers/promises';
import { conflictSchema, type MapConflict, type MapPart } from './schema';

const resultPrefix = 'RINDERT_MAP_VALIDATION:';
const timeout = 15_000;
const studioRow = z.object({
  id: z.string().optional(),
  studio_id: z.string().optional(),
  studioId: z.string().optional(),
});
const studioList = z.union([
  z.array(studioRow),
  z.object({ studios: z.array(studioRow) }).transform(({ studios }) => studios),
]);

async function studioCommand(): Promise<string> {
  if (process.platform === 'darwin')
    return '/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP';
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

export function studioValidationScript(parts: MapPart[]): string {
  return `
local HttpService = game:GetService("HttpService")
assert(not game:GetService("RunService"):IsRunning(), "Use Roblox Studio edit mode")
local objects = HttpService:JSONDecode([====[${JSON.stringify(parts)}]====])
local probeFolder = Instance.new("Folder")
probeFolder.Name = "RindertValidation"
local function validate()
    local shapes = { block = Enum.PartType.Block, ball = Enum.PartType.Ball, cylinder = Enum.PartType.Cylinder }
    local probes = {}
    local ids = {}
    local pairsSeen = {}
    local conflicts = {}
    probeFolder.Parent = workspace
    for _, object in ipairs(objects) do
        local part = Instance.new("Part")
        part.Shape = shapes[object.shape]
        part.Name = object.id
        part.Anchored = true
        part.CanCollide = false
        part.CanTouch = false
        part.Transparency = 1
        part.Size = Vector3.new(table.unpack(object.size))
        local r = object.rotation
        part.CFrame = CFrame.new(Vector3.new(table.unpack(object.position)))
            * CFrame.fromEulerAnglesXYZ(math.rad(r[1]), math.rad(r[2]), math.rad(r[3]))
        part.Parent = probeFolder
        table.insert(probes, part)
        ids[part] = object.id
    end
    for _, part in ipairs(probes) do
        local params = OverlapParams.new()
        params.FilterType = Enum.RaycastFilterType.Exclude
        params.FilterDescendantsInstances = { part }
        -- A little clearance in the query lets faces meet without counting as penetration.
        local originalSize = part.Size
        part.Size = originalSize - Vector3.new(0.002, 0.002, 0.002)
        for _, other in ipairs(workspace:GetPartsInPart(part, params)) do
            local otherId = ids[other] or other:GetFullName()
            local pair = part.Name .. ":" .. otherId
            local reverse = ids[other] and (otherId .. ":" .. part.Name) or nil
            if not pairsSeen[pair] and (not reverse or not pairsSeen[reverse]) and #conflicts < 64 then
                table.insert(conflicts, { partId = part.Name, otherId = otherId })
                pairsSeen[pair] = true
            end
        end
        part.Size = originalSize
    end
    return { valid = #conflicts == 0, conflicts = conflicts }
end
local ok, result = pcall(validate)
probeFolder:Destroy()
assert(ok, result)
return "${resultPrefix}" .. HttpService:JSONEncode(result)
`;
}

const studioResult = z
  .object({
    valid: z.boolean(),
    conflicts: z.union([
      z.array(conflictSchema),
      z
        .object({})
        .strict()
        .transform(() => []),
    ]),
  })
  .refine((value) => value.valid === (value.conflicts.length === 0));

function texts(result: Record<string, unknown>): string[] {
  if (result.isError || !Array.isArray(result.content)) throw new Error('Studio validation failed');
  return result.content.flatMap((item) =>
    item?.type === 'text' && typeof item.text === 'string' ? [item.text] : []
  );
}

export async function validateStudioParts(
  client: Pick<Client, 'callTool'>,
  parts: MapPart[]
): Promise<MapConflict[]> {
  let studioId: string | undefined;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const listing = await client.callTool({ name: 'list_roblox_studios' }, undefined, { timeout });
    const data = listing.structuredContent ?? JSON.parse(texts(listing).join(''));
    const instances = studioList.parse(data);
    if (instances.length > 1) throw new Error('More than one Roblox Studio window is connected');
    const studio = instances[0];
    studioId = studio?.id ?? studio?.studio_id ?? studio?.studioId;
    if (studioId) break;
    if (attempt < 5) await delay(750);
  }
  if (!studioId) throw new Error('No Roblox Studio edit session connected');

  const result = await client.callTool(
    {
      name: 'execute_luau',
      arguments: {
        code: studioValidationScript(parts),
        datamodel_type: 'Edit',
        studio_id: studioId,
      },
    },
    undefined,
    { timeout }
  );
  for (const text of texts(result)) {
    const start = text.indexOf(resultPrefix);
    if (start < 0) continue;
    const payload = text.slice(start + resultPrefix.length).trim();
    const lastBrace = payload.lastIndexOf('}');
    if (lastBrace < 0) continue;
    return studioResult.parse(JSON.parse(payload.slice(0, lastBrace + 1))).conflicts;
  }
  throw new Error('Missing Studio validation result');
}

export async function validateInStudio(parts: MapPart[]): Promise<MapConflict[]> {
  const command = await studioCommand();
  const client = new Client({ name: 'Rindert', version: '1' });
  const transport = new StdioClientTransport({ command, cwd: dirname(command), stderr: 'ignore' });
  try {
    await client.connect(transport, { timeout });
    return await validateStudioParts(client, parts);
  } finally {
    await client.close();
  }
}
