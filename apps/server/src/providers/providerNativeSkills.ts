import { constants as fsConstants } from "node:fs";
import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { MAX_PROVIDER_MENTIONS, type ProviderMention } from "@octant/contracts";
import { parse as parseYaml } from "yaml";

const VALID_NAME = /^[A-Za-z0-9][A-Za-z0-9:_.-]*$/u;
const MAX_FRONTMATTER_READ_BYTES = 64 * 1024;
const MAX_COMMAND_DEPTH = 2;
const MAX_INSPECTED_ENTRIES = 1024;
const O_NOFOLLOW_FLAG = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;

interface ParsedSkillFrontmatter {
  readonly skip?: true;
  readonly name?: string;
  readonly description?: string;
}

interface ScanBudget {
  inspected: number;
}

/**
 * Discovers Claude Code's own account and trusted Project skills and slash
 * commands from `<configDirectory>/skills`, `<configDirectory>/commands`, and
 * (when `projectRoot` is given) `<projectRoot>/.claude/skills` and
 * `<projectRoot>/.claude/commands`.
 *
 * Non-executing and read-only: reads at most the frontmatter header of each
 * markdown file under a shared entry inspection budget, keeps Project scans
 * strictly confined inside the canonical Project root (rejecting symlinked
 * `.claude`, `skills`, `commands`, packages, or files that could escape), and
 * follows symlinks safely for account-level skills/commands (as Claude Code
 * documents for user-installed skill links) with cycle detection.
 *
 * Precedence matches Claude Code: account skills > Project skills > account
 * commands > Project commands. Command files always derive their name from
 * their relative file path.
 */
export async function discoverClaudeNativeSkills(input: {
  readonly configDirectory?: string;
  readonly projectRoot?: string;
}): Promise<ReadonlyArray<ProviderMention>> {
  const found = new Map<string, ProviderMention>();
  const budget: ScanBudget = { inspected: 0 };
  const add = (mention: ProviderMention) => {
    const key = mention.name.toLowerCase();
    if (found.size < MAX_PROVIDER_MENTIONS && !found.has(key)) found.set(key, mention);
  };

  const canonicalProject =
    input.projectRoot === undefined ? undefined : await resolveProjectClaudeDirs(input.projectRoot);
  const canonicalAccount =
    input.configDirectory === undefined
      ? undefined
      : await resolveAccountClaudeDirs(input.configDirectory);

  // 1. Account skills (personal skills win over Project skills and commands)
  if (canonicalAccount?.skillsDir !== undefined) {
    for (const mention of await scanSkillPackages({
      rootDir: canonicalAccount.skillsDir,
      confinementRoot: undefined,
      budget,
    })) {
      add(mention);
    }
  }

  // 2. Project skills (strictly confined inside canonicalProject.projectRoot)
  if (canonicalProject?.skillsDir !== undefined) {
    for (const mention of await scanSkillPackages({
      rootDir: canonicalProject.skillsDir,
      confinementRoot: canonicalProject.projectRoot,
      scope: "project",
      budget,
    })) {
      add(mention);
    }
  }

  // 3. Account commands
  if (canonicalAccount?.commandsDir !== undefined) {
    for (const mention of await scanCommandFiles({
      rootDir: canonicalAccount.commandsDir,
      confinementRoot: undefined,
      budget,
    })) {
      add(mention);
    }
  }

  // 4. Project commands (strictly confined inside canonicalProject.projectRoot)
  if (canonicalProject?.commandsDir !== undefined) {
    for (const mention of await scanCommandFiles({
      rootDir: canonicalProject.commandsDir,
      confinementRoot: canonicalProject.projectRoot,
      scope: "project",
      budget,
    })) {
      add(mention);
    }
  }

  return [...found.values()];
}

async function resolveProjectClaudeDirs(projectRootPath: string): Promise<
  | {
      readonly projectRoot: string;
      readonly skillsDir?: string;
      readonly commandsDir?: string;
    }
  | undefined
> {
  const projectRoot = await canonicalRealDirectory(projectRootPath, false);
  if (projectRoot === undefined) return undefined;
  const claudeDir = await canonicalContainedDirectory(projectRoot, join(projectRoot, ".claude"));
  if (claudeDir === undefined) return { projectRoot };
  const skillsDir = await canonicalContainedDirectory(projectRoot, join(claudeDir, "skills"));
  const commandsDir = await canonicalContainedDirectory(projectRoot, join(claudeDir, "commands"));
  return {
    projectRoot,
    ...(skillsDir === undefined ? {} : { skillsDir }),
    ...(commandsDir === undefined ? {} : { commandsDir }),
  };
}

