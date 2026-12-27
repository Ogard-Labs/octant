import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import {
  changeMobileThreadFolders,
  readMobileThreadFolders,
  setMobileThreadFoldersOn,
  type MobileThreadFolders,
} from "@octant/client-runtime/mobile-thread-folders-client";
import {
  MAX_THREAD_FOLDER_PROPOSAL_THREADS,
  type ThreadFolderColour,
  type ThreadFolderCommand,
  type ThreadFolderIcon,
  type ThreadFolderState,
} from "@octant/contracts/thread-folders";
import { usePolledResource } from "../runtime/usePolledResource";
import { useMobileSession } from "../session/MobileSessionContext";
import { t, tShared } from "../language/translate";
import {
  filingSteps,
  folderNameKey,
  phoneFolders,
  type FilingStep,
  type FolderChoice,
  type PhoneFolder,
  type PhoneFolders,
} from "./threadFolders";
import { useOwnComputers } from "./useOwnComputers";

/** A change to a folder itself, made wherever a computer keeps a share of it. */
export type FolderChange =
  | {
      readonly kind: "edit";
      readonly name: string;
      readonly icon: ThreadFolderIcon;
      readonly colour: ThreadFolderColour;
    }
  | { readonly kind: "pin"; readonly pinned: boolean }
  | { readonly kind: "delete" };

export interface ThreadFolders {
  /** The person's own computers that answer now, each with its switch. */
  readonly computers: ReadonlyArray<{
    readonly hostId: string;
    readonly label: string;
    readonly on: boolean;
  }>;
  /** Whether any computer has folders on. */
  readonly on: boolean;
  readonly current: PhoneFolders;
  readonly canFile: (row: MobileInboxRow) => boolean;
  /** Each answers with what went wrong, or nothing once every computer took it. */
  readonly file: (
    rows: ReadonlyArray<MobileInboxRow>,
    choice: FolderChoice,
  ) => Promise<string | undefined>;
  readonly change: (folder: PhoneFolder, change: FolderChange) => Promise<string | undefined>;
  readonly turn: (hostId: string, on: boolean) => Promise<string | undefined>;
}

const NO_FOLDERS: ThreadFolders = {
  computers: [],
  on: false,
  current: phoneFolders([]),
  canFile: () => false,
  file: async () => undefined,
  change: async () => undefined,
  turn: async () => undefined,
};

export const ThreadFoldersContext = createContext<ThreadFolders>(NO_FOLDERS);

export function useThreadFolders(): ThreadFolders {
  return useContext(ThreadFoldersContext);
}

type Known = ReadonlyMap<MobileRemoteTransport, MobileThreadFolders>;

function withList(known: Known, transport: MobileRemoteTransport, list: ThreadFolderState): Known {
  const held = known.get(transport);
  const others = held?.status === "on" ? held.lists.filter(({ mode }) => mode !== list.mode) : [];
  return new Map(known).set(transport, { status: "on", lists: [...others, list] });
}

function commandFor(change: FolderChange, part: PhoneFolder["parts"][number]): ThreadFolderCommand {
  const at = { mode: part.mode, folderId: part.folder.id };
  switch (change.kind) {
    case "edit":
      return {
        kind: "update-folder",
        ...at,
        name: change.name,
        icon: change.icon,
        colour: change.colour,
      };
    case "pin":
      return { kind: "set-folder-pinned", ...at, pinned: change.pinned };
    case "delete":
      return { kind: "delete-folder", ...at };
  }
}

