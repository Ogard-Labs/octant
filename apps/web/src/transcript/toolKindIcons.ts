import {
  Bot,
  FileText,
  Globe,
  Layers,
  Pencil,
  Plug,
  Search,
  Terminal,
  Wrench,
  type IconComponent,
} from "../ui/icons";
import type { ToolKind } from "@octant/domain/tool-kinds";

/**
 * What kind of work a tool call is, as one glyph: the leading mark of a tool
 * row, and the tile of the approval that asks before the call runs, so the
 * ask and the row it becomes wear the same mark.
 */
export const TOOL_KIND_ICONS: Readonly<Record<ToolKind, IconComponent>> = {
  command: Terminal,
  read: FileText,
  edit: Pencil,
  search: Search,
  web: Globe,
  mcp: Plug,
  agent: Bot,
  artifact: Layers,
  other: Wrench,
};