async function resolveAccountClaudeDirs(configDirectory: string): Promise<
  | {
      readonly skillsDir?: string;
      readonly commandsDir?: string;
    }
  | undefined
> {
  const configReal = await canonicalRealDirectory(configDirectory, true);
  if (configReal === undefined) return undefined;
  const skillsDir = await canonicalRealDirectory(join(configReal, "skills"), true);
  const commandsDir = await canonicalRealDirectory(join(configReal, "commands"), true);
  return {
    ...(skillsDir === undefined ? {} : { skillsDir }),
    ...(commandsDir === undefined ? {} : { commandsDir }),
  };
}

async function scanSkillPackages(input: {
  readonly rootDir: string;
  readonly confinementRoot: string | undefined;
  readonly scope?: "project";
  readonly budget: ScanBudget;
}): Promise<ReadonlyArray<ProviderMention>> {
  let entries: ReadonlyArray<import("node:fs").Dirent>;
  try {
    entries = await readdir(input.rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const mentions: Array<ProviderMention> = [];
  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    if (
      mentions.length >= MAX_PROVIDER_MENTIONS ||
      input.budget.inspected >= MAX_INSPECTED_ENTRIES
    ) {
      break;
    }
    input.budget.inspected += 1;
    if (entry.name.startsWith(".")) continue;
    const packagePath = join(input.rootDir, entry.name);
    const packageReal =
      input.confinementRoot !== undefined
        ? await canonicalContainedDirectory(input.confinementRoot, packagePath)
        : await canonicalRealDirectory(packagePath, true);
    if (packageReal === undefined) continue;
    const skillPath = join(packageReal, "SKILL.md");
    const content = await readBoundedFile(skillPath, input.confinementRoot);
    if (content === undefined) continue;
    const meta = parseFrontmatter(content);
    if (meta.skip === true) continue;
    const rawName = (meta.name ?? entry.name).trim();
    if (!VALID_NAME.test(rawName) || rawName.length > 128) continue;
    mentions.push({
      kind: "skill",
      name: rawName,
      invocation: "/",
      ...(input.scope === undefined ? {} : { scope: input.scope }),
      ...(meta.description === undefined ? {} : { description: meta.description }),
    });
  }
  return mentions;
}

async function scanCommandFiles(input: {
  readonly rootDir: string;
  readonly confinementRoot: string | undefined;
  readonly scope?: "project";
  readonly budget: ScanBudget;
}): Promise<ReadonlyArray<ProviderMention>> {
  const mentions: Array<ProviderMention> = [];
  const visitedDirs = new Set<string>([input.rootDir]);
  const walk = async (directory: string, prefix: ReadonlyArray<string>, depth: number) => {
    if (
      mentions.length >= MAX_PROVIDER_MENTIONS ||
      input.budget.inspected >= MAX_INSPECTED_ENTRIES
    ) {
      return;
    }
    let entries: ReadonlyArray<import("node:fs").Dirent>;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
      if (
        mentions.length >= MAX_PROVIDER_MENTIONS ||
        input.budget.inspected >= MAX_INSPECTED_ENTRIES
      ) {
        break;
      }
      input.budget.inspected += 1;
      if (entry.name.startsWith(".")) continue;
      const fullPath = join(directory, entry.name);
      const isDirCandidate =
        entry.isDirectory() || (input.confinementRoot === undefined && entry.isSymbolicLink());
      if (isDirCandidate) {
        const childDir =
          input.confinementRoot !== undefined
            ? await canonicalContainedDirectory(input.confinementRoot, fullPath)
            : await canonicalRealDirectory(fullPath, true);
        if (childDir !== undefined) {
          if (depth < MAX_COMMAND_DEPTH && !visitedDirs.has(childDir)) {
            visitedDirs.add(childDir);
            await walk(childDir, [...prefix, entry.name], depth + 1);
          }
          continue;
        }
        // Account symlink that pointed to a regular `.md` file falls through below.
        if (entry.isDirectory()) continue;
      }
      if (!entry.name.toLowerCase().endsWith(".md")) continue;
      const content = await readBoundedFile(fullPath, input.confinementRoot);
      if (content === undefined) continue;
      const meta = parseFrontmatter(content);
      if (meta.skip === true) continue;
      // Claude Code command files derive their slash name strictly from the
      // relative path; frontmatter `name:` is ignored for commands.
      const base = entry.name.slice(0, -3);
      const rawName = (prefix.length === 0 ? base : `${prefix.join(":")}:${base}`).trim();
      if (!VALID_NAME.test(rawName) || rawName.length > 128) continue;
      mentions.push({
        kind: "skill",
        name: rawName,
        invocation: "/",
        ...(input.scope === undefined ? {} : { scope: input.scope }),
        ...(meta.description === undefined ? {} : { description: meta.description }),
      });
    }
  };
  await walk(input.rootDir, [], 0);
  return mentions;
}

