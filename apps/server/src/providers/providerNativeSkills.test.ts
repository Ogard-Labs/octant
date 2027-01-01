import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discoverClaudeNativeSkills } from "./providerNativeSkills";

const dirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "octant-claude-native-skills-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("discoverClaudeNativeSkills", () => {
  it("discovers account skills and commands before any session starts", async () => {
    const configDir = await makeTempDir();
    await mkdir(join(configDir, "skills", "deploy-check"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "deploy-check", "SKILL.md"),
      "---\nname: deploy-check\ndescription: Verify deployment readiness\n---\nInstructions here.\n",
    );
    await mkdir(join(configDir, "commands", "release"), { recursive: true });
    await writeFile(
      join(configDir, "commands", "release", "notes.md"),
      "---\ndescription: Draft release notes\n---\nWrite release notes.\n",
    );

    const mentions = await discoverClaudeNativeSkills({ configDirectory: configDir });
    expect(mentions).toEqual([
      {
        kind: "skill",
        name: "deploy-check",
        invocation: "/",
        description: "Verify deployment readiness",
      },
      {
        kind: "skill",
        name: "release:notes",
        invocation: "/",
        description: "Draft release notes",
      },
    ]);
  });

  it("returns Project skills ahead of account skills and lets Project win deduplication", async () => {
    const configDir = await makeTempDir();
    const projectRoot = await makeTempDir();
    await mkdir(join(configDir, "skills", "review"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "review", "SKILL.md"),
      "---\ndescription: Account review\n---\n",
    );
    await mkdir(join(configDir, "skills", "account-only"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "account-only", "SKILL.md"),
      "---\ndescription: Account only\n---\n",
    );
    await mkdir(join(projectRoot, ".claude", "skills", "review"), { recursive: true });
    await writeFile(
      join(projectRoot, ".claude", "skills", "review", "SKILL.md"),
      "---\ndescription: Project review\n---\n",
    );

    const mentions = await discoverClaudeNativeSkills({
      configDirectory: configDir,
      projectRoot,
    });
    expect(mentions).toEqual([
      {
        kind: "skill",
        name: "review",
        invocation: "/",
        scope: "project",
        description: "Project review",
      },
      {
        kind: "skill",
        name: "account-only",
        invocation: "/",
        description: "Account only",
      },
    ]);
  });

  it("skips non-user-invocable skills and symlinked entries escaping the root", async () => {
    const configDir = await makeTempDir();
    const outside = await makeTempDir();
    await mkdir(join(outside, "escaped"), { recursive: true });
    await writeFile(join(outside, "escaped", "SKILL.md"), "---\ndescription: Escaped\n---\n");
    await mkdir(join(configDir, "skills", "hidden-skill"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "hidden-skill", "SKILL.md"),
      "---\nuser-invocable: false\ndescription: Internal only\n---\n",
    );
    await symlink(join(outside, "escaped"), join(configDir, "skills", "escaped"));

    const mentions = await discoverClaudeNativeSkills({ configDirectory: configDir });
    expect(mentions).toEqual([]);
  });
});
