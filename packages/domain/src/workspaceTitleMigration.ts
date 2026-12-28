import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { NEW_THREAD_TITLE } from "./threadScopeLabels";

const PREVIOUS_WELCOME_TITLES: Readonly<Record<ThreadRoute, ReadonlyArray<string>>> = {
  [THREAD_ROUTE.text]: ["Welcome to Chat"],
  [THREAD_ROUTE.folder]: ["Welcome to Work"],
  [THREAD_ROUTE.checkout]: ["Welcome to Code", "New task"],
};

/** Only replace known built-in titles in their original scope. Preserve custom names. */
export function workspaceWelcomeTitle(mode: ThreadRoute, title: string): string {
  return PREVIOUS_WELCOME_TITLES[mode].includes(title) ? NEW_THREAD_TITLE : title;
}
