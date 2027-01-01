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
  it("discovers account skills and commands and derives command names strictly from file paths", async () => {
    const configDir = await makeTempDir();
    await mkdir(join(configDir, "skills", "deploy-check"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "deploy-check", "SKILL.md"),
      "---\nname: deploy-check\ndescription: Verify deployment readiness\n---\nInstructions here.\n",
    );
    await mkdir(join(configDir, "commands", "release"), { recursive: true });
    await writeFile(
      join(configDir, "commands", "release", "notes.md"),
      "---\nname: FancyIgnoredName\ndescription: Draft release notes\n---\nWrite release notes.\n",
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

  it("applies Claude precedence: account skills > Project skills > account commands > Project commands", async () => {
    const configDir = await makeTempDir();
    const projectRoot = await makeTempDir();
    await mkdir(join(configDir, "skills", "review"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "review", "SKILL.md"),
      "---\ndescription: Account review\n---\n",
    );
    await mkdir(join(projectRoot, ".claude", "skills", "review"), { recursive: true });
    await writeFile(
      join(projectRoot, ".claude", "skills", "review", "SKILL.md"),
      "---\ndescription: Project review\n---\n",
    );
    await mkdir(join(projectRoot, ".claude", "skills", "repo-only"), { recursive: true });
    await writeFile(
      join(projectRoot, ".claude", "skills", "repo-only", "SKILL.md"),
      "---\ndescription: Project skill\n---\n",
    );
    await mkdir(join(configDir, "commands"), { recursive: true });
    await writeFile(
      join(configDir, "commands", "repo-only.md"),
      "---\ndescription: Account command overridden by Project skill\n---\n",
    );
    await writeFile(
      join(configDir, "commands", "deploy.md"),
      "---\ndescription: Account deploy command\n---\n",
    );
    await mkdir(join(projectRoot, ".claude", "commands"), { recursive: true });
    await writeFile(
      join(projectRoot, ".claude", "commands", "deploy.md"),
      "---\ndescription: Project deploy command\n---\n",
    );
    await writeFile(
      join(projectRoot, ".claude", "commands", "ship.md"),
      "---\ndescription: Project ship command\n---\n",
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
        description: "Account review",
      },
      {
        kind: "skill",
        name: "repo-only",
        invocation: "/",
        scope: "project",
        description: "Project skill",
      },
      {
        kind: "skill",
        name: "deploy",
        invocation: "/",
        description: "Account deploy command",
      },
      {
        kind: "skill",
        name: "ship",
        invocation: "/",
        scope: "project",
        description: "Project ship command",
      },
    ]);
  });

  it("rejects symlinked .claude parents and escaping symlinks inside Projects while following linked account skills", async () => {
    const configDir = await makeTempDir();
    const sharedSkills = await makeTempDir();
    const projectRoot = await makeTempDir();
    const symlinkedClaudeProject = await makeTempDir();
    const outsideClaude = await makeTempDir();

    // Account symlinked skill (e.g. installed via `npx skills add`) should load.
    await mkdir(join(sharedSkills, "linked-account"), { recursive: true });
    await writeFile(
      join(sharedSkills, "linked-account", "SKILL.md"),
      "---\ndescription: Linked account skill\n---\n",
    );
    await mkdir(join(configDir, "skills"), { recursive: true });
    await symlink(
      join(sharedSkills, "linked-account"),
      join(configDir, "skills", "linked-account"),
    );

    // Project symlinked package escaping Project root must be rejected.
    await mkdir(join(projectRoot, ".claude", "skills"), { recursive: true });
    await symlink(
      join(sharedSkills, "linked-account"),
      join(projectRoot, ".claude", "skills", "escaped-pkg"),
    );

    // Project with symlinked `.claude` parent pointing outside must be rejected.
    await mkdir(join(outsideClaude, "skills", "escaped-parent"), { recursive: true });
    await writeFile(
      join(outsideClaude, "skills", "escaped-parent", "SKILL.md"),
      "---\ndescription: Escaped via .claude symlink\n---\n",
    );
    await symlink(outsideClaude, join(symlinkedClaudeProject, ".claude"));

    expect(await discoverClaudeNativeSkills({ configDirectory: configDir, projectRoot })).toEqual([
      {
        kind: "skill",
        name: "linked-account",
        invocation: "/",
        description: "Linked account skill",
      },
    ]);

    expect(await discoverClaudeNativeSkills({ projectRoot: symlinkedClaudeProject })).toEqual([]);
  });

  it("skips user-invocable: false (including inline YAML comments) and truncated frontmatter", async () => {
    const configDir = await makeTempDir();
    await mkdir(join(configDir, "skills", "hidden-plain"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "hidden-plain", "SKILL.md"),
      "---\nuser-invocable: false\ndescription: Internal only\n---\n",
    );
    await mkdir(join(configDir, "skills", "hidden-comment"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "hidden-comment", "SKILL.md"),
      "---\nuser-invocable: false # internal helper\ndescription: Internal comment\n---\n",
    );
    await mkdir(join(configDir, "skills", "oversized-header"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "oversized-header", "SKILL.md"),
      `---\ndescription: ${"x".repeat(70_000)}\nuser-invocable: false\n---\n`,
    );
    await mkdir(join(configDir, "skills", "hidden-spaced-fence"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "hidden-spaced-fence", "SKILL.md"),
      "---   \nuser-invocable: false\ndescription: Spaced fence hidden\n--- \n",
    );
    await mkdir(join(configDir, "skills", "hidden-non-strict-yaml"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "hidden-non-strict-yaml", "SKILL.md"),
      "---\nargument-hint: [pr-number] [priority]\nuser-invocable: false # internal\n---\n",
    );
    await mkdir(join(configDir, "skills", "hidden-bom"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "hidden-bom", "SKILL.md"),
      "\uFEFF---\nuser-invocable: false\ndescription: BOM hidden\n---\n",
    );
    await mkdir(join(configDir, "skills", "hidden-quoted-key"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "hidden-quoted-key", "SKILL.md"),
      '---\nargument-hint: [pr-number] [priority]\n"user-invocable": false\n---\n',
    );
    await mkdir(join(configDir, "skills", "visible-skill"), { recursive: true });
    await writeFile(
      join(configDir, "skills", "visible-skill", "SKILL.md"),
      "---\nuser-invocable: true # ok\ndescription: Visible\n---\n",
    );
    await mkdir(join(configDir, "commands"), { recursive: true });
    await writeFile(
      join(configDir, "commands", "fix-issue.md"),
      "---\nargument-hint: [pr-number] [priority]\ndescription: Fix an issue\n---\n",
    );
    await writeFile(
      join(configDir, "commands", "charts.md"),
      "---\ndescription: Use this. Triggers on: charts\n---\n",
    );

    const mentions = await discoverClaudeNativeSkills({ configDirectory: configDir });
    expect(mentions).toEqual([
      {
        kind: "skill",
        name: "visible-skill",
        invocation: "/",
        description: "Visible",
      },
      {
        kind: "skill",
        name: "charts",
        invocation: "/",
        description: "Use this. Triggers on: charts",
      },
      {
        kind: "skill",
        name: "fix-issue",
        invocation: "/",
        description: "Fix an issue",
      },
    ]);
  });

  it("bounds directory enumeration across oversized command folders", async () => {
    const configDir = await makeTempDir();
    const commandsDir = join(configDir, "commands");
    await mkdir(commandsDir, { recursive: true });
    // Create more than the 1,024-entry shared budget of non-markdown junk files.
    await Promise.all(
      Array.from({ length: 1_100 }, (_, index) =>
        writeFile(join(commandsDir, `noise-${String(index).padStart(4, "0")}.txt`), "x"),
      ),
    );
    const mentions = await discoverClaudeNativeSkills({ configDirectory: configDir });
    expect(mentions).toEqual([]);
  });
});
