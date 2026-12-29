import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeCodeCheckoutId, decodeCodeRelativePath } from "@octant/contracts/checkout-threads";
import {
  decodeCodeOperationId,
  type CodeLineAttributionQuery,
} from "@octant/contracts/code-operations";
import { LineAttribution, type AttributionCapture } from "./lineAttribution";

const threadId = decodeThreadId("e80d1373-7032-45f5-9e10-3a9a15544100");
const checkoutId = decodeCodeCheckoutId("e80d1373-7032-45f5-9e10-3a9a15544101");
const path = decodeCodeRelativePath("code.txt");
const at = "2026-12-02T12:00:00.000Z" as AttributionCapture["at"];
const operationId = (index: number) =>
  decodeCodeOperationId(`e80d1373-7032-45f5-9e10-${String(index).padStart(12, "0")}`);

async function withGit(run: (fixture: Awaited<ReturnType<typeof gitFixture>>) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "octant-line-attribution-"));
  try {
    await run(await gitFixture(directory));
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

async function gitFixture(directory: string) {
  const repository = join(directory, "repo");
  const checkout = join(directory, "worktree");
  const data = join(directory, "attribution");
  function git(args: ReadonlyArray<string>, root = checkout) {
    return execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
    }).trimEnd();
  }
  git(["init", "--quiet", "--template=", repository], directory);
  await writeFile(join(repository, path), "pre-existing\n");
  git(["add", path], repository);
  git(
    ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Initial"],
    repository,
  );
  git(["worktree", "add", "--quiet", "-b", "code", checkout], repository);
  const file = join(checkout, path);
  async function tree(text: string) {
    await writeFile(file, text);
    git(["add", path]);
    return git(["write-tree"]);
  }
  function capture(index: number, baseline: string, final: string): AttributionCapture {
    return { operationId: operationId(index), cursor: 3, baseline, tree: final, at };
  }
  const source = new LineAttribution(data);
  const request = {
    threadId,
    checkoutId,
    path,
    startLine: 1,
    endLine: 6,
  };
  const read = (
    captures: ReadonlyArray<AttributionCapture>,
    text: string,
    query: CodeLineAttributionQuery = request,
  ) => source.read({ checkoutRoot: checkout, captures, query, bytes: Buffer.from(text) });
  return { checkout, repository, data, file, git, tree, capture, source, read, request };
}

