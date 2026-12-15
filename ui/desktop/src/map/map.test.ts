import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MapMcpBridge } from './bridge';
import { findMapConflicts } from './collision';
import type { MapPart } from './schema';
import { ProjectMapStore } from './store';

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
  it('returns a local collision over MCP and saves only the corrected revision', async () => {
    const candidate: MapPart = { ...block, id: 'wall', position: [1, 2, 0] };
    const conflict = { partId: candidate.id, otherId: block.id };
    const store = new ProjectMapStore();
    const bridge = new MapMcpBridge(store);
    const client = new Client({ name: 'map-test', version: '1' });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(await bridge.endpoint(directory)))
      );
      const placement = ({ revision, part }: { revision: number; part: MapPart }) =>
        client.callTool({ name: 'put_map_part', arguments: { revision, part } });
      expect(await placement({ revision: 0, part: block })).toMatchObject({ isError: false });
      const rejected = await placement({ revision: 1, part: candidate });
      expect(rejected).toMatchObject({
        isError: true,
        content: [
          { text: JSON.stringify({ status: 'conflict', revision: 1, conflicts: [conflict] }) },
        ],
      });
      expect((await store.read(directory)).scene.parts).toEqual([block]);

      const corrected: MapPart = { ...candidate, position: [12, 2, 0] };
      const accepted = await placement({ revision: 1, part: corrected });
      expect(accepted).toMatchObject({ isError: false });
      expect((await new ProjectMapStore().read(directory)).scene).toEqual({
        version: 1,
        revision: 2,
        parts: [block, corrected],
      });

      const stale = await placement({ revision: 0, part: block });
      expect(stale).toMatchObject({
        isError: true,
        content: [{ text: JSON.stringify({ status: 'stale', revision: 2 }) }],
      });
    } finally {
      await client.close();
      bridge.close();
    }
  });

  it('places Roblox models using their inspected size and blocks overlapping placements', async () => {
    const store = new ProjectMapStore();
    const bridge = new MapMcpBridge(store, {
      load: async () => ({ size: [10, 12, 8], center: [0, 0, 0], visuals: [] }),
    });
    const client = new Client({ name: 'catalog-map-test', version: '1' });
    const ref = { assetId: '123', version: 2 };
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(await bridge.endpoint(directory)))
      );
      const inspected = await client.callTool({ name: 'inspect_roblox_model', arguments: ref });
      expect(inspected).toMatchObject({
        content: [{ text: JSON.stringify({ status: 'ok', size: [10, 12, 8], groundCenterY: 6 }) }],
      });

      const argumentsFor = (id: string, revision: number) => ({
        ref,
        id,
        revision,
        position: [0, 6, 0],
        rotation: [0, 0, 0],
      });
      const placed = await client.callTool({
        name: 'put_roblox_model',
        arguments: argumentsFor('tree', 0),
      });
      expect(placed).toMatchObject({ isError: false });
      const overlap = await client.callTool({
        name: 'put_roblox_model',
        arguments: argumentsFor('overlap', 1),
      });
      expect(overlap).toMatchObject({
        isError: true,
        content: [
          {
            text: JSON.stringify({
              status: 'conflict',
              revision: 1,
              conflicts: [{ partId: 'overlap', otherId: 'tree' }],
            }),
          },
        ],
      });
      expect((await store.read(directory)).scene).toMatchObject({
        revision: 1,
        parts: [{ id: 'tree', size: [10, 12, 8], robloxModel: ref }],
      });
    } finally {
      await client.close();
      bridge.close();
    }
  });

  it('allows touching faces and ignores the previous transform of a moved part', async () => {
    const moving: MapPart = { ...block, id: 'wall', position: [4, 2, 0] };
    await expect(findMapConflicts(moving, [block, moving])).resolves.toEqual([]);
  });

  it.each(['ball', 'cylinder'] as const)('checks a rotated non-uniform %s', async (shape) => {
    const solid: MapPart = { ...block, shape, size: [8, 2, 4], rotation: [0, 0, 90] };
    const probe: MapPart = { ...block, id: 'probe', size: [0.5, 0.5, 0.5], position: [0, 5, 0] };
    await expect(findMapConflicts(probe, [solid])).resolves.toEqual([
      { partId: probe.id, otherId: solid.id },
    ]);
    await expect(findMapConflicts({ ...probe, position: [3, 2, 0] }, [solid])).resolves.toEqual([]);
  });
});
