import { open, lstat, readdir, realpath } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { MAX_PROVIDER_MENTIONS, type ProviderMention } from "@octant/contracts";

const VALID_NAME = /^[A-Za-z0-9][A-Za-z0-9:_.-]*$/u;
const MAX_FRONTMATTER_READ_BYTES = 64 * 1024;
const MAX_COMMAND_DEPTH = 2;

interface ParsedSkillFrontmatter {
  readonly name?: string;
  readonly description?: string;
  readonly userInvocable?: boolean;
}

/**
 * Discovers Claude Code's own user and Project skills and slash commands from
 * `<configDirectory>/skills`, `<configDirectory>/commands`, and (when
 * `projectRoot` is given) `<projectRoot>/.claude/skills` and
 * `<projectRoot>/.claude/commands`.
 *
 * Non-executing and read-only: reads at most the frontmatter header of each
 * markdown file, refuses symlinks that escape the scanned root, and never
 * spawns the CLI. Project skills win deduplication when a Project and account
 * skill share a name.
 */
export async function discoverClaudeNativeSkills(input: {
  readonly configDirectory?: string;
  readonly projectRoot?: string;
}): Promise<ReadonlyArray<ProviderMention>> {
  const found = new Map<string, ProviderMention>();
  const add = (mention: ProviderMention) => {
    const key = mention.name.toLowerCase();
    if (found.size < MAX_PROVIDER_MENTIONS && !found.has(key)) found.set(key, mention);
  };

  if (input.projectRoot !== undefined) {
    const claudeDir = join(input.projectRoot, ".claude");
    for (const mention of await scanSkillPackages(join(claudeDir, "skills"), "project")) {
      add(mention);
    }
    for (const mention of await scanCommandFiles(join(claudeDir, "commands"), "project")) {
      add(mention);
    }
  }

  if (input.configDirectory !== undefined) {
    for (const mention of await scanSkillPackages(join(input.configDirectory, "skills"))) {
      add(mention);
    }
    for (const mention of await scanCommandFiles(join(input.configDirectory, "commands"))) {
      add(mention);
    }
  }

  return [...found.values()];
}

async function scanSkillPackages(
  rootPath: string,
  scope?: "project",
): Promise<ReadonlyArray<ProviderMention>> {
  const root = await canonicalDirectory(rootPath);
  if (root === undefined) return [];
  let entries: ReadonlyArray<import("node:fs").Dirent>;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const mentions: Array<ProviderMention> = [];
  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    if (mentions.length >= MAX_PROVIDER_MENTIONS) break;
    if (entry.name.startsWith(".")) continue;
    const packagePath = join(root, entry.name);
    const packageReal = await canonicalContainedDirectory(root, packagePath);
    if (packageReal === undefined) continue;
    const skillPath = join(packageReal, "SKILL.md");
    const content = await readBoundedContainedFile(packageReal, skillPath);
    if (content === undefined) continue;
    const meta = parseFrontmatter(content);
    if (meta.userInvocable === false) continue;
    const rawName = (meta.name ?? entry.name).trim();
    if (!VALID_NAME.test(rawName) || rawName.length > 128) continue;
    mentions.push({
      kind: "skill",
      name: rawName,
      invocation: "/",
      ...(scope === undefined ? {} : { scope }),
      ...(meta.description === undefined ? {} : { description: meta.description }),
    });
  }
  return mentions;
}

async function scanCommandFiles(
  rootPath: string,
  scope?: "project",
): Promise<ReadonlyArray<ProviderMention>> {
  const root = await canonicalDirectory(rootPath);
  if (root === undefined) return [];
  const mentions: Array<ProviderMention> = [];
  const walk = async (directory: string, prefix: ReadonlyArray<string>, depth: number) => {
    if (mentions.length >= MAX_PROVIDER_MENTIONS) return;
    let entries: ReadonlyArray<import("node:fs").Dirent>;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
      if (mentions.length >= MAX_PROVIDER_MENTIONS) break;
      if (entry.name.startsWith(".")) continue;
      const fullPath = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (depth >= MAX_COMMAND_DEPTH) continue;
        const childDir = await canonicalContainedDirectory(root, fullPath);
        if (childDir !== undefined) {
          await walk(childDir, [...prefix, entry.name], depth + 1);
        }
        continue;
      }
      if (!entry.name.toLowerCase().endsWith(".md")) continue;
      const content = await readBoundedContainedFile(root, fullPath);
      if (content === undefined) continue;
      const meta = parseFrontmatter(content);
      if (meta.userInvocable === false) continue;
      const base = entry.name.slice(0, -3);
      const fallbackName = prefix.length === 0 ? base : `${prefix.join(":")}:${base}`;
      const rawName = (meta.name ?? fallbackName).trim().replace(/^\//u, "");
      if (!VALID_NAME.test(rawName) || rawName.length > 128) continue;
      mentions.push({
        kind: "skill",
        name: rawName,
        invocation: "/",
        ...(scope === undefined ? {} : { scope }),
        ...(meta.description === undefined ? {} : { description: meta.description }),
      });
    }
  };
  await walk(root, [], 0);
  return mentions;
}

function parseFrontmatter(content: string): ParsedSkillFrontmatter {
  const normalized = content.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) return {};
  const closing = normalized.indexOf("\n---", 4);
  if (closing < 0) return {};
  const block = normalized.slice(4, closing);
  let name: string | undefined;
  let description: string | undefined;
  let userInvocable: boolean | undefined;
  const lines = block.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const match = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
    if (match === null) continue;
    const key = match[1]?.toLowerCase();
    let value = (match[2] ?? "").trim();
    if (
      (value === ">" || value === "|" || value === ">-" || value === "|-") &&
      i + 1 < lines.length
    ) {
      const folded: Array<string> = [];
      while (i + 1 < lines.length && /^[ \t]+/.test(lines[i + 1] ?? "")) {
        i += 1;
        folded.push((lines[i] ?? "").trim());
      }
      value = folded.join(" ").trim();
    } else if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1).trim();
    }
    if (key === "name" && value.length > 0) name = value;
    else if (key === "description" && value.length > 0) description = value.slice(0, 512);
    else if (key === "user-invocable") {
      if (value.toLowerCase() === "false") userInvocable = false;
      else if (value.toLowerCase() === "true") userInvocable = true;
    }
  }
  return {
    ...(name === undefined ? {} : { name }),
    ...(description === undefined ? {} : { description }),
    ...(userInvocable === undefined ? {} : { userInvocable }),
  };
}

async function canonicalDirectory(path: string): Promise<string | undefined> {
  try {
    const resolved = resolve(path);
    const stat = await lstat(resolved);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return undefined;
    return await realpath(resolved);
  } catch {
    return undefined;
  }
}

async function canonicalContainedDirectory(
  root: string,
  candidate: string,
): Promise<string | undefined> {
  try {
    const stat = await lstat(candidate);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return undefined;
    const real = await realpath(candidate);
    return isWithin(root, real) ? real : undefined;
  } catch {
    return undefined;
  }
}

async function readBoundedContainedFile(root: string, path: string): Promise<string | undefined> {
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink() || !stat.isFile()) return undefined;
    const real = await realpath(path);
    if (!isWithin(root, real)) return undefined;
    const handle = await open(real, "r");
    try {
      const length = Math.min(stat.size, MAX_FRONTMATTER_READ_BYTES);
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, 0);
      const slice = buffer.subarray(0, bytesRead);
      if (slice.includes(0)) return undefined;
      return slice.toString("utf8");
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}

function isWithin(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith("../") && !rel.startsWith("..\\"));
}
