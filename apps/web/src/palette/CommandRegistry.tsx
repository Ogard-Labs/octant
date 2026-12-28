import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
import { createContext, useContext, useMemo, useRef, type ReactNode } from "react";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ChildPendingRequest } from "../pendingRequests/pendingRequests";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import type { CommandThread } from "./buildOctantCommands";
import type { OctantCommand } from "./commandModel";
import type {
  ApprovalDecision,
  ApprovalPendingRequest,
  DecisionPendingRequest,
  NeedsYouSources,
} from "./needsYouCommands";

const NO_COMMANDS: ReadonlyArray<OctantCommand> = [];

const OctantCommandContext = createContext<ReadonlyArray<OctantCommand>>(NO_COMMANDS);

function sameOptionalStrings(
  left: ReadonlyArray<string> | undefined,
  right: ReadonlyArray<string> | undefined,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function sameCommandMetadata(left: OctantCommand, right: OctantCommand): boolean {
  if (
    left.id !== right.id ||
    left.title !== right.title ||
    left.group !== right.group ||
    left.detail !== right.detail ||
    left.action.kind !== right.action.kind
  ) {
    return false;
  }
  if (
    left.action.kind === "address" &&
    right.action.kind === "address" &&
    left.action.reference !== right.action.reference
  ) {
    return false;
  }
  return (
    sameOptionalStrings(left.formerTitles, right.formerTitles) &&
    sameOptionalStrings(left.keywords, right.keywords)
  );
}

function sameCommandList(
  left: ReadonlyArray<OctantCommand>,
  right: ReadonlyArray<OctantCommand>,
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined || b === undefined || !sameCommandMetadata(a, b)) return false;
  }
  return true;
}

/** A thread as its sidebar row holds it, with the mode that owns it. */
export type PaletteThread = ThreadNavigationItem & { readonly mode: ThreadRoute };

/**
 * The window's threads as the palette lists them. They are read when it
 * opens and are not in the published commands: a thread's state and age change
 * with every turn, and each change would redraw every composer that offers
 * commands.
 */
export interface PaletteThreads {
  readonly read: () => ReadonlyArray<PaletteThread>;
  /** The thread on screen, which an empty search does not offer as a recent one. */
  readonly frontThreadId?: string | undefined;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onOpenThread: (thread: CommandThread) => void;
}

const PaletteThreadsContext = createContext<{ readonly current: PaletteThreads | undefined }>({
  current: undefined,
});

/**
 * Publishes the host-derived command list to every surface that offers
 * commands. Keeps the published array reference stable while command metadata
 * is unchanged and dispatches `run` actions through the latest closure ref so
 * shell re-renders do not cascade into every mounted composer.
 */
export function OctantCommandProvider(props: {
  readonly commands: ReadonlyArray<OctantCommand>;
  /** Left out where the window lists no threads; the palette then shows the commands alone. */
  readonly threads?: PaletteThreads | undefined;
  readonly children: ReactNode;
}) {
  const threads = useRef(props.threads);
  threads.current = props.threads;
  const latestCommandsRef = useRef(props.commands);
  latestCommandsRef.current = props.commands;
  const stableRef = useRef<ReadonlyArray<OctantCommand>>(NO_COMMANDS);
  if (!sameCommandList(stableRef.current, props.commands)) {
    stableRef.current =
      props.commands.length === 0
        ? NO_COMMANDS
        : props.commands.map((command, index) =>
            command.action.kind === "run"
              ? {
                  ...command,
                  action: {
                    kind: "run",
                    run: () => {
                      const latest = latestCommandsRef.current[index];
                      if (latest?.action.kind === "run") latest.action.run();
                    },
                    ...(command.action.search === undefined
                      ? {}
                      : {
                          search: (query: string) => {
                            const latest = latestCommandsRef.current[index];
                            if (latest?.action.kind === "run") latest.action.search?.(query);
                          },
                        }),
                  },
                }
              : command,
          );
  }
  return (
    <OctantCommandContext.Provider value={stableRef.current}>
      <PaletteThreadsContext.Provider value={threads}>
        {props.children}
      </PaletteThreadsContext.Provider>
    </OctantCommandContext.Provider>
  );
}

/** The window's threads, for the palette to read as it opens. */
export function usePaletteThreads(): PaletteThreads | undefined {
  return useContext(PaletteThreadsContext).current;
}

/**
 * The commands this host offers right now. Without a provider — an isolated
 * component test, or a surface mounted outside the shell — the answer is an
 * empty list, and the consuming surface offers no command affordance at all
 * rather than an entry that would do nothing.
 */
export function useOctantCommands(): ReadonlyArray<OctantCommand> {
  return useContext(OctantCommandContext);
}

/**
 * What the palette needs to open on the agents waiting for the person: the
 * last read of the host's pending requests, a way to read it again, and the
 * callbacks a row runs. It is offered only to the palette — the `/` composer
 * affordance has no use for rows that open a thread or answer a request — and
 * only by a host that can read the list at all, so without a provider the
 * palette has no Needs you group.
 */
export interface NeedsYouSource {
  readonly requests: ReadonlyArray<ThreadPendingRequest>;
  /** Read the list again. The palette calls it each time it opens; nothing polls. */
  readonly refresh: () => void;
  readonly onOpenThread: (thread: CommandThread) => void;
  readonly onAnswerApproval: (request: ApprovalPendingRequest, decision: ApprovalDecision) => void;
  readonly onAnswerDecision: (request: DecisionPendingRequest, option: string) => void;
  readonly onOpenSubagentRequest: (request: ChildPendingRequest) => void;
  readonly workflowQuestions?: NeedsYouSources["workflowQuestions"];
  readonly workflowRuns?: NeedsYouSources["workflowRuns"];
  readonly onNotice?: NeedsYouSources["onNotice"];
}

type NeedsYouContextValue = NeedsYouSource & Pick<NeedsYouSources, "projectNames">;
const NeedsYouContext = createContext<NeedsYouContextValue | undefined>(undefined);

export function NeedsYouProvider(props: {
  readonly source: NeedsYouSource | undefined;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly children: ReactNode;
}) {
  const { source, projectNames } = props;
  const value = useMemo(
    () => (source === undefined ? undefined : { ...source, projectNames }),
    [source, projectNames],
  );
  return <NeedsYouContext.Provider value={value}>{props.children}</NeedsYouContext.Provider>;
}

export function useNeedsYou(): NeedsYouContextValue | undefined {
  return useContext(NeedsYouContext);
}
