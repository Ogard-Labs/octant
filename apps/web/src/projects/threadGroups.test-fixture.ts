import { decodeUtcTimestamp } from "@octant/contracts/events";
import {
  decodeThreadFolderCommand,
  decodeThreadFolderId,
  type ThreadFolderCommand,
  type ThreadFolderProposal,
  type ThreadFolderState,
} from "@octant/contracts/thread-folders";
import { threadFolderList, type ThreadFolderList } from "@octant/domain/thread-folder-catalog";
import {
  assignThreads,
  createThreadFolder,
  defaultThreadFolderState,
  deleteFolder,
  removeThread,
  reorderFolders,
  saveFolderRule,
  togglePinFolder,
  updateThreadFolder,
} from "@octant/domain/thread-folder-policy";
import { ThreadGroupStore, type ThreadGroupsController } from "./threadGroupStore";

const MADE_AT = Date.parse("2026-12-12T12:00:00.000Z");
const uuid = (nth: number) => `11111111-1111-4111-8111-${String(nth).padStart(12, "0")}`;

type Answer = { readonly ok: true; readonly state: ThreadFolderState } | { readonly ok: false };

/** The computer's side of the groups: both lists, kept by the host's own rules. */
export class ThreadGroupsHost {
  readonly lists: Record<ThreadFolderList, ThreadFolderState> = {
    work: defaultThreadFolderState("work"),
    code: defaultThreadFolderState("code"),
  };
  readonly commands: Array<ThreadFolderCommand> = [];
  proposals: ReadonlyArray<ThreadFolderProposal> = [];
  /** Answers a request in the computer's place, for one that refuses or is slow. */
  answer: ((path: string, body: unknown) => Response | Promise<Response> | undefined) | undefined;
  #made = 0;

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/api/thread-folders", "");
    const body: unknown = init?.body === undefined ? undefined : JSON.parse(String(init.body));
    const own = this.answer?.(path, body);
    if (own !== undefined) return own;
    if (path === "") {
      return Response.json(this.lists[url.searchParams.get("mode") === "code" ? "code" : "work"]);
    }
    if (path === "/proposals") return Response.json({ proposals: this.proposals });
    if (path !== "/commands") return Response.json({}, { status: 404 });
    const command = decodeThreadFolderCommand(body);
    this.commands.push(command);
    return Response.json(this.run(command));
  };

  run(command: ThreadFolderCommand): ThreadFolderState {
    const list = threadFolderList(command.mode);
    const held = this.lists[list];
    const result = this.#change(held, command);
    if (!result.ok) throw new Error(`Refused ${command.kind}.`);
    this.lists[list] = {
      ...result.state,
      version: (held.version + 1) as ThreadFolderState["version"],
    };
    return this.lists[list];
  }

  #change(state: ThreadFolderState, command: ThreadFolderCommand): Answer {
    this.#made += 1;
    const now = decodeUtcTimestamp(new Date(MADE_AT + this.#made * 1000).toISOString());
    switch (command.kind) {
      case "create-folder":
        return createThreadFolder(state, {
          name: command.name,
          ...(command.icon === undefined ? {} : { icon: command.icon }),
          ...(command.colour === undefined ? {} : { colour: command.colour }),
          ...(command.pinned === undefined ? {} : { pinned: command.pinned }),
          id: decodeThreadFolderId(uuid(this.#made)),
          now,
        });
      case "update-folder":
        return updateThreadFolder(state, {
          folderId: command.folderId,
          ...(command.name === undefined ? {} : { name: command.name }),
          ...(command.icon === undefined ? {} : { icon: command.icon }),
          ...(command.colour === undefined ? {} : { colour: command.colour }),
          now,
        });
      case "delete-folder":
        return deleteFolder(state, command.folderId);
      case "set-folder-pinned":
        return togglePinFolder(state, { ...command, now });
      case "reorder-folders":
        return { ok: true, state: reorderFolders(state, { ...command, now }) };
      case "assign-threads":
        return assignThreads(state, { ...command, assignedBy: "manual", now });
      case "unassign-thread":
        return { ok: true, state: removeThread(state, command.threadId) };
      case "save-folder-rule":
        return saveFolderRule(state, { ...command, now });
      case "move-folder":
      case "assign-thread":
        throw new Error(`The sidebar does not send ${command.kind}.`);
    }
  }
}

/** The groups of a computer, read and ready for a list to draw. */
export async function openThreadGroups(host = new ThreadGroupsHost()): Promise<{
  readonly host: ThreadGroupsHost;
  readonly store: ThreadGroupStore;
  readonly groups: () => ThreadGroupsController;
  /** A new group with this name, as New group and its name field make one. */
  readonly makeGroup: (name: string) => Promise<void>;
}> {
  const store = new ThreadGroupStore({
    baseUrl: "http://localhost:1234",
    fetch: host.fetch,
    windowCapability: "test-window",
  });
  await store.refresh();
  const groups = () => {
    const shown = store.controller();
    if (shown === undefined) throw new Error("The groups have not been read.");
    return shown;
  };
  const makeGroup = async (name: string) => {
    await groups().groupThreads([]);
    await groups().updateGroup(groups().unnamedGroupId ?? "", { name });
    groups().doneNaming();
  };
  return { host, store, groups, makeGroup };
}
