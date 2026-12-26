// The document editor's formatting icons. They live beside the one icon module
// rather than in it because only the editor draws them, and the editor loads
// when a document is first edited: a glyph module the start-up renderer
// imports is drawn into it whether or not anything shows the icon.
import { makeIcon } from "./makeIcon";
import {
  bold16,
  codeSquare16,
  heading16,
  italic16,
  listOrdered16,
  strikethrough16,
  table16,
} from "./editorOcticons";

export const Bold = /* @__PURE__ */ makeIcon("bold", { 16: bold16 });
export const CodeBlockIcon = /* @__PURE__ */ makeIcon("code-block", { 16: codeSquare16 });
export const HeadingIcon = /* @__PURE__ */ makeIcon("heading", { 16: heading16 });
export const Italic = /* @__PURE__ */ makeIcon("italic", { 16: italic16 });
export const ListOrdered = /* @__PURE__ */ makeIcon("list-ordered", { 16: listOrdered16 });
export const Strikethrough = /* @__PURE__ */ makeIcon("strikethrough", { 16: strikethrough16 });
export const TableIcon = /* @__PURE__ */ makeIcon("table", { 16: table16 });
