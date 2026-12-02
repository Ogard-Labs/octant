import { isUtf8 } from "node:buffer";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { CodeThreadId } from "@octant/contracts/code";
import type {
  CodeLineAttributionQuery,
  CodeLineAttributionRange,
  CodeLineAttributionResult,
  CodeLineAttributionTurn,
  CodeLineOrigin,
} from "@octant/contracts/code-operations";
import { createGitCommandEnvironment } from "../gitEnvironmentPort";
import { MAX_EDITABLE_CODE_FILE_BYTES } from "./codeFileService";

export type AttributionCapture = Pick<CodeLineAttributionTurn, "operationId" | "at"> & {
  readonly cursor: number;
  readonly baseline: string;
  readonly tree: string;
  readonly describe?: () => CodeLineAttributionTurn;
};

interface AttributionRead {
  readonly checkoutRoot: string;
  readonly captures: ReadonlyArray<AttributionCapture>;
  readonly query: CodeLineAttributionQuery;
  readonly bytes?: Uint8Array;
  readonly signal?: AbortSignal;
  readonly current?: () => boolean;
}

interface HistoryCommit {
  readonly tree: string;
  readonly origin: CodeLineOrigin;
  readonly capture?: AttributionCapture;
}

interface History {
  readonly objectFormat: "sha1" | "sha256";
  readonly key: string;
  readonly origins: ReadonlyMap<string, CodeLineOrigin>;
  readonly finalCommits: ReadonlyMap<string, string>;
  readonly unavailableBefore?: Pick<AttributionCapture, "operationId" | "at">;
}

const maximumRememberedThreads = 32;
const outside: CodeLineOrigin = { kind: "outside" };
const unavailable: CodeLineOrigin = { kind: "unavailable" };
const notRecorded: CodeLineOrigin = { kind: "not-recorded" };

function unavailableResult(message: string): CodeLineAttributionResult {
  return { status: "unavailable", message };
}

function git(
  args: ReadonlyArray<string>,
  signal: AbortSignal,
  input?: string | Uint8Array,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const child = execFile(
      "git",
      ["--no-pager", "--no-replace-objects", "--literal-pathspecs", ...args],
      {
        env: {
          ...createGitCommandEnvironment(process.env),
          GIT_NO_LAZY_FETCH: "1",
        },
        timeout: 8_000,
        killSignal: "SIGKILL",
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
        signal,
      },
      (error, stdout) => resolve(error === null ? stdout : undefined),
    );
    // Git can reject invalid input before consuming all of it.
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}

function planHistory(captures: ReadonlyArray<AttributionCapture>, available: ReadonlySet<string>) {
  const commits: HistoryCommit[] = [];
  let unavailableBefore: History["unavailableBefore"];
  for (const capture of captures) {
    if (!available.has(capture.tree) || !available.has(capture.baseline)) {
      commits.length = 0;
      unavailableBefore = { operationId: capture.operationId, at: capture.at };
      // A retained final tree can anchor later comparisons, even when we no
      // longer know which lines changed between this turn's two captures.
      if (available.has(capture.tree))
        commits.push({ tree: capture.tree, origin: unavailable, capture });
      continue;
    }
    if (commits.at(-1)?.tree !== capture.baseline) {
      commits.push({
        tree: capture.baseline,
        origin: commits.length === 0 && unavailableBefore !== undefined ? unavailable : outside,
      });
    }
    commits.push({
      tree: capture.tree,
      capture,
      origin: { kind: "turn", operationId: capture.operationId },
    });
  }
  return { commits, unavailableBefore };
}

