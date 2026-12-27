import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import {
  changeMobileThreadFolders,
  readMobileThreadFolders,
  setMobileThreadFoldersOn,
  type MobileThreadFolders,
} from "@octant/client-runtime/mobile-thread-folders-client";
import { takeThreadFolderFilingStep } from "@octant/client-runtime/thread-folder-filing";
import {
  type ThreadFolderColour,
  type ThreadFolderCommand,
  type ThreadFolderIcon,
  type ThreadFolderState,
} from "@octant/contracts/thread-folders";
import { Alert } from "react-native";
import { threadArrangementChoices, type MobileThreadArrangement } from "./threadArrangement";
import { usePolledResource } from "../runtime/usePolledResource";
import { useMobileSession } from "../session/MobileSessionContext";
import { t, tShared } from "../language/translate";
import {
  threadFolderFilingSteps,
  joinThreadFolders,
  type ThreadFolderFilingStep,
  type ThreadFolderChoice,
  type JoinedThreadFolder,
  type JoinedThreadFolders,
} from "@octant/domain/thread-folder-catalog";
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
  /** Turns them on, on every computer that answers now; tells what went wrong. */
  readonly turnOn: () => Promise<string | undefined>;
  readonly current: JoinedThreadFolders;
  readonly canFile: (row: MobileInboxRow) => boolean;
  /** Each answers with what went wrong, or nothing once every computer took it. */
  readonly file: (
    rows: ReadonlyArray<MobileInboxRow>,
    choice: ThreadFolderChoice,
  ) => Promise<string | undefined>;
  readonly change: (
    folder: JoinedThreadFolder,
    change: FolderChange,
  ) => Promise<string | undefined>;
  readonly turn: (hostId: string, on: boolean) => Promise<string | undefined>;
}

const NO_FOLDERS: ThreadFolders = {
  computers: [],
  on: false,
  current: joinThreadFolders([]),
  canFile: () => false,
  file: async () => undefined,
  change: async () => undefined,
  turn: async () => undefined,
  turnOn: async () => undefined,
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

function commandFor(
  change: FolderChange,
  part: JoinedThreadFolder["parts"][number],
): ThreadFolderCommand {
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
      joinThreadFolders(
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
    const take = async (step: ThreadFolderFilingStep): Promise<void> => {
      const took = await takeThreadFolderFilingStep(step, (command) => send(step.hostId, command));
      if (took === undefined) throw new Error(t("That group is no longer there."));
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
    const turn = async (hostId: string, next: boolean): Promise<string | undefined> => {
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
    };
    const on = new Set(computers.filter((entry) => entry.on).map((entry) => entry.hostId));
    return {
      computers,
      on: anyOn,
      current,
      canFile: (row) => on.has(row.hostId) && !row.toolsOff && row.status !== "archived",
      file: (rows, choice) =>
        settle(
          threadFolderFilingSteps(rows, choice, current).map((step) => ({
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
      turn,
      turnOn: async () => {
        const answers = await Promise.all(computers.map(({ hostId }) => turn(hostId, true)));
        return answers.find((answer) => answer !== undefined);
      },
    };
  }, [own, hosts, computers, current, anyOn, reload]);
}

/**
 * The thread list's arrangements the person may choose, and what a choice
 * does. Groups is offered as soon as a computer can keep them, and choosing it
 * turns them on where no computer has them yet.
 */
export function useThreadArrangementChoice(
  onSelect: (arrangement: MobileThreadArrangement) => void,
): {
  readonly options: ReturnType<typeof threadArrangementChoices>;
  readonly select: (arrangement: MobileThreadArrangement) => void;
} {
  const { computers, on, turnOn } = useThreadFolders();
  const select = useCallback(
    (arrangement: MobileThreadArrangement) => {
      onSelect(arrangement);
      if (arrangement !== "folders" || on) return;
      void turnOn().then((failed) => {
        if (failed !== undefined) Alert.alert(t("Couldn’t save the change"), failed);
      });
    },
    [on, onSelect, turnOn],
  );
  return { options: threadArrangementChoices(on || computers.length > 0), select };
}
