import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CodeCheckoutId, CodeThreadId } from "@octant/contracts";
import type { CodeDirectoryPort, CodeDirectoryStat, CodeTestSourcePort } from "./codeDirectoryPort";
import { CodeSearchService } from "./codeSearchService";
import { createGitCheckout, linkInCheckout } from "./gitCheckoutFixture.test-support";

const threadId = "11111111-1111-4111-8111-111111111111" as CodeThreadId;
const checkoutId = "22222222-2222-4222-8222-222222222222" as CodeCheckoutId;
const rootPath = "/repo";

type FakeNode =
  | { readonly kind: "dir"; readonly children: ReadonlyArray<string> }
  | { readonly kind: "file"; readonly text: string }
  | { readonly kind: "binary"; readonly bytes: Uint8Array }
  | { readonly kind: "symlink"; readonly target: string };

/**
 * In-memory checkout so confinement, symlink escape, binary refusal and the
 * search budgets all run the real service without touching the host.
 */
function fakePort(nodes: Record<string, FakeNode>): CodeDirectoryPort & CodeTestSourcePort {
  const resolve = (path: string, followFinal: boolean, depth = 0): string => {
    if (depth > 16) throw new Error(`ELOOP ${path}`);
    const segments = path.split("/").filter((segment) => segment.length > 0);
    let current = "";
    for (const [index, segment] of segments.entries()) {
      const candidate = `${current}/${segment}`;
      const node = nodes[candidate];
      if (node === undefined) throw new Error(`ENOENT ${path}`);
      if (node.kind === "symlink" && (followFinal || index < segments.length - 1)) {
        const target = node.target.startsWith("/") ? node.target : `${current}/${node.target}`;
        current = resolve(target, true, depth + 1);
        continue;
      }
      current = candidate;
    }
    return current === "" ? "/" : current;
  };
  const bytesOf = (node: FakeNode): Uint8Array =>
    node.kind === "binary"
      ? node.bytes
      : new TextEncoder().encode(node.kind === "file" ? node.text : "");
  const statAt = (canonical: string): CodeDirectoryStat => {
    const node = nodes[canonical];
    if (node === undefined) throw new Error(`ENOENT ${canonical}`);
    return {
      isDirectory: node.kind === "dir",
      isFile: node.kind === "file" || node.kind === "binary",
      isSymbolicLink: node.kind === "symlink",
      size: node.kind === "dir" || node.kind === "symlink" ? 0 : bytesOf(node).byteLength,
      device: "1",
      inode: canonical,
    };
  };
  return {
    realpath: async (path) => resolve(path, true),
    lstat: async (path) => statAt(resolve(path, false)),
    stat: async (path) => statAt(resolve(path, true)),
    readlink: async (path) => {
      const node = nodes[resolve(path, false)];
      if (node?.kind !== "symlink") throw new Error(`EINVAL ${path}`);
      return node.target;
    },
    openDirectory: async (path) => {
      const canonical = resolve(path, false);
      const node = nodes[canonical];
      if (node === undefined) throw new Error(`ENOENT ${path}`);
      if (node.kind === "symlink") throw new Error(`ELOOP ${path}`);
      if (node.kind !== "dir") throw new Error(`ENOTDIR ${path}`);
      let offset = 0;
      return {
        stat: async () => statAt(canonical),
        read: async (maximumEntries) => {
          const batch = node.children.slice(offset, offset + Math.max(0, maximumEntries));
          offset += batch.length;
          return batch.map((name) => ({ name }));
        },
        close: async () => undefined,
      };
    },
    openFile: async (path) => {
      const canonical = resolve(path, false);
      const node = nodes[canonical];
      if (node === undefined) throw new Error(`ENOENT ${path}`);
      if (node.kind === "symlink") throw new Error(`ELOOP ${path}`);
      if (node.kind === "dir") throw new Error(`EISDIR ${path}`);
      const bytes = bytesOf(node);
      return {
        stat: async () => ({
          isFile: true,
          size: bytes.byteLength,
          device: "1",
          inode: canonical,
        }),
        read: async (maximumBytes) => bytes.subarray(0, Math.max(0, maximumBytes)),
        close: async () => undefined,
      };
    },
  };
}

function service(port: CodeDirectoryPort & CodeTestSourcePort, overrides = {}) {
  return new CodeSearchService({
    directoryPort: port,
    sourcePort: port,
    clock: () => "2026-08-14T08:00:00.000Z",
    ...overrides,
  });
}

