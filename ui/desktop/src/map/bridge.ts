import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { creatorStoreSearchSchema, searchCreatorStore } from './creatorStore';
import { RobloxAssetError } from './robloxDelivery';
import type { RobloxModels } from './robloxModels';
import {
  mapEditSchema,
  mapPartSchema,
  mapPositionSchema,
  mapRotationSchema,
  robloxModelRefSchema,
} from './schema';
import { canonicalMapProject, ProjectMapStore } from './store';
import { z } from 'zod';

const loopback = '127.0.0.1';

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
      if (models) {
        const failed = (error: unknown) =>
          reply({ status: error instanceof RobloxAssetError ? error.code : 'unavailable' }, true);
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
            inputSchema: {
              ref: robloxModelRefSchema,
              id: mapPartSchema.shape.id,
              revision: z.number().int().nonnegative().safe(),
              position: mapPositionSchema,
              rotation: mapRotationSchema,
            },
          },
          async ({ ref, id, revision, position, rotation }) => {
            try {
              const model = await models.load(ref);
              const part = mapPartSchema.safeParse({
                id,
                position,
                rotation,
                size: model.size,
                shape: 'block',
                color: '#ffffff',
                robloxModel: ref,
              });
              if (!part.success) return reply({ status: 'unsupported' }, true);
              const result = await this.store.edit(project, {
                action: 'put',
                revision,
                part: part.data,
              });
              return reply(result, result.status !== 'saved');
            } catch (error) {
              return failed(error);
            }
          }
        );
      }

      mcp.registerTool(
        'put_map_part',
        {
          description:
            'Place or replace a primitive by ID. Use the current map revision, studs for position and size, degrees for rotation. Rindert checks the candidate against the local map. A collision returns the requested part ID and the overlapping part ID.',
          inputSchema: { revision: z.number().int().nonnegative(), part: mapPartSchema },
        },
        async ({ revision, part }) => {
          if (part.robloxModel) return reply({ status: 'use_put_roblox_model' }, true);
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
