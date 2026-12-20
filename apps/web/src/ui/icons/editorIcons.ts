// The document editor's formatting icons. They live beside the one icon module
// rather than in it because only the editor draws them, and the editor loads
// when a document is first edited: a glyph module the start-up renderer
// imports is drawn into it whether or not anything shows the icon.
import { CodeBlock16Regular } from "@fluentui/react-icons/headless/svg/code-block";
import { Table16Regular } from "@fluentui/react-icons/headless/svg/table";
import { TextBold16Regular } from "@fluentui/react-icons/headless/svg/text-bold";
import { TextItalic16Regular } from "@fluentui/react-icons/headless/svg/text-italic";
import { TextNumberListLtr16Regular } from "@fluentui/react-icons/headless/svg/text-number-list-ltr";
import { TextStrikethrough16Regular } from "@fluentui/react-icons/headless/svg/text-strikethrough";
import { makeIcon } from "./makeIcon";

export const Bold = /* @__PURE__ */ makeIcon("bold", { 16: TextBold16Regular });
export const CodeBlockIcon = /* @__PURE__ */ makeIcon("code-block", { 16: CodeBlock16Regular });
export const Italic = /* @__PURE__ */ makeIcon("italic", { 16: TextItalic16Regular });
export const ListOrdered = /* @__PURE__ */ makeIcon("list-ordered", {
  16: TextNumberListLtr16Regular,
});
export const Strikethrough = /* @__PURE__ */ makeIcon("strikethrough", {
  16: TextStrikethrough16Regular,
});
export const TableIcon = /* @__PURE__ */ makeIcon("table", { 16: Table16Regular });
