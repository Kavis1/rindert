import { useEffect, useState, type ReactNode } from 'react';
import { Blocks, Folder, FolderOpen, History, Layers3 } from 'lucide-react';
import { defineMessages, useIntl } from '../i18n';
import { Button } from './ui/button';
import MapPanel from '../map/MapPanel';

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
  history: { id: 'rindert.history', defaultMessage: 'Session history' },
  task: { id: 'rindert.task', defaultMessage: 'Project task' },
  startFailed: {
    id: 'rindert.startFailed',
    defaultMessage: 'Could not start the project session',
  },
});

const m = workspaceMessages;

interface WorkspaceProps {
  workingDir: string;
  isRemote: boolean;
  busy: boolean;
  onWorkingDirChange: (path: string) => void;
  onHistory: () => void;
  children: ReactNode;
}

export default function ProjectWorkspace({
  workingDir,
  isRemote,
  busy,
  onWorkingDirChange,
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
      <div className="grid flex-1 grid-cols-1 @2xl/workspace:min-h-0 @2xl/workspace:grid-cols-[minmax(10rem,16rem)_minmax(0,1fr)]">
        <section className="min-w-0 border-b border-border-primary/60 p-4 @2xl/workspace:overflow-y-auto @2xl/workspace:border-e @2xl/workspace:border-b-0">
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
            <ul className="max-h-40 space-y-1 overflow-y-auto @2xl/workspace:max-h-none @2xl/workspace:overflow-visible">
              {entries.map((name) => (
                <li key={name} className="break-all py-1 text-sm text-text-secondary">
                  {name}
                </li>
              ))}
            </ul>
          )}
        </section>
        <main className="min-w-0 bg-background-secondary p-5 @2xl/workspace:overflow-y-auto">
          <div className="mx-auto max-w-3xl">
            <Blocks className="mb-3 size-6 text-text-secondary" aria-hidden="true" />
            <h1 className="mb-5 text-2xl font-semibold tracking-tight">
              {intl.formatMessage(m.task)}
            </h1>
            {children}
            {!isRemote && workingDir && typeof window.electron?.readProjectMap === 'function' && (
              <div className="mt-4">
                <MapPanel key={workingDir} directory={workingDir} />
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
