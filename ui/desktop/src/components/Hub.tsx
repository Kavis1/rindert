import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useLocation } from 'react-router';
import { useIntl } from '../i18n';
import { AppEvents } from '../constants/events';
import ChatInput from './ChatInput';
import { ChatInputCard } from './ChatInputCard';
import { ChatState } from '../types/chatState';
import 'react-toastify/dist/ReactToastify.css';
import { View, ViewOptions } from '../utils/navigationUtils';
import { useConfig } from './ConfigContext';
import { getEffectiveWorkingDir, getInitialWorkingDir } from '../utils/workingDir';
import { createSession } from '../sessions';
import LoadingGoose from './LoadingGoose';
import { UserInput } from '../types/message';
import {
  createNextChatExtensionDraft,
  selectNextChatExtensions,
  type NextChatExtensionDraft,
} from '../utils/nextChatExtensions';
import { formatAcpError } from '../acp/errors';
import { toastError } from '../toasts';
import { acpGetLiveVoiceAvailability } from '../acp/liveVoice';
import type { LiveVoiceAvailabilityResponse_unstable } from '@aaif/goose-acp-client';
import { subscribeToAcpRecovery } from '../acp/acpConnection';
import type { LiveVoiceController } from '../liveVoice/useLiveVoice';

import ProjectWorkspace, {
  workspaceMessages,
  workspaceRoles,
  type WorkspaceRole,
} from './ProjectWorkspace';

