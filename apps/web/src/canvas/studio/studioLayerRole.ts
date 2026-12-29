import type { DesignLayerSummary } from "@octant/domain";
import {
  FileText,
  Diamond,
  Image,
  LayoutGrid,
  Link,
  List,
  MousePointerClick,
  PanelsTopLeft,
  Pencil,
  Rows2,
  Square,
  SquareDashed,
  Type,
  Video,
  type IconComponent,
} from "../../ui/icons";

export interface StudioLayerRole {
  readonly name: string;
  readonly icon: IconComponent;
}

const ROLE_OF_TAG: ReadonlyMap<string, StudioLayerRole> = new Map([
  ...["h1", "h2", "h3", "h4", "h5", "h6"].map(
    (tag) => [tag, { name: "Heading", icon: Type }] as const,
  ),
  ...["p", "span", "strong", "em", "small", "label", "figcaption", "summary"].map(
    (tag) => [tag, { name: "Text", icon: FileText }] as const,
  ),
  ...["img", "picture"].map((tag) => [tag, { name: "Picture", icon: Image }] as const),
  ...["ul", "ol", "dl"].map((tag) => [tag, { name: "List", icon: List }] as const),
  ...["input", "textarea", "select"].map((tag) => [tag, { name: "Field", icon: Pencil }] as const),
  ["a", { name: "Link", icon: Link }],
  ["article", { name: "Article", icon: PanelsTopLeft }],
  ["aside", { name: "Aside", icon: PanelsTopLeft }],
  ["blockquote", { name: "Quote", icon: FileText }],
  ["button", { name: "Button", icon: MousePointerClick }],
  ["figure", { name: "Figure", icon: Image }],
  ["footer", { name: "Footer", icon: PanelsTopLeft }],
  ["form", { name: "Form", icon: Pencil }],
  ["header", { name: "Header", icon: PanelsTopLeft }],
  ["li", { name: "Item", icon: Rows2 }],
  ["main", { name: "Main", icon: PanelsTopLeft }],
  ["nav", { name: "Navigation", icon: PanelsTopLeft }],
  ["section", { name: "Section", icon: PanelsTopLeft }],
  ["svg", { name: "Drawing", icon: Diamond }],
  ["table", { name: "Table", icon: LayoutGrid }],
  ["video", { name: "Video", icon: Video }],
]);

const GROUP: StudioLayerRole = { name: "Group", icon: SquareDashed };
const BOX: StudioLayerRole = { name: "Box", icon: Square };

/** What a layer is, in a person's words rather than its HTML tag. */
export function studioLayerRole(layer: {
  readonly tag: string;
  readonly childIds: ReadonlyArray<string>;
}): StudioLayerRole {
  return ROLE_OF_TAG.get(layer.tag) ?? (layer.childIds.length > 0 ? GROUP : BOX);
}

/** What tells a layer from others of its kind: its own text, or what the design calls it. */
export function studioLayerWords(
  layer: Pick<DesignLayerSummary, "showsText" | "textPreview" | "name">,
): string | undefined {
  return layer.showsText ? layer.textPreview : layer.name;
}
