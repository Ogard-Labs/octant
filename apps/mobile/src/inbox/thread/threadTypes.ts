import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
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
  readonly setBusy: (busy: boolean) => void;
  readonly setError: (message: string | undefined) => void;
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
  readonly prompt: string;
  /** Relative `@file` paths picked in the composer for Work/Code turns. */
  readonly fileMentionPaths?: ReadonlyArray<string>;
  /** The draft the prompt belongs to, which says whose typing a send may claim. */
  readonly typedScope: string;
  readonly setPrompt: (prompt: string) => void;
}

/** What a re-read of a Work or Code thread found, for the live loop's pace. */
export type { LiveRefreshOutcome } from "../threadRefreshPolicy";

export interface RefreshOptions {
  readonly quiet?: boolean;
  /** Re-read only the active transcript without re-downloading full thread inventory. */
  readonly transcriptOnly?: boolean;
}
