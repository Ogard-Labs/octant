import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  MobileContextMeter,
  MobileDiffFile,
  MobileDiffLine,
  MobileInboxMode,
} from "@octant/client-runtime";
import type { CodeBoardCard, LocalServerListener } from "@octant/contracts";
import { formatExactCount, formatTokenCount } from "@octant/domain";
import { localServerName } from "@octant/domain/local-server-name";
import type { ThemeColors } from "../../design-system/tokens";
import { t } from "../language/translate";

export type MobileThreadPaneId = "environment" | "review" | "files" | "context" | "agents";

/** In memory for one mounted thread and checkout. The two layouts swap out
 * the panes, so they cannot keep navigation in the pane component alone. */
export function createThreadPanePaths() {
  let directory: string | undefined;
  let review:
    | { readonly request: string | undefined; readonly path: string | undefined }
    | undefined;
  return {
    directory: () => directory,
    visitDirectory: (path: string | undefined) => {
      directory = path;
    },
    review: (request: string | undefined) => (review?.request === request ? review : undefined),
    visitReview: (request: string | undefined, path: string | undefined) => {
      review = { request, path };
    },
  };
}
export type ThreadPanePaths = ReturnType<typeof createThreadPanePaths>;

export interface MobileThreadPaneOption {
  readonly id: MobileThreadPaneId;
  readonly label: string;
}

/**
 * The thread's side panes the phone offers, read-only, in the desktop dock's
 * order. Environment and Review need a verified Git checkout. All bound
 * folders have Files. Every thread has Context and Agents.
 */
export function listMobileThreadPanes(
  mode: MobileInboxMode,
  hasGitCheckout: boolean,
): ReadonlyArray<MobileThreadPaneOption> {
  const every: ReadonlyArray<MobileThreadPaneOption> = [
    { id: "context", label: t("Context") },
    { id: "agents", label: t("Agents") },
  ];
  if (mode === THREAD_ROUTE.text) return every;
  if (mode === THREAD_ROUTE.folder || !hasGitCheckout)
    return [{ id: "files", label: t("Files") }, ...every];
  // Short labels fit a five-segment bar on a phone; the sheet's title names
  // each pane in full.
  return [
    { id: "environment", label: t("Env") },
    { id: "review", label: t("Review") },
    { id: "files", label: t("Files") },
    ...every,
  ];
}

/**
 * The device's own tools a thread's sheet offers, as the paired browser does:
 * a folder or checkout thread's Project terminal and Private page once its Project
 * is known, a text thread's Import HTML. The host takes them only from a
 * device its own person paired, so no other session is offered them; the
 * host still decides each one and says why when it refuses.
 */
export function listMobileThreadTools(input: {
  readonly mode: MobileInboxMode;
  readonly actsAsHostPerson: boolean;
  readonly projectId: string | undefined;
  readonly hasSavedActions?: boolean;
}): ReadonlyArray<"actions" | "terminal" | "page" | "import-html"> {
  if (!input.actsAsHostPerson) return [];
  if (input.mode === THREAD_ROUTE.text) return ["import-html"];
  if (input.projectId === undefined) return [];
  return input.hasSavedActions === true ? ["actions", "terminal", "page"] : ["terminal", "page"];
}

const addedCount = (count: number) => "+" + formatExactCount(count);
const removedCount = (count: number) => "−" + formatExactCount(count);

/** The desktop's diffstat, with a true minus sign. */
export function diffstatText(additions: number, deletions: number): string {
  return addedCount(additions) + " " + removedCount(deletions);
}

export function diffstatMarks(additions: number, deletions: number, colors: ThemeColors) {
  return [
    { text: addedCount(additions), color: colors.forgeOpen },
    { text: removedCount(deletions), color: colors.forgeClosed },
  ];
}

/**
 * One changed file's row in Review: what to say under its path, its diffstat,
 * and whether it opens. A file left without lines by a cut diff has unknown
 * counts, so it shows none. Opening it reads its own patch.
 */
export function changedFileRow(
  file: MobileDiffFile,
  truncated: boolean,
): { readonly detail?: string; readonly value?: string; readonly opens: boolean } {
  if (file.binary) return { detail: t("Binary file"), opens: false };
  if (file.withoutDiff === true) return { detail: t("New file"), opens: false };
  if (file.pendingDiffPaths || (file.lines.length === 0 && truncated))
    return { detail: t("Cut at phone's limit"), opens: true };
  return {
    ...(file.lines.length === 0 ? { detail: t("No patch lines") } : {}),
    value: diffstatText(file.additions, file.deletions),
    opens: true,
  };
}

