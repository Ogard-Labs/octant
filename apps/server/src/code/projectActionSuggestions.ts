import { createHash } from "node:crypto";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import {
  MAX_PROJECT_REPOSITORY_CONFIG_BYTES,
  decodeProjectRepositoryConfigV1,
  type ProjectActionSuggestion,
  type ProjectRepositorySuggestion,
} from "@octant/contracts";

/** A manifest larger than this was not written by hand; reading it costs memory for nothing. */
export const MAX_ACTION_SOURCE_BYTES = 1_048_576;
const MAX_FROM_EACH_SOURCE = 12;

/** Install and publish hooks run by the package manager itself, never by a person's click. */
const LIFECYCLE_SCRIPTS = new Set([
  "preinstall",
  "install",
  "postinstall",
  "prepare",
  "prepublish",
  "prepublishOnly",
  "prepack",
  "postpack",
  "publish",
  "postpublish",
]);

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9:_.-]*$/;
const MAKE_TARGET = /^([A-Za-z0-9][A-Za-z0-9_.-]*)[ \t]*:(?![=:])/;

const LOCKFILES: ReadonlyArray<readonly [file: string, manager: string]> = [
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
];

/**
 * Commands a Project's own files suggest saving as actions: the scripts in its
 * root `package.json` and the targets in its root `Makefile`. Nothing is run or
 * saved here; the person reads each suggestion and confirms the ones they want.
 * A missing, unreadable, symlinked, oversized, or malformed file contributes
 * nothing rather than failing the rest.
 */
export async function suggestProjectActions(
  root: string,
): Promise<ReadonlyArray<ProjectActionSuggestion>> {
  const [manifest, makefile, manager] = await Promise.all([
    readSource(join(root, "package.json")),
    readSource(join(root, "Makefile")),
    packageManager(root),
  ]);
  return projectActionSuggestionsFromSources({ manifest, makefile, manager });
}

/** The same bounded source parsing for a folder read on this host or its server. */
export function projectActionSuggestionsFromSources(input: {
  readonly manifest?: string | undefined;
  readonly makefile?: string | undefined;
  readonly manager: string;
}): ReadonlyArray<ProjectActionSuggestion> {
  const { manifest, makefile, manager } = input;
  return [
    ...(manifest === undefined ? [] : scriptSuggestions(manifest, manager)),
    ...(makefile === undefined ? [] : targetSuggestions(makefile)),
  ];
}

function scriptSuggestions(
  manifest: string,
  manager: string,
): ReadonlyArray<ProjectActionSuggestion> {
  let scripts: unknown;
  try {
    const parsed: unknown = JSON.parse(manifest);
    scripts =
      typeof parsed === "object" && parsed !== null && "scripts" in parsed
        ? parsed.scripts
        : undefined;
  } catch {
    return [];
  }
  if (typeof scripts !== "object" || scripts === null) return [];
  return Object.entries(scripts)
    .filter(
      ([name, body]) =>
        typeof body === "string" &&
        SAFE_NAME.test(name) &&
        !LIFECYCLE_SCRIPTS.has(name) &&
        !name.startsWith("pre") &&
        !name.startsWith("post"),
    )
    .slice(0, MAX_FROM_EACH_SOURCE)
    .map(([name]) => ({
      name: titled(name),
      command: `${manager} run ${name}`,
      directory: ".",
      source: "package.json" as const,
    }));
}

function targetSuggestions(makefile: string): ReadonlyArray<ProjectActionSuggestion> {
  const targets = new Set<string>();
  for (const line of makefile.split("\n")) {
    const target = MAKE_TARGET.exec(line)?.[1];
    if (target !== undefined) targets.add(target);
  }
  return [...targets].slice(0, MAX_FROM_EACH_SOURCE).map((target) => ({
    name: titled(target),
    command: `make ${target}`,
    directory: ".",
    source: "Makefile" as const,
  }));
}

function titled(name: string): string {
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}`.slice(0, 40);
}

async function packageManager(root: string): Promise<string> {
  for (const [file, manager] of LOCKFILES) {
    if (
      await lstat(join(root, file)).then(
        () => true,
        () => false,
      )
    )
      return manager;
  }
  return "npm";
}

async function readSource(
  path: string,
  limit: number = MAX_ACTION_SOURCE_BYTES,
): Promise<string | undefined> {
  try {
    const details = await lstat(path);
    if (!details.isFile() || details.size > limit) return undefined;
    const handle = await open(path, "r");
    try {
      return await handle.readFile("utf8");
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}

const REPOSITORY_CONFIG_PATH = join(".octant", "project.json");

/**
 * What the repository's own `.octant/project.json` suggests. Nothing is saved
 * or run here: a pushed commit can change these commands, so the person
 * reviews each one before it becomes an action or hook. A missing, symlinked or
 * unreadable file is `undefined`; a file that is there but cannot be used is
 * refused with the reason, so the person is told why nothing is offered.
 */
export async function suggestRepositoryConfig(
  root: string,
): Promise<ProjectRepositorySuggestion | undefined> {
  const path = join(root, REPOSITORY_CONFIG_PATH);
  let size: number;
  try {
    const folder = await lstat(join(root, ".octant"));
    const details = await lstat(path);
    if (!folder.isDirectory() || !details.isFile()) return undefined;
    size = details.size;
  } catch {
    return undefined;
  }
  if (size > MAX_PROJECT_REPOSITORY_CONFIG_BYTES) {
    return {
      status: "refused",
      reason: "too-large",
      message:
        "The repository's .octant/project.json is larger than 64 KiB, so nothing is offered.",
    };
  }
  const text = await readSource(path, MAX_PROJECT_REPOSITORY_CONFIG_BYTES);
  return text === undefined ? undefined : repositoryConfigSuggestion(text);
}

/** The same bounded decoding for text read on this host or on a Project's server. */
export function repositoryConfigSuggestion(text: string): ProjectRepositorySuggestion {
  if (new TextEncoder().encode(text).length > MAX_PROJECT_REPOSITORY_CONFIG_BYTES) {
    return {
      status: "refused",
      reason: "too-large",
      message:
        "The repository's .octant/project.json is larger than 64 KiB, so nothing is offered.",
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return invalidConfig("is not valid JSON");
  }
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    "version" in parsed &&
    parsed.version !== 1
  ) {
    return {
      status: "refused",
      reason: "unsupported-version",
      message: "The repository's .octant/project.json is a newer version than this host reads.",
    };
  }
  try {
    const config = decodeProjectRepositoryConfigV1(parsed);
    return {
      status: "found",
      digest: createHash("sha256").update(text).digest("hex"),
      actions: config.actions,
      ...(config.hooks === undefined || config.hooks.length === 0 ? {} : { hooks: config.hooks }),
      ...(config.setupAction === undefined ? {} : { setupAction: config.setupAction }),
    };
  } catch {
    return invalidConfig("does not match the version 1 format");
  }
}

function invalidConfig(problem: string): ProjectRepositorySuggestion {
  return {
    status: "refused",
    reason: "invalid",
    message: `The repository's .octant/project.json ${problem}, so nothing is offered.`,
  };
}
