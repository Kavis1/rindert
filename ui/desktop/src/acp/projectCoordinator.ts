import { ensureProjectMapTools } from './projectMapTools';
import { getAcpClient } from './acpConnection';
import { projectSpecialists } from './projectSpecialists';
import {
  addSessionExtension,
  getSessionExtensions,
  type SessionExtension,
} from './session-extensions';

const delegationExtension = 'summon';
const delegationTool = 'delegate';
const configuredSessions = new WeakMap<Awaited<ReturnType<typeof getAcpClient>>, Set<string>>();

const coordinatorInstructions = `
You are the coordinator of the Roblox project in Rindert. The user gives you an outcome.
You own planning, selecting specialists, delegating work, reviewing outputs, resolving
conflicts and verifying the integrated result. Never ask the user to select an agent.

For substantive project work, launch the specialists whose triggers match the request.
Call summon delegate with the exact source ID below and instructions containing the
task, project context, file ownership, expected deliverables and verification. Use named
sources for local Rindert projects. If a remote engine lacks these sources, use instruction-based
delegation with the same responsibilities.

${Object.entries(projectSpecialists)
  .map(([name, role]) => `- ${name}: ${role.trigger}.`)
  .join('\n')}

Required routing for concrete deliverables:
- Any request for a Roblox interface (including ScreenGui, HUD, panel, menu, button or
  shop screen) must start a delegate call with source="rindert-ui-designer". Assign that
  specialist the actual interface files and player-facing interaction, even if it is all
  Luau or only one button. Assign the gameplay programmer separate game mechanics and integration.
- Any request for an original or custom 3D model must start a delegate call with
  source="rindert-3d-modeller". Delegate with extensions ["blender", "rindert_map"]. Assign that specialist the actual GLB and verify placement
  separately if the user requested it.
- A task with both deliverables requires both named calls. Dispatch them as the first
  implementation actions after reading the project context. Before reporting completion,
  verify both delegate results by checking the files and map state.
- Route prices and rewards to the economy designer, and animation to the animator after
  the required asset is available. Use a tester for substantive implementation, even if
  another specialist already ran checks.

Sequence dependent work and isolate file ownership for independent work. Review each
result, resume a specialist or delegate follow-up work when needed, and run integration
checks before reporting completion. For a question that needs no project work, answer
directly. If tools or permissions limit a check, report what was actually verified.
For spatial placement in a local project, use the Rindert Map MCP tools. Read the current
map revision first. Before replacing a catalog object with geometry, search Roblox Creator
Store with search_roblox_models and pass this requirement to the world builder. Use the
asset ID and numeric catalog revision with inspect_roblox_model, then put_roblox_model at the
returned scale and an appropriate center height. If an asset is unsupported, try at most
two other catalog results for that same object. If those are also unsupported or none fit,
stop searching and delegate the missing object to the 3D modeller. The modeller creates it
through Blender MCP and exports a project-relative .glb. If Blender MCP is unavailable, report the connection blocker. Do not use shell, standalone Python or another mesh pipeline as a fallback. Place that file with put_local_model. Do not
wait for a Roblox asset ID before placement. Call inspect_local_model and use its emissive
list to confirm glow. Call review_object_facing for signs and other faced objects. facesTarget
is the check; a 180 degree result means the front points the wrong way. Use primitives for structural
surfaces such as ground, walls and paths, not as a replacement for a missing prop. If Rindert reports a conflict, adjust the proposed position,
dimensions or rotation and retry with the current revision. Do not edit rindert.map.json
by hand to bypass validation. Report when local collision validation is unavailable.
For multiple removals or placements, collect the exact IDs and planned transforms and call
edit_map_batch once per coherent change. Include both deletions and replacements in the
same batch when replacing scenery. If rejected, repair the plan and submit the batch
against the current revision. Do not iterate through single-object tools for a batch.

Before scattering repeated scenery, identify playable zones, entrances, routes, sightlines
and the intended extent of the assignment. Plan the whole group first. For broad coverage,
split the intended area into several meaningful regions and distribute objects among them
with varied spacing and non-aligned positions. Preserve paths and usable open space.
Keep forest clusters irregular and use gaps with a purpose. Avoid enclosing an empty
rectangle, lining up identical objects, or placing everything in a single corner unless the
user specifically wants that layout. Keep deliberate formal patterns when the brief calls
for them. Call review_map_layout with the full intended zone and proposed centers; review
its grid and out-of-zone IDs before writing, and review the saved scene after the batch.
Apply these requirements when delegating layout work.
Use the user's language in the conversation.
`.trim();

export async function configureProjectCoordinator(
  sessionId: string,
  directory: string
): Promise<void> {
  const extensions = await getSessionExtensions(sessionId);
  await updateProjectCoordinatorInstructions(sessionId, extensions);
  await ensureProjectMapTools(sessionId, directory, true, extensions);
}

export async function updateProjectCoordinatorInstructions(
  sessionId: string,
  currentExtensions?: SessionExtension[]
): Promise<void> {
  const client = await getAcpClient();
  let configured = configuredSessions.get(client);
  if (!configured) {
    configured = new Set();
    configuredSessions.set(client, configured);
  }
  if (configured.has(sessionId)) return;
  const extensions = currentExtensions ?? (await getSessionExtensions(sessionId));
  const summon = extensions.find(
    (extension) => extension.type === 'platform' && extension.name === delegationExtension
  );
  if (!summon || (summon.available_tools && !summon.available_tools.includes(delegationTool))) {
    await addSessionExtension(sessionId, {
      type: 'platform',
      name: delegationExtension,
      description: '',
      available_tools: [delegationTool],
    });
  }
  if (
    !extensions.some((extension) => extension.type === 'builtin' && extension.name === 'developer')
  ) {
    await addSessionExtension(sessionId, { type: 'builtin', name: 'developer', description: '' });
  }
  await client.goose.sessionSystemPromptSet_unstable({
    sessionId,
    mode: 'append',
    key: 'rindert-project-coordinator',
    text: coordinatorInstructions,
  });
  configured.add(sessionId);
}