/** A diff line with the file's own line numbers, where the line has them. */
export interface NumberedDiffLine extends MobileDiffLine {
  readonly oldNumber?: number;
  readonly newNumber?: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * Numbers a diff from its hunk headers: context lines carry both numbers,
 * removed only the old, added only the new. Lines before the first hunk, and
 * the headers themselves, have none, since nothing says where they sit.
 */
export function numberedDiffLines(
  lines: ReadonlyArray<MobileDiffLine>,
): ReadonlyArray<NumberedDiffLine> {
  let oldNext: number | undefined;
  let newNext: number | undefined;
  return lines.map((line): NumberedDiffLine => {
    if (line.kind === "hunk") {
      const header = HUNK_HEADER.exec(line.text);
      oldNext = header?.[1] === undefined ? undefined : Number(header[1]);
      newNext = header?.[2] === undefined ? undefined : Number(header[2]);
      return line;
    }
    if (line.kind === "meta") return line;
    if (oldNext === undefined || newNext === undefined) return line;
    if (line.kind === "removed") return { ...line, oldNumber: oldNext++ };
    if (line.kind === "added") return { ...line, newNumber: newNext++ };
    return { ...line, oldNumber: oldNext++, newNumber: newNext++ };
  });
}

/** The working tree's totals across every file the diff carried. */
export function workingTreeTotals(files: ReadonlyArray<MobileDiffFile>): {
  readonly additions: number;
  readonly deletions: number;
} {
  return files.reduce(
    (total, file) => ({
      additions: total.additions + file.additions,
      deletions: total.deletions + file.deletions,
    }),
    { additions: 0, deletions: 0 },
  );
}

export interface ContextMeterPresentation {
  /** 0..1 for the bar; absent when there is nothing measured to draw. */
  readonly fraction?: number;
  readonly label: string;
  readonly note: string;
}

/**
 * The context meter in words. The phone never estimates: a window the host
 * did not plan or the provider did not report says so instead of a bar.
 */
export function contextMeterPresentation(meter: MobileContextMeter): ContextMeterPresentation {
  if (meter.kind === "not-planned") {
    return {
      label: t("No context plan yet"),
      note: t("The host plans the context on the next turn."),
    };
  }
  if (meter.kind === "unreported") {
    return {
      label: t("Not reported"),
      note: t("The provider has not reported this thread's context window."),
    };
  }
  const fraction = Math.min(1, meter.usedTokens / meter.windowTokens);
  const percent = Math.floor(fraction * 100);
  return {
    fraction,
    label: t`${formatTokenCount(meter.usedTokens)} of ${formatTokenCount(meter.windowTokens)} (${percent}%)`,
    note:
      meter.source === "provider-reported"
        ? t("As the provider reported it after the latest turn.")
        : t("The host's plan for the next turn."),
  };
}

/**
 * The subagent counts the desktop Environment's Subagents row states:
 * working, to review, and done. Failed runs are named only when there are
 * some; with nothing delegated the row says None rather than vanishing.
 */
export function subagentSummary(agents: CodeBoardCard["childAgents"]): string {
  const parts = [
    agents.active > 0 ? t`${agents.active} working` : undefined,
    agents.unacknowledgedResults > 0 ? t`${agents.unacknowledgedResults} to review` : undefined,
    agents.completed > 0 ? t`${agents.completed} done` : undefined,
    agents.failed > 0 ? t`${agents.failed} failed` : undefined,
  ].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? t("None") : parts.join(" · ");
}

/** One local server as a row: what it is and whether the host found it answering. */
export function localServerRow(listener: LocalServerListener): {
  readonly label: string;
  readonly detail: string;
} {
  const health =
    listener.health === "listening"
      ? t("Listening")
      : listener.health === "unresponsive"
        ? t("Not answering")
        : t("Not determined");
  return {
    label: `${localServerName(listener)} · :${listener.port}`,
    detail: health,
  };
}

/** A folder's last component: the phone never shows a host's absolute path. */
export function folderName(path: string): string {
  return path.split("/").filter(Boolean).at(-1) ?? path;
}
