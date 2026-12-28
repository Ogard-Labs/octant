import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  createThreadFolderClient,
  type ThreadFolderClient,
  type ThreadFolderClientOptions,
} from "@octant/client-runtime/thread-folder-client";
import { takeThreadFolderFilingStep } from "@octant/client-runtime/thread-folder-filing";
import {
  DEFAULT_THREAD_FOLDER_COLOUR,
  DEFAULT_THREAD_FOLDER_ICON,
  type ThreadFolder,
  type ThreadFolderColour,
  type ThreadFolderCommand,
  type ThreadFolderIcon,
  type ThreadFolderMoveDirection,
  type ThreadFolderProposal,
  type ThreadFolderProposalGroup,
  type ThreadFolderRule,
  type ThreadFolderState,
  type ThreadFolderUndoToken,
} from "@octant/contracts/thread-folders";
import {
  joinThreadFolders,
  THREAD_FOLDER_LISTS,
  threadFolderFilingSteps,
  unusedThreadFolderName,
  type JoinedThreadFolder,
  type ThreadFolderChoice,
  type ThreadFolderList,
  type ThreadFolderPart,
} from "@octant/domain/thread-folder-catalog";

/*
 * The sidebar's groups. The host keeps them as thread folders, one list for
 * Chat and Work and one for Code, and the person sees one set: this reads both
 * lists, joins them by name, and tells each list its share of what the person
 * does. Loaded once the setting is on, so the window's first load does not
 * carry it.
 */

/** A thread as a group holds it: its id and which kind of thread it is. */
export interface GroupThread {
  readonly mode: ThreadRoute;
  readonly threadId: string;
}

export interface ThreadGroup extends JoinedThreadFolder {
  /** Stays the same while the group is renamed, moved or recoloured. */
  readonly id: string;
  readonly rule?: ThreadFolderRule;
}

export interface ThreadGroupLook {
  readonly name: string;
  readonly icon: ThreadFolderIcon;
  readonly colour: ThreadFolderColour;
}

export interface ThreadGroupRulePreview {
  readonly matching: ReadonlyArray<GroupThread>;
  readonly alreadyHere: number;
  readonly skippedPinned: number;
  readonly skippedManual: number;
}

export interface RelatedGroupThread extends GroupThread {
  readonly reason: string;
}

export interface ThreadGroupCommands {
  readonly updateGroup: (groupId: string, change: Partial<ThreadGroupLook>) => Promise<void>;
  readonly deleteGroup: (groupId: string) => Promise<void>;
  readonly pinGroup: (groupId: string, pinned: boolean) => Promise<void>;
  readonly moveGroup: (groupId: string, direction: ThreadFolderMoveDirection) => Promise<void>;
  readonly reorderGroups: (orderedGroupIds: ReadonlyArray<string>) => Promise<void>;
  readonly fileThreads: (threads: ReadonlyArray<GroupThread>, groupId: string) => Promise<void>;
  readonly unfileThreads: (threads: ReadonlyArray<GroupThread>) => Promise<void>;
  /** A new group of these threads, or of none, which then waits for the person to name it. */
  readonly groupThreads: (threads: ReadonlyArray<GroupThread>) => Promise<void>;
  readonly doneNaming: () => void;
  readonly saveRule: (
    groupId: string,
    rule: ThreadFolderRule | null,
    applyToExisting: boolean,
  ) => Promise<void>;
  readonly previewRule: (
    groupId: string,
    rule: ThreadFolderRule,
  ) => Promise<ThreadGroupRulePreview | undefined>;
  readonly suggestRelated: (groupId: string) => Promise<ReadonlyArray<RelatedGroupThread>>;
  readonly approveProposal: (
    proposal: ThreadFolderProposal,
    groups: ReadonlyArray<ThreadFolderProposalGroup>,
  ) => Promise<void>;
  readonly dismissProposal: (proposal: ThreadFolderProposal) => Promise<void>;
  readonly undoLastProposal: () => Promise<void>;
  readonly dismissNotice: () => void;
}

export interface ThreadGroupsController extends ThreadGroupCommands {
  /** Pinned groups first, then in the person's order. */
  readonly groups: ReadonlyArray<ThreadGroup>;
  readonly groupOf: (thread: GroupThread) => ThreadGroup | undefined;
  readonly proposals: ReadonlyArray<ThreadFolderProposal>;
  /** The group just made by dropping one thread on another. */
  readonly unnamedGroupId?: string;
  readonly undoNotice?: { readonly summary: string };
  /** Why the last change was not made, in the host's words. */
  readonly failure?: string;
}

