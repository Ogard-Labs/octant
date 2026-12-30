import type { OctantMenuItem } from "../ui/base/OctantMenu";
import {
  Bot,
  Code,
  CodeTs,
  Copy,
  Download,
  File,
  FileSpreadsheet,
  FileText,
  Globe,
  type IconComponent,
  LayoutTemplate,
  MessageSquare,
  Palette,
  PanelsTopLeft,
  Pencil,
  RefreshCw,
  Save,
  Share2,
  SlidersHorizontal,
} from "../ui/icons";

/**
 * The artifact menu's rows in the order they are read, a line between the
 * groups: work on it, how it looks, what the agent may do, a file of it, and
 * giving it to others.
 */
const GROUPS: ReadonlyArray<ReadonlyArray<readonly [value: string, icon: IconComponent]>> = [
  [
    ["comments", MessageSquare],
    ["refine", Pencil],
    ["refresh", RefreshCw],
    ["import-spreadsheet", FileSpreadsheet],
    ["propose-deck", PanelsTopLeft],
  ],
  [
    ["design-system", Palette],
    ["page-setup", SlidersHorizontal],
  ],
  [
    ["agent-edits", Bot],
    ["network", Globe],
  ],
  [
    ["save-template", LayoutTemplate],
    ["save-copy", Save],
    ["export", Download],
    ["save-html", Code],
    ["copy-html", Copy],
    ["save-docx", FileText],
    ["print-pdf", File],
    ["save-pptx", PanelsTopLeft],
    ["save-csv", FileSpreadsheet],
    ["save-xlsx", FileSpreadsheet],
    ["save-tsx", CodeTs],
  ],
  [["share", Share2]],
];

/** The offered rows, each with its icon, in their groups; a row nobody grouped stays, last. */
export function groupedCanvasMenu(
  offered: ReadonlyArray<OctantMenuItem>,
): ReadonlyArray<OctantMenuItem> {
  const left = new Map(offered.map((item) => [item.value, item]));
  const rows = GROUPS.flatMap((group, at) => {
    const items = group.flatMap(([value, Icon]) => {
      const item = left.get(value);
      left.delete(value);
      return item === undefined
        ? []
        : [{ ...item, at, icon: <Icon aria-hidden="true" size={16} /> }];
    });
    return items;
  });
  return [
    ...rows.map(({ at, ...item }, index) =>
      index > 0 && rows[index - 1]?.at !== at ? { ...item, startsGroup: true } : item,
    ),
    ...left.values(),
  ];
}