export default function Hub({
  setView,
  draftRef,
  liveVoice,
  projectDirRef,
}: {
  setView: (view: View, viewOptions?: ViewOptions) => void;
  /** Unsent input of this screen, kept above the route outlet across the unmount. */
  draftRef: RefObject<string>;
  liveVoice: LiveVoiceController;
  projectDirRef: RefObject<string | undefined>;
}) {
  const intl = useIntl();
  const { state } = useLocation();
  const isRemote = window.appConfig?.get('GOOSE_EXTERNAL_BACKEND') === true;
  const initialWorkingDir =
    (state as { workingDir?: string } | null)?.workingDir ??
    (isRemote ? undefined : projectDirRef.current);
  const [role, setRole] = useState<WorkspaceRole>('gameplay');
  const { extensionsList } = useConfig();
  const [workingDir, setWorkingDir] = useState(initialWorkingDir ?? getInitialWorkingDir());
  const userSelectedWorkingDirRef = useRef(false);
  const [isCreatingSession, setIsCreatingSession] = useState(false);
  const [liveVoiceAvailability, setLiveVoiceAvailability] =
    useState<LiveVoiceAvailabilityResponse_unstable | null>(null);
  const [nextChatExtensionDraft, setNextChatExtensionDraft] =
    useState<NextChatExtensionDraft | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Re-resolve the working dir on mount: GOOSE_WORKING_DIR is fixed at window
  // creation, so a configured remote directory may have changed since then.
  useEffect(() => {
    let active = true;
    void getEffectiveWorkingDir(initialWorkingDir).then((dir) => {
      if (active && !userSelectedWorkingDirRef.current) setWorkingDir(dir);
    });
    return () => {
      active = false;
    };
  }, [initialWorkingDir]);

  useEffect(() => {
    let requestGeneration = 0;
    const requestAvailability = async () => {
      const generation = ++requestGeneration;
      try {
        const availability = await acpGetLiveVoiceAvailability();
        if (generation === requestGeneration) {
          setLiveVoiceAvailability(availability);
        }
      } catch {
        if (generation === requestGeneration) {
          setLiveVoiceAvailability(null);
        }
      }
    };

    void requestAvailability();
    const unsubscribe = subscribeToAcpRecovery((recovering) => {
      if (!recovering) {
        void requestAvailability();
      }
    });

    return () => {
      requestGeneration += 1;
      unsubscribe();
    };
  }, []);

  const draftForMenu = useMemo(
    () => nextChatExtensionDraft ?? createNextChatExtensionDraft(extensionsList),
    [extensionsList, nextChatExtensionDraft]
  );

  // rAF is more reliable than autoFocus across async render boundaries.
  useEffect(() => {
    const frameId = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frameId);
  }, []);

  const handleNextChatExtensionDraftChange = useCallback((draft: NextChatExtensionDraft) => {
    setNextChatExtensionDraft(draft);
  }, []);

  const handleWorkingDirChange = useCallback(
    (dir: string) => {
      userSelectedWorkingDirRef.current = true;
      projectDirRef.current = dir;
      setWorkingDir(dir);
    },
    [projectDirRef]
  );

  const createHubSession = async () => {
    if (isCreatingSession) return null;
    setIsCreatingSession(true);

    try {
      // A draft exists only once the user has opened the picker, so its absence is
      // "not specified" while an empty draft is "start with no extensions".
      const sessionOptions = nextChatExtensionDraft
        ? {
            extensionConfigs: selectNextChatExtensions(extensionsList, nextChatExtensionDraft),
          }
        : { allExtensions: extensionsList };

      // Resolve the effective directory at submit time: the IPC lookup may still
      // be pending when the user submits, and an explicit pick must win.
      const dir = userSelectedWorkingDirRef.current
        ? workingDir
        : await getEffectiveWorkingDir(initialWorkingDir);
      const session = await createSession(dir, sessionOptions);
      setNextChatExtensionDraft(null);
      return session;
    } catch (error) {
      console.error('Failed to create session:', error);
      toastError({
        title: intl.formatMessage(workspaceMessages.startFailed),
        msg: formatAcpError(error),
      });
      setIsCreatingSession(false);
      return null;
    }
  };

  const handleSubmit = async (input: UserInput) => {
    const { msg: userMessage, images } = input;
    if (!(images.length > 0 || userMessage.trim())) return;

    const roleInstructions = intl.formatMessage(workspaceRoles[role].prompt);
    const initialMessage = {
      msg: [roleInstructions, userMessage].filter(Boolean).join('\n\n'),
      images,
    };
    const draftAtSubmit = draftRef.current;
    const session = await createHubSession();
    if (!session) return;

    window.dispatchEvent(new CustomEvent(AppEvents.SESSION_CREATED));
    window.dispatchEvent(
      new CustomEvent(AppEvents.ADD_ACTIVE_SESSION, {
        detail: { sessionId: session.id, initialMessage },
      })
    );

    // Preserve edits made while the session was being created.
    if (draftRef.current === draftAtSubmit) {
      draftRef.current = '';
    }

    setView('pair', {
      disableAnimation: true,
      resumeSessionId: session.id,
      initialMessage,
    });
  };

  const handleStartLiveVoice = async () => {
    if (liveVoice.activeSessionId) {
      setView('pair', { resumeSessionId: liveVoice.activeSessionId });
      return;
    }

    const session = await createHubSession();
    if (!session) return;

    window.dispatchEvent(new CustomEvent(AppEvents.SESSION_CREATED));
    window.dispatchEvent(
      new CustomEvent(AppEvents.ADD_ACTIVE_SESSION, {
        detail: { sessionId: session.id },
      })
    );

    setView('pair', {
      disableAnimation: true,
      resumeSessionId: session.id,
      startLiveVoice: true,
    });
  };

  return (
    <ProjectWorkspace
      workingDir={workingDir}
      isRemote={isRemote}
      role={role}
      busy={isCreatingSession}
      onWorkingDirChange={handleWorkingDirChange}
      onRoleChange={setRole}
      onHistory={() => setView('sessions')}
    >
      <ChatInputCard>
        <ChatInput
          sessionId={null}
          draftRef={draftRef}
          handleSubmit={handleSubmit}
          chatState={isCreatingSession ? ChatState.LoadingConversation : ChatState.Idle}
          hasActiveRun={false}
          onStop={() => {}}
          initialValue=""
          setView={setView}
          totalTokens={0}
          accumulatedInputTokens={0}
          accumulatedOutputTokens={0}
          droppedFiles={[]}
          onFilesProcessed={() => {}}
          messages={[]}
          disableAnimation={false}
          workingDir={workingDir}
          onWorkingDirChange={handleWorkingDirChange}
          inputRef={inputRef}
          nextChatExtensionDraft={draftForMenu}
          onNextChatExtensionDraftChange={handleNextChatExtensionDraftChange}
          liveVoice={{
            availability: isCreatingSession ? null : liveVoiceAvailability,
            phase: 'idle',
            muted: false,
            activeInAnotherSession: liveVoice.activeSessionId !== null,
            start: handleStartLiveVoice,
            stop: liveVoice.stop,
            toggleMute: liveVoice.toggleMute,
          }}
        />
      </ChatInputCard>

      {isCreatingSession && (
        <div className="absolute bottom-4 left-4 z-20 pointer-events-none">
          <LoadingGoose chatState={ChatState.LoadingConversation} />
        </div>
      )}
    </ProjectWorkspace>
  );
}