/** The person's folders on every computer of theirs, for the screens under it. */
export function usePairedThreadFolders(): ThreadFolders {
  const { hosts } = useMobileSession();
  const own = useOwnComputers();
  // A computer that goes to sleep keeps its folders in the list, as its threads stay in it.
  const held = useOwnComputers({ asleep: true });
  const [known, setKnown] = useState<Known>(new Map());
  const load = useCallback(
    () =>
      Promise.all(
        own.map(async (transport) => ({
          transport,
          answer: await readMobileThreadFolders(transport),
        })),
      ),
    [own],
  );
  const { value, reload } = usePolledResource(load, {
    enabled: own.length > 0,
    intervalMs: 60_000,
  });
  useEffect(() => {
    setKnown((current) => {
      const next = new Map(current);
      for (const { transport, answer } of value ?? []) {
        if (answer.status !== "unavailable") next.set(transport, answer);
      }
      return next;
    });
  }, [value]);
  useEffect(() => {
    setKnown((current) =>
      [...current.keys()].every((transport) => held.includes(transport))
        ? current
        : new Map([...current].filter(([transport]) => held.includes(transport))),
    );
  }, [held, known]);

  const current = useMemo(
    () =>
      phoneFolders(
        held.flatMap((transport) => {
          const answer = known.get(transport);
          return answer?.status === "on" ? [{ hostId: transport.hostId, lists: answer.lists }] : [];
        }),
      ),
    [held, known],
  );
  const anyOn = held.some((transport) => known.get(transport)?.status === "on");
  const computers = useMemo(
    () =>
      own.flatMap((transport) => {
        const answer = known.get(transport);
        if (answer === undefined || (answer.status !== "on" && answer.status !== "off")) return [];
        return [
          {
            hostId: transport.hostId,
            label: hosts.find((host) => host.hostId === transport.hostId)?.label ?? t("Computer"),
            on: answer.status === "on",
          },
        ];
      }),
    [own, known, hosts],
  );

  return useMemo(() => {
    const transportOf = (hostId: string) => own.find((entry) => entry.hostId === hostId);
    const send = async (
      hostId: string,
      command: ThreadFolderCommand,
    ): Promise<ThreadFolderState> => {
      const transport = transportOf(hostId);
      if (transport === undefined) throw new Error(t("This computer is not connected."));
      const answer = await changeMobileThreadFolders(transport, command);
      if (answer.status !== "saved") throw new Error(tShared(answer.message));
      setKnown((held) => withList(held, transport, answer.list));
      return answer.list;
    };
    const take = async (step: FilingStep): Promise<void> => {
      const { hostId, mode, into } = step;
      if (into.kind === "none") {
        for (const threadId of step.threadIds) {
          await send(hostId, { kind: "unassign-thread", mode, threadId });
        }
        return;
      }
      let folderId = into.kind === "folder" ? into.folderId : undefined;
      if (into.kind === "make") {
        const { name, icon, colour } = into;
        const list = await send(hostId, { kind: "create-folder", mode, name, icon, colour });
        // The newest of the name, where another device made one just before.
        folderId = list.folders
          .filter((folder) => folderNameKey(folder.name) === folderNameKey(name))
          .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
          .at(-1)?.id;
      }
      if (folderId === undefined) throw new Error(t("That folder is no longer there."));
      for (let at = 0; at < step.threadIds.length; at += MAX_THREAD_FOLDER_PROPOSAL_THREADS) {
        const threadIds = step.threadIds.slice(at, at + MAX_THREAD_FOLDER_PROPOSAL_THREADS);
        await send(hostId, { kind: "assign-threads", mode, threadIds, folderId });
      }
    };
    /** Every computer is asked, whatever another one answers; the first failure is told. */
    const settle = async (asks: ReadonlyArray<{ hostId: string; done: Promise<unknown> }>) => {
      const answers = await Promise.allSettled(asks.map(({ done }) => done));
      void reload();
      const failed = answers.findIndex((answer) => answer.status === "rejected");
      const answer = answers[failed];
      if (answer?.status !== "rejected") return undefined;
      const { hostId } = asks[failed] ?? {};
      const label = hosts.find((host) => host.hostId === hostId)?.label ?? t("Computer");
      const why = answer.reason instanceof Error ? answer.reason.message : String(answer.reason);
      return `${label}: ${why}`;
    };
    const on = new Set(computers.filter((entry) => entry.on).map((entry) => entry.hostId));
    return {
      computers,
      on: anyOn,
      current,
      canFile: (row) => on.has(row.hostId) && !row.toolsOff && row.status !== "archived",
      file: (rows, choice) =>
        settle(
          filingSteps(rows, choice, current).map((step) => ({
            hostId: step.hostId,
            done: take(step),
          })),
        ),
      change: (folder, change) =>
        settle(
          folder.parts.map((part) => ({
            hostId: part.hostId,
            done: send(part.hostId, commandFor(change, part)),
          })),
        ),
      turn: async (hostId, next) => {
        const transport = transportOf(hostId);
        if (transport === undefined) return t("This computer is not connected.");
        try {
          const now = await setMobileThreadFoldersOn(transport, next);
          if (!now) setKnown((held) => new Map(held).set(transport, { status: "off" }));
          await reload();
          return undefined;
        } catch {
          return t("The computer didn’t save the change. Try again.");
        }
      },
    };
  }, [own, hosts, computers, current, anyOn, reload]);
}
