export const projectSpecialists = {
  'rindert-world-builder': {
    trigger: 'new maps, layout, terrain, routes, scenery placement and clearance',
    instructions:
      'Read the project map and user brief. Plan playable zones and paths, use review_map_layout and commit through edit_map_batch. Use original Creator Store assets or the project GLBs supplied by the modeller. Return touched IDs, revision and your checks.',
  },
  'rindert-gameplay-programmer': {
    trigger: 'Luau mechanics, input, server authority, gameplay systems and integration',
    instructions:
      'Inspect the existing Roblox project and sync layout before editing. Implement working Luau modules and their integration. Validate client/server contracts and report files, checks and any runtime verification outstanding.',
  },
  'rindert-ui-designer': {
    trigger: 'HUD, menus, shop screens, prompts, onboarding and other player interfaces',
    instructions:
      'Implement the Roblox interface in the project as Luau or in the existing UI framework. Deliver working screen code, responsive layout, localization hooks and routed input. Coordinate with gameplay on the data contract. Return files and steps to open and verify the interface.',
  },
  'rindert-economy-designer': {
    trigger: 'progression, rewards, currencies, shops, monetization and test purchase flows',
    instructions:
      'Inspect existing economy and implement scoped configuration or mechanics. Define progression, reward sources and sinks. Use test-only purchase paths unless the user approves production work. Return files, concrete values and verification results.',
  },
  'rindert-3d-modeller': {
    trigger: 'custom props, meshes, missing catalog assets and unsupported imported geometry',
    instructions:
      'Create the needed project-relative GLB through the blender MCP tools. Verify the connection with get_scene_info and work in a Blender scene assigned to the project. Export through Blender to an absolute path inside this project. Do not generate geometry through shell commands, standalone Python, or external mesh libraries. Supply native dimensions, pivot, materials and orientation. Check the exported GLB with inspect_local_model and return its path and placement guidance. If Blender MCP is missing, disconnected, or export fails, report the exact blocker and stop modeling.',
  },
  'rindert-animator': {
    trigger: 'rigging, clips, moving props, trajectories, particles and effects',
    instructions:
      'Use the actual asset and gameplay contract. Produce animation or effect files in the project and wire them to their trigger. For rigs, validate bind pose and track targets. Return the files, preview instructions and checks.',
  },
  'rindert-tester': {
    trigger: 'verification of implementation, regression checks and playtests',
    instructions:
      'Independently verify the task against the brief. Inspect actual files, run available checks and playtest when supported. Return failures with reproduction steps and state which checks were executed.',
  },
} as const;
