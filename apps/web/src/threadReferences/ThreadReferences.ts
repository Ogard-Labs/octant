import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FederatedReadItem } from "@octant/client-runtime/host-federation-merged-reads";
import type { PairedComputerThreadPayload } from "@octant/client-runtime/paired-computer-reads";
import type { ConnectedGitHubRepository, ThreadBoardPullRequestIdentity } from "@octant/contracts";
import { createContext, useMemo, useRef } from "react";
import type { CommandThread } from "../palette/buildOctantCommands";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import type { ExternalUrlHost } from "../shell/openExternalUrl";

type Rows = ReadonlyArray<ThreadNavigationItem>;

/**
 * The window's full thread lists, and how it opens one. Only the context and
 * this hook load with the window; looking a thread up in the lists is
 * `useThreadReferences`, which loads with the first surface that names one.
 */
export interface ThreadReferenceLists {
  readonly [THREAD_ROUTE.text]: Rows;
  readonly [THREAD_ROUTE.folder]: Rows;
  readonly [THREAD_ROUTE.checkout]: Rows;
  readonly withProviderMark: (thread: ThreadNavigationItem) => ThreadNavigationItem;
  /** Every Project the window lists; a Code one carries the repository the host observed. */
  readonly projects: ReadonlyArray<{
    readonly id: unknown;
    readonly name: string;
    readonly type?: string;
    readonly lifecycle?: string;
    readonly connectedRepository?: ConnectedGitHubRepository | undefined;
  }>;
  readonly onOpen: (thread: CommandThread) => void;
  /** The checkout threads this window lists from the person's other computers, each opened there. */
  readonly elsewhere?: ReadonlyArray<FederatedReadItem<PairedComputerThreadPayload>> | undefined;
  readonly onOpenElsewhere?: ((hostId: string, threadId: string) => void) | undefined;
  /**
   * Opens Octant's pane on a pull request a text names, in a Project this window
   * holds. Absent while the window has no such pane to show it in.
   */
  readonly onOpenPullRequest?: ((identity: ThreadBoardPullRequestIdentity) => void) | undefined;
  /** Where any other link named in text opens: the desktop's browser, else the window's. */
  readonly externalHost?: ExternalUrlHost | undefined;
}

export const ThreadReferencesContext = createContext<ThreadReferenceLists | undefined>(undefined);

/** Holds the lists steady between changes: the shell makes a new open handler on every render. */
export function useThreadReferenceLists(input: ThreadReferenceLists): ThreadReferenceLists {
  const open = useRef(input.onOpen);
  open.current = input.onOpen;
  const openPullRequest = useRef(input.onOpenPullRequest);
  openPullRequest.current = input.onOpenPullRequest;
  return useMemo(
    () => ({
      ...input,
      onOpen: (thread) => open.current(thread),
      onOpenPullRequest:
        input.onOpenPullRequest && ((identity) => openPullRequest.current?.(identity)),
    }),
    [
      input[THREAD_ROUTE.text],
      input[THREAD_ROUTE.folder],
      input[THREAD_ROUTE.checkout],
      input.withProviderMark,
      input.projects,
      input.elsewhere,
      input.onOpenElsewhere,
      !input.onOpenPullRequest,
    ],
  );
}
