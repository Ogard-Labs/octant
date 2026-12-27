import type { OctantMode } from "@octant/contracts";
import {
  decodeThreadFolderCommand,
  decodeThreadFolderState,
  type ThreadFolder,
  type ThreadFolderCommand,
  type ThreadFolderState,
} from "@octant/contracts/thread-folders";
import {
  assignThread,
  assignThreads,
  createThreadFolder,
  deleteFolder,
  removeThread,
  togglePinFolder,
  updateThreadFolder,
} from "@octant/domain/thread-folder-policy";
import type { SampleClock } from "./sampleClock";

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const MODES: ReadonlyArray<OctantMode> = ["chat", "work", "code"];

/**
 * The sample computer's thread folders, changed through the same policy a
 * computer applies. One folder has a Work and a Code thread in it, so the
 * sample shows a folder that spans both.
 */
export function createMockThreadFolders(input: {
  readonly clock: SampleClock;
  readonly on: () => boolean;
  readonly filed: { readonly work: string; readonly code: string };
}) {
  const { clock } = input;
  let made = 0;
  const nextId = () => `9f000000-0000-4000-8000-${String(++made).padStart(12, "0")}`;
  const sample = (mode: OctantMode, threadId: string | undefined): ThreadFolderState => {
    const folderId = nextId();
    return decodeThreadFolderState({
      mode,
      folders:
        threadId === undefined
          ? []
          : [
              {
                id: folderId,
                mode,
                name: "Launch week",
                icon: { kind: "icon", name: "rocket" },
                colour: "purple",
                pinned: false,
                order: 0,
                createdAt: clock.earlier,
                updatedAt: clock.earlier,
              },
            ],
      memberships:
        threadId === undefined
          ? []
          : [{ threadId, folderId, assignedBy: "manual", assignedAt: clock.earlier }],
      version: 1,
    });
  };
  const lists = new Map<OctantMode, ThreadFolderState>([
    ["chat", sample("chat", undefined)],
    ["work", sample("work", input.filed.work)],
    ["code", sample("code", input.filed.code)],
  ]);

  const refuse = (status: number, category: string, message: string) =>
    json({ category, message }, status);

  const apply = (state: ThreadFolderState, command: ThreadFolderCommand) => {
    const at = { now: clock.stamp() as ThreadFolder["updatedAt"] };
    switch (command.kind) {
      case "create-folder": {
        const { name, icon, colour, pinned } = command;
        return createThreadFolder(state, {
          id: nextId() as ThreadFolder["id"],
          name,
          ...(icon === undefined ? {} : { icon }),
          ...(colour === undefined ? {} : { colour }),
          ...(pinned === undefined ? {} : { pinned }),
          ...at,
        });
      }
      case "update-folder": {
        const { folderId, name, icon, colour } = command;
        return updateThreadFolder(state, {
          folderId,
          ...(name === undefined ? {} : { name }),
          ...(icon === undefined ? {} : { icon }),
          ...(colour === undefined ? {} : { colour }),
          ...at,
        });
      }
      case "set-folder-pinned":
        return togglePinFolder(state, {
          folderId: command.folderId,
          pinned: command.pinned,
          ...at,
        });
      case "delete-folder":
        return deleteFolder(state, command.folderId);
      case "assign-thread":
        return assignThread(state, { ...command, assignedBy: "manual", ...at });
      case "assign-threads":
        return assignThreads(state, { ...command, assignedBy: "manual", ...at });
      case "unassign-thread":
        return { ok: true as const, state: removeThread(state, command.threadId) };
      default:
        return undefined;
    }
  };

  return (request: {
    readonly method: string;
    readonly path: string;
    readonly body?: unknown;
  }): Response | undefined => {
    const [path, query] = request.path.split("?");
    if (path !== "/api/thread-folders" && path !== "/api/thread-folders/commands") return undefined;
    if (!input.on()) return refuse(403, "disabled", "Thread folders are turned off.");
    if (path === "/api/thread-folders") {
      const asked = new URLSearchParams(query).get("mode");
      const mode = MODES.find((known) => known === asked);
      const list = mode === undefined ? undefined : lists.get(mode);
      return list === undefined
        ? refuse(400, "invalid", "Mode must be chat, work, or code.")
        : json(list);
    }
    const command = decodeThreadFolderCommand(JSON.parse(String(request.body ?? "{}")));
    const state = lists.get(command.mode);
    const result = state === undefined ? undefined : apply(state, command);
    if (state === undefined || result === undefined) {
      return refuse(400, "invalid", "The demo cannot do this.");
    }
    if (!result.ok) return refuse(404, "not-found", "That folder is no longer there.");
    const saved = decodeThreadFolderState({ ...result.state, version: state.version + 1 });
    lists.set(command.mode, saved);
    return json(saved);
  };
}
