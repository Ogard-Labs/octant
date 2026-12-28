import { lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { CreateSkillRequest } from "@octant/contracts/extension-rpc";

const SKILL_NAME_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;

export class SkillCreatorError extends Error {
  override readonly name = "SkillCreatorError";
  readonly category: "invalid" | "conflict" | "unavailable" | "failed";

  constructor(category: SkillCreatorError["category"], message: string) {
    super(message);
    this.category = category;
  }
}

export interface CreateSkillTargetRoots {
  readonly userGlobalSkillsRoot: string;
  readonly resolveProjectRoot: (projectId: string) => string | undefined;
}

/**
 * Writes a new `SKILL.md` package into `~/.agents/skills/<name>/` or a bound
 * local Work/Code Project's `.agents/skills/<name>/`. Refuses symlink escapes
 * and never overwrites an existing skill folder or file.
 */
export async function createSkillPackage(
  request: CreateSkillRequest,
  roots: CreateSkillTargetRoots,
): Promise<{ readonly skillName: string; readonly skillPath: string }> {
  const name = request.name.trim();
  if (!SKILL_NAME_PATTERN.test(name)) {
    throw new SkillCreatorError(
      "invalid",
      "Use lowercase letters, digits, and hyphens, starting with a letter.",
    );
  }
  const description = sanitizeFrontmatterValue(request.description);
  if (description.length === 0) {
    throw new SkillCreatorError("invalid", "Give the skill a short description.");
  }
  const instructions = request.instructions.trim();
  if (instructions.length === 0 || instructions.includes("\0")) {
    throw new SkillCreatorError("invalid", "Enter instructions for the skill.");
  }

  let skillsRoot: string;
  let boundRoot: string | undefined;
  if (request.target.kind === "personal") {
    skillsRoot = resolve(roots.userGlobalSkillsRoot);
  } else {
    const projectRoot = roots.resolveProjectRoot(String(request.target.projectId));
    if (projectRoot === undefined) {
      throw new SkillCreatorError(
        "invalid",
        "Choose an active Project with a local folder on this computer.",
      );
    }
    boundRoot = await assertRealDirectory(projectRoot, "Project folder is unavailable.");
    const agentsDir = join(boundRoot, ".agents");
    await ensureDirectoryWithoutSymlink(agentsDir, boundRoot);
    skillsRoot = join(agentsDir, "skills");
  }

  await ensureDirectoryWithoutSymlink(skillsRoot, boundRoot);
  const canonicalSkillsRoot = await assertRealDirectory(skillsRoot, "Skill folder is unavailable.");
  if (boundRoot !== undefined && !isWithin(boundRoot, canonicalSkillsRoot)) {
    throw new SkillCreatorError("invalid", "Skill folder resolves outside the Project.");
  }

  const packageDir = join(canonicalSkillsRoot, name);
  if (!isWithin(canonicalSkillsRoot, packageDir) || dirname(packageDir) !== canonicalSkillsRoot) {
    throw new SkillCreatorError("invalid", "Skill name resolves outside the skill folder.");
  }

  try {
    await mkdir(packageDir, { mode: 0o755 });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw new SkillCreatorError(
        "conflict",
        `A skill named "${name}" already exists in this folder.`,
      );
    }
    throw new SkillCreatorError("failed", "The skill folder could not be created.");
  }

  const skillPath = join(packageDir, "SKILL.md");
  const content = `---\nname: ${name}\ndescription: ${description}\n---\n\n${instructions}\n`;
  try {
    await writeFile(skillPath, content, { flag: "wx", mode: 0o600, encoding: "utf8" });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw new SkillCreatorError(
        "conflict",
        `A skill named "${name}" already exists in this folder.`,
      );
    }
    throw new SkillCreatorError("failed", "SKILL.md could not be written.");
  }

  return { skillName: name, skillPath };
}

/** Keeps frontmatter strictly single-line and free of control characters. */
function sanitizeFrontmatterValue(raw: string): string {
  return raw
    .replace(/[\r\n\0]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function assertRealDirectory(path: string, message: string): Promise<string> {
  try {
    const resolved = resolve(path);
    const info = await lstat(resolved);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new SkillCreatorError("invalid", message);
    }
    const canonical = await realpath(resolved);
    if (!(await lstat(canonical)).isDirectory()) {
      throw new SkillCreatorError("invalid", message);
    }
    return canonical;
  } catch (error) {
    if (error instanceof SkillCreatorError) throw error;
    throw new SkillCreatorError("invalid", message);
  }
}

async function ensureDirectoryWithoutSymlink(
  directory: string,
  boundRoot: string | undefined,
): Promise<void> {
  const resolved = resolve(directory);
  if (boundRoot !== undefined && !isWithin(boundRoot, resolved)) {
    throw new SkillCreatorError("invalid", "Skill folder resolves outside the Project.");
  }
  const existing = await lstat(resolved).catch(() => undefined);
  if (existing !== undefined) {
    if (existing.isSymbolicLink() || !existing.isDirectory()) {
      throw new SkillCreatorError("invalid", "Skill folder cannot be a symbolic link or a file.");
    }
    const canonical = await realpath(resolved);
    if (boundRoot !== undefined && !isWithin(boundRoot, canonical)) {
      throw new SkillCreatorError("invalid", "Skill folder resolves outside the Project.");
    }
    return;
  }
  if (boundRoot === undefined) {
    // Check parent if it exists so ~/.agents itself cannot be a symlinked root.
    const parent = dirname(resolved);
    const parentStat = await lstat(parent).catch(() => undefined);
    if (parentStat !== undefined && (parentStat.isSymbolicLink() || !parentStat.isDirectory())) {
      throw new SkillCreatorError(
        "invalid",
        "Skill folder parent cannot be a symbolic link or a file.",
      );
    }
  }
  await mkdir(resolved, { recursive: true, mode: 0o755 });
  const created = await lstat(resolved);
  if (created.isSymbolicLink() || !created.isDirectory()) {
    throw new SkillCreatorError("invalid", "Skill folder could not be verified.");
  }
  const canonical = await realpath(resolved);
  if (boundRoot !== undefined && !isWithin(boundRoot, canonical)) {
    throw new SkillCreatorError("invalid", "Skill folder resolves outside the Project.");
  }
}

function isWithin(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (!isAbsolute(rel) && !rel.split(/[\\/]/).includes(".."));
}
