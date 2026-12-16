import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { creatorStoreSearchSchema, searchCreatorStore } from './creatorStore';
import { layoutReviewSchema, reviewMapLayout } from './layoutReview';
import { inspectGlb, localPlacementSchema, readProjectGlb, reviewObjectFacing } from './localModel';
import { RobloxAssetError } from './robloxDelivery';
import type { RobloxModels } from './robloxModels';
import {
  mapEditSchema,
  mapPartSchema,
  mapRevisionSchema,
  maxParts,
  mapPositionSchema,
  mapRotationSchema,
  robloxModelRefSchema,
} from './schema';
import { canonicalMapProject, ProjectMapStore } from './store';
import { z } from 'zod';

const loopback = '127.0.0.1';

const robloxPlacementSchema = z
  .object({
    ref: robloxModelRefSchema,
    id: mapPartSchema.shape.id,
    position: mapPositionSchema,
    rotation: mapRotationSchema,
  })
  .strict();

export class MapMcpBridge {
  private server?: Server;
  private listening?: Promise<number>;
  private readonly projects = new Map<string, string>();
  private readonly tokens = new Map<string, string>();

  constructor(
    private readonly store: ProjectMapStore,
    private readonly robloxModels?: Pick<RobloxModels, 'load'>
  ) {}

  async endpoint(directory: string): Promise<string> {
    const project = await canonicalMapProject(directory);
    const port = await (this.listening ??= this.listen().catch((error) => {
      this.listening = undefined;
      throw error;
    }));
    let token = this.tokens.get(project);
    if (!token) {
      token = randomBytes(32).toString('hex');
      this.projects.set(token, project);
      this.tokens.set(project, token);
    }
    return `http://${loopback}:${port}/map/${token}`;
  }

  close(): void {
    this.server?.closeAllConnections();
    this.server?.close();
  }

