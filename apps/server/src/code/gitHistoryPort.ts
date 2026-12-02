import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";
import { gitHistoryMetadata } from "./gitHistoryCheckout";
import {
  decodeGitHistoryQuery,
  decodeGitHistoryResult,
  MAX_GIT_HISTORY_DIFF_BYTES,
  MAX_GIT_HISTORY_PAGE,
  type GitHistoryCommit,
  type GitHistoryQuery,
  type GitHistoryRef,
  type GitHistoryResult,
} from "@octant/contracts/git-history";
import { createGitCommandEnvironment } from "../gitEnvironmentPort";
import {
  createGitSeatbeltConfinement,
  gitLinkedWorktreeMetadataRules,
  gitShimExtraRules,
  type GitSeatbeltPortOptions,
} from "../process/gitSeatbeltLaunch";
import { runWindowsLocalGit } from "../process/windowsLocalGit";

const unavailable: GitHistoryResult = {
  status: "unavailable",
  message: "Git history is unavailable. Refresh or check this checkout's access.",
};
const LOG_FORMAT = "%H%x00%P%x00%an%x00%aI%x00%s";
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

/**
 * Where a history's Git runs when it is not this host's: a server Project's
 * Git on its server. `run` is one read-only command in `root`.
 */
export interface GitHistoryElsewhere {
  readonly realpath: (root: string) => Promise<string>;
  readonly run: (
    root: string,
    args: ReadonlyArray<string>,
    signal: AbortSignal | undefined,
    acceptTruncated: boolean,
  ) => Promise<{ readonly ok: boolean; readonly text: string }>;
}

/** Read-only. The host resolves the authorized root before calling this port. */
export class GitHistoryPort {
  readonly #sandbox: ReturnType<typeof createGitSeatbeltConfinement>;
  readonly #elsewhere: GitHistoryElsewhere | undefined;
  constructor(options: GitSeatbeltPortOptions = {}, elsewhere?: GitHistoryElsewhere) {
    this.#sandbox = createGitSeatbeltConfinement({ ...options, networkEgress: "none" });
    this.#elsewhere = elsewhere;
  }

