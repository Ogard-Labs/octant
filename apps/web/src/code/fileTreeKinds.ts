import {
  Box,
  Braces,
  Code,
  CodeJs,
  CodeTs,
  File,
  FileCss,
  FileText,
  GitBranch,
  Image,
  Terminal,
  type IconComponent,
} from "../ui/icons";
import { fileKindForExtension } from "../lib/fileKindForExtension";

/**
 * The kinds the Files tree tells apart. Each draws its own glyph, and under
 * the Colour style its own hue (`styles/files-viewer.css`), so a person finds the
 * manifest or the stylesheet by shape and colour before reading a name.
 * `code` is source with no glyph of its own, and `file` is everything else.
 */
export type FileTreeKind =
  | "typescript"
  | "javascript"
  | "data"
  | "style"
  | "document"
  | "image"
  | "shell"
  | "package"
  | "git"
  | "code"
  | "file";

export interface FileTreeKindGlyph {
  readonly kind: FileTreeKind;
  readonly glyph: IconComponent;
}

const BY_NAME: ReadonlyMap<string, FileTreeKindGlyph> = new Map(
  [
    "package.json",
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "bun.lock",
    "bun.lockb",
    "cargo.toml",
    "cargo.lock",
    "go.mod",
    "go.sum",
  ].map((name): [string, FileTreeKindGlyph] => [name, { kind: "package", glyph: Box }]),
);

const BY_EXTENSION: ReadonlyMap<string, FileTreeKindGlyph> = new Map(
  (
    [
      [["ts", "tsx", "mts", "cts"], { kind: "typescript", glyph: CodeTs }],
      [["js", "jsx", "mjs", "cjs"], { kind: "javascript", glyph: CodeJs }],
      [["json", "yaml", "yml", "toml", "xml"], { kind: "data", glyph: Braces }],
      [["css", "scss"], { kind: "style", glyph: FileCss }],
      [["md", "mdx", "rst", "txt"], { kind: "document", glyph: FileText }],
      [["sh", "bash", "zsh"], { kind: "shell", glyph: Terminal }],
      [["lock"], { kind: "package", glyph: Box }],
    ] as const satisfies ReadonlyArray<readonly [ReadonlyArray<string>, FileTreeKindGlyph]>
  ).flatMap(
    ([extensions, drawn]): ReadonlyArray<[string, FileTreeKindGlyph]> =>
      extensions.map((extension): [string, FileTreeKindGlyph] => [extension, drawn]),
  ),
);

const GIT_FILES: ReadonlySet<string> = new Set([".gitignore", ".gitattributes", ".gitmodules"]);

/** The kind and glyph a file earns from its name; a folder never asks. */
export function fileTreeKindOf(name: string): FileTreeKindGlyph {
  const lowered = name.toLowerCase();
  if (GIT_FILES.has(lowered)) return { kind: "git", glyph: GitBranch };
  const byName = BY_NAME.get(lowered);
  if (byName !== undefined) return byName;
  const dot = lowered.lastIndexOf(".");
  if (dot <= 0) return { kind: "file", glyph: File };
  const extension = lowered.slice(dot + 1);
  const drawn = BY_EXTENSION.get(extension);
  if (drawn !== undefined) return drawn;
  switch (fileKindForExtension(extension)) {
    case "code":
      return { kind: "code", glyph: Code };
    case "document":
      return { kind: "document", glyph: FileText };
    case "image":
      return { kind: "image", glyph: Image };
    default:
      return { kind: "file", glyph: File };
  }
}
