import { Image, type ImageSourcePropType } from "react-native";
import { hexToOklch, oklchToHex } from "@octant/theme/color";
import {
  FILE_MARKS,
  fileMarkOf,
  LIGHT_PAGE_LIFT,
  type FileMark as FileType,
  type FileMarkHue,
} from "@octant/theme/file-marks";
import { useTheme } from "../../design-system";
import type { ThemeColors } from "../../design-system/tokens";
import agent from "../../assets/files/agent.png";
import android from "../../assets/files/android.png";
import astro from "../../assets/files/astro.png";
import biome from "../../assets/files/biome.png";
import bun from "../../assets/files/bun.png";
import c from "../../assets/files/c.png";
import cpp from "../../assets/files/cpp.png";
import csharp from "../../assets/files/csharp.png";
import css from "../../assets/files/css.png";
import dart from "../../assets/files/dart.png";
import deno from "../../assets/files/deno.png";
import docker from "../../assets/files/docker.png";
import document from "../../assets/files/document.png";
import elixir from "../../assets/files/elixir.png";
import eslint from "../../assets/files/eslint.png";
import git from "../../assets/files/git.png";
import go from "../../assets/files/go.png";
import gradle from "../../assets/files/gradle.png";
import graphql from "../../assets/files/graphql.png";
import haskell from "../../assets/files/haskell.png";
import html from "../../assets/files/html.png";
import java from "../../assets/files/java.png";
import javascript from "../../assets/files/javascript.png";
import json from "../../assets/files/json.png";
import julia from "../../assets/files/julia.png";
import kotlin from "../../assets/files/kotlin.png";
import lua from "../../assets/files/lua.png";
import markdown from "../../assets/files/markdown.png";
import nix from "../../assets/files/nix.png";
import node from "../../assets/files/node.png";
import notebook from "../../assets/files/notebook.png";
import npm from "../../assets/files/npm.png";
import oxc from "../../assets/files/oxc.png";
import pdf from "../../assets/files/pdf.png";
import php from "../../assets/files/php.png";
import pnpm from "../../assets/files/pnpm.png";
import prettier from "../../assets/files/prettier.png";
import prisma from "../../assets/files/prisma.png";
import python from "../../assets/files/python.png";
import r from "../../assets/files/r.png";
import react from "../../assets/files/react.png";
import ruby from "../../assets/files/ruby.png";
import rust from "../../assets/files/rust.png";
import sass from "../../assets/files/sass.png";
import scala from "../../assets/files/scala.png";
import solidity from "../../assets/files/solidity.png";
import svelte from "../../assets/files/svelte.png";
import svg from "../../assets/files/svg.png";
import swift from "../../assets/files/swift.png";
import tailwind from "../../assets/files/tailwind.png";
import terraform from "../../assets/files/terraform.png";
import text from "../../assets/files/text.png";
import toml from "../../assets/files/toml.png";
import turborepo from "../../assets/files/turborepo.png";
import typescript from "../../assets/files/typescript.png";
import vite from "../../assets/files/vite.png";
import vitest from "../../assets/files/vitest.png";
import vue from "../../assets/files/vue.png";
import yaml from "../../assets/files/yaml.png";
import yarn from "../../assets/files/yarn.png";
import zig from "../../assets/files/zig.png";
import { Icon } from "./Icon";
import type { MobileIconName } from "./symbols";

// Drawn by scripts/generate-mobile-file-marks.ts from the desktop's.
const DRAWN = {
  agent,
  android,
  astro,
  biome,
  bun,
  c,
  cpp,
  csharp,
  css,
  dart,
  deno,
  docker,
  document,
  elixir,
  eslint,
  git,
  go,
  gradle,
  graphql,
  haskell,
  html,
  java,
  javascript,
  json,
  julia,
  kotlin,
  lua,
  markdown,
  nix,
  node,
  notebook,
  npm,
  oxc,
  pdf,
  php,
  pnpm,
  prettier,
  prisma,
  python,
  r,
  react,
  ruby,
  rust,
  sass,
  scala,
  solidity,
  svelte,
  svg,
  swift,
  tailwind,
  terraform,
  text,
  toml,
  turborepo,
  typescript,
  vite,
  vitest,
  vue,
  yaml,
  yarn,
  zig,
} satisfies Partial<Record<FileType, ImageSourcePropType>>;

/** The types whose desktop drawing carries a notice the app does not ship. */
const ICONS: Readonly<Record<Exclude<FileType, keyof typeof DRAWN>, MobileIconName>> = {
  shell: "terminal-outline",
  code: "code-slash-outline",
  style: "color-palette-outline",
  xml: "code-slash-outline",
  database: "server-outline",
  settings: "settings-outline",
  key: "key-outline",
  lock: "lock-closed-outline",
  licence: "document-text-outline",
  sheet: "grid",
  slides: "albums-outline",
  image: "image-outline",
  video: "film-outline",
  sound: "musical-notes-outline",
  font: "text",
  archive: "archive-outline",
  binary: "cube-outline",
  file: "document-outline",
};

const HUES = {
  red: "paletteRed",
  orange: "paletteOrange",
  yellow: "paletteYellow",
  green: "paletteGreen",
  teal: "paletteTeal",
  blue: "paletteBlue",
  purple: "palettePurple",
  pink: "palettePink",
} as const satisfies Readonly<Record<FileMarkHue, keyof ThemeColors>>;

/** The hue a type of file is drawn in, in this theme. */
export function fileHue(
  hue: FileMarkHue,
  colors: Pick<ThemeColors, (typeof HUES)[FileMarkHue]>,
  scheme: "dark" | "light",
): string {
  const ink = colors[HUES[hue]];
  if (scheme === "dark") return ink;
  const { l, c, h } = hexToOklch(ink);
  return oklchToHex({ l: l + LIGHT_PAGE_LIFT.l, c: c * LIGHT_PAGE_LIFT.c, h });
}

/** What the name of a picture often leaves out. */
function typeOf(name: string, mediaType: string | undefined): FileType {
  const type = fileMarkOf(name);
  return type === "file" && mediaType?.startsWith("image/") === true ? "image" : type;
}

/**
 * The mark of a file wherever one is listed: its type's own shape and hue, in
 * the ink of its row where a type has none, and in Mono. The name beside it
 * says the rest.
 */
export function FileMark(props: {
  /** The file's path, or its name alone. */
  readonly path: string;
  readonly size: number;
  /** What an attachment says it is, where its name does not. */
  readonly mediaType?: string | undefined;
  /** The ink of its row, for a type with no hue; the secondary one unless told. */
  readonly ink?: string | undefined;
}) {
  const { accentStyle, colors, scheme } = useTheme();
  const type = typeOf(props.path, props.mediaType);
  const [hue] = FILE_MARKS[type];
  const color =
    hue === undefined || accentStyle === "mono"
      ? (props.ink ?? colors.textSecondary)
      : fileHue(hue, colors, scheme);
  if (!(type in DRAWN)) {
    return <Icon color={color} name={ICONS[type as keyof typeof ICONS]} size={props.size} />;
  }
  return (
    <Image
      accessibilityElementsHidden
      accessible={false}
      resizeMode="contain"
      source={DRAWN[type as keyof typeof DRAWN]}
      style={{ width: props.size, height: props.size }}
      tintColor={color}
    />
  );
}