const HERE = "local";

/** A row's own share of the groups: the thread, and the groups it can be in. */
export interface ThreadRowGrouping {
  readonly thread: GroupThread;
  readonly groups: ThreadGroupsController;
}

interface Undo {
  readonly mode: ThreadRoute;
  readonly undoToken: ThreadFolderUndoToken;
  readonly summary: string;
}

export class ThreadGroupStore {
  readonly #client: ThreadFolderClient;
  readonly #lists = new Map<ThreadFolderList, ThreadFolderState>();
  readonly #listeners = new Set<() => void>();
  readonly #closed = new AbortController();
  readonly #commands: ThreadGroupCommands;
  #proposals: ReadonlyArray<ThreadFolderProposal> = [];
  #last: Promise<void> = Promise.resolve();
  #undo: Undo | undefined;
  #failure: string | undefined;
  #unnamedGroupId: string | undefined;
  #shown: ThreadGroupsController | undefined;

  constructor(options: ThreadFolderClientOptions) {
    this.#client = createThreadFolderClient(options);
    this.#commands = {
      updateGroup: (groupId, change) =>
        this.#try(async () => {
          const others = this.#groups().filter(({ id }) => id !== groupId);
          // One name is one group, so a name in use gets the next number.
          const named =
            change.name === undefined
              ? {}
              : { name: unusedThreadFolderName(change.name.trim(), others) };
          await this.#eachPart(this.#group(groupId), ({ mode, folder }) => ({
            kind: "update-folder",
            mode,
            folderId: folder.id,
            ...change,
            ...named,
          }));
        }),
      deleteGroup: (groupId) =>
        this.#try(() =>
          this.#eachPart(this.#group(groupId), ({ mode, folder }) => ({
            kind: "delete-folder",
            mode,
            folderId: folder.id,
          })),
        ),
      pinGroup: (groupId, pinned) =>
        this.#try(() =>
          this.#eachPart(this.#group(groupId), ({ mode, folder }) => ({
            kind: "set-folder-pinned",
            mode,
            folderId: folder.id,
            pinned,
          })),
        ),
      moveGroup: (groupId, direction) =>
        this.#try(async () => {
          const groups = [...this.#groups()];
          const from = groups.findIndex(({ id }) => id === groupId);
          const to = from + (direction === "up" ? -1 : 1);
          const [moved, neighbour] = [groups[from], groups[to]];
          if (moved === undefined || neighbour?.pinned !== moved.pinned) return;
          groups[from] = neighbour;
          groups[to] = moved;
          await this.#reorder(groups.map(({ id }) => id));
        }),
      reorderGroups: (orderedGroupIds) => this.#try(() => this.#reorder(orderedGroupIds)),
      fileThreads: (threads, groupId) =>
        this.#try(async () => {
          const folder = this.#group(groupId);
          if (folder !== undefined) await this.#file(threads, { kind: "folder", folder });
        }),
      unfileThreads: (threads) => this.#try(() => this.#file(threads, { kind: "none" })),
      groupThreads: (threads) =>
        this.#try(async () => {
          const folder = await this.#make({
            name: "New group",
            icon: DEFAULT_THREAD_FOLDER_ICON,
            colour: DEFAULT_THREAD_FOLDER_COLOUR,
          });
          if (folder === undefined) return;
          await this.#file(threads, { kind: "folder", folder });
          this.#unnamedGroupId = folder.id;
          this.#show();
        }),
      doneNaming: () => {
        if (this.#unnamedGroupId === undefined) return;
        this.#unnamedGroupId = undefined;
        this.#show();
      },
      saveRule: (groupId, rule, applyToExisting) =>
        this.#try(async () => {
          const group = this.#group(groupId);
          if (group === undefined) return;
          // A rule collects threads of every kind, so each list needs its share.
          await this.#completeParts([group]);
          await this.#eachPart(this.#sameKey(group), ({ mode, folder }) => ({
            kind: "save-folder-rule",
            mode,
            folderId: folder.id,
            rule,
            applyToExisting,
          }));
        }),
      previewRule: async (groupId, rule) => {
        const parts = this.#group(groupId)?.parts;
        if (parts === undefined) return undefined;
        const answers = await Promise.all(
          THREAD_FOLDER_LISTS.map(async (mode) => {
            const folderId = parts.find((part) => part.mode === mode)?.folder.id;
            const answer = await this.#client.previewRule({
              mode,
              ...(folderId === undefined ? {} : { folderId }),
              rule,
            });
            return { mode, answer };
          }),
        );
        const sum = (count: (answer: (typeof answers)[number]["answer"]) => number) =>
          answers.reduce((total, { answer }) => total + count(answer), 0);
        return {
          matching: answers.flatMap(({ mode, answer }) =>
            answer.newlyMatchedThreadIds.map((threadId) => ({ mode, threadId })),
          ),
          alreadyHere: sum((answer) => answer.alreadyInFolderThreadIds.length),
          skippedPinned: sum((answer) => answer.skippedPinnedThreadIds.length),
          skippedManual: sum((answer) => answer.skippedManualThreadIds.length),
        };
      },
      suggestRelated: async (groupId) => {
        const answers = await Promise.all(
          (this.#group(groupId)?.parts ?? []).map(async ({ mode, folder }) => {
            const { suggestions } = await this.#client.suggestRelated({
              mode,
              folderId: folder.id,
            });
            return suggestions.map((suggestion) => ({ ...suggestion, mode }));
          }),
        );
        return answers.flat();
      },
      approveProposal: (proposal, groups) =>
        this.#try(async () => {
          const { proposalId } = proposal;
          const result = await this.#client.decideProposal({ kind: "approve", proposalId, groups });
          this.#drop(proposal);
          if (result.status === "approved") {
            this.#take(result.state);
            const { undoToken, summary } = result;
            this.#undo = { mode: result.state.mode, undoToken, summary };
          }
          this.#show();
        }),
      dismissProposal: (proposal) =>
        this.#try(async () => {
          const { proposalId } = proposal;
          await this.#client.decideProposal({ kind: "dismiss", proposalId });
          this.#drop(proposal);
          this.#show();
        }),
      undoLastProposal: () =>
        this.#try(async () => {
          const undo = this.#undo;
          if (undo === undefined) return;
          const { mode, undoToken } = undo;
          const { state } = await this.#client.undo({ mode, undoToken });
          this.#take(state);
          this.#undo = undefined;
          this.#show();
        }),
      dismissNotice: () => {
        this.#undo = undefined;
        this.#failure = undefined;
        this.#show();
      },
    };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** Nothing until both lists have been read. */
  readonly controller = (): ThreadGroupsController | undefined => this.#shown;

  /** A list or the proposals that cannot be read now stay as they were. */
  async refresh(): Promise<void> {
    const { signal } = this.#closed;
    const [proposals, ...lists] = await Promise.all([
      this.#client.listProposals(undefined, signal).catch(() => undefined),
      ...THREAD_FOLDER_LISTS.map((mode) =>
        this.#client.readState(mode, signal).catch(() => undefined),
      ),
    ]);
    for (const list of lists) if (list !== undefined) this.#take(list);
    if (proposals !== undefined) this.#proposals = proposals.proposals;
    this.#show();
  }

  /** The window has moved on: nothing more is shown, and a change under way tells nobody. */
  close(): void {
    this.#closed.abort();
    this.#listeners.clear();
  }

  /** An answer can arrive after a later one, so the newer list stays. */
  #take(list: ThreadFolderState): void {
    const mode = list.mode === THREAD_ROUTE.checkout ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder;
    const held = this.#lists.get(mode);
    if (held === undefined || held.version < list.version) this.#lists.set(mode, list);
  }

  #drop(decided: ThreadFolderProposal): void {
    this.#proposals = this.#proposals.filter((held) => held.proposalId !== decided.proposalId);
  }

  #show(): void {
    if (this.#closed.signal.aborted || this.#lists.size < THREAD_FOLDER_LISTS.length) return;
    const joined = joinThreadFolders([
      {
        hostId: HERE,
        lists: THREAD_FOLDER_LISTS.flatMap((mode) => this.#lists.get(mode) ?? []),
      },
    ]);
    const byKey = new Map(joined.folders.map((folder) => [folder.key, asGroup(folder)]));
    this.#shown = {
      ...this.#commands,
      groups: [...byKey.values()],
      groupOf: (thread) => byKey.get(joined.folderOf({ hostId: HERE, ...thread })?.key ?? ""),
      proposals: this.#proposals,
      ...(this.#unnamedGroupId === undefined ? {} : { unnamedGroupId: this.#unnamedGroupId }),
      ...(this.#undo === undefined ? {} : { undoNotice: { summary: this.#undo.summary } }),
      ...(this.#failure === undefined ? {} : { failure: this.#failure }),
    };
    for (const listener of this.#listeners) listener();
  }

  #groups(): ReadonlyArray<ThreadGroup> {
    return this.#shown?.groups ?? [];
  }

  #group(groupId: string): ThreadGroup | undefined {
    return this.#groups().find(({ id }) => id === groupId);
  }

  /** One change after another, so each is made to the groups the one before it left. */
  #try(change: () => Promise<void>): Promise<void> {
    const made = this.#last.then(async () => {
      if (this.#closed.signal.aborted) return;
      this.#failure = undefined;
      try {
        await change();
      } catch (error) {
        this.#failure = error instanceof Error ? error.message : "The group could not be changed.";
        this.#show();
      }
    });
    this.#last = made;
    return made;
  }

  readonly #send = async (command: ThreadFolderCommand): Promise<ThreadFolderState> => {
    // The person has left this computer's sidebar; the rest of the change is not sent.
    this.#closed.signal.throwIfAborted();
    const list = await this.#client.execute(command);
    this.#take(list);
    this.#show();
    return list;
  };

  async #eachPart(
    group: ThreadGroup | undefined,
    command: (part: ThreadFolderPart) => ThreadFolderCommand,
  ): Promise<void> {
    for (const part of group?.parts ?? []) await this.#send(command(part));
  }

  /** The group as it is now, after a list was given its share and with it another id. */
  #sameKey(group: ThreadGroup): ThreadGroup | undefined {
    return this.#groups().find(({ key }) => key === group.key);
  }

  /** Both lists get the group, so the two keep one order. */
  async #make(look: ThreadGroupLook): Promise<ThreadGroup | undefined> {
    const name = unusedThreadFolderName(look.name.trim(), this.#groups());
    for (const mode of THREAD_FOLDER_LISTS) {
      await this.#send({ ...look, kind: "create-folder", mode, name });
    }
    return this.#groups().find((group) => group.name === name);
  }

  /** Gives each list its share of the groups only the other one has. */
  async #completeParts(groups: ReadonlyArray<ThreadGroup>): Promise<void> {
    for (const { name, icon, colour, pinned, parts } of groups) {
      for (const mode of THREAD_FOLDER_LISTS) {
        if (parts.some((part) => part.mode === mode)) continue;
        await this.#send({ kind: "create-folder", mode, name, icon, colour, pinned });
      }
    }
  }

  async #reorder(orderedGroupIds: ReadonlyArray<string>): Promise<void> {
    const wanted = orderedGroupIds.flatMap((id) => this.#group(id) ?? []);
    await this.#completeParts(wanted);
    const ordered = wanted.flatMap((group) => this.#sameKey(group) ?? []);
    for (const mode of THREAD_FOLDER_LISTS) {
      const orderedFolderIds = ordered.flatMap(({ parts }): ReadonlyArray<ThreadFolder["id"]> =>
        parts.flatMap((part) => (part.mode === mode ? [part.folder.id] : [])),
      );
      await this.#send({ kind: "reorder-folders", mode, orderedFolderIds });
    }
  }

  async #file(threads: ReadonlyArray<GroupThread>, choice: ThreadFolderChoice): Promise<void> {
    const steps = threadFolderFilingSteps(
      threads.map(({ mode, threadId }) => ({ hostId: HERE, mode, threadId })),
      choice,
      { folders: this.#groups(), folderOf: (place) => this.#shown?.groupOf(place) },
    );
    for (const step of steps) await takeThreadFolderFilingStep(step, this.#send);
  }
}

function asGroup(folder: JoinedThreadFolder): ThreadGroup {
  const rule = folder.parts.find((part) => part.folder.rule !== undefined)?.folder.rule;
  return {
    ...folder,
    id: String(folder.parts[0]?.folder.id ?? folder.key),
    ...(rule === undefined ? {} : { rule }),
  };
}
