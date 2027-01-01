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
 * Answers from a menu, which has no line to show a refusal on: when the host
 * refuses, the thread is opened, where its own card says what stands.
 */
export async function answerThreadRowAsk(
  waiting: ThreadRowAsk,
  answer: "allowOnce" | "deny",
): Promise<void> {
  const result = await waiting.ask?.[answer]?.();
  if (result?.status === "refused") waiting.onOpen();
}