function parseBlame(output: string, history: History): ReadonlyArray<CodeLineAttributionRange> {
  const chunks = Array.from(
    output.matchAll(/^([0-9a-f]{40}(?:[0-9a-f]{24})?) \d+ (\d+) (\d+)$/gm),
    (entry): CodeLineAttributionRange => {
      const oid = entry[1] ?? "";
      const startLine = Number(entry[2]);
      return {
        startLine,
        endLine: startLine + Number(entry[3]) - 1,
        origin: /^0+$/.test(oid) ? notRecorded : (history.origins.get(oid) ?? unavailable),
      };
    },
  ).sort((a, b) => a.startLine - b.startLine);
  const ranges: CodeLineAttributionRange[] = [];
  for (const chunk of chunks) {
    const previous = ranges.at(-1);
    if (
      previous?.endLine === chunk.startLine - 1 &&
      previous.origin.kind === chunk.origin.kind &&
      (previous.origin.kind !== "turn" ||
        (chunk.origin.kind === "turn" && previous.origin.operationId === chunk.origin.operationId))
    ) {
      ranges[ranges.length - 1] = { ...previous, endLine: chunk.endLine };
    } else {
      ranges.push(chunk);
    }
  }
  return ranges;
}

function contentsLines(bytes: Uint8Array): number {
  let lines = bytes.length > 0 && bytes[bytes.length - 1] !== 10 ? 1 : 0;
  for (const byte of bytes) if (byte === 10) lines += 1;
  return lines;
}

function gitBlobId(format: History["objectFormat"], bytes: Uint8Array): string {
  return createHash(format).update(`blob ${bytes.byteLength}\0`).update(bytes).digest("hex");
}

/**
 * Synthetic history stays in host data. The checkout's real object store is
 * an alternate (also for linked worktrees); all Git writes go to the explicit
 * private bare directory. The queue keeps purge and eviction out of an active
 * read, and also keeps simultaneous readers from rebuilding the same cache.
 */
export class LineAttribution {
  readonly #directory: string;
  readonly #histories = new Map<CodeThreadId, History>();
  #queued: Promise<unknown> = Promise.resolve();

  constructor(directory: string) {
    this.#directory = directory;
  }

