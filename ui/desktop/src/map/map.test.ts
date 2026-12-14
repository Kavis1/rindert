import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapMcpBridge } from './bridge';
import type { MapConflict, MapPart } from './schema';
import { ProjectMapStore } from './store';
import { validateStudioParts } from './studio';

const block: MapPart = {
  id: 'floor',
  shape: 'block',
  color: '#78b49d',
  size: [4, 4, 4],
  rotation: [0, 0, 0],
  position: [0, 2, 0],
};

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'rindert-map-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('Rindert map mutations', () => {
  it('returns a Studio conflict over MCP and saves only the corrected revision', async () => {
    const conflict = { partId: block.id, otherId: 'Workspace.ExistingWall' };
    const validate = vi
      .fn<(parts: MapPart[]) => Promise<MapConflict[]>>()
      .mockResolvedValueOnce([conflict])
      .mockResolvedValueOnce([]);
    const store = new ProjectMapStore(validate);
    const bridge = new MapMcpBridge(store);
    const client = new Client({ name: 'map-test', version: '1' });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(await bridge.endpoint(directory)))
      );
      const placement = ({ revision, part }: { revision: number; part: MapPart }) =>
        client.callTool({ name: 'put_map_part', arguments: { revision, part } });
      const rejected = await placement({ revision: 0, part: block });
      expect(rejected).toMatchObject({
        isError: true,
        content: [
          { text: JSON.stringify({ status: 'conflict', revision: 0, conflicts: [conflict] }) },
        ],
      });
      expect((await store.read(directory)).scene.parts).toEqual([]);

      const corrected: MapPart = { ...block, position: [12, 2, 0] };
      const accepted = await placement({ revision: 0, part: corrected });
      expect(accepted).toMatchObject({ isError: false });
      expect((await new ProjectMapStore(validate).read(directory)).scene).toEqual({
        version: 1,
        revision: 1,
        parts: [corrected],
      });

      const stale = await placement({ revision: 0, part: block });
      expect(stale).toMatchObject({
        isError: true,
        content: [{ text: JSON.stringify({ status: 'stale', revision: 1 }) }],
      });
      expect(validate).toHaveBeenCalledTimes(2);
    } finally {
      await client.close();
      bridge.close();
    }
  });

  it('does not persist unverified placements when Studio is unavailable', async () => {
    const store = new ProjectMapStore(async () => {
      throw new Error('Studio offline');
    });
    const result = await store.edit(directory, { action: 'put', revision: 0, part: block });
    expect(result).toEqual({ status: 'studio_unavailable', revision: 0 });
    expect((await store.read(directory)).scene).toEqual({ version: 1, revision: 0, parts: [] });
  });

  it('sends the Studio ID explicitly and parses collision identifiers', async () => {
    const conflict = { partId: block.id, otherId: 'Workspace.ExistingWall' };
    const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] });
    const callTool = vi
      .fn<Client['callTool']>()
      .mockResolvedValueOnce(text(JSON.stringify({ studios: [{ id: 'studio-123' }] })))
      .mockResolvedValueOnce(
        text(
          'RINDERT_MAP_VALIDATION:' +
            JSON.stringify({
              valid: false,
              conflicts: [conflict],
            })
        )
      );
    await expect(validateStudioParts({ callTool }, [block])).resolves.toEqual([conflict]);
    expect(callTool.mock.calls[1][0]).toMatchObject({
      name: 'execute_luau',
      arguments: {
        studio_id: 'studio-123',
        datamodel_type: 'Edit',
        code: expect.stringContaining('GetPartsInPart'),
      },
    });
  });
});