const smallRepository = {
  "/repo": { kind: "dir", children: ["src", "README.md"] },
  "/repo/src": { kind: "dir", children: ["main.ts", "helper.ts"] },
  "/repo/src/main.ts": { kind: "file", text: "export const answer = 42;\nconsole.log(answer);\n" },
  "/repo/src/helper.ts": { kind: "file", text: "export function helper() {}\n" },
  "/repo/README.md": { kind: "file", text: "# Answer\n" },
} satisfies Record<string, FakeNode>;

describe("CodeSearchService", () => {
  it("finds files whose relative path matches, case-insensitively", async () => {
    const result = await service(fakePort(smallRepository)).search({
      threadId,
      checkoutId,
      rootPath,
      scope: "path",
      query: "MAIN",
    });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    expect(result.search.matches).toEqual([
      expect.objectContaining({ scope: "path", path: "src/main.ts" }),
    ]);
    expect(result.search.truncated).toBe(false);
  });

  it("reports where in a file the text was found, with the line as context", async () => {
    const result = await service(fakePort(smallRepository)).search({
      threadId,
      checkoutId,
      rootPath,
      scope: "content",
      query: "answer",
    });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    expect(result.search.matches).toEqual([
      expect.objectContaining({
        scope: "content",
        path: "README.md",
        line: 1,
        column: 3,
        preview: "# Answer",
      }),
      expect.objectContaining({
        scope: "content",
        path: "src/main.ts",
        line: 1,
        column: 14,
        preview: "export const answer = 42;",
      }),
      expect.objectContaining({ scope: "content", path: "src/main.ts", line: 2 }),
    ]);
  });

  it("searches the Project's extra folders and names the folder each match lies in", async () => {
    const result = await service(
      fakePort({
        ...smallRepository,
        "/notes": { kind: "dir", children: ["answer.md", "escape"] },
        "/notes/answer.md": { kind: "file", text: "the answer is here\n" },
        "/notes/escape": { kind: "symlink", target: "/secrets" },
        "/secrets": { kind: "dir", children: ["answer.env"] },
        "/secrets/answer.env": { kind: "file", text: "answer\n" },
      }),
    ).search({
      threadId,
      checkoutId,
      rootPath,
      extraFolders: ["/notes", "/missing"],
      scope: "content",
      query: "answer",
    });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    const inNotes = result.search.matches.filter((match) => "folder" in match);
    expect(inNotes).toEqual([
      expect.objectContaining({ path: "answer.md", folder: "/notes", line: 1 }),
    ]);
    expect(result.search.matches.some((match) => "folder" in match === false)).toBe(true);
    expect(JSON.stringify(result.search.matches)).not.toContain("/secrets");
  });

  it("never searches a path that escapes the checkout through a symlink", async () => {
    const result = await service(
      fakePort({
        "/repo": { kind: "dir", children: ["escape", "inside.ts"] },
        "/repo/escape": { kind: "symlink", target: "/secrets" },
        "/repo/inside.ts": { kind: "file", text: "token\n" },
        "/secrets": { kind: "dir", children: ["token.env"] },
        "/secrets/token.env": { kind: "file", text: "token\n" },
      }),
    ).search({ threadId, checkoutId, rootPath, scope: "content", query: "token" });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    expect(result.search.matches.map((match) => String(match.path))).toEqual(["inside.ts"]);
  });

  it("never descends into the directories the explorer also refuses", async () => {
    const result = await service(
      fakePort({
        "/repo": { kind: "dir", children: [".git", "node_modules", "app.ts"] },
        "/repo/.git": { kind: "dir", children: ["config"] },
        "/repo/.git/config": { kind: "file", text: "needle\n" },
        "/repo/node_modules": { kind: "dir", children: ["dep.js"] },
        "/repo/node_modules/dep.js": { kind: "file", text: "needle\n" },
        "/repo/app.ts": { kind: "file", text: "needle\n" },
      }),
    ).search({ threadId, checkoutId, rootPath, scope: "content", query: "needle" });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    expect(result.search.matches.map((match) => String(match.path))).toEqual(["app.ts"]);
  });

  it("skips a file that is not valid UTF-8 rather than reporting byte offsets", async () => {
    const result = await service(
      fakePort({
        "/repo": { kind: "dir", children: ["image.bin", "note.txt"] },
        "/repo/image.bin": { kind: "binary", bytes: new Uint8Array([0xff, 0xfe, 0x00, 0x41]) },
        "/repo/note.txt": { kind: "file", text: "A\n" },
      }),
    ).search({ threadId, checkoutId, rootPath, scope: "content", query: "A" });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    expect(result.search.matches.map((match) => String(match.path))).toEqual(["note.txt"]);
  });

  it("says the search is truncated rather than presenting a bounded walk as everything", async () => {
    const result = await service(fakePort(smallRepository), { maxMatches: 1 }).search({
      threadId,
      checkoutId,
      rootPath,
      scope: "content",
      query: "answer",
    });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    expect(result.search.matches).toHaveLength(1);
    expect(result.search.truncated).toBe(true);
  });

  it("stops a path search at the walk budget and says so, as a content search does", async () => {
    const result = await service(fakePort(smallRepository), { maxFiles: 2 }).search({
      threadId,
      checkoutId,
      rootPath,
      scope: "path",
      query: ".",
    });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    // The budget is spent on the file and the directory beside it, so the
    // directory's contents are never reached.
    expect(result.search.matches.map((match) => String(match.path))).toEqual(["README.md"]);
    expect(result.search.truncated).toBe(true);
  });

  it("spends the walk budget on directories, so an empty tree cannot be walked without limit", async () => {
    const emptyDirectories: Record<string, FakeNode> = {
      "/repo": { kind: "dir", children: ["a", "match.txt"] },
      "/repo/match.txt": { kind: "file", text: "" },
    };
    let parent = "/repo/a";
    for (let depth = 0; depth < 6; depth += 1) {
      emptyDirectories[parent] = { kind: "dir", children: ["a"] };
      parent = `${parent}/a`;
    }
    emptyDirectories[parent] = { kind: "dir", children: [] };

    const result = await service(fakePort(emptyDirectories), { maxFiles: 3 }).search({
      threadId,
      checkoutId,
      rootPath,
      scope: "path",
      query: "a",
    });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    // The empty directories spend the budget, so the walk stops before the file
    // that would otherwise have matched.
    expect(result.search.truncated).toBe(true);
    expect(result.search.matches).toEqual([]);
  });

  it("spends the walk budget on names that never resolve, not only on the ones that do", async () => {
    // Dangling and escaping links are the cheap half of a hostile tree: each
    // one costs a real confinement attempt and used to cost no budget at all,
    // so a directory could buy unbounded resolutions by listing names that
    // resolve to nothing.
    const danglingNames: Record<string, FakeNode> = {
      "/repo": { kind: "dir", children: ["gone-1", "gone-2", "gone-3", "match.txt"] },
      "/repo/match.txt": { kind: "file", text: "" },
    };

    const result = await service(fakePort(danglingNames), { maxFiles: 3 }).search({
      threadId,
      checkoutId,
      rootPath,
      scope: "path",
      query: "match",
    });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    expect(result.search.truncated).toBe(true);
    expect(result.search.matches).toEqual([]);
  });

  it("spends the walk budget on names the relative-path contract turns away", async () => {
    // The other half of a hostile tree: names that never become a path at all.
    // Deciding that is still work, so a directory of them must not be free —
    // otherwise the budget never trips and the walk runs to the end of the tree.
    const rejectedNames: Record<string, FakeNode> = {
      "/repo": { kind: "dir", children: ["../a", "../b", "a\\b", "match.txt"] },
      "/repo/match.txt": { kind: "file", text: "" },
    };

    const result = await service(fakePort(rejectedNames), { maxFiles: 3 }).search({
      threadId,
      checkoutId,
      rootPath,
      scope: "path",
      query: "match",
    });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    expect(result.search.truncated).toBe(true);
    expect(result.search.matches).toEqual([]);
  });

  it("says the search is truncated when a file is too large to read", async () => {
    const result = await service(fakePort(smallRepository), { maxFileBytes: 4 }).search({
      threadId,
      checkoutId,
      rootPath,
      scope: "content",
      query: "answer",
    });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    expect(result.search.truncated).toBe(true);
  });

  it("refuses an empty query instead of walking the whole repository", async () => {
    const result = await service(fakePort(smallRepository)).search({
      threadId,
      checkoutId,
      rootPath,
      scope: "path",
      query: "   ",
    });

    expect(result).toEqual({
      status: "failed",
      failure: { category: "invalid", message: "Code search query is invalid." },
    });
  });

  it("refuses a checkout root that is not an absolute path", async () => {
    const result = await service(fakePort(smallRepository)).search({
      threadId,
      checkoutId,
      rootPath: "repo",
      scope: "path",
      query: "main",
    });

    expect(result).toMatchObject({ status: "failed", failure: { category: "invalid" } });
  });
});