  read(input: AttributionRead): Promise<CodeLineAttributionResult> {
    return this.#inOrder(async () => {
      const timeout = AbortSignal.timeout(20_000);
      const signal =
        input.signal === undefined ? timeout : AbortSignal.any([input.signal, timeout]);
      if (signal.aborted || input.current?.() === false)
        return unavailableResult("Checkout access changed. Open the file again.");
      try {
        return await this.#read(input, signal);
      } catch {
        return unavailableResult("The recorded line history is unavailable.");
      }
    });
  }

  purge(threadId: CodeThreadId): Promise<void> {
    return this.#inOrder(() => this.#remove(threadId));
  }

  #inOrder<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#queued.then(run, run);
    this.#queued = next;
    return next;
  }

  #repository(threadId: CodeThreadId): string {
    return join(this.#directory, `${threadId}.git`);
  }

  async #remove(threadId: CodeThreadId): Promise<void> {
    this.#histories.delete(threadId);
    await rm(this.#repository(threadId), { force: true, recursive: true });
  }

  async #read(input: AttributionRead, signal: AbortSignal): Promise<CodeLineAttributionResult> {
    const { query, captures, bytes } = input;
    if (query.path.split("/").some((part) => part.toLowerCase() === ".git"))
      return unavailableResult("Line attribution is only available for checkout files.");
    if (query.capture === undefined) {
      if (bytes === undefined || !isUtf8(bytes) || bytes.includes(0))
        return unavailableResult("This file does not have readable text.");
      if (
        query.expectedDigest !== undefined &&
        createHash("sha256").update(bytes).digest("hex") !== query.expectedDigest
      )
        return unavailableResult("The file changed. Reopen it to attribute these lines.");
    }
    if (captures.length === 0)
      return unavailableResult("This checkout has no recorded final turns in this thread.");

    const repository = this.#repository(query.threadId);
    const gitThere = (args: ReadonlyArray<string>, stdin?: string | Uint8Array) =>
      git([`--git-dir=${repository}`, ...args], signal, stdin);
    const history = await this.#history(input, signal, gitThere);
    if (history === undefined)
      return unavailableResult("The recorded line history is unavailable.");

    let blameBytes = bytes;
    if (
      bytes !== undefined &&
      query.expectedBlob !== undefined &&
      !gitBlobId(history.objectFormat, bytes).startsWith(query.expectedBlob)
    ) {
      // A working diff hashes Git's normalized blob. Prove the LF version is
      // that blob before blaming it, without invoking checkout filters.
      const normalized = Buffer.from(Buffer.from(bytes).toString("utf8").replaceAll("\r\n", "\n"));
      if (
        normalized.byteLength === bytes.byteLength ||
        !gitBlobId(history.objectFormat, normalized).startsWith(query.expectedBlob)
      )
        return unavailableResult(
          "The file changed. Refresh the comparison to attribute these lines.",
        );
      blameBytes = normalized;
    }

    const revision =
      query.capture === undefined
        ? "HEAD"
        : history.finalCommits.get(`${query.capture.operationId}:${query.capture.cursor}`);
    if (revision === undefined)
      return unavailableResult("The history for this captured review is unavailable.");

    if (history.origins.size === 0) {
      const endLine = Math.min(query.endLine, bytes === undefined ? 0 : contentsLines(bytes));
      return {
        status: "attributed",
        ranges:
          endLine < query.startLine
            ? []
            : [{ startLine: query.startLine, endLine, origin: unavailable }],
        turns: [],
        ...(history.unavailableBefore === undefined
          ? {}
          : { unavailableBefore: history.unavailableBefore }),
      };
    }

    const entry = await gitThere(["ls-tree", "-z", revision, "--", query.path]);
    if (entry === undefined) return unavailableResult("The recorded line history is unavailable.");
    if (entry === "" && query.capture === undefined && bytes !== undefined) {
      const endLine = Math.min(query.endLine, contentsLines(bytes));
      return {
        status: "attributed",
        ranges:
          endLine < query.startLine
            ? []
            : [{ startLine: query.startLine, endLine, origin: notRecorded }],
        turns: [],
      };
    }
    const blob = /^100(?:644|755) blob ([0-9a-f]{40}(?:[0-9a-f]{24})?)\t/.exec(entry)?.[1];
    if (blob === undefined)
      return unavailableResult("This file does not have a captured text version.");
    if (query.capture !== undefined) {
      const size = await gitThere(["cat-file", "-s", blob]);
      if (size === undefined || Number(size) > MAX_EDITABLE_CODE_FILE_BYTES)
        return unavailableResult("This captured file cannot be read as bounded text.");
    }
    if (bytes !== undefined && contentsLines(bytes) < query.startLine)
      return { status: "attributed", ranges: [], turns: [] };
    const output = await gitThere(
      [
        "blame",
        "--incremental",
        "--no-textconv",
        "-L",
        `${query.startLine},${query.endLine}`,
        ...(query.capture === undefined ? ["--contents", "-"] : [revision]),
        "--",
        query.path,
      ],
      query.capture === undefined ? blameBytes : undefined,
    );
    if (output === undefined) return unavailableResult("The recorded line history is unavailable.");

    const ranges = parseBlame(output, history);
    const usedTurns = new Set(
      ranges.flatMap(({ origin }) => (origin.kind === "turn" ? [origin.operationId] : [])),
    );
    return {
      status: "attributed",
      ranges,
      turns: captures.flatMap((capture) =>
        usedTurns.has(capture.operationId) && capture.describe !== undefined
          ? [capture.describe()]
          : [],
      ),
      ...(history.unavailableBefore === undefined
        ? {}
        : { unavailableBefore: history.unavailableBefore }),
    };
  }

  async #history(
    input: AttributionRead,
    signal: AbortSignal,
    gitThere: (
      args: ReadonlyArray<string>,
      stdin?: string | Uint8Array,
    ) => Promise<string | undefined>,
  ): Promise<History | undefined> {
    const { captures, query } = input;
    const checkoutGit = (args: ReadonlyArray<string>, stdin?: string) =>
      git(["-C", input.checkoutRoot, ...args], signal, stdin);
    const [format, objects, extra] =
      (
        await checkoutGit([
          "rev-parse",
          "--show-object-format",
          "--path-format=absolute",
          "--git-path",
          "objects",
        ])
      )
        ?.replace(/\r?\n$/, "")
        .split("\n") ?? [];
    if (
      (format !== "sha1" && format !== "sha256") ||
      objects === undefined ||
      extra !== undefined ||
      !isAbsolute(objects) ||
      /[\r\n]/.test(objects)
    )
      return undefined;

    const treeIds = [...new Set(captures.flatMap(({ baseline, tree }) => [baseline, tree]))];
    const checked = await checkoutGit(
      ["cat-file", "--batch-check=%(objectname) %(objecttype)"],
      treeIds.join("\n") + "\n",
    );
    if (checked === undefined || signal.aborted || input.current?.() === false) return undefined;
    const available = new Set(
      Array.from(
        checked.matchAll(/^([0-9a-f]{40}(?:[0-9a-f]{24})?) tree$/gm),
        (entry) => entry[1] ?? "",
      ),
    );
    const key = JSON.stringify([
      query.checkoutId,
      objects,
      format,
      captures.map(({ operationId, cursor, baseline, tree }) => [
        operationId,
        cursor,
        baseline,
        tree,
      ]),
      [...available],
    ]);
    const existing = this.#histories.get(query.threadId);
    if (existing?.key === key) {
      this.#histories.delete(query.threadId);
      this.#histories.set(query.threadId, existing);
      return existing;
    }

    const { commits, unavailableBefore } = planHistory(captures, available);
    await this.#remove(query.threadId);
    const origins = new Map<string, CodeLineOrigin>();
    const finalCommits = new Map<string, string>();
    if (commits.length > 0) {
      const repository = this.#repository(query.threadId);
      await mkdir(repository, { recursive: true, mode: 0o700 });
      if (
        (await git(
          [
            "init",
            "--quiet",
            "--bare",
            "--template=",
            "--initial-branch=attribution",
            `--object-format=${format}`,
            repository,
          ],
          signal,
        )) === undefined
      )
        return undefined;
      await writeFile(join(repository, "objects", "info", "alternates"), objects + "\n", {
        mode: 0o600,
      });
      const marks = join(repository, "line-attribution-marks");
      // Import complete tree IDs in one process. Tree objects remain in the
      // alternate. Marks map Git's answer to our capture without parsing text.
      const stream =
        commits
          .map(
            (commit, index) =>
              `commit refs/heads/attribution\nmark :${index + 1}\n` +
              "committer Octant <octant@localhost> 1 +0000\ndata 0\n" +
              `M 040000 ${commit.tree} ""\n\n`,
          )
          .join("") + "done\n";
      if (
        (await gitThere(["fast-import", "--quiet", `--export-marks=${marks}`], stream)) ===
        undefined
      )
        return undefined;
      const entries = (await readFile(marks, "utf8")).trimEnd().split("\n");
      if (entries.length !== commits.length) return undefined;
      for (const [index, commit] of commits.entries()) {
        const oid = entries[index]?.split(" ")[1];
        if (oid === undefined) return undefined;
        origins.set(oid, commit.origin);
        if (commit.capture !== undefined)
          finalCommits.set(`${commit.capture.operationId}:${commit.capture.cursor}`, oid);
      }
    }

    const history: History = {
      key,
      objectFormat: format,
      origins,
      finalCommits,
      ...(unavailableBefore === undefined ? {} : { unavailableBefore }),
    };
    this.#histories.set(query.threadId, history);
    if (this.#histories.size > maximumRememberedThreads) {
      const oldest = this.#histories.keys().next().value;
      if (oldest !== undefined) await this.#remove(oldest);
    }
    return history;
  }
}
