import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { type ThreadRoute, THREAD_STREAM_BY_ROUTE } from "@octant/contracts/thread-route";
import {
  CheckoutConversationWindow,
  CheckoutEnvironmentObservation,
  CodeEvidenceBatchResponse,
  ContextInspectorResult,
  ContextInspectorSnapshot,
  LocalServerCommandResult,
  MAX_CODE_OPERATION_TEXT_BYTES,
  decodeCodeOperationCommand,
  decodeContextInspectorRequest,
  decodeHostAnswer,
  type CodeBoardCard,
  type LocalServerSnapshot,
  type TurnMetricsSummary,
} from "@octant/contracts";
import { GitHistoryResult, decodeGitHistoryQuery } from "@octant/contracts/git-history";
import type { GitHistoryPage } from "@octant/contracts/git-history";
import { UsageQueryResponse } from "@octant/contracts/usage-rpc";
import { newTestSkips, parseUnifiedDiff } from "@octant/domain";
import { createCheckoutThreadClient } from "./checkoutThreadClient";
import { executeMobileCodeOperation, type MobileTestSkips } from "./mobileCodeOperationsClient";
import {
  fetchMobileCodeBoard,
  MobileInboxFailure,
  type MobileRemoteTransport,
} from "./mobileInboxClient";
import { createMobileProductFetch, MOBILE_PRODUCT_BASE_URL } from "./mobileProductFetch";

/*
 * The reads behind the phone's thread panes (Environment, Review, Context &
 * usage, Agents). Every one is a read the host already forwards to a paired
 * device at its own catalogued action; none adds reach. A refusal or an
 * unreadable answer is a value the pane shows in words, never a thrown error.
 */

export type MobilePaneRead<T> =
  | { readonly status: "ready"; readonly value: T }
  | { readonly status: "refused" | "unavailable"; readonly message: string };

async function readJson<T>(
  response: Response,
  decode: (value: unknown) => T,
  failure: string,
): Promise<MobilePaneRead<T>> {
  if (!response.ok) {
    return {
      status: response.status === 401 || response.status === 403 ? "refused" : "unavailable",
      message:
        response.status === 401 || response.status === 403
          ? `${failure} This host does not share it with paired devices.`
          : failure,
    };
  }
  try {
    return { status: "ready", value: decode(await response.json()) };
  } catch {
    return { status: "unavailable", message: `${failure} The host returned an invalid answer.` };
  }
}

async function attempt<T>(
  read: () => Promise<MobilePaneRead<T>>,
  failure: string,
): Promise<MobilePaneRead<T>> {
  try {
    return await read();
  } catch {
    return { status: "unavailable", message: failure };
  }
}

export interface MobileThreadScope {
  readonly threadId: string;
  readonly projectId: string;
  readonly checkoutId: string;
}

/** The checkout the checkout thread works in: name, branch, folder and uncommitted totals. */
export function loadMobileCheckoutEnvironment(
  transport: MobileRemoteTransport,
  scope: Pick<MobileThreadScope, "threadId" | "projectId">,
): Promise<MobilePaneRead<CheckoutEnvironmentObservation>> {
  const failure = "The environment could not be read.";
  return attempt(
    async () =>
      readJson(
        await transport.authenticatedFetch({
          method: "GET",
          path: `/api/projects/${encodeURIComponent(scope.projectId)}/environment`,
          query: `?threadId=${encodeURIComponent(scope.threadId)}`,
        }),
        decodeHostAnswer(CheckoutEnvironmentObservation),
        failure,
      ),
    failure,
  );
}