function parseFrontmatter(content: string): ParsedSkillFrontmatter {
  const normalized = content.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) return {};
  const rest = normalized.slice(4);
  const closingMatch = /(?:^|\n)---(?:\n|$)/.exec(rest);
  // Conservative fail-closed handling: if frontmatter opened with `---` but
  // never closed within the 64 KiB read bound, skip the entry rather than
  // exposing a potentially `user-invocable: false` skill via fallback.
  if (closingMatch === null) return { skip: true };
  const block = rest.slice(0, closingMatch.index);
  if (block.trim().length === 0) return {};
  let parsed: unknown;
  try {
    parsed = parseYaml(block);
  } catch {
    return { skip: true };
  }
  if (parsed === null || parsed === undefined) return {};
  if (typeof parsed !== "object" || Array.isArray(parsed)) return { skip: true };

  let name: string | undefined;
  let description: string | undefined;
  for (const [rawKey, value] of Object.entries(parsed as Record<string, unknown>)) {
    const key = rawKey.toLowerCase();
    if (key === "user-invocable") {
      if (
        value === false ||
        (typeof value === "string" && value.trim().toLowerCase() === "false")
      ) {
        return { skip: true };
      }
    } else if (key === "name" && typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length > 0) name = trimmed;
    } else if (key === "description" && typeof value === "string") {
      const trimmed = value.replace(/\s+/gu, " ").trim();
      if (trimmed.length > 0) description = trimmed.slice(0, 512);
    }
  }
  return {
    ...(name === undefined ? {} : { name }),
    ...(description === undefined ? {} : { description }),
  };
}

async function canonicalRealDirectory(
  path: string,
  followSymlinks: boolean,
): Promise<string | undefined> {
  try {
    const resolved = resolve(path);
    const info = followSymlinks ? await stat(resolved) : await lstat(resolved);
    if ((!followSymlinks && info.isSymbolicLink()) || !info.isDirectory()) return undefined;
    return await realpath(resolved);
  } catch {
    return undefined;
  }
}

async function canonicalContainedDirectory(
  confinementRoot: string,
  candidate: string,
): Promise<string | undefined> {
  try {
    const info = await lstat(candidate);
    if (info.isSymbolicLink() || !info.isDirectory()) return undefined;
    const real = await realpath(candidate);
    return isWithin(confinementRoot, real) ? real : undefined;
  } catch {
    return undefined;
  }
}

async function readBoundedFile(
  path: string,
  confinementRoot: string | undefined,
): Promise<string | undefined> {
  try {
    if (confinementRoot !== undefined) {
      const linkInfo = await lstat(path);
      if (linkInfo.isSymbolicLink() || !linkInfo.isFile()) return undefined;
      const real = await realpath(path);
      if (!isWithin(confinementRoot, real)) return undefined;
      const handle = await open(real, fsConstants.O_RDONLY | O_NOFOLLOW_FLAG);
      try {
        const fdInfo = await handle.stat();
        if (!fdInfo.isFile() || fdInfo.dev !== linkInfo.dev || fdInfo.ino !== linkInfo.ino) {
          return undefined;
        }
        return await readBoundedHandle(handle, fdInfo.size);
      } finally {
        await handle.close();
      }
    }
    const targetInfo = await stat(path);
    if (!targetInfo.isFile()) return undefined;
    const real = await realpath(path);
    const handle = await open(real, fsConstants.O_RDONLY);
    try {
      const fdInfo = await handle.stat();
      if (!fdInfo.isFile()) return undefined;
      return await readBoundedHandle(handle, fdInfo.size);
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}

async function readBoundedHandle(
  handle: import("node:fs/promises").FileHandle,
  size: number,
): Promise<string | undefined> {
  const length = Math.min(size, MAX_FRONTMATTER_READ_BYTES);
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, 0);
  const slice = buffer.subarray(0, bytesRead);
  if (slice.includes(0)) return undefined;
  return slice.toString("utf8");
}

function isWithin(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\"));
}
