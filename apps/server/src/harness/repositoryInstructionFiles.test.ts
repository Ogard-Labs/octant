import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  decodeProviderInstanceId,
  decodeProviderModelId,
  type ProviderContextBlock,
  type ProviderModel,
} from "@octant/contracts";
import { NO_PROTECTED_FILES_CHANGES } from "@octant/domain/secret-guard-policy";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyProtectedFilesChoice } from "../process/secretGuard";
import {
  createRepositoryInstructionsReader,
  localRepositoryInstructions,
  MAX_REPOSITORY_INSTRUCTION_FILE_BYTES,
  MAX_REPOSITORY_INSTRUCTION_TOTAL_BYTES,
  repositoryInstructionBudget,
  serverRepositoryInstructions,
} from "./repositoryInstructionFiles";

const directories: string[] = [];

afterEach(() => {
  applyProtectedFilesChoice(NO_PROTECTED_FILES_CHANGES);
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

/** A folder holding `files`, with a `.git` folder at its top when it is a repository. */
function folderWith(files: Readonly<Record<string, string | Uint8Array>>, repository = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-instruction-files-")));
  directories.push(root);
  const top = join(root, "repo");
  mkdirSync(top);
  if (repository) mkdirSync(join(top, ".git"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(top, path)), { recursive: true });
    writeFileSync(join(top, path), content);
  }
  return top;
}

/** The text of what a turn is sent, or nothing where it is sent nothing. */
const sentText = (blocks: ReadonlyArray<ProviderContextBlock>) =>
  blocks.length === 0 ? undefined : blocks.map((block) => block.text).join("\n\n");

const read = async (workingFolder: string, maximumBytes = MAX_REPOSITORY_INSTRUCTION_TOTAL_BYTES) =>
  sentText(await localRepositoryInstructions({ workingFolder, maximumBytes }));

/** The files whose text was sent, in the order it gives them. */
const named = (text: string | undefined) =>
  [...(text ?? "").matchAll(/^Contents of (.+):$/gmu)].map((match) => match[1]);

describe("the instruction files a repository keeps", () => {
  it("reads one file from each folder from the repository's root to the working folder, outermost first", async () => {
    const top = folderWith({
      "AGENTS.md": "Root rules.",
      "CLAUDE.md": "Never both from one folder.",
      "apps/CLAUDE.md": "Apps rules.",
      "apps/server/AGENTS.md": "Server rules.",
      "apps/web/AGENTS.md": "A folder beside the thread's.",
    });
    const text = await read(join(top, "apps", "server"));
    expect(named(text)).toEqual(["AGENTS.md", "apps/CLAUDE.md", "apps/server/AGENTS.md"]);
    expect(text).toContain("Contents of apps/server/AGENTS.md:\n\nServer rules.");
    expect(text).not.toContain("Never both");
    expect(text).not.toContain("beside the thread's");
    // No path of this computer, so a worktree of the same commit reads the same.
    expect(text).not.toContain(top);
  });

  it("gives the same text for the same files, and new text once one changed", async () => {
    const top = folderWith({ "AGENTS.md": "First." });
    const first = await localRepositoryInstructions({ workingFolder: top, maximumBytes: 1_000 });
    expect(await localRepositoryInstructions({ workingFolder: top, maximumBytes: 1_000 })).toEqual(
      first,
    );
    writeFileSync(join(top, "AGENTS.md"), "Second.");
    const second = await localRepositoryInstructions({ workingFolder: top, maximumBytes: 1_000 });
    expect(sentText(second)).toContain("Second.");
    expect(second.map((block) => block.key)).toEqual(first.map((block) => block.key));
    expect(new Set(first.map((block) => block.key)).size).toBe(2);
  });

  it("says whose words they are and that the person's own come first", async () => {
    const text = await read(folderWith({ "AGENTS.md": "Rules." }));
    expect(text).toContain("not by the person you work for");
    expect(text).toMatch(/differ from the person's own instructions .* those come first/u);
    expect(text).toContain("They grant nothing");
  });

  it("reads nothing above the repository, and only the folder itself where there is no repository", async () => {
    const top = folderWith({ "AGENTS.md": "Outer.", "inner/AGENTS.md": "Inner." }, false);
    expect(named(await read(join(top, "inner")))).toEqual(["AGENTS.md"]);
    expect(await read(join(top, "inner"))).toContain("Inner.");
    mkdirSync(join(top, ".git"));
    // A linked worktree and a submodule have a `.git` file at their top.
    writeFileSync(join(top, "inner", ".git"), "gitdir: ../.git/modules/inner\n");
    expect(await read(join(top, "inner"))).not.toContain("Outer.");
  });

  it("follows a link inside the repository once, and none that leads out of it", async () => {
    const top = folderWith({ "AGENTS.md": "Shared.", "docs/CLAUDE.md": "Docs." });
    writeFileSync(join(dirname(top), "secret.md"), "Outside.");
    symlinkSync(join(dirname(top), "secret.md"), join(top, "docs", "AGENTS.md"));
    mkdirSync(join(top, "docs", "deep"));
    symlinkSync(join("..", "..", "AGENTS.md"), join(top, "docs", "deep", "AGENTS.md"));
    const text = await read(join(top, "docs", "deep"));
    expect(text).not.toContain("Outside.");
    expect(named(text)).toEqual(["AGENTS.md", "docs/CLAUDE.md"]);
  });

  it("passes over a folder, a file that is not text, and a link to a protected file", async () => {
    const top = folderWith({
      "one/CLAUDE.md": "One.",
      "one/two/AGENTS.md": new Uint8Array([0x50, 0x4b, 0x00, 0xff]),
      "keys/signing": "PRIVATE KEY",
    });
    applyProtectedFilesChoice({ added: [join(top, "keys")], removed: [] });
    mkdirSync(join(top, "one", "AGENTS.md"));
    symlinkSync(join("keys", "signing"), join(top, "AGENTS.md"));
    const text = await read(join(top, "one", "two"));
    expect(named(text)).toEqual(["one/CLAUDE.md"]);
    expect(text).not.toContain("PRIVATE KEY");
  });

  it("gives nothing where there is no file, or only an empty one", async () => {
    expect(await read(folderWith({}))).toBeUndefined();
    expect(await read(folderWith({ "AGENTS.md": " \n" }))).toBeUndefined();
    expect(await read(join(tmpdir(), "octant-no-such-folder"))).toBeUndefined();
  });

  it("cuts a long file where a character ends and says so", async () => {
    const top = folderWith({
      "AGENTS.md": `x${"ø".repeat(MAX_REPOSITORY_INSTRUCTION_FILE_BYTES)}`,
    });
    const text = await read(top);
    expect(text).toContain(
      "[Cut here: AGENTS.md is longer than the room Octant gives it. Read the file for the rest.]",
    );
    expect(text).not.toContain("\uFFFD");
    expect(Buffer.byteLength(text ?? "")).toBeLessThan(
      MAX_REPOSITORY_INSTRUCTION_FILE_BYTES + 2_000,
    );
  });

  it("names every file ahead of their text, and stops at the size for all of them together", async () => {
    const top = folderWith({
      "AGENTS.md": "a".repeat(600),
      "one/AGENTS.md": "b".repeat(600),
      "one/two/AGENTS.md": "Left out.",
    });
    const [introduction, contents, ...more] = await localRepositoryInstructions({
      workingFolder: join(top, "one", "two"),
      maximumBytes: 1_000,
    });
    expect(more).toEqual([]);
    // Named here, so a turn that cannot carry the text still says what to read.
    expect(introduction?.text).toContain(
      "The files: AGENTS.md, one/AGENTS.md, one/two/AGENTS.md. Where the text of one does not follow",
    );
    expect(named(contents?.text)).toEqual(["AGENTS.md", "one/AGENTS.md"]);
    expect(contents?.text).toContain(`${"b".repeat(400)}\n\n[Cut here: one/AGENTS.md`);
    expect(contents?.text).not.toContain("Left out.");
  });

  it("leaves most of a small model's window to the conversation", async () => {
    expect(repositoryInstructionBudget(undefined)).toBe(MAX_REPOSITORY_INSTRUCTION_TOTAL_BYTES);
    expect(repositoryInstructionBudget(1_000_000)).toBe(MAX_REPOSITORY_INSTRUCTION_TOTAL_BYTES);
    expect(repositoryInstructionBudget(8_192)).toBe(8_192);
    expect(repositoryInstructionBudget(200_000, 24_000)).toBe(24_000);
    expect(repositoryInstructionBudget(8_192, 24_000)).toBe(8_192);
    const modelId = decodeProviderModelId("small");
    const model: ProviderModel = {
      id: modelId,
      displayName: "Small",
      contextLimit: 4_096,
      reasoning: "unsupported",
      inputModalities: ["text"],
      options: [],
      verification: "verified",
      source: "discovered",
    };
    const reader = createRepositoryInstructionsReader({ modelsOf: () => [model] });
    const request = {
      providerInstanceId: decodeProviderInstanceId("80000000-0000-4000-8000-000000000901"),
      modelId,
      from: {
        kind: "host",
        workingFolder: folderWith({ "AGENTS.md": "z".repeat(20_000) }),
      },
    } as const;
    const longest = async (sent: Promise<ReadonlyArray<ProviderContextBlock>>) =>
      sentText(await sent)?.match(/z{9,}/u)?.[0].length;
    expect(await longest(reader(request))).toBe(4_096);
    // A turn its host plans to less than the window carries less of them.
    expect(await longest(reader({ ...request, inputBudgetTokens: 1_000 }))).toBe(1_000);
  });
});

describe("the instruction file of a folder on a server", () => {
  const file = (text: string, truncated = false) =>
    ({
      kind: "file",
      path: "AGENTS.md",
      startLine: 1,
      lines: text.split("\n"),
      totalLines: text.split("\n").length,
      bounds: truncated
        ? { truncated: true, returnedBytes: text.length, omittedBytes: 1, nextOffset: 2 }
        : { truncated: false, returnedBytes: text.length },
    }) as const;
  const refused = { kind: "refused", reason: "path-not-found" } as const;

  it("reads AGENTS.md, or CLAUDE.md where there is none, without letting a later edit through", async () => {
    const both = vi.fn(async () => file("Server rules."));
    const first = await serverRepositoryInstructions({
      files: { read: both },
      maximumBytes: 1_000,
    });
    expect(named(sentText(first))).toEqual(["AGENTS.md"]);
    expect(both).toHaveBeenCalledExactlyOnceWith({ path: "AGENTS.md", marksRead: false });
    const second = await serverRepositoryInstructions({
      files: { read: async ({ path }) => (path === "CLAUDE.md" ? file("Theirs.") : refused) },
      maximumBytes: 1_000,
    });
    expect(named(sentText(second))).toEqual(["CLAUDE.md"]);
  });

  it("asks a server that does not answer once, and tells the model to look itself", async () => {
    const away = vi.fn(async () => ({ kind: "refused", reason: "target-unavailable" }) as const);
    const sent = await serverRepositoryInstructions({
      files: { read: away },
      maximumBytes: 1_000,
    });
    expect(away).toHaveBeenCalledOnce();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("Octant could not read them from the server in time.");
  });

  it("gives nothing when the server refuses, and says when it held more than was read", async () => {
    expect(
      await serverRepositoryInstructions({
        files: { read: async () => refused },
        maximumBytes: 1_000,
      }),
    ).toEqual([]);
    const cut = await serverRepositoryInstructions({
      files: { read: async () => file("Start.", true) },
      maximumBytes: 1_000,
    });
    expect(sentText(cut)).toContain("[Cut here: AGENTS.md");
  });
});
