import type { OctantMode } from "@octant/contracts/modes";
import { Code, FolderOpen, MessageSquare, type IconComponent } from "../ui/icons";

export const threadIcons: Readonly<Record<OctantMode, IconComponent<16>>> = {
  chat: MessageSquare,
  work: FolderOpen,
  code: Code,
};
