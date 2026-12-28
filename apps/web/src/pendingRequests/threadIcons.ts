import type { ThreadRoute } from "@octant/contracts/thread-route";
import { Code, FolderOpen, MessageSquare, type IconComponent } from "../ui/icons";

export const threadIcons: Readonly<Record<ThreadRoute, IconComponent<16>>> = {
  chat: MessageSquare,
  work: FolderOpen,
  code: Code,
};
