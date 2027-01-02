/** The palette's hues a file's mark can have (`--octant-palette-*`). */
export type FileMarkHue =
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "teal"
  | "blue"
  | "purple"
  | "pink";

/**
 * What each file is known by: its drawing in the renderer's
 * `public/file-marks.svg`, its hue and its names. A mark without a hue takes the ink of its row. `*.ts` is an
 * ending, `tsconfig*` a beginning, and anything else a whole name. A whole name
 * wins over a beginning, and a beginning over an ending.
 */
export const FILE_MARKS = {
  // Languages
  typescript: ["blue", "*.ts *.mts *.cts tsconfig*"],
  react: ["teal", "*.tsx *.jsx"],
  javascript: ["yellow", "*.js *.mjs *.cjs jsconfig.json"],
  python: ["blue", "*.py *.pyi pyproject.toml requirements.txt pipfile .python-version"],
  notebook: ["orange", "*.ipynb"],
  rust: ["orange", "*.rs cargo.toml cargo.lock rust-toolchain*"],
  go: ["teal", "*.go go.mod go.sum go.work"],
  swift: ["orange", "*.swift package.resolved"],
  kotlin: ["purple", "*.kt *.kts"],
  java: ["orange", "*.java *.jar pom.xml"],
  c: ["blue", "*.c *.h *.m"],
  cpp: ["blue", "*.cc *.cpp *.cxx *.hh *.hpp *.mm"],
  csharp: ["purple", "*.cs *.csproj *.sln *.razor"],
  ruby: ["red", "*.rb *.erb *.gemspec gemfile gemfile.lock rakefile podfile .ruby-version"],
  php: ["purple", "*.php composer.json composer.lock"],
  dart: ["teal", "*.dart pubspec.yaml pubspec.lock"],
  elixir: ["purple", "*.ex *.exs"],
  haskell: ["purple", "*.hs"],
  scala: ["red", "*.scala *.sbt"],
  lua: ["blue", "*.lua"],
  zig: ["yellow", "*.zig *.zon"],
  r: ["blue", "*.r *.rmd"],
  julia: ["purple", "*.jl"],
  solidity: [undefined, "*.sol"],
  shell: ["green", "*.sh *.bash *.zsh *.fish *.ps1 *.bat *.cmd makefile justfile procfile .zshrc"],
  code: [undefined, "*.clj *.erl *.fs *.ml *.nim *.pl *.vim *.glsl *.wgsl *.proto *.groovy *.asm"],
  // The web
  html: ["orange", "*.html *.htm"],
  css: ["purple", "*.css"],
  sass: ["pink", "*.scss *.sass"],
  style: ["blue", "*.less *.styl *.pcss"],
  svg: ["orange", "*.svg"],
  vue: ["green", "*.vue"],
  svelte: ["orange", "*.svelte svelte.config*"],
  astro: ["purple", "*.astro astro.config*"],
  graphql: ["pink", "*.graphql *.gql"],
  prisma: ["teal", "*.prisma"],
  // What builds and checks
  node: ["green", ".node-version .nvmrc"],
  npm: ["red", "package.json package-lock.json npm-shrinkwrap.json .npmrc .npmignore"],
  bun: [undefined, "bun.lock bun.lockb bunfig.toml"],
  pnpm: ["yellow", "pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs"],
  yarn: ["blue", "yarn.lock .yarnrc .yarnrc.yml"],
  deno: [undefined, "deno.json deno.jsonc deno.lock"],
  docker: [
    "blue",
    "dockerfile dockerfile.* *.dockerfile .dockerignore docker-compose* compose.yaml",
  ],
  git: ["red", ".gitignore .gitattributes .gitmodules .gitkeep .mailmap"],
  vite: ["purple", "vite.config*"],
  vitest: ["green", "vitest.config* vitest.workspace*"],
  eslint: ["purple", ".eslintrc* eslint.config* .eslintignore"],
  prettier: ["teal", ".prettierrc* prettier.config* .prettierignore"],
  biome: ["blue", "biome.json biome.jsonc"],
  oxc: ["teal", ".oxlintrc* .oxfmtrc*"],
  tailwind: ["teal", "tailwind.config*"],
  turborepo: ["pink", "turbo.json turbo.jsonc"],
  gradle: ["teal", "*.gradle build.gradle.kts settings.gradle.kts gradle.properties gradlew"],
  android: ["green", "androidmanifest.xml *.apk *.aab"],
  terraform: ["purple", "*.tf *.tfvars *.hcl"],
  nix: ["blue", "*.nix flake.lock"],
  // Data and settings
  json: ["yellow", "*.json *.jsonc *.json5 *.jsonl *.webmanifest *.map"],
  yaml: ["purple", "*.yaml *.yml"],
  toml: [undefined, "*.toml"],
  xml: ["orange", "*.xml *.plist *.xsd *.entitlements"],
  database: ["teal", "*.sql *.db *.sqlite *.sqlite3 *.parquet"],
  settings: [undefined, "*.ini *.cfg *.conf *.properties .editorconfig .tool-versions"],
  key: ["yellow", ".env* *.pem *.key *.crt *.cer *.p12 *.pub"],
  lock: [undefined, "*.lock"],
  // Words
  agent: ["purple", "agents.md agents.override.md claude.md claude.local.md gemini.md skill.md"],
  markdown: ["green", "*.md *.mdx *.markdown"],
  text: [undefined, "*.txt *.log *.rst *.adoc *.tex"],
  licence: [undefined, "license license.md license.txt licence licence.md copying notice"],
  document: ["blue", "*.doc *.docx *.odt *.rtf *.pages"],
  pdf: ["red", "*.pdf"],
  sheet: ["green", "*.csv *.tsv *.xls *.xlsx *.ods *.numbers"],
  slides: ["orange", "*.ppt *.pptx *.odp"],
  // Everything else
  image: ["pink", "*.png *.jpg *.jpeg *.gif *.webp *.avif *.ico *.icns *.bmp *.heic *.tif *.tiff"],
  video: ["pink", "*.mp4 *.mov *.webm *.mkv *.avi"],
  sound: ["pink", "*.mp3 *.wav *.flac *.ogg *.m4a *.aac"],
  font: [undefined, "*.ttf *.otf *.woff *.woff2"],
  archive: ["yellow", "*.zip *.tar *.gz *.tgz *.bz2 *.xz *.7z *.rar *.zst *.dmg"],
  binary: [undefined, "*.bin *.exe *.dll *.so *.dylib *.wasm *.o"],
  file: [undefined, ""],
} as const satisfies Readonly<Record<string, readonly [FileMarkHue | undefined, string]>>;

