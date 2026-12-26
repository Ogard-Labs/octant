import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createSkillPackage, SkillCreatorError } from "./skillCreator";
import { SkillDiscoveryService } from "./skillDiscoveryService";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe("createSkillPackage", () => {
  it("writes a valid SKILL.md into personal skills and SkillDiscoveryService indexes it for review", async () => {
    const root = await makeTempDir("octant-skill-creator-");
    const userGlobalSkillsRoot = join(root, "home", ".agents", "skills");
    const projectRoot = join(root, "project");
    await mkdir(projectRoot, { recursive: true });

    const created = await createSkillPackage(
      {
        name: "release-notes",
        description: "Draft release notes\nfrom git commits",
        instructions: "Summarize merged PRs clearly.",
        target: { kind: "personal" },
      },
      { userGlobalSkillsRoot, resolveProjectRoot: () => undefined },
    );

    expect(created.skillName).toBe("release-notes");
    const raw = await readFile(created.skillPath, "utf8");
    expect(raw).toBe(
      "---\nname: release-notes\ndescription: Draft release notes from git commits\n---\n\nSummarize merged PRs clearly.\n",
    );

    const discovery = new SkillDiscoveryService({
      roots: {
        resolve: async () => [
          {
            workingDirectory: projectRoot,
            projectRoot,
            projectRef: "project-1",
            userGlobalSkillsRoot,
          },
        ],
      },
    });
    const catalog = await discovery.reconcile();
    const found = catalog.skills.find((entry) => entry.skill.name === "release-notes");
    expect(found?.skill.available).toBe(true);
    expect(found?.reviewed).toBe(false);
    expect(found?.effectiveState).toEqual({ kind: "blocked", reason: "review-required" });
    expect(found?.instructions).toContain("Summarize merged PRs clearly.");
  });

  it("writes a SKILL.md into a bound local Project's .agents/skills directory", async () => {
    const root = await makeTempDir("octant-skill-project-");
    const projectRoot = join(root, "repo");
    const projectId = "55000000-0000-4000-8000-000000000001" as never;
    await mkdir(projectRoot, { recursive: true });

    const created = await createSkillPackage(
      {
        name: "deploy-checklist",
        description: "Verify deployment steps",
        instructions: "Check migrations and health probes.",
        target: { kind: "project", projectId },
      },
      {
        userGlobalSkillsRoot: join(root, "home", ".agents", "skills"),
        resolveProjectRoot: (id) => (id === String(projectId) ? projectRoot : undefined),
      },
    );

    expect(created.skillPath).toContain(join(".agents", "skills", "deploy-checklist", "SKILL.md"));
    const content = await readFile(created.skillPath, "utf8");
    expect(content).toContain("name: deploy-checklist");
  });

  it("refuses overwriting an existing skill", async () => {
    const root = await makeTempDir("octant-skill-conflict-");
    const userGlobalSkillsRoot = join(root, "skills");
    await mkdir(join(userGlobalSkillsRoot, "existing-skill"), { recursive: true });
    await writeFile(join(userGlobalSkillsRoot, "existing-skill", "SKILL.md"), "existing", "utf8");

    await expect(
      createSkillPackage(
        {
          name: "existing-skill",
          description: "Duplicate",
          instructions: "Should not overwrite.",
          target: { kind: "personal" },
        },
        { userGlobalSkillsRoot, resolveProjectRoot: () => undefined },
      ),
    ).rejects.toMatchObject({ category: "conflict" });

    expect(await readFile(join(userGlobalSkillsRoot, "existing-skill", "SKILL.md"), "utf8")).toBe(
      "existing",
    );
  });

  it("refuses invalid skill names, missing projects, and symlinked .agents directories", async () => {
    const root = await makeTempDir("octant-skill-escape-");
    const outside = join(root, "outside");
    const projectRoot = join(root, "repo");
    const projectId = "55000000-0000-4000-8000-000000000002" as never;
    await mkdir(outside, { recursive: true });
    await mkdir(projectRoot, { recursive: true });
    await symlink(outside, join(projectRoot, ".agents"));

    await expect(
      createSkillPackage(
        {
          name: "../escape",
          description: "Bad name",
          instructions: "No.",
          target: { kind: "personal" },
        },
        { userGlobalSkillsRoot: join(root, "skills"), resolveProjectRoot: () => undefined },
      ),
    ).rejects.toBeInstanceOf(SkillCreatorError);

    await expect(
      createSkillPackage(
        {
          name: "valid-name",
          description: "Symlinked target",
          instructions: "No.",
          target: { kind: "project", projectId },
        },
        {
          userGlobalSkillsRoot: join(root, "skills"),
          resolveProjectRoot: () => projectRoot,
        },
      ),
    ).rejects.toMatchObject({ category: "invalid" });

    await expect(
      createSkillPackage(
        {
          name: "valid-name",
          description: "Missing project",
          instructions: "No.",
          target: { kind: "project", projectId },
        },
        {
          userGlobalSkillsRoot: join(root, "skills"),
          resolveProjectRoot: () => undefined,
        },
      ),
    ).rejects.toMatchObject({ category: "invalid" });
  });
});
