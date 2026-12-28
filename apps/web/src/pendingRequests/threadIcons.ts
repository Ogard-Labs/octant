import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { Code, FolderOpen, MessageSquare, type IconComponent } from "../ui/icons";

export const threadIcons: Readonly<Record<ThreadRoute, IconComponent<16>>> = {
  [THREAD_ROUTE.text]: MessageSquare,
  [THREAD_ROUTE.folder]: FolderOpen,
  [THREAD_ROUTE.checkout]: Code,
};
