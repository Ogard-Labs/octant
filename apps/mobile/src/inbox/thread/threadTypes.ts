import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import type { SideChatDraftReturnReference } from "@octant/contracts";
import type { KeptPairing } from "../keptThreads";
import type { RecentThreadViews } from "./recentThreadViews";
import type { SelectedThreadGuard } from "./selectedThreadGuard";

/** The part of the selected row the thread hooks key their work on. */
export interface ThreadTarget {
  readonly identity: string;
  readonly hostId: string;
  readonly threadId: string;
  readonly mode: MobileInboxRow["mode"];
}

export interface ThreadUi {
  readonly onReadRefused?: (message: string) => void;
  /** A send or another change to the thread is in flight. */
  readonly setBusy: (busy: boolean) => void;
  /** The thread is being read; nothing the person did is in flight. */
  readonly setLoading?: (loading: boolean) => void;
  /** A picked file is on its way to the computer. */
  readonly setUploading?: (uploading: boolean) => void;
  readonly setError: (message: string | undefined) => void;
  /** Why the last read failed; undefined once one lands. */
  readonly setLoadError?: (message: string | undefined) => void;
}

export interface MutationGate {
  readonly allowProductMutations: boolean;
  readonly message: string;
}

export interface ThreadHookInput {
  readonly recent?:
    | {
        readonly pairing: KeptPairing;
        readonly views: RecentThreadViews;
        readonly unreachable?: boolean;
      }
    | undefined;
  readonly transport: MobileRemoteTransport | undefined;
  /** Undefined when nothing is selected or the selected thread is another mode. */
  readonly target: ThreadTarget | undefined;
  readonly guard: SelectedThreadGuard;
  readonly ui: ThreadUi;
  readonly gate: MutationGate;
  /** The computer cannot be reached, so files picked now wait on the phone. */
  readonly filesWait?: boolean;
  readonly prompt: string;
  /** Relative `@file` paths picked in the composer for Work/Code turns. */
  readonly fileMentionPaths?: ReadonlyArray<string>;
  /** The Side Chat replies in the draft, sent with its words. */
  readonly sideChatReturns?: ReadonlyArray<SideChatDraftReturnReference>;
  /** The draft the prompt belongs to, which says whose typing a send may claim. */
  readonly typedScope: string;
  readonly setPrompt: (prompt: string) => void;
  /**
   * False while another screen covers this one. Several screens may show the
   * same thread, one on each tab, and the computer keeps two streams for a
   * device on it, so only the one in front follows a running turn.
   */
  readonly shown?: boolean;
}

/** What a re-read of a folder or checkout thread found, for the live loop's pace. */
export type { LiveRefreshOutcome } from "../threadRefreshPolicy";

export interface RefreshOptions {
  readonly quiet?: boolean;
  /** Re-read only the active transcript without re-downloading full thread inventory. */
  readonly transcriptOnly?: boolean;
  /** Re-read the last few turns alone, for what may have changed at the thread's end. */
  readonly newestOnly?: boolean;
}
