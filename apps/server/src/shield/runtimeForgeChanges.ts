import type { ShieldForgeChangeAllowedBy, ShieldForgeHardLine } from "@octant/contracts";
import {
  type ForgeShellChange,
  forgeConnectorToolChanges,
  forgeShellChangeAllowedBy,
  forgeShellChanges,
  forgeShellHardLine,
} from "@octant/domain/forge-shell-change-policy";

export type ThreadProjectForge = (threadId: string) => Promise<"gitlab" | undefined>;

/** Plain git pushes have no forge in their syntax. Only a force-push or
 * deletion needs a forge on its journal record. Explicit CLI changes keep
 * their own forge even when run in a Project on another one. */
export function attributeProjectPush(
  changes: ReadonlyArray<ForgeShellChange>,
  threadId: string,
  projectForge: ThreadProjectForge | undefined,
) {
  if (
    projectForge === undefined ||
    !changes.some(
      (change) =>
        change.kind === "push" &&
        change.forge === undefined &&
        (change.force !== "none" || change.deletes),
    )
  )
    return changes;
  return projectForge(threadId).then(
    (forge) =>
      forge === undefined
        ? changes
        : changes.map((change) =>
            change.kind === "push" && change.forge === undefined ? { ...change, forge } : change,
          ),
    () => changes,
  );
}

/**
 * The pushes and pull-request changes a provider runtime's own shell makes,
 * and the merges its own GitHub connector tools make, as Octant sees them:
 * the runtime reports a command or tool call only as it starts, so
 * nothing here can stop one. Each is journaled under the thread, and at Full
 * access, where no one was asked, one that crosses a hard line, or merges
 * where the person turned the Project's Agents may merge switch off, is
 * flagged with it. Canonical: docs/design/pull-requests.md.
 */
export interface RuntimeForgeChangeObserver {
  readonly observe: (input: {
    readonly threadId: string;
    /** The first line of the command, redacted, as the runtime's tool start named it. */
    readonly command?: string | undefined;
    /** The tool's name as the runtime's tool start named it, which says a connector merge. */
    readonly toolName?: string | undefined;
    /** The runtime's id for the call, whose approval events say who answered its ask. */
    readonly toolCallId?: string | undefined;
    readonly fullAccess: boolean;
  }) => void | Promise<void>;
}

export function createRuntimeForgeChangeObserver(input: {
  readonly projectForge?: ThreadProjectForge;
  readonly branches: (threadId: string) => {
    readonly ownBranch?: string | undefined;
    readonly otherThreadBranches: ReadonlyArray<string>;
    /** Whether the thread's Project lets agents merge; absent reads as off. */
    readonly agentsMayMerge?: boolean | undefined;
    /** Whether it is a checkout thread, whose Project has the Agents may merge switch. */
    readonly checkoutThread?: boolean | undefined;
  };
  readonly record: (input: {
    readonly threadId: string;
    readonly via: "provider-runtime";
    readonly changes: ReadonlyArray<ForgeShellChange>;
    readonly outcome: "seen-after-start";
    readonly hardLine?: ShieldForgeHardLine | undefined;
    readonly allowedBy?: ShieldForgeChangeAllowedBy | undefined;
    readonly toolCallId?: string | undefined;
    readonly command: string;
  }) => unknown;
}): RuntimeForgeChangeObserver {
  return {
    observe: async ({ threadId, command, toolName, toolCallId, fullAccess }) => {
      try {
        const parsed = [
          ...(command === undefined ? [] : forgeShellChanges(command)),
          ...(toolName === undefined ? [] : forgeConnectorToolChanges(toolName)),
        ];
        if (parsed.length === 0) return;
        const attributed = attributeProjectPush(parsed, threadId, input.projectForge);
        const changes = attributed instanceof Promise ? await attributed : attributed;
        // Below Full access the runtime may have asked its own reviewer.
        // This observation is never evidence of the person's consent.
        const branches = fullAccess ? input.branches(threadId) : undefined;
        const hardLine = branches === undefined ? undefined : forgeShellHardLine(changes, branches);
        const allowed = forgeShellChangeAllowedBy({
          changes,
          outcome: "seen-after-start",
          fullAccess,
          hardLine,
          checkoutThread: branches?.checkoutThread,
          toolCallId,
        });
        input.record({
          threadId,
          via: "provider-runtime",
          changes,
          outcome: "seen-after-start",
          ...(hardLine === undefined ? {} : { hardLine }),
          ...allowed,
          // A connector call has no command; its tool's name says what ran.
          command: command ?? toolName ?? "",
        });
      } catch {
        // A record that cannot be kept leaves the turn as it was: the command
        // already started, and the transcript still shows it.
      }
    },
  };
}