  async read(
    root: string,
    input: GitHistoryQuery,
    signal?: AbortSignal,
    /** Local-commits fallback when the branch has no upstream, most specific first. */
    baseRefs: ReadonlyArray<string> = [],
  ): Promise<GitHistoryResult> {
    try {
      const query = decodeGitHistoryQuery(input);
      const canonicalRoot = await (this.#elsewhere?.realpath ?? realpath)(root);
      if (
        !isAbsolute(canonicalRoot) ||
        signal?.aborted ||
        (this.#elsewhere === undefined &&
          this.#sandbox.windowsGit === undefined &&
          (await gitHistoryMetadata(canonicalRoot)) === undefined)
      )
        return unavailable;
      if (query.kind === "commit")
        return decodeGitHistoryResult(await this.#commit(canonicalRoot, query, signal));
      if (query.kind === "local-commits")
        return decodeGitHistoryResult(await this.#local(canonicalRoot, query, baseRefs, signal));
      return decodeGitHistoryResult(await this.#history(canonicalRoot, query, signal));
    } catch {
      return unavailable;
    }
  }

  async #history(
    root: string,
    query: Extract<GitHistoryQuery, { kind: "history" }>,
    signal?: AbortSignal,
  ): Promise<GitHistoryResult> {
    const run = (args: ReadonlyArray<string>) => this.#run(root, args, signal);
    const [revision, branchResult, refsResult] = await Promise.all([
      this.#headAndShallow(run),
      run(["symbolic-ref", "--quiet", "--short", "HEAD"]),
      run([
        "for-each-ref",
        "--count=257",
        "--format=%(refname)%00%(objectname)%00%(*objectname)%00%(objecttype)%00%(*objecttype)",
        "refs/heads/",
        "refs/remotes/",
        "refs/tags/",
      ]),
    ]);
    if (revision === undefined || !refsResult.ok) return unavailable;
    const { head, shallow } = revision;
    const refs: GitHistoryRef[] = [];
    for (const line of refsResult.text.trim().split("\n")) {
      if (line === "") continue;
      const [name, object, peeled, kind, peeledKind] = line.split("\0");
      if ((peeled ? peeledKind : kind) !== "commit") continue;
      const oid = peeled || object;
      if (name === undefined || oid === undefined || !OID.test(oid)) continue;
      refs.push({
        name,
        oid,
        kind: name.startsWith("refs/heads/")
          ? "branch"
          : name.startsWith("refs/remotes/")
            ? "remote"
            : "tag",
      });
    }
    const base = {
      status: "history" as const,
      threadId: query.threadId,
      checkoutId: query.checkoutId,
      head,
      branch: branchResult.ok ? branchResult.text.trim() : null,
      shallow,
      refsTruncated: refs.length > 127,
      refs: refs.slice(0, 256),
    };
    let tips: ReadonlyArray<string>;
    if (query.cursor !== undefined) tips = query.cursor.tips;
    else if (query.revision !== undefined) {
      const resolved = await run([
        "rev-parse",
        "--verify",
        "--end-of-options",
        `${query.revision}^{commit}`,
      ]);
      if (!resolved.ok || !OID.test(resolved.text.trim()))
        return head === null && query.revision === "HEAD"
          ? { ...base, commits: [], nextCursor: null }
          : unavailable;
      tips = [resolved.text.trim()];
    } else
      tips = [
        ...new Set([...(head === null ? [] : [head]), ...refs.slice(0, 127).map((ref) => ref.oid)]),
      ];
    if (tips.length === 0) return { ...base, commits: [], nextCursor: null };
    const offset = query.cursor?.offset ?? 0;
    const search = query.search?.trim().toLocaleLowerCase() ?? "";
    const scan = search === "" ? MAX_GIT_HISTORY_PAGE : 1000;
    const log = await run([
      "log",
      "--topo-order",
      "--no-decorate",
      "-z",
      `--format=${LOG_FORMAT}`,
      `--max-count=${scan + 1}`,
      `--skip=${offset}`,
      ...tips,
      "--",
    ]);
    if (!log.ok) return unavailable;
    const records = parseCommits(log.text);
    const commits: GitHistoryCommit[] = [];
    let consumed = 0;
    for (const entry of records.slice(0, scan)) {
      consumed++;
      if (
        search === "" ||
        `${entry.oid}\n${entry.author}\n${entry.subject}`.toLocaleLowerCase().includes(search)
      )
        commits.push(entry);
      if (commits.length === MAX_GIT_HISTORY_PAGE) break;
    }
    return {
      ...base,
      refsTruncated: base.refsTruncated || offset + consumed > 1_000_000,
      commits,
      nextCursor:
        records.length > consumed && offset + consumed <= 1_000_000
          ? { tips, offset: offset + consumed }
          : null,
    };
  }

  async #local(
    root: string,
    query: Extract<GitHistoryQuery, { kind: "local-commits" }>,
    baseRefs: ReadonlyArray<string>,
    signal?: AbortSignal,
  ): Promise<GitHistoryResult> {
    const run = (args: ReadonlyArray<string>) => this.#run(root, args, signal);
    const [revision, branchResult] = await Promise.all([
      this.#headAndShallow(run),
      run(["symbolic-ref", "--quiet", "--short", "HEAD"]),
    ]);
    if (revision === undefined) return unavailable;
    const { head, shallow } = revision;
    const base = {
      status: "history" as const,
      threadId: query.threadId,
      checkoutId: query.checkoutId,
      head,
      branch: branchResult.ok ? branchResult.text.trim() : null,
      shallow,
      refsTruncated: false,
      refs: [],
      nextCursor: null,
    };
    if (head === null) return { ...base, commits: [] };
    // The upstream is what the person has pushed; the base branch is the next
    // best answer for a branch that was never pushed. A ref that does not
    // resolve is skipped, so a missing remote-tracking ref falls to the local one.
    const candidates: Array<{ readonly label: string; readonly spec: string }> = [
      { label: "upstream", spec: "@{upstream}" },
      ...baseRefs.map((ref) => ({ label: ref, spec: ref })),
    ];
    for (const candidate of candidates) {
      const resolved = await run([
        "rev-parse",
        "--verify",
        "--end-of-options",
        `${candidate.spec}^{commit}`,
      ]);
      const tip = resolved.text.trim();
      if (!resolved.ok || !OID.test(tip)) continue;
      const name =
        candidate.label === "upstream"
          ? await run(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"])
          : undefined;
      const log = await run([
        "log",
        "--topo-order",
        "--no-decorate",
        "-z",
        `--format=${LOG_FORMAT}`,
        // One past the page, so a list that fits exactly is not mistaken for a cut one.
        `--max-count=${MAX_GIT_HISTORY_PAGE + 1}`,
        head,
        `^${tip}`,
        "--",
      ]);
      if (!log.ok) return unavailable;
      const found = parseCommits(log.text);
      return {
        ...base,
        comparedWith: (name?.ok === true ? name.text.trim() : candidate.label).replace(
          /^refs\/(heads|remotes)\//,
          "",
        ),
        commits: found.slice(0, MAX_GIT_HISTORY_PAGE),
        ...(found.length > MAX_GIT_HISTORY_PAGE ? { commitsTruncated: true } : {}),
      };
    }
    return { ...base, commits: [] };
  }

  async #headAndShallow(
    run: (args: ReadonlyArray<string>) => Promise<{ readonly ok: boolean; readonly text: string }>,
  ): Promise<{ readonly head: string | null; readonly shallow: boolean } | undefined> {
    if (this.#elsewhere === undefined && this.#sandbox.platform === "win32") {
      const result = await run([
        "rev-parse",
        "--is-shallow-repository",
        "--verify",
        "--quiet",
        "HEAD",
      ]);
      const [shallow, head = "", ...extra] = result.text.trim().split(/\r?\n/);
      if ((shallow !== "true" && shallow !== "false") || extra.length !== 0) return undefined;
      // Git prints the shallow flag before it tries to resolve HEAD. An
      // unborn branch prints only that flag and returns non-zero.
      if (result.ok ? !OID.test(head) : head !== "") return undefined;
      return { head: result.ok ? head : null, shallow: shallow === "true" };
    }
    const [head, shallow] = await Promise.all([
      run(["rev-parse", "--verify", "HEAD"]),
      run(["rev-parse", "--is-shallow-repository"]),
    ]);
    if (!shallow.ok) return undefined;
    const oid = head.text.trim();
    return { head: head.ok && OID.test(oid) ? oid : null, shallow: shallow.text.trim() === "true" };
  }

  async #commit(
    root: string,
    query: Extract<GitHistoryQuery, { kind: "commit" }>,
    signal?: AbortSignal,
  ): Promise<GitHistoryResult> {
    const run = (args: ReadonlyArray<string>) => this.#run(root, args, signal);
    const [metadata, body] = await Promise.all([
      run(["log", "-1", "-z", `--format=${LOG_FORMAT}`, query.oid, "--"]),
      this.#run(root, ["show", "-s", "--format=%B", query.oid, "--"], signal, true),
    ]);
    if (!metadata.ok || !body.ok) return unavailable;
    const commit = parseCommits(metadata.text)[0];
    if (commit === undefined || commit.oid !== query.oid) return unavailable;
    const parent = commit.parents[query.parent] ?? null;
    if (parent === null && (commit.parents.length > 0 || query.parent !== 0)) return unavailable;
    const base =
      parent === null
        ? ["diff-tree", "--root", "--no-commit-id", "-r", query.oid]
        : ["diff", parent, query.oid];
    const flags = [
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "--find-renames",
      ...(query.ignoreWhitespace === true ? ["-w"] : []),
    ];
    const [patch, stats] = await Promise.all([
      this.#run(root, [...base, ...flags, "-p", "--"], signal, true),
      run([...base, ...flags, "--numstat", "-z", "--"]),
    ]);
    if (!patch.ok || !stats.ok) return unavailable;
    let files = 0;
    let insertions = 0;
    let deletions = 0;
    const entries = stats.text.split("\0");
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry === undefined || entry === "") continue;
      const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(entry);
      if (match === null) return unavailable;
      files++;
      insertions += match[1] === "-" ? 0 : Number(match[1]);
      deletions += match[2] === "-" ? 0 : Number(match[2]);
      if (match[3] === "") i += 2;
    }
    const bytes = Buffer.from(patch.text, "utf8");
    // Streaming decode drops a partial trailing codepoint instead of exceeding the byte budget with a replacement character.
    const diff = new TextDecoder().decode(bytes.subarray(0, MAX_GIT_HISTORY_DIFF_BYTES), {
      stream: bytes.length > MAX_GIT_HISTORY_DIFF_BYTES,
    });
    return {
      status: "commit",
      threadId: query.threadId,
      checkoutId: query.checkoutId,
      commit,
      parent,
      message: body.text.trimEnd().slice(0, 65536),
      diff,
      truncated: bytes.length > MAX_GIT_HISTORY_DIFF_BYTES || body.text.length > 65536,
      files,
      insertions,
      deletions,
    };
  }

  async #run(
    root: string,
    args: ReadonlyArray<string>,
    signal?: AbortSignal,
    acceptTruncated = false,
  ): Promise<{ readonly ok: boolean; readonly text: string }> {
    if (this.#elsewhere !== undefined) {
      return this.#elsewhere.run(
        root,
        ["-c", "core.quotePath=false", ...args],
        signal,
        acceptTruncated,
      );
    }
    if (this.#sandbox.windowsGit !== undefined) {
      const timeout = AbortSignal.timeout(10_000);
      const result = await runWindowsLocalGit({
        ...this.#sandbox.windowsGit,
        args: ["-C", root, "-c", "core.quotePath=false", ...args],
        signal: signal === undefined ? timeout : AbortSignal.any([timeout, signal]),
        maxBuffer: 2 * 1024 * 1024,
      });
      return {
        ok: result.exitCode === 0 || (acceptTruncated && result.truncated),
        text: result.stdout,
      };
    }
    const metadata = await gitHistoryMetadata(root);
    if (metadata === undefined) return { ok: false, text: "" };
    const binaryDirectory = dirname(this.#sandbox.gitExecutable);
    // Seatbelt spellings exist only for Darwin: the same out-of-root metadata
    // is already in `metadata`, which every backend binds through readRoots.
    const extraRules =
      this.#sandbox.platform === "darwin"
        ? [...gitShimExtraRules(this.#sandbox.platform), ...gitLinkedWorktreeMetadataRules(root)]
        : [];
    const launch = this.#sandbox.confinement.prepare({
      executable: this.#sandbox.gitExecutable,
      args: ["-C", root, "-c", "core.quotePath=false", ...args],
      boundRoot: root,
      writeBoundRoot: false,
      additionalDenyWritePaths: [root, ...metadata],
      temporaryDirectory: this.#sandbox.temporaryDirectory,
      networkEgress: "none",
      allowFileReadStar: true,
      readRoots: [root, ...metadata, binaryDirectory, dirname(binaryDirectory)],
      ...(extraRules.length === 0 ? {} : { extraRules }),
    });
    return new Promise((resolve) => {
      execFile(
        launch.command,
        [...launch.args],
        {
          encoding: "utf8",
          shell: false,
          timeout: 10_000,
          maxBuffer: 2 * 1024 * 1024,
          env: {
            ...createGitCommandEnvironment(process.env),
            GIT_NO_LAZY_FETCH: "1",
            GIT_OPTIONAL_LOCKS: "0",
          },
          ...(signal === undefined ? {} : { signal }),
        },
        (error, stdout) =>
          resolve({
            ok:
              error === null ||
              (acceptTruncated && error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"),
            text: stdout,
          }),
      );
    });
  }
}

function parseCommits(text: string): GitHistoryCommit[] {
  if (text === "") return [];
  const fields = text.split("\0");
  if (fields.at(-1) === "") fields.pop();
  if (fields.length % 5 !== 0) throw new Error("Invalid Git history record");
  const result: GitHistoryCommit[] = [];
  for (let i = 0; i < fields.length; i += 5) {
    const [oid, parents, author, authoredAt, subject] = fields.slice(i, i + 5);
    if (
      oid === undefined ||
      parents === undefined ||
      author === undefined ||
      authoredAt === undefined ||
      subject === undefined
    )
      throw new Error("Incomplete Git history record");
    result.push({
      oid,
      parents: parents === "" ? [] : parents.split(" "),
      author: author.slice(0, 512),
      authoredAt,
      subject: subject.slice(0, 4096),
    });
  }
  return result;
}