describe("Code line attribution", () => {
  it("attributes three turns, between-turn writes and later edits without changing either Git directory", async () =>
    withGit(async ({ checkout, repository, git, tree, capture, read, source, data, file }) => {
      const baseline = git(["write-tree"]);
      const first = await tree("pre-existing\nfirst\nchange me\n");
      const second = await tree("pre-existing\nfirst\nsecond\n");
      const outside = await tree("pre-existing\nfirst\nsecond\noutside\n");
      const third = await tree("pre-existing\nfirst\nsecond\noutside\nthird\n");
      const current = "pre-existing\nfirst\nsecond\noutside\nthird\nlater\n";
      await writeFile(file, current);
      const gitDir = git(["rev-parse", "--absolute-git-dir"]);
      const snapshot = async () => {
        const gitFiles = await readdir(join(repository, ".git"), { recursive: true });
        return {
          refs: git(["for-each-ref"]),
          objects: git(["count-objects", "-v"], repository),
          gitFiles: [...gitFiles].sort(),
          config: await readFile(join(repository, ".git", "config"), "utf8"),
          index: await readFile(join(gitDir, "index")),
          worktreeHead: await readFile(join(gitDir, "HEAD"), "utf8"),
          checkoutFiles: await readdir(checkout),
          contents: await readFile(file, "utf8"),
        };
      };
      const before = await snapshot();
      const captures = [
        capture(1, baseline, first),
        capture(2, first, second),
        capture(3, outside, third),
      ];
      const result = await read(captures, current);
      expect(result).toMatchObject({
        status: "attributed",
        ranges: [
          { startLine: 1, endLine: 1, origin: { kind: "outside" } },
          { startLine: 2, endLine: 2, origin: { kind: "turn", operationId: operationId(1) } },
          { startLine: 3, endLine: 3, origin: { kind: "turn", operationId: operationId(2) } },
          { startLine: 4, endLine: 4, origin: { kind: "outside" } },
          { startLine: 5, endLine: 5, origin: { kind: "turn", operationId: operationId(3) } },
          { startLine: 6, endLine: 6, origin: { kind: "not-recorded" } },
        ],
      });
      const historical = await source.read({
        checkoutRoot: checkout,
        captures,
        query: {
          threadId,
          checkoutId,
          path,
          startLine: 1,
          endLine: 3,
          capture: { operationId: operationId(1), cursor: 3 },
        },
      });
      expect(historical).toMatchObject({
        status: "attributed",
        ranges: [
          { startLine: 1, endLine: 1, origin: { kind: "outside" } },
          { startLine: 2, endLine: 3, origin: { kind: "turn", operationId: operationId(1) } },
        ],
      });
      expect(await snapshot()).toEqual(before);
      await source.purge(threadId);
      expect(await readdir(data)).toEqual([]);
    }));

  it.each(["core.autocrlf", ".gitattributes"])(
    "attributes a working comparison whose line endings Git normalizes through %s",
    async (normalization) =>
      withGit(async ({ checkout, file, git, tree, capture, read, request }) => {
        if (normalization === "core.autocrlf") git(["config", "core.autocrlf", "true"]);
        else await writeFile(join(checkout, ".gitattributes"), "code.txt text eol=crlf\n");
        const baseline = git(["write-tree"]);
        const recorded = await tree("pre-existing\r\nrecorded\r\n");
        const current = "pre-existing\r\nrecorded\r\nlater\r\n";
        await writeFile(file, current);
        const patch = git(["diff", "--no-ext-diff", "--no-color", "--", path]);
        const expectedBlob = /^index [0-9a-f]+\.\.([0-9a-f]+) /m.exec(patch)?.[1];
        if (expectedBlob === undefined) throw new Error("Git did not produce a review blob.");
        const captures = [capture(1, baseline, recorded)];
        const query = { ...request, expectedBlob, endLine: 3 };
        expect(await read(captures, current, query)).toMatchObject({
          status: "attributed",
          ranges: [
            { startLine: 1, endLine: 1, origin: { kind: "outside" } },
            { startLine: 2, endLine: 2, origin: { kind: "turn", operationId: operationId(1) } },
            { startLine: 3, endLine: 3, origin: { kind: "not-recorded" } },
          ],
        });
        expect(await read(captures, current.replace("later", "changed"), query)).toMatchObject({
          status: "unavailable",
          message: "The file changed. Refresh the comparison to attribute these lines.",
        });
      }),
  );

  it("keeps newer lines attributable when a cached capture tree is pruned", async () =>
    withGit(async ({ repository, git, tree, capture, read, source, request }) => {
      const baseline = git(["write-tree"]);
      const first = await tree("pre-existing\nfirst\n");
      const second = await tree("pre-existing\nfirst\nsecond\n");
      const third = await tree("pre-existing\nfirst\nsecond\nthird\n");
      const captures = [
        capture(1, baseline, first),
        capture(2, first, second),
        capture(3, second, third),
      ];
      const text = "pre-existing\nfirst\nsecond\nthird\n";
      expect(await read(captures, text)).toMatchObject({ status: "attributed" });
      await rm(join(repository, ".git", "objects", first.slice(0, 2), first.slice(2)));
      expect(await read(captures, text)).toMatchObject({
        status: "attributed",
        unavailableBefore: { operationId: operationId(2), at },
        ranges: [
          { startLine: 1, endLine: 3, origin: { kind: "unavailable" } },
          { startLine: 4, endLine: 4, origin: { kind: "turn", operationId: operationId(3) } },
        ],
      });
      expect(
        await source.read({
          checkoutRoot: join(repository, "..", "worktree"),
          captures,
          query: { ...request, capture: { operationId: operationId(1), cursor: 3 } },
        }),
      ).toMatchObject({ status: "unavailable" });
    }));

  it("attributes a 5,000-line file across fifty final captures within two seconds", async () =>
    withGit(async ({ git, tree, capture, read, request }) => {
      const lines = Array.from({ length: 5_000 }, (_, index) => `const item${index} = ${index};\n`);
      let previous = await tree(lines.join(""));
      const captures: AttributionCapture[] = [];
      for (let index = 0; index < 50; index += 1) {
        lines[index * 100 + 1] = `const item${index * 100 + 1} = "turn ${index}";\n`;
        const next = await tree(lines.join(""));
        captures.push(capture(index + 1, previous, next));
        previous = next;
      }
      expect(git(["write-tree"])).toBe(previous);
      const started = performance.now();
      const result = await read(captures, lines.join(""), { ...request, endLine: 5_000 });
      const elapsed = performance.now() - started;
      console.info(`Line attribution, cold 50 turns / 5,000 lines: ${Math.round(elapsed)} ms`);
      expect(result).toMatchObject({
        status: "attributed",
        ranges: expect.arrayContaining([
          {
            startLine: 4_902,
            endLine: 4_902,
            origin: { kind: "turn", operationId: operationId(50) },
          },
        ]),
      });
      expect(elapsed).toBeLessThan(2_000);
    }));
});