/** The listeners the host attributes to this thread's checkout, and leftovers. */
export function loadMobileLocalServers(
  transport: MobileRemoteTransport,
  scope: Pick<MobileThreadScope, "threadId" | "projectId">,
): Promise<MobilePaneRead<LocalServerSnapshot>> {
  const failure = "Local servers could not be read.";
  return attempt(async () => {
    const requestId = crypto.randomUUID();
    const read = await readJson(
      await transport.authenticatedFetch({
        method: "POST",
        path: "/api/code/local-servers/commands",
        body: JSON.stringify({
          kind: "list-local-servers",
          requestId,
          threadId: scope.threadId,
          projectId: scope.projectId,
        }),
      }),
      decodeHostAnswer(LocalServerCommandResult),
      failure,
    );
    if (read.status !== "ready") return read;
    const result = read.value;
    if (result.kind === "local-server-rejected") {
      return { status: "refused", message: result.failure.message };
    }
    if (result.kind !== "local-servers-listed" || String(result.requestId) !== requestId) {
      return { status: "unavailable", message: failure };
    }
    return { status: "ready", value: result.snapshot };
  }, failure);
}

/** The thread's Code board card: its linked pull request and its subagent counts. */
export function loadMobileCodeBoardCard(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<MobilePaneRead<CodeBoardCard | undefined>> {
  const failure = "The thread's board state could not be read.";
  return attempt(async () => {
    const board = await fetchMobileCodeBoard(transport);
    return {
      status: "ready",
      value: board.cards.find((card) => String(card.threadId) === threadId),
    };
  }, failure);
}

export type MobileDiffLineKind = "hunk" | "added" | "removed" | "context" | "meta";

export interface MobileDiffLine {
  readonly kind: MobileDiffLineKind;
  readonly text: string;
}

export interface MobileDiffFile {
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
  /** True when Git said the file is binary, so there are no lines to show. */
  readonly binary: boolean;
  readonly lines: ReadonlyArray<MobileDiffLine>;
  /**
   * True for an untracked file, which Git never puts in the diff, so the row
   * says it is new instead of showing an empty diff.
   */
  readonly withoutDiff?: boolean;
  /** A cut working-tree patch needs a separate read on open. The current name comes last. */
  readonly pendingDiffPaths?: ReadonlyArray<string>;
}

type MobileGitObservation = Extract<
  Awaited<ReturnType<typeof executeMobileCodeOperation>>,
  { readonly kind: "git-observed" }
>;

/**
 * Every path Git reports as changed, with its diff where the diff has one. The
 * diff alone misses untracked files: a checkout holding only new files has an
 * empty diff, and reading the diff alone called it clean. A tracked file can
 * be missing too, above all when the diff was cut, and it is not a new file.
 */
export function mobileChangedFiles(
  diffFiles: ReadonlyArray<MobileDiffFile>,
  changedPaths: ReadonlyArray<string>,
  status: MobileGitObservation["status"],
  cut?: { readonly completeFiles: number },
): ReadonlyArray<MobileDiffFile> {
  const seen = new Set(diffFiles.map((file) => file.path));
  const tracked = new Map<string, string | undefined>();
  const untracked = new Set<string>();
  for (const entry of status) {
    if (entry.index === "?") untracked.add(entry.path);
    else tracked.set(entry.path, entry.originalPath);
  }
  // A rename's old name has no row of its own: the new name's row stands for
  // it, also when a cut diff left the new name out. A path with its own status
  // entry (a file made again where a renamed one used to be) keeps its row.
  for (const entry of status) {
    const from = entry.originalPath === undefined ? undefined : String(entry.originalPath);
    if (from !== undefined && !tracked.has(from) && !untracked.has(from)) seen.add(from);
  }
  const missing = changedPaths
    .filter((path) => !seen.has(path))
    .map((path): MobileDiffFile => ({
      path,
      additions: 0,
      deletions: 0,
      binary: false,
      lines: [],
      ...(untracked.has(path) && !tracked.has(path) ? { withoutDiff: true } : {}),
    }));
  const files = [...diffFiles, ...missing];
  if (!cut) return files;
  return files.map((file, index) => {
    if (index < cut.completeFiles || file.binary || file.withoutDiff) return file;
    const from = tracked.get(file.path);
    return { ...file, pendingDiffPaths: from === undefined ? [file.path] : [from, file.path] };
  });
}

/**
 * Splits Git's unified diff into files and counts each file's added and
 * removed lines using the shared domain parser, so quoted/tab-delimited Git
 * paths and final-newline markers stay accurate across both desktop and phone.
 */
export function parseMobileUnifiedDiff(text: string): ReadonlyArray<MobileDiffFile> {
  return parseUnifiedDiff(text).map((file): MobileDiffFile => {
    const lines: MobileDiffLine[] = [];
    for (const hunk of file.hunks) {
      const heading = hunk.heading.length === 0 ? "" : ` ${hunk.heading}`;
      lines.push({
        kind: "hunk",
        text: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@${heading}`,
      });
      for (const line of hunk.lines) {
        const prefix = line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " ";
        lines.push({ kind: line.kind, text: `${prefix}${line.text}` });
        if (line.noNewlineAtEndOfFile) {
          lines.push({ kind: "meta", text: "\\ No newline at end of file" });
        }
      }
    }
    if (lines.length === 0 && file.binaryContent !== true) {
      if (file.previousPath !== undefined) {
        lines.push({
          kind: "meta",
          text: `${file.copied ? "Copied" : "Renamed"} from ${file.previousPath}`,
        });
      }
      if (file.modeChange !== undefined) {
        lines.push({
          kind: "meta",
          text: `Mode changed: ${file.modeChange.oldMode} → ${file.modeChange.newMode}`,
        });
      }
      if (file.emptyFileIndex === true) {
        lines.push({
          kind: "meta",
          text: file.change === "deleted" ? "Empty file deleted" : "Empty file added",
        });
      }
    }
    return {
      path: file.path,
      additions: file.additions,
      deletions: file.deletions,
      binary: file.binaryContent === true,
      lines,
    };
  });
}

export interface MobileWorkingTreeReview {
  readonly stateToken: string;
  readonly branch: string | undefined;
  readonly files: ReadonlyArray<MobileDiffFile>;
  readonly totals?: { readonly additions: number; readonly deletions: number };
  /** The host cut the initial patch text at the phone's byte bound. */
  readonly truncated: boolean;
}

/** The phone reads at most this much diff text, the bound its pull-request review uses. */
export const MOBILE_REVIEW_DIFF_BYTES = 262_144;

type WorkingTreeScope = Pick<MobileThreadScope, "threadId" | "checkoutId">;

async function readWorkingTreePatch(
  transport: MobileRemoteTransport,
  scope: WorkingTreeScope,
  failure: string,
  diffPaths?: ReadonlyArray<string>,
): Promise<MobilePaneRead<{ readonly observation: MobileGitObservation; readonly text: string }>> {
  const command = decodeCodeOperationCommand({
    kind: "observe-git",
    operationId: crypto.randomUUID(),
    threadId: scope.threadId,
    checkoutId: scope.checkoutId,
    gitOperationId: crypto.randomUUID(),
    maxDiffBytes: MOBILE_REVIEW_DIFF_BYTES,
    ...(diffPaths === undefined ? {} : { diffPaths }),
  });
  const observation = await executeMobileCodeOperation(transport, command);
  if (observation.kind === "operation-failed")
    return { status: "refused", message: observation.failure.message };
  if (observation.kind !== "git-observed") return { status: "unavailable", message: failure };
  const { diff, operationId, reviewScope } = observation;
  if (
    diff.byteLength > MOBILE_REVIEW_DIFF_BYTES ||
    (reviewScope &&
      (reviewScope.threadId !== scope.threadId || reviewScope.checkoutId !== scope.checkoutId))
  )
    return { status: "unavailable", message: failure };
  if (diff.byteLength === 0) return { status: "ready", value: { observation, text: "" } };

  // The batch accepts 64 KiB per item, including on hosts predating diffPaths.
  // Larger patches use the same operation's verified, unbatched evidence.
  if (diff.byteLength > MAX_CODE_OPERATION_TEXT_BYTES) {
    const checkoutClient = createCheckoutThreadClient({
      baseUrl: MOBILE_PRODUCT_BASE_URL,
      fetch: createMobileProductFetch(transport),
      windowCapability: "",
    });
    const bytes = await checkoutClient.operationContent(
      command.threadId,
      operationId,
      diff.contentId,
    );
    if (bytes.length !== diff.byteLength) return { status: "unavailable", message: failure };
    return { status: "ready", value: { observation, text: new TextDecoder().decode(bytes) } };
  }
  const batch = await readJson(
    await transport.authenticatedFetch({
      method: "POST",
      path: "/api/code/evidence/batch",
      body: JSON.stringify({
        threadId: scope.threadId,
        items: [{ operationId, contentId: diff.contentId }],
      }),
    }),
    decodeHostAnswer(CodeEvidenceBatchResponse),
    failure,
  );
  if (batch.status !== "ready") return batch;
  const text = batch.value.items.find(
    (item) => item.operationId === operationId && item.contentId === diff.contentId,
  )?.text;
  if (batch.value.threadId !== scope.threadId || text === undefined)
    return { status: "unavailable", message: failure };
  return { status: "ready", value: { observation, text } };
}

/** Only the last patch can be incomplete. A partial header must never become a file name. */
function workingTreeFiles(
  observation: MobileGitObservation,
  text: string,
): ReadonlyArray<MobileDiffFile> {
  const { changedPaths, status } = observation;
  if (!observation.diff.truncated)
    return mobileChangedFiles(parseMobileUnifiedDiff(text), changedPaths, status);
  const lineStart = text.lastIndexOf("\n") + 1;
  const lastLine = text.slice(lineStart);
  const cutStart =
    lastLine && "diff --git ".startsWith(lastLine)
      ? lineStart
      : text.lastIndexOf("\ndiff --git ") + 1;
  const complete = parseMobileUnifiedDiff(text.slice(0, cutStart));
  const [tail] = parseMobileUnifiedDiff(text.slice(cutStart));
  // A header alone can misidentify a rename with spaces. Until Git reaches
  // the hunks or identifies a binary, get the file's name from status.
  const files =
    tail && (tail.binary || tail.lines[0]?.kind === "hunk") ? [...complete, tail] : complete;
  return mobileChangedFiles(files, changedPaths, status, { completeFiles: complete.length });
}

export function loadMobileWorkingTreeReview(
  transport: MobileRemoteTransport,
  scope: WorkingTreeScope,
): Promise<MobilePaneRead<MobileWorkingTreeReview>> {
  const failure = "Uncommitted changes could not be read.";
  return attempt(async () => {
    const read = await readWorkingTreePatch(transport, scope, failure);
    if (read.status !== "ready") return read;
    const { observation, text } = read.value;
    const { head, insertions, deletions } = observation;
    return {
      status: "ready",
      value: {
        branch: head.kind === "branch" ? head.name : undefined,
        stateToken: observation.stateToken,
        files: workingTreeFiles(observation, text),
        ...(insertions === undefined || deletions === undefined
          ? {}
          : { totals: { additions: insertions, deletions } }),
        truncated: observation.diff.truncated === true,
      },
    };
  }, failure);
}

export type MobileWorkingTreeFileRead =
  | MobilePaneRead<{
      readonly file: MobileDiffFile;
      readonly truncated: boolean;
      readonly stateToken: string;
    }>
  | { readonly status: "update-required" };

/** Read only the requested file. A rename includes its old path before the current one. */
export async function loadMobileWorkingTreeFileDiff(
  transport: MobileRemoteTransport,
  scope: WorkingTreeScope,
  paths: ReadonlyArray<string>,
): Promise<MobileWorkingTreeFileRead> {
  const failure = "This file's diff could not be read.";
  try {
    const read = await readWorkingTreePatch(transport, scope, failure, paths);
    if (read.status !== "ready") return read;
    const { observation, text } = read.value;
    const path = paths.at(-1);
    const file = parseMobileUnifiedDiff(text).find((entry) => entry.path === path);
    // A staged rename with rewritten contents can appear as a deletion and
    // an addition. If the deletion consumed the read, give the new path its
    // own bounded read. A single path can never retry.
    if (!file && observation.diff.truncated && paths.length === 2 && path !== undefined)
      return loadMobileWorkingTreeFileDiff(transport, scope, [path]);
    if (!file)
      return { status: "unavailable", message: "This file no longer has a readable diff." };
    return {
      status: "ready",
      value: {
        file,
        truncated: observation.diff.truncated === true,
        stateToken: observation.stateToken,
      },
    };
  } catch (error) {
    if (error instanceof MobileInboxFailure) {
      if (error.category === "incompatible") return { status: "update-required" };
      if (error.category === "rejected") return { status: "refused", message: error.message };
    }
    return { status: "unavailable", message: failure };
  }
}

/**
 * Resolves a pull request observation's unified diff through the evidence batch
 * route so the phone can open individual changed files from the review or its
 * guide anchors.
 */
export function loadMobilePullRequestDiff(
  transport: MobileRemoteTransport,
  input: {
    readonly threadId: string;
    readonly operationId: string;
    readonly diff: {
      readonly contentId: string;
      readonly byteLength: number;
      readonly truncated?: boolean;
    };
  },
): Promise<MobilePaneRead<MobileTestSkips & { readonly files: ReadonlyArray<MobileDiffFile> }>> {
  const failure = "Pull request diff could not be read.";
  return attempt(async () => {
    if (input.diff.byteLength === 0) {
      return {
        status: "ready",
        value: { files: [], skips: [], truncated: input.diff.truncated === true },
      };
    }
    const batch = await readJson(
      await transport.authenticatedFetch({
        method: "POST",
        path: "/api/code/evidence/batch",
        contentType: "application/json",
        body: JSON.stringify({
          threadId: input.threadId,
          items: [{ operationId: input.operationId, contentId: input.diff.contentId }],
        }),
      }),
      decodeHostAnswer(CodeEvidenceBatchResponse),
      failure,
    );
    if (batch.status !== "ready") return batch;
    if (String(batch.value.threadId) !== input.threadId) {
      return { status: "unavailable", message: failure };
    }
    const text = batch.value.items.find(
      (item) =>
        String(item.operationId) === input.operationId &&
        String(item.contentId) === input.diff.contentId,
    )?.text;
    if (text === undefined) return { status: "unavailable", message: failure };
    return {
      status: "ready",
      value: {
        files: parseMobileUnifiedDiff(text),
        skips: newTestSkips(text),
        truncated: input.diff.truncated === true,
      },
    };
  }, failure);
}

/** The checkout's recent commits, newest first, as desktop Review's History lists them. */
export function loadMobileGitHistory(
  transport: MobileRemoteTransport,
  scope: Pick<MobileThreadScope, "threadId" | "checkoutId">,
): Promise<MobilePaneRead<GitHistoryPage>> {
  const failure = "Git history could not be read.";
  return attempt(async () => {
    const query = decodeGitHistoryQuery({
      kind: "history",
      threadId: scope.threadId,
      checkoutId: scope.checkoutId,
    });
    const read = await readJson(
      await transport.authenticatedFetch({
        method: "GET",
        path: "/api/code/git/history",
        query: `?query=${encodeURIComponent(JSON.stringify(query))}`,
      }),
      decodeHostAnswer(GitHistoryResult),
      failure,
    );
    if (read.status !== "ready") return read;
    const result = read.value;
    if (result.status === "unavailable") return { status: "unavailable", message: result.message };
    if (
      result.status !== "history" ||
      String(result.threadId) !== scope.threadId ||
      String(result.checkoutId) !== scope.checkoutId
    ) {
      return { status: "unavailable", message: failure };
    }
    return { status: "ready", value: result };
  }, failure);
}

/** The thread's recorded turns on any provider, for the shared turn-figures wording. */
export function loadMobileThreadTurnMetrics(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<MobilePaneRead<TurnMetricsSummary | undefined>> {
  const failure = "Usage could not be read.";
  return attempt(async () => {
    const read = await readJson(
      await transport.authenticatedFetch({
        method: "POST",
        path: "/api/usage/query",
        body: JSON.stringify({ filter: { subjectAggregateId: threadId }, limit: 1 }),
      }),
      decodeHostAnswer(UsageQueryResponse),
      failure,
    );
    return read.status === "ready" ? { status: "ready", value: read.value.turnMetrics } : read;
  }, failure);
}

export type MobileContextMeter =
  | {
      readonly kind: "measured";
      readonly usedTokens: number;
      readonly windowTokens: number;
      /** Where the figure came from, said beside the meter. */
      readonly source: "provider-reported" | "host-planned";
    }
  | { readonly kind: "not-planned" }
  | { readonly kind: "unreported" };

/**
 * How full the thread's context window is. A checkout thread's runtime reports
 * its own window with each turn's usage, so the newest turn that reported one
 * is the figure; a text or folder thread's window is the host's own plan, read
 * through the context inspector. Nothing is estimated on the phone.
 */
export function loadMobileContextMeter(
  transport: MobileRemoteTransport,
  input: { readonly mode: ThreadRoute; readonly threadId: string },
): Promise<MobilePaneRead<MobileContextMeter>> {
  const failure = "Context could not be read.";
  return attempt(async (): Promise<MobilePaneRead<MobileContextMeter>> => {
    if (input.mode === THREAD_ROUTE.checkout) {
      const read = await readJson(
        await transport.authenticatedFetch({
          method: "GET",
          path: `/api/code/threads/${encodeURIComponent(input.threadId)}/conversation/window`,
          query: "?limit=20",
        }),
        decodeHostAnswer(CheckoutConversationWindow),
        failure,
      );
      if (read.status !== "ready") return read;
      if (String(read.value.threadId) !== input.threadId) {
        return { status: "unavailable", message: failure };
      }
      const reported = [...read.value.turns]
        .reverse()
        .map((turn) => turn.usage)
        .find((usage) => usage?.contextWindow !== undefined && usage.contextTokens !== undefined);
      const usage = reported ?? read.value.earlierUsage;
      if (usage?.contextWindow === undefined || usage.contextTokens === undefined) {
        return { status: "ready", value: { kind: "unreported" } };
      }
      return {
        status: "ready",
        value: {
          kind: "measured",
          usedTokens: usage.contextTokens,
          windowTokens: usage.contextWindow,
          source: "provider-reported",
        },
      };
    }
    const request = decodeContextInspectorRequest({
      subject: {
        aggregateType: THREAD_STREAM_BY_ROUTE[input.mode],
        aggregateId: input.threadId,
      },
    });
    const read = await readJson(
      await transport.authenticatedFetch({
        method: "POST",
        path: "/api/context/inspect",
        body: JSON.stringify(request),
      }),
      decodeInspectorAnswer,
      failure,
    );
    if (read.status !== "ready") return read;
    const result = read.value;
    const subject = result.kind === "snapshot" ? result.snapshot.subject : result.subject;
    if (String(subject.aggregateId) !== input.threadId) {
      return { status: "unavailable", message: failure };
    }
    if (result.kind === "not-planned") return { status: "ready", value: { kind: "not-planned" } };
    const snapshot = result.snapshot;
    const reportedTokens = snapshot.latestUsage?.contextTokens;
    return {
      status: "ready",
      value: {
        kind: "measured",
        usedTokens: reportedTokens ?? snapshot.next.plan.plannedInputTokens,
        windowTokens: snapshot.latestUsage?.contextWindow ?? snapshot.modelLimits.contextWindow,
        source: reportedTokens === undefined ? "host-planned" : "provider-reported",
      },
    };
  }, failure);
}

/** The inspector answers a result with a `kind`, or a bare snapshot from an older host. */
function decodeInspectorAnswer(input: unknown): ContextInspectorResult {
  if (typeof input === "object" && input !== null && "kind" in input) {
    return decodeHostAnswer(ContextInspectorResult)(input);
  }
  return { kind: "snapshot", snapshot: decodeHostAnswer(ContextInspectorSnapshot)(input) };
}