  private listen(): Promise<number> {
    const server = createServer(async (request, response) => {
      const token = request.url?.match(/^\/map\/([a-f0-9]{64})$/)?.[1];
      const project = token && this.projects.get(token);
      const address = server.address() as AddressInfo | null;
      if (
        !project ||
        request.headers.host !== `${loopback}:${address?.port}` ||
        request.headers.origin
      ) {
        response.writeHead(404).end();
        return;
      }
      if (request.method !== 'POST') {
        response.writeHead(405, { Allow: 'POST' }).end();
        return;
      }
      const mcp = new McpServer({ name: 'Rindert Map', version: '1' });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      const reply = (value: object, isError = false) => ({
        content: [{ type: 'text' as const, text: JSON.stringify(value) }],
        isError,
      });

      mcp.registerTool(
        'read_map',
        {
          description:
            'Read the current Rindert map, its revision, and the most recent local collision check.',
          inputSchema: {},
        },
        async () => reply(await this.store.read(project))
      );
      mcp.registerTool(
        'review_map_layout',
        {
          description:
            'Review proposed object centers in the intended rectangular XZ zone before placement. The returned grid is indexed by Z row then X column. Coverage is the fraction of each zone axis spanned by the centers. Use it to spot unintended clustering, rows, rings or empty areas; paths and deliberate clusters are design decisions.',
          inputSchema: layoutReviewSchema.shape,
        },
        async (input) => {
          const result = reviewMapLayout(input);
          return reply(result, result.status !== 'ok');
        }
      );
      mcp.registerTool(
        'review_object_facing',
        {
          description:
            'Check whether an object front faces a target point. Yaw 0 looks along -Z. degreesOff is the horizontal angle between that front and the target. facesTarget is true only within 15 degrees. A 180 degree result means the object faces away. Do not assume a sign faces a path.',
          inputSchema: {
            position: mapPositionSchema,
            rotation: mapRotationSchema,
            target: mapPositionSchema,
          },
        },
        async ({ position, rotation, target }) => {
          const result = reviewObjectFacing(position, rotation, target);
          return reply(result, result.status !== 'ok');
        }
      );
      mcp.registerTool(
        'search_roblox_models',
        {
          description:
            'Search Roblox Creator Store live for free models. Returns original asset IDs, revision and creator metadata. Accepts the previous nextPageToken to continue the search.',
          inputSchema: creatorStoreSearchSchema.shape,
        },
        async (input) => {
          const result = await searchCreatorStore(input);
          return reply(result, result.status !== 'ok');
        }
      );
      const models = this.robloxModels;
      const failed = (error: unknown, id?: string) =>
        reply({ status: error instanceof RobloxAssetError ? error.code : 'unavailable', id }, true);
      const resolveRoblox = async (
        { ref, ...placement }: z.infer<typeof robloxPlacementSchema>,
        cache: Map<string, number[]>
      ) => {
        if (!models) throw new RobloxAssetError('unavailable');
        const key = `${ref.assetId}:${ref.version}`;
        const size = cache.get(key) ?? (await models.load(ref)).size;
        cache.set(key, size);
        const part = mapPartSchema.safeParse({
          ...placement,
          size,
          shape: 'block',
          color: '#ffffff',
          robloxModel: ref,
        });
        if (!part.success) throw new RobloxAssetError('unsupported');
        return part.data;
      };
      const resolveLocal = async ({ file, ...placement }: z.infer<typeof localPlacementSchema>) => {
        const info = inspectGlb(await readProjectGlb(project, file));
        const part = mapPartSchema.safeParse({
          ...placement,
          size: info.size,
          shape: 'block',
          color: '#ffffff',
          localModel: { file },
        });
        if (!part.success) throw new Error('invalid');
        return { part: part.data, info };
      };

      mcp.registerTool(
        'edit_map_batch',
        {
          description:
            'Apply a group of map edits atomically in one revision. Pass every exact object ID to delete in remove, primitive placements in put, original Roblox placements in roblox, and project-relative GLB placements in local. Omit unused lists. Unlisted objects stay. Use this for multiple changes in a task. On a conflict or load error the whole batch is rejected.',
          inputSchema: {
            revision: mapRevisionSchema,
            remove: z.array(mapPartSchema.shape.id).max(maxParts).default([]),
            put: z.array(mapPartSchema).max(maxParts).default([]),
            roblox: z.array(robloxPlacementSchema).max(maxParts).default([]),
            local: z.array(localPlacementSchema).max(maxParts).default([]),
          },
        },
        async ({ revision, remove, put, roblox, local }) => {
          if (put.some((part) => part.robloxModel)) {
            return reply({ status: 'use_roblox_list' }, true);
          }
          if (put.some((part) => part.localModel)) {
            return reply({ status: 'use_local_list' }, true);
          }
          if (put.length + roblox.length + local.length > maxParts)
            return reply({ status: 'invalid' }, true);
          const current = (await this.store.read(project)).scene.revision;
          if (revision !== current) return reply({ status: 'stale', revision: current }, true);

          const sizes = new Map<string, number[]>();
          const parts = [...put];
          for (const placement of roblox) {
            try {
              parts.push(await resolveRoblox(placement, sizes));
            } catch (error) {
              return failed(error, placement.id);
            }
          }
          for (const placement of local) {
            try {
              parts.push((await resolveLocal(placement)).part);
            } catch (error) {
              return failed(error, placement.id);
            }
          }
          const result = await this.store.editBatch(project, { revision, remove, put: parts });
          return reply(result, result.status !== 'saved');
        }
      );
      if (models) {
        mcp.registerTool(
          'inspect_roblox_model',
          {
            description:
              'Load an original Roblox model by asset ID and version. Returns its native dimensions in studs and the recommended center Y on a flat surface at Y=0.',
            inputSchema: robloxModelRefSchema.shape,
          },
          async (ref) => {
            try {
              const { size } = await models.load(ref);
              return reply({ status: 'ok', size, groundCenterY: size[1] / 2 });
            } catch (error) {
              return failed(error);
            }
          }
        );
        mcp.registerTool(
          'put_roblox_model',
          {
            description:
              'Place the original Roblox model at native scale. Use inspect_roblox_model first. Position is the center of the model in studs and rotation is in degrees. Use the current map revision.',
            inputSchema: { ...robloxPlacementSchema.shape, revision: mapRevisionSchema },
          },
          async ({ revision, ...placement }) => {
            try {
              const part = await resolveRoblox(placement, new Map());
              const result = await this.store.edit(project, { action: 'put', revision, part });
              return reply(result, result.status !== 'saved');
            } catch (error) {
              return failed(error);
            }
          }
        );
      }

      mcp.registerTool(
        'inspect_local_model',
        {
          description:
            'Read a project-relative .glb exported from Blender. Returns its bounding size in studs, center, and every material emissive factor. Empty emissive means the file has no glow. This check uses the file, not a render.',
          inputSchema: { file: localPlacementSchema.shape.file },
        },
        async ({ file }) => {
          try {
            return reply({ status: 'ok', ...inspectGlb(await readProjectGlb(project, file)) });
          } catch (error) {
            return failed(error);
          }
        }
      );
      mcp.registerTool(
        'put_local_model',
        {
          description:
            'Place a project-relative .glb on the map. Size comes from the file bounds. Position is the center of those bounds. Rotation is degrees and yaw 0 faces -Z. Use the current map revision. Call review_object_facing for signs before saving.',
          inputSchema: { ...localPlacementSchema.shape, revision: mapRevisionSchema },
        },
        async ({ revision, ...placement }) => {
          try {
            const { part } = await resolveLocal(placement);
            const result = await this.store.edit(project, { action: 'put', revision, part });
            return reply(result, result.status !== 'saved');
          } catch (error) {
            return failed(error);
          }
        }
      );

      mcp.registerTool(
        'put_map_part',
        {
          description:
            'Place or replace a primitive by ID. Use the current map revision, studs for position and size, degrees for rotation. Rindert checks the candidate against the local map. A collision returns the requested part ID and the overlapping part ID.',
          inputSchema: { revision: z.number().int().nonnegative(), part: mapPartSchema },
        },
        async ({ revision, part }) => {
          if (part.robloxModel) return reply({ status: 'use_put_roblox_model' }, true);
          if (part.localModel) return reply({ status: 'use_put_local_model' }, true);
          const result = await this.store.edit(
            project,
            mapEditSchema.parse({ action: 'put', revision, part })
          );
          return reply(result, result.status !== 'saved');
        }
      );
      mcp.registerTool(
        'remove_map_part',
        {
          description: 'Remove a Rindert map object by exact ID and current revision.',
          inputSchema: { revision: z.number().int().nonnegative(), id: z.string() },
        },
        async ({ revision, id }) => {
          const result = await this.store.edit(
            project,
            mapEditSchema.parse({ action: 'remove', revision, id })
          );
          return reply(result, result.status !== 'saved');
        }
      );

      response.once('close', () => {
        void mcp.close().catch(() => {});
      });
      try {
        await mcp.connect(transport);
        await transport.handleRequest(request, response);
      } catch {
        if (!response.headersSent) response.writeHead(500);
        response.end();
      }
    });
    this.server = server;
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, loopback, () => {
        server.off('error', reject);
        resolve((server.address() as AddressInfo).port);
      });
    });
  }
}