export type FileMark = keyof typeof FILE_MARKS;

const wholeNames = new Map<string, FileMark>();
const beginnings: Array<readonly [string, FileMark]> = [];
const endings = new Map<string, FileMark>();
for (const mark of Object.keys(FILE_MARKS) as FileMark[]) {
  for (const name of FILE_MARKS[mark][1].split(" ")) {
    if (name.startsWith("*.")) endings.set(name.slice(2), mark);
    else if (name.endsWith("*")) beginnings.push([name.slice(0, -1), mark]);
    else if (name !== "") wholeNames.set(name, mark);
  }
}

/**
 * A mark is a solid shape and needs less contrast than the palette's words do,
 * so on a light page its hue is lifted out of the browns that yellow and orange
 * are there. `styles/colour.css` in the renderer says the same.
 */
export const LIGHT_PAGE_LIFT = { l: 0.09, c: 1.25 } as const;

/** The mark of the file at a path, from its own name; a folder never asks. */
export function fileMarkOf(path: string): FileMark {
  const lowered = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const dot = lowered.lastIndexOf(".");
  return (
    wholeNames.get(lowered) ??
    beginnings.find(([beginning]) => lowered.startsWith(beginning))?.[1] ??
    (dot > 0 ? endings.get(lowered.slice(dot + 1)) : undefined) ??
    "file"
  );
}