describe("CodeSearchService in a Git checkout", () => {
  const removals: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(removals.splice(0).map((remove) => remove()));
  });
  const live = () => new CodeSearchService({ clock: () => "2026-08-14T08:00:00.000Z" });

  async function repository(
    files: Record<string, string>,
    tracked: ReadonlyArray<string>,
  ): Promise<string> {
    const made = await createGitCheckout(files, { tracked });
    removals.push(made.remove);
    return made.root;
  }

  it("finds a tracked file three folders deep without truncating when ignored build output holds 6,000 files", async () => {
    const files: Record<string, string> = {
      ".gitignore": "build/\n",
      "a/b/c/target.ts": "export const needle = 1;\n",
    };
    for (let index = 0; index < 6_000; index += 1) files[`build/out/f${index}.js`] = "needle";
    const root = await repository(files, [".gitignore", "a/b/c/target.ts"]);

    const byPath = await live().search({
      threadId,
      checkoutId,
      rootPath: root,
      scope: "path",
      query: "target",
    });
    const byContent = await live().search({
      threadId,
      checkoutId,
      rootPath: root,
      scope: "content",
      query: "needle",
    });

    for (const result of [byPath, byContent]) {
      expect(result.status).toBe("searched");
      if (result.status !== "searched") return;
      expect(result.search.truncated).toBe(false);
      expect(result.search.matches.map((match) => String(match.path))).toEqual(["a/b/c/target.ts"]);
    }
  }, 30_000);

  it("returns 200 content matches and says the results are incomplete when more exist", async () => {
    const lines = Array.from({ length: 300 }, () => "needle").join("\n");
    const root = await repository({ "big.txt": lines }, ["big.txt"]);

    const result = await live().search({
      threadId,
      checkoutId,
      rootPath: root,
      scope: "content",
      query: "needle",
    });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    expect(result.search.matches).toHaveLength(200);
    expect(result.search.truncated).toBe(true);
  });

  it("yields no content match for a symlink to a file outside the checkout", async () => {
    const outside = await repository({ "secret.txt": "needle\n" }, []);
    const root = await repository({ "real.ts": "nothing\n" }, ["real.ts"]);
    await linkInCheckout(root, "escape.txt", join(outside, "secret.txt"));

    const result = await live().search({
      threadId,
      checkoutId,
      rootPath: root,
      scope: "content",
      query: "needle",
    });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    expect(result.search.matches).toEqual([]);
  });

  it("finds a tracked link that resolves inside the checkout when searching by path", async () => {
    const root = await repository({ "AGENTS.md": "rules\n" }, ["AGENTS.md"]);
    await linkInCheckout(root, "CLAUDE.md", "AGENTS.md");

    const result = await live().search({
      threadId,
      checkoutId,
      rootPath: root,
      scope: "path",
      query: "claude",
    });

    expect(result.status).toBe("searched");
    if (result.status !== "searched") return;
    expect(result.search.matches.map((match) => String(match.path))).toEqual(["CLAUDE.md"]);
  });

  it("never shows a preview from a protected file", async () => {
    const root = await repository(
      {
        ".ssh/id_ed25519": "needle private key\n",
        ".ssh/id_ed25519.pub": "needle public key\n",
        "src/a.ts": "needle\n",
      },
      [".ssh/id_ed25519", ".ssh/id_ed25519.pub", "src/a.ts"],
    );
    const home = process.env["HOME"];
    process.env["HOME"] = root;
    try {
      const result = await live().search({
        threadId,
        checkoutId,
        rootPath: root,
        scope: "content",
        query: "needle",
      });

      expect(result.status).toBe("searched");
      if (result.status !== "searched") return;
      const paths = result.search.matches.map((match) => String(match.path));
      expect(paths).toContain("src/a.ts");
      expect(paths).not.toContain(".ssh/id_ed25519");
    } finally {
      if (home === undefined) delete process.env["HOME"];
      else process.env["HOME"] = home;
    }
  });
});
