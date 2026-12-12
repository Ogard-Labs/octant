import { ASK_PRESENTATION } from "@octant/theme/status-presentation";
import { createContext } from "react";
import type { SidebarThreadAsk } from "./sidebarPendingRequests";

/**
 * What a row's thread waits on the person for, handed to the parts that stand
 * off the row: its hover card, which shows the ask with its answers, and its
 * menus, which offer the same answers to the keyboard. The row itself only
 * says in a word that it waits, so answering never changes a row's height and
 * nothing in the list moves (maintainer request, 2026-12-03).
 */
export interface ThreadRowAsk {
  /** The thread's title, which names the group of answers. */
  readonly title: string;
  /** What the host last listed for the thread; undefined before a read. */
  readonly ask: SidebarThreadAsk | undefined;
  readonly onOpen: () => void;
}

/** Set round a Needs-you row whose thread the window does not show. */
export const ThreadRowAskContext = createContext<ThreadRowAsk | undefined>(undefined);

/**
 * The word a waiting row ends its second line with. A host that does not say
 * what is asked is an older one, which only ever reported an approval.
 */
export function threadRowAwaitsWord(kind: "approval" | "user-input" | undefined): string {
  return ASK_PRESENTATION[kind ?? "approval"].label;
}

/**
 * Answers from a menu, which has no line to show a refusal on: when the host
 * refuses, the thread is opened, where its own card says what stands.
 */
export async function answerThreadRowAsk(waiting: ThreadRowAsk, approved: boolean): Promise<void> {
  const result = await waiting.ask?.answer?.(approved);
  if (result?.status === "refused") waiting.onOpen();
}
