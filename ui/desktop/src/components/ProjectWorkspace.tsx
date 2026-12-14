import { useEffect, useState, type ReactNode } from 'react';
import { Blocks, Bot, Folder, FolderOpen, History, Layers3 } from 'lucide-react';
import { defineMessages, useIntl } from '../i18n';
import { Button } from './ui/button';

export const workspaceMessages = defineMessages({
  project: { id: 'rindert.project', defaultMessage: 'Project' },
  openProject: { id: 'rindert.openProject', defaultMessage: 'Open folder' },
  noProject: { id: 'rindert.noProject', defaultMessage: 'Choose a project folder to get started.' },
  projectEmpty: { id: 'rindert.projectEmpty', defaultMessage: 'No entries to display.' },
  projectLoading: { id: 'rindert.projectLoading', defaultMessage: 'Loading project files…' },
  projectError: {
    id: 'rindert.projectError',
    defaultMessage: 'Could not open the project folder.',
  },
  projectRemote: {
    id: 'rindert.projectRemote',
    defaultMessage: 'Files are stored on the remote backend.',
  },
  agents: { id: 'rindert.agents', defaultMessage: 'Agents' },
  history: { id: 'rindert.history', defaultMessage: 'Session history' },
  task: { id: 'rindert.task', defaultMessage: 'Task for {role}' },
  startFailed: { id: 'rindert.startFailed', defaultMessage: 'Could not start the agent session' },
  builder: { id: 'rindert.role.builder', defaultMessage: 'World builder' },
  builderHint: {
    id: 'rindert.role.builder.hint',
    defaultMessage: 'Maps, routes and object placement',
  },
  builderPrompt: {
    id: 'rindert.role.builder.prompt',
    defaultMessage:
      'Work as the Roblox world builder. Plan map layout, routes and object placement. Check scale, clearance and traversability. State which checks require Roblox Studio if it is unavailable.',
  },
  gameplay: { id: 'rindert.role.gameplay', defaultMessage: 'Gameplay programmer' },
  gameplayHint: { id: 'rindert.role.gameplay.hint', defaultMessage: 'Luau and game mechanics' },
  gameplayPrompt: {
    id: 'rindert.role.gameplay.prompt',
    defaultMessage:
      'Work as the Roblox gameplay programmer. Implement and verify the requested Luau mechanics. Keep authoritative game state on the server.',
  },
  interface: { id: 'rindert.role.interface', defaultMessage: 'UI designer' },
  interfaceHint: {
    id: 'rindert.role.interface.hint',
    defaultMessage: 'Screens, controls and interaction states',
  },
  interfacePrompt: {
    id: 'rindert.role.interface.prompt',
    defaultMessage:
      'Work as the Roblox UI designer. Use localized strings and account for keyboard, gamepad and touch input and responsive layouts.',
  },
  economy: { id: 'rindert.role.economy', defaultMessage: 'Economy designer' },
  economyHint: {
    id: 'rindert.role.economy.hint',
    defaultMessage: 'Progression, prices and monetization',
  },
  economyPrompt: {
    id: 'rindert.role.economy.prompt',
    defaultMessage:
      'Work as the Roblox economy designer. Review rewards, progression and pricing. Use test configuration for purchase validation and do not publish or change live products.',
  },
  modeller: { id: 'rindert.role.modeller', defaultMessage: '3D modeller' },
  modellerHint: {
    id: 'rindert.role.modeller.hint',
    defaultMessage: 'Meshes, materials and import preparation',
  },
  modellerPrompt: {
    id: 'rindert.role.modeller.prompt',
    defaultMessage:
      'Work as the Roblox 3D modeller. Account for scale, pivot, materials and collision geometry. Use available tools and report any export or import that could not be verified.',
  },
  animator: { id: 'rindert.role.animator', defaultMessage: 'Animator' },
  animatorHint: {
    id: 'rindert.role.animator.hint',
    defaultMessage: 'Rigs, animation clips and effects',
  },
  animatorPrompt: {
    id: 'rindert.role.animator.prompt',
    defaultMessage:
      'Work as the Roblox animator. Define rig, loop timing, trajectory and effects as applicable. Report how the result was previewed and verified.',
  },
  tester: { id: 'rindert.role.tester', defaultMessage: 'Tester' },
  testerHint: {
    id: 'rindert.role.tester.hint',
    defaultMessage: 'Playtests and reproducible bug reports',
  },
  testerPrompt: {
    id: 'rindert.role.tester.prompt',
    defaultMessage:
      'Work as the Roblox tester. Reproduce the requested scenario, distinguish verified results from untested behavior and provide reproduction steps for defects.',
  },
});

const m = workspaceMessages;

export const workspaceRoles = {
  builder: { label: m.builder, hint: m.builderHint, prompt: m.builderPrompt },
  gameplay: { label: m.gameplay, hint: m.gameplayHint, prompt: m.gameplayPrompt },
  interface: { label: m.interface, hint: m.interfaceHint, prompt: m.interfacePrompt },
  economy: { label: m.economy, hint: m.economyHint, prompt: m.economyPrompt },
  modeller: { label: m.modeller, hint: m.modellerHint, prompt: m.modellerPrompt },
  animator: { label: m.animator, hint: m.animatorHint, prompt: m.animatorPrompt },
  tester: { label: m.tester, hint: m.testerHint, prompt: m.testerPrompt },
};

export type WorkspaceRole = keyof typeof workspaceRoles;

interface WorkspaceProps {
  workingDir: string;
  isRemote: boolean;
  role: WorkspaceRole;
  busy: boolean;
  onWorkingDirChange: (path: string) => void;
  onRoleChange: (role: WorkspaceRole) => void;
  onHistory: () => void;
  children: ReactNode;
}

export default function ProjectWorkspace({
  workingDir,
  isRemote,
  role,
  busy,
  onWorkingDirChange,
  onRoleChange,
  onHistory,
  children,
}: WorkspaceProps) {
  const intl = useIntl();
  const [listing, setListing] = useState<{ path: string; entries: string[] }>();
  const [opening, setOpening] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const entries = listing?.path === workingDir ? listing.entries : undefined;
  const projectName = workingDir.split(/[\\/]/).filter(Boolean).at(-1) ?? workingDir;

  useEffect(() => {
    if (!workingDir || isRemote) return;
    let active = true;
    void window.electron.listFiles(workingDir).then(
      (files) => {
        if (active) {
          setListing({
            path: workingDir,
            entries: [...files].sort((a, b) => a.localeCompare(b, intl.locale)),
          });
        }
      },
      () => {
        if (active) setListing({ path: workingDir, entries: [] });
      }
    );
    return () => {
      active = false;
    };
  }, [workingDir, isRemote, intl]);

  async function openFolder() {
    setOpenFailed(false);
    setOpening(true);
    try {
      const result = await window.electron.directoryChooser();
      if (!result.canceled && result.filePaths[0]) onWorkingDirChange(result.filePaths[0]);
    } catch {
      setOpenFailed(true);
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className="@container/workspace flex h-full min-h-0 flex-col overflow-y-auto bg-background-primary">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-primary/60 px-5 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Layers3 className="size-4 shrink-0 text-text-secondary" aria-hidden="true" />
          <span className="truncate text-sm font-medium" title={workingDir}>
            {projectName || intl.formatMessage(m.project)}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {!isRemote && (
            <Button size="sm" variant="outline" disabled={busy || opening} onClick={openFolder}>
              <FolderOpen aria-hidden="true" />
              {intl.formatMessage(m.openProject)}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onHistory}>
            <History aria-hidden="true" />
            {intl.formatMessage(m.history)}
          </Button>
        </div>
      </header>
      {openFailed && (
        <p role="alert" className="px-5 py-2 text-sm">
          {intl.formatMessage(m.projectError)}
        </p>
      )}
      <div className="grid flex-1 grid-cols-1 @4xl/workspace:min-h-0 @4xl/workspace:grid-cols-[minmax(10rem,16rem)_minmax(0,1fr)_minmax(13rem,18rem)]">
        <section className="min-w-0 border-b border-border-primary/60 p-4 @4xl/workspace:overflow-y-auto @4xl/workspace:border-e @4xl/workspace:border-b-0">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Folder className="size-4 text-text-secondary" aria-hidden="true" />
            {intl.formatMessage(m.project)}
          </h2>
          {isRemote || !workingDir || !entries?.length ? (
            <p className="text-sm text-text-secondary" role="status">
              {intl.formatMessage(
                isRemote
                  ? m.projectRemote
                  : !workingDir
                    ? m.noProject
                    : entries
                      ? m.projectEmpty
                      : m.projectLoading
              )}
            </p>
          ) : (
            <ul className="max-h-40 space-y-1 overflow-y-auto @4xl/workspace:max-h-none @4xl/workspace:overflow-visible">
              {entries.map((name) => (
                <li key={name} className="break-all py-1 text-sm text-text-secondary">
                  {name}
                </li>
              ))}
            </ul>
          )}
        </section>
        <main className="min-w-0 bg-background-secondary p-5 @4xl/workspace:overflow-y-auto">
          <div className="mx-auto max-w-3xl">
            <Blocks className="mb-3 size-6 text-text-secondary" aria-hidden="true" />
            <h1 className="mb-5 text-2xl font-semibold tracking-tight">
              {intl.formatMessage(m.task, { role: intl.formatMessage(workspaceRoles[role].label) })}
            </h1>
            {children}
          </div>
        </main>
        <aside className="min-w-0 border-b border-border-primary/60 p-4 @4xl/workspace:overflow-y-auto @4xl/workspace:border-s @4xl/workspace:border-b-0">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Bot className="size-4 text-text-secondary" aria-hidden="true" />
            {intl.formatMessage(m.agents)}
          </h2>
          <div className="grid gap-2 sm:grid-cols-2 @4xl/workspace:grid-cols-1">
            {(Object.keys(workspaceRoles) as WorkspaceRole[]).map((id) => {
              const agent = workspaceRoles[id];
              return (
                <button
                  key={id}
                  type="button"
                  disabled={busy}
                  aria-pressed={id === role}
                  onClick={() => onRoleChange(id)}
                  className="rounded-md border border-transparent px-3 py-2 text-start hover:bg-background-secondary focus-visible:outline focus-visible:outline-2 aria-pressed:border-border-primary/60 aria-pressed:bg-background-secondary disabled:opacity-60"
                >
                  <span className="block text-sm font-medium">
                    {intl.formatMessage(agent.label)}
                  </span>
                  <span className="block text-xs text-text-secondary">
                    {intl.formatMessage(agent.hint)}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>
      </div>
    </div>
  );
}
