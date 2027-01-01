import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { PhoneContinuationContext } from "../continuity/PhoneContinuation";
import { useCodeReviewLineAttribution } from "./CodeReviewLineAttribution";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { CheckoutUnreadable } from "./CheckoutUnreadable";
import { FileChangeCounts, FileChangeMark } from "./FileChangeMark";
import { FileGlyph } from "./FileGlyph";
import { WorkspaceViewStateContext } from "../shell/workspaceViewState";
import { CodeProviderFileReview } from "./CodeProviderFileReview";
import type { CodeReviewLineSelection } from "./CodeLocalReview";
import type { CodeReviewPathRequest } from "./codeReviewNavigation";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type {
  CodeApprovalId,
  CodeCheckoutId,
  CodeDiffLayout,
  CodeGitOperationId,
  CodeRelativePath,
} from "@octant/contracts/checkout-threads";
import type {
  CodeEvidenceReference,
  CodeOperationId,
  CodeOperationResult,
  CheckoutTurnReviewCapture,
} from "@octant/contracts/code-operations";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import { decidesCodeEffectsByApproval } from "@octant/domain";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Ellipsis, Info, RefreshCw } from "../ui/icons";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { OctantIconButton } from "../ui/base/OctantButton";
import {
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { MenuEntries } from "../shell/DockBarRow";
import { ReviewDiffShownContext, ReviewToolbarSlotContext } from "./reviewToolbarSlot";
import { useDockBarControls, type DockBarItem } from "../shell/dockBarControls";
import { MonacoDiffAdapter } from "./MonacoDiffAdapter";
import type { MonacoDiffRuntime } from "./MonacoEditorAdapter";
import {
  parseUnifiedDiff,
  diffModelLineNumbers,
  diffModelRowSources,
  type ParsedDiffFile,
} from "./unifiedDiff";
import { inferDiffLanguage } from "./inferDiffLanguage";
import { useDiffDisplay, useDiffSides } from "./diffDisplayMask";
import { DiffPath, UnifiedDiffList } from "./UnifiedDiffList";
import { CodeSelectedHunks } from "./CodeSelectedHunks";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantAlert } from "../ui/base/OctantAlert";
import { CodeRepositoryPicker } from "./CodeRepositoryPicker";
import type { CodeRepositoryOption } from "./threadRepositories";
import {
  clearCodeDiffLayout,
  readCodeDiffLayout,
  writeCodeDiffLayout,
} from "./codeDiffLayoutPreference";

type GitObservation = Extract<CodeOperationResult, { readonly kind: "git-observed" }>;
type RunReviewed = Extract<CodeOperationResult, { readonly kind: "run-reviewed" }>;

export type CodeDiffProjection =
  | {
      readonly state: "turn";
      readonly checkoutId: CodeCheckoutId;
      readonly threadId: ThreadId;
      readonly operationId: CodeOperationId;
      readonly capture: CheckoutTurnReviewCapture;
      readonly text: string;
    }
  | {
      readonly state: "available";
      readonly checkoutId: CodeCheckoutId;
      readonly threadId: ThreadId;
      readonly observation: GitObservation;
    }
  | {
      readonly state: "run";
      readonly checkoutId: CodeCheckoutId;
      readonly threadId: ThreadId;
      readonly run: RunReviewed;
    }
  | { readonly state: "loading" }
  | { readonly state: "stale"; readonly message: string }
  | { readonly state: "unavailable"; readonly message: string };

export interface CodeDiffPaneProps {
  /** `text` is the original selected line for a line note's quoted excerpt. */
  /** `inDiff` says the line was picked where a comment can open under it. */
  readonly onSelectReviewLine?: (
    selection: CodeReviewLineSelection,
    text: string,
    inDiff?: boolean,
  ) => void;
  /** Where a comment on the selected line is written; held open under that line. */
  readonly commentHost?: HTMLElement | undefined;
  readonly requestedCodeReviewFile?: CodeReviewPathRequest;
  readonly client: Pick<
    CheckoutThreadClient,
    | "operationContent"
    | "executeOperation"
    | "readProviderFileReview"
    | "decideProviderFileReview"
    | "readLineAttribution"
  >;
  readonly createGitOperationId?: () => CodeGitOperationId;
  readonly createOperationId?: () => CodeOperationId;
  readonly diff: CodeDiffProjection;
  readonly offerOnPhone?: boolean;
  readonly selectedReviewLine?: CodeReviewLineSelection | undefined;
  /**
   * The thread's posture. Discarding is offered only when the thread may
   * mutate the checkout at all, and only through the same approval the host
   * would demand for any other destructive Git effect.
   */
  readonly executionPolicy?: ProviderExecutionPolicy;
  readonly loadRuntime?: () => Promise<MonacoDiffRuntime>;
  /** Opens a changed file as an editor tab; absent when no editor is bound. */
  readonly onOpenFile?: (path: string) => void;
  readonly requestApproval?: (
    command: Parameters<CheckoutThreadClient["executeOperation"]>[0],
  ) => Promise<CodeApprovalId | undefined>;
  /**
   * The checkout moved while this snapshot was on screen. Review keeps the
   * files the user is looking at and asks them to refresh, rather than wiping
   * the comparison the moment a watch notice arrives.
   */
  readonly staleNotice?: { readonly message: string; readonly onRefresh: () => void };
  /**
   * Settings default used only while this window has no stored layout for the
   * thread. Toggling writes the thread's own choice and leaves the default.
   */
  readonly defaultLayout?: CodeDiffLayout;
  /**
   * Whether the shown diff was read with whitespace ignored, and how to change
   * that. The owner rereads the diff from Git; the toggle is absent without it.
   */
  readonly ignoreWhitespace?: {
    readonly value: boolean;
    readonly onChange: (value: boolean) => void;
  };
  /** Re-reads the comparison and what hangs off it (findings, checks). */
  readonly onRefresh?: () => void;
  /** Quiet status after the counts: checks and findings, as small chips. */
  readonly statusTrail?: ReactNode;
  /** Opens where the changes shown here are committed. */
  readonly onCommit?: () => void;
  /** Words that explain the review's scope, shown on an info icon's tooltip. */
  readonly info?: string;
  /** Reachable Git repositories when this thread spans multiple repositories. */
  readonly repositories?: ReadonlyArray<CodeRepositoryOption>;
  readonly selectedCheckoutId?: CodeCheckoutId;
  readonly onSelectRepository?: (checkoutId: CodeCheckoutId) => void;
}

type ContentState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly text: string }
  | { readonly kind: "unavailable"; readonly message: string };

type DiffSnapshot = {
  readonly operationId: CodeOperationId;
  readonly changedPaths: ReadonlyArray<string>;
  readonly evidence: CodeEvidenceReference;
  readonly status: GitObservation["status"];
  readonly stateToken?: GitObservation["stateToken"];
  readonly title: string;
  readonly captureCursor?: number;
};

const CHANGE_LABELS: Readonly<Record<ParsedDiffFile["change"], string>> = {
  created: "new",
  deleted: "deleted",
  modified: "changed",
  renamed: "renamed",
};

export function CodeDiffPane(props: CodeDiffPaneProps) {
  const picker =
    props.repositories !== undefined &&
    props.repositories.length > 1 &&
    props.selectedCheckoutId !== undefined &&
    props.onSelectRepository !== undefined ? (
      <CodeRepositoryPicker
        label="Repository"
        onSelect={props.onSelectRepository}
        repositories={props.repositories}
        selectedCheckoutId={props.selectedCheckoutId}
      />
    ) : null;
  if (
    props.diff.state === "available" ||
    props.diff.state === "run" ||
    props.diff.state === "turn"
  ) {
    const summary = snapshot(props.diff);
    if (summary.changedPaths.length === 0) {
      return (
        <>
          {picker}
          <OctantEmpty
            message={
              props.diff.state === "turn"
                ? "This captured version has no readable changed paths. Later checkout edits may be uncaptured."
                : "This checkout has no local changes to review."
            }
            state="neutral"
            title={props.diff.state === "turn" ? "No paths in this capture" : "Checkout is clean"}
          />
        </>
      );
    }
    return (
      <>
        {picker}
        <AvailableDiff
          key={`${String(props.diff.threadId)}:${String(props.diff.checkoutId)}`}
          {...props}
          diff={props.diff}
          snapshot={summary}
        />
      </>
    );
  }
  if (props.diff.state === "loading") {
    return (
      <>
        {picker}
        <OctantEmpty state="loading" title="Loading diff" />
      </>
    );
  }
  return (
    <>
      {picker}
      <ChangesUnreadable message={props.diff.message} onRetry={props.onRefresh} />
    </>
  );
}

/**
 * The comparison cannot be read: the checkout tools' one state, with the
 * host's sentence as its reason and Try again.
 */
function ChangesUnreadable(props: {
  readonly message: string;
  readonly onRetry: (() => void) | undefined;
}) {
  return (
    <CheckoutUnreadable
      {...(props.onRetry === undefined ? {} : { onRetry: props.onRetry })}
      reason={props.message}
    />
  );
}

function AvailableDiff(
  props: CodeDiffPaneProps & {
    readonly diff: Extract<CodeDiffProjection, { readonly state: "available" | "run" | "turn" }>;
    readonly snapshot: DiffSnapshot;
  },
) {
  const display = useDiffDisplay();
  const viewStore = useContext(WorkspaceViewStateContext);
  const viewKey = `review:${props.diff.threadId}:${props.diff.checkoutId}:${props.snapshot.evidence.digest}`;
  const savedReview = useMemo(() => viewStore?.read(viewKey), [viewStore, viewKey]);
  const reviewStack = useRef<HTMLDivElement>(null);
  const [loadedContent, setContent] = useState<ContentState>({ kind: "loading" });
  const content: ContentState =
    props.diff.state === "turn" ? { kind: "ready", text: props.diff.text } : loadedContent;
  const [selectedPath, setSelectedPath] = useState<string | undefined>(() =>
    savedReview?.kind === "review" ? savedReview.path : undefined,
  );
  const toolbarSlot = useContext(ReviewToolbarSlotContext);
  const diffShown = useContext(ReviewDiffShownContext);
  const [hunksOpen, setHunksOpen] = useState(false);
  const [jump, setJump] = useState<{ readonly path: string }>();
  const [providerReadsAvailable, setProviderReadsAvailable] = useState(false);
  const [providerFile, setProviderFile] = useState<{
    readonly path: string;
    readonly view: string;
  }>();
  const providerRead = props.client.readProviderFileReview;
  const checkpointOpener = useRef<HTMLElement>(null);
  useEffect(() => {
    setProviderReadsAvailable(false);
    if (props.diff.state !== "available" || providerRead === undefined) return;
    const controller = new AbortController();
    let active = true;
    void providerRead(
      { kind: "availability", threadId: props.diff.threadId, checkoutId: props.diff.checkoutId },
      controller.signal,
    )
      .then((answer) => {
        if (active && !controller.signal.aborted)
          setProviderReadsAvailable(answer.status === "available");
      })
      .catch(() => {});
    return () => {
      active = false;
      controller.abort();
    };
  }, [providerRead, props.diff.state, props.diff.threadId, props.diff.checkoutId, viewKey]);
  function readProviderFile(path: string) {
    checkpointOpener.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setProviderFile({ path, view: viewKey });
  }
  function choosePath(path: string) {
    setProviderFile(undefined);
    setSelectedPath(path);
    viewStore?.write(viewKey, {
      kind: "review",
      path,
      scrollTop: reviewStack.current?.scrollTop ?? 0,
    });
  }
  useLayoutEffect(() => {
    if (content.kind === "ready" && savedReview?.kind === "review" && reviewStack.current !== null)
      reviewStack.current.scrollTop = savedReview.scrollTop;
  }, [viewKey, content.kind]);
  const navigatedRequest = useRef<CodeReviewPathRequest | undefined>(undefined);
  // The stacked unified list is how a change is read; side by side is how one
  // file is studied, so it keeps the file list and the editor.
  const [layout, setLayout] = useState<CodeDiffLayout>(
    () => readCodeDiffLayout(props.diff.threadId) ?? props.defaultLayout ?? "unified",
  );
  // Storage can refuse a write after the person already picked a layout.
  // Later default sync must not overwrite that in-memory choice.
  const choseLayout = useRef(readCodeDiffLayout(props.diff.threadId) !== undefined);
  const sideBySide = layout === "side-by-side";
  const [confirmingDiscard, setConfirmingDiscard] = useState<string>();
  const [discarding, setDiscarding] = useState(false);
  const [discardMessage, setDiscardMessage] = useState<string>();
  const generation = useRef(0);
  const evidence = props.snapshot.evidence;
  const operationId = props.snapshot.operationId;
  const threadId = props.diff.threadId;
  useEffect(() => {
    if (choseLayout.current || readCodeDiffLayout(threadId) !== undefined) return;
    setLayout(props.defaultLayout ?? "unified");
  }, [props.defaultLayout, threadId]);
  const policy = props.executionPolicy;
  const createOperationId = props.createOperationId;
  const createGitOperationId = props.createGitOperationId;
  const stateToken = props.snapshot.stateToken;
  // Only a tracked change can be restored from HEAD, and only a thread that may
  // mutate this checkout — with a way to raise the approval its posture demands
  // — is offered the control at all. A run review has no checkout state token,
  // so discard stays off: that snapshot is a branch comparison, not a working
  // tree the host can restore from HEAD.
  const tracked = new Map(
    props.snapshot.status
      .filter((entry) => entry.index !== "?" && entry.worktree !== "?")
      .map((entry) => [String(entry.path), entry] as const),
  );
  const mayDiscard =
    policy !== undefined &&
    policy !== "plan" &&
    createOperationId !== undefined &&
    createGitOperationId !== undefined &&
    stateToken !== undefined &&
    (!decidesCodeEffectsByApproval(policy) || props.requestApproval !== undefined);

  async function discard(path: CodeRelativePath) {
    if (createOperationId === undefined || createGitOperationId === undefined) return;
    if (stateToken === undefined) return;
    setConfirmingDiscard(undefined);
    setDiscardMessage(undefined);
    const command = {
      kind: "discard-git-changes",
      operationId: createOperationId(),
      gitOperationId: createGitOperationId(),
      paths: [path],
      expectedStateToken: stateToken,
      threadId,
      checkoutId: props.diff.checkoutId,
    } as const;
    setDiscarding(true);
    try {
      if (
        policy !== undefined &&
        decidesCodeEffectsByApproval(policy) &&
        (await props.requestApproval?.(command)) === undefined
      ) {
        setDiscardMessage(`${path} was not discarded. The change is untouched.`);
        return;
      }
      const result = await props.client.executeOperation(command);
      if (result.kind === "operation-failed") setDiscardMessage(result.failure.message);
      else if (result.kind === "git-mutation-state" && result.state === "completed")
        setDiscardMessage(`Discarded uncommitted changes to ${path}.`);
      else if (result.kind === "git-mutation-state")
        setDiscardMessage(
          `${path} was ${result.state}. Refresh checkout state before trying again.`,
        );
      else setDiscardMessage("Discard requested. Waiting for the checkout to refresh.");
    } catch {
      setDiscardMessage("Discard failed. Refresh checkout state and retry.");
    } finally {
      setDiscarding(false);
    }
  }

  useEffect(() => {
    if (props.diff.state === "turn") return;
    const request = ++generation.current;
    let active = true;
    setContent({ kind: "loading" });
    void props.client
      .operationContent(threadId, operationId, evidence.contentId)
      .then((bytes) => {
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          throw new Error("Diff evidence is not valid UTF-8.");
        }
        if (active && request === generation.current) setContent({ kind: "ready", text });
      })
      .catch((error: unknown) => {
        if (!active || request !== generation.current) return;
        setContent({
          kind: "unavailable",
          message:
            error instanceof Error && error.message.trim().length > 0
              ? error.message
              : "Git diff evidence is unavailable.",
        });
      });
    return () => {
      active = false;
      generation.current += 1;
    };
  }, [evidence.contentId, operationId, props.client, threadId, props.diff.state]);

  const files = useMemo(
    () => (content.kind === "ready" ? parseUnifiedDiff(content.text, { retainSource: true }) : []),
    [content.kind, content.kind === "ready" ? content.text : undefined],
  );
  const displayFiles = useMemo(
    () =>
      props.diff.state === "turn" && props.ignoreWhitespace?.value === true
        ? hideEdgeWhitespaceChanges(files)
        : files,
    [files, props.diff.state, props.ignoreWhitespace?.value],
  );
  const requestedLine =
    props.requestedCodeReviewFile?.receiptOperationId === undefined
      ? props.requestedCodeReviewFile?.line
      : undefined;
  const staleLine =
    requestedLine !== undefined && (requestedLine.stateToken !== stateToken || !!props.staleNotice);
  useEffect(() => {
    const requested = props.requestedCodeReviewFile;
    if (requested === undefined) return;
    const file = files.find((item) => item.path === requested.path);
    if (file !== undefined && navigatedRequest.current !== requested) {
      setJump(undefined);
      if (requestedLine && !staleLine) setLayout("unified");
      choosePath(file.path);
      navigatedRequest.current = requested;
    }
  }, [files, props.requestedCodeReviewFile, requestedLine, staleLine]);

  const selectionMissing =
    props.diff.state === "turn" &&
    selectedPath !== undefined &&
    !files.some((file) => file.path === selectedPath);
  const selected =
    files.find((file) => file.path === selectedPath) ?? (selectionMissing ? undefined : files[0]);
  const sides = useDiffSides(sideBySide ? selected : undefined);
  const selectedPathLabel = selected === undefined ? "" : display.text(selected.path);
  const attribution = useCodeReviewLineAttribution({
    view: `${viewKey}:${props.diff.state}:${operationId}:${props.snapshot.captureCursor ?? ""}`,
    text: content.kind === "ready" ? content.text : undefined,
    threadId: props.diff.threadId,
    checkoutId: props.diff.checkoutId,
    read: props.client.readLineAttribution,
    capture:
      props.diff.state === "turn" && props.diff.capture.final
        ? { operationId: props.diff.operationId, cursor: props.diff.capture.cursor }
        : undefined,
    workingTree: props.diff.state === "available" && props.staleNotice === undefined,
  });
  const offer = useContext(PhoneContinuationContext);
  function phoneLine(file: ParsedDiffFile) {
    const selected = props.selectedReviewLine;
    return stateToken &&
      selected &&
      selected.path === file.path &&
      selected.reviewOperationId === operationId &&
      file.hunks.some((hunk) =>
        hunk.lines.some((row) =>
          selected.side === "original"
            ? row.kind === "removed" && row.oldNumber === selected.line
            : row.kind === "added" && row.newNumber === selected.line,
        ),
      )
      ? { side: selected.side, number: selected.line, stateToken }
      : undefined;
  }
  // Attribute lines is a word button while the header has room; in a narrow
  // pane it waits in the file's own menu so the header keeps one row.
  function fileAttribution(file: ParsedDiffFile) {
    const control = attribution.control(file);
    return control === undefined ? undefined : (
      <span className="unified-diff__wide-only" data-file-attribution="">
        {control}
      </span>
    );
  }
  // Continuing on a phone is rare, so it waits in the file's menu rather than
  // standing as a lone phone glyph among the word buttons. A header that
  // always shows Attribute lines itself has no menu without it.
  function fileMenu(file: ParsedDiffFile, header?: "attribute-in-header") {
    const toPhone =
      props.offerOnPhone &&
      props.diff.state === "available" &&
      !props.staleNotice &&
      !file.binary &&
      !file.nonUtf8Path &&
      offer
        ? offer
        : undefined;
    const attribute = attribution.toggle(file);
    if (toPhone === undefined && (attribute === undefined || header !== undefined)) return null;
    const line = phoneLine(file);
    return (
      <FileActionsMenu
        attributing={attribution.fileId === file.id}
        path={display.text(file.path)}
        phoneLabel={line ? `Continue on phone · ${line.side} line ${line.number}` : undefined}
        {...(attribute === undefined ? {} : { onAttribute: attribute })}
        {...(toPhone === undefined
          ? {}
          : {
              onPhone: () =>
                toPhone({
                  mode: THREAD_ROUTE.checkout,
                  threadId: String(props.diff.threadId),
                  diff: {
                    checkoutId: String(props.diff.checkoutId),
                    path: file.path,
                    ...(line ? { line } : {}),
                  },
                }),
            })}
      />
    );
  }
  const selectedLineNumbers = useMemo(
    () => (selected === undefined ? undefined : diffModelLineNumbers(selected)),
    [selected],
  );
  const selectedAttribution = useMemo(
    () =>
      selected === undefined ||
      selected.id !== attribution.fileId ||
      attribution.marks === undefined
        ? undefined
        : diffModelRowSources(selected, "modified").flatMap((line, index) => {
            const mark = line === undefined ? undefined : attribution.marks?.get(line.line);
            return mark === undefined ? [] : [{ ...mark, line: index + 1 }];
          }),
    [selected, attribution.fileId, attribution.marks],
  );
  const discardPathFor = (file: ParsedDiffFile | undefined): CodeRelativePath | undefined => {
    if (
      file === undefined ||
      file.nonUtf8Path === true ||
      (file.nonUtf8PreviousPath === true && file.copied !== true)
    ) {
      return undefined;
    }
    const entry = tracked.get(file.path);
    if (entry === undefined || (file.nonUtf8PreviousPath === true && entry.index === "R")) {
      return undefined;
    }
    return entry.path;
  };
  const trackedPath = discardPathFor(selected);
  const confirmingFile =
    confirmingDiscard === undefined
      ? undefined
      : files.find((file) => file.path === confirmingDiscard);
  const confirmingTrackedPath = discardPathFor(confirmingFile);
  const changedCount = files.length > 0 ? files.length : props.snapshot.changedPaths.length;
  // A diff holds only tracked files, so a new file Git does not track yet is
  // not in it. Git and Environment count it, so the line says it is left out
  // instead of disagreeing with them.
  const shownPaths = new Set(files.map((file) => file.path));
  const newNotShown =
    content.kind === "ready"
      ? props.snapshot.status.filter(
          (entry) =>
            (entry.index === "?" || entry.worktree === "?") && !shownPaths.has(String(entry.path)),
        ).length
      : 0;
  const totals =
    content.kind === "ready"
      ? files.reduce(
          (sum, file) => ({
            additions: sum.additions + file.additions,
            deletions: sum.deletions + file.deletions,
          }),
          { additions: 0, deletions: 0 },
        )
      : undefined;
  const hunkInputs =
    props.diff.state === "available" &&
    props.createOperationId !== undefined &&
    props.createGitOperationId !== undefined &&
    props.executionPolicy !== undefined
      ? {
          diff: props.diff,
          executionPolicy: props.executionPolicy,
          createOperationId: props.createOperationId,
          createGitOperationId: props.createGitOperationId,
        }
      : undefined;
  // Layout and whitespace are set once and stay, so they live in one menu
  // rather than as two buttons that sit on the bar all day. The menu's button
  // wears a dot while either is off its default, and Reset puts both back.
  const defaultLayout: CodeDiffLayout = props.defaultLayout ?? "unified";
  const whitespaceLabel =
    props.diff.state === "turn" ? "Ignore edge whitespace" : "Ignore whitespace";
  const viewActive = [
    layout === defaultLayout
      ? undefined
      : `Layout: ${layout === "unified" ? "Unified" : "Side by side"}`,
    props.ignoreWhitespace?.value === true ? `${whitespaceLabel} on` : undefined,
  ]
    .filter((part): part is string => part !== undefined)
    .join(", ");
  const viewChoices = [
    {
      id: "layout-unified",
      label: "Unified",
      choice: "radio" as const,
      checked: layout === "unified",
    },
    {
      id: "layout-side-by-side",
      label: "Side by side",
      choice: "radio" as const,
      checked: layout === "side-by-side",
    },
    ...(props.ignoreWhitespace === undefined
      ? []
      : [
          {
            id: "whitespace",
            label: whitespaceLabel,
            choice: "check" as const,
            checked: props.ignoreWhitespace.value,
          },
        ]),
    ...(viewActive === "" ? [] : [{ id: "reset", label: "Reset" }]),
  ];
  // Choosing hunks is occasional, so it is a worded row of the one menu, not a
  // third bare icon on the bar beside the menu and Refresh.
  const moreItems =
    hunkInputs === undefined
      ? viewChoices
      : [
          ...viewChoices,
          {
            id: "hunks",
            label: "Select Git hunks",
            choice: "check" as const,
            checked: hunksOpen,
          },
        ];
  const chooseLayout = (next: CodeDiffLayout) => {
    choseLayout.current = true;
    setLayout(next);
    writeCodeDiffLayout(threadId, next);
  };
  const chooseView = (id: string) => {
    if (id === "layout-unified") chooseLayout("unified");
    else if (id === "layout-side-by-side") chooseLayout("side-by-side");
    else if (id === "whitespace") props.ignoreWhitespace?.onChange(!props.ignoreWhitespace.value);
    else if (id === "reset") {
      // Back to following Settings: the stored choice is forgotten, not
      // replaced by today's default.
      choseLayout.current = false;
      clearCodeDiffLayout(threadId);
      setLayout(defaultLayout);
      if (props.ignoreWhitespace?.value === true) props.ignoreWhitespace.onChange(false);
    } else if (id === "hunks") setHunksOpen((open) => !open);
  };
  // In a pane the diff's controls are the bar's actions, after the view switch:
  // one toolbar. A row of their own under the bar held four icons at its right
  // end and nothing else.
  const barItems: ReadonlyArray<DockBarItem> =
    toolbarSlot !== undefined || !diffShown
      ? []
      : [
          {
            kind: "menu" as const,
            id: "diff-more",
            label: "More review actions",
            icon: Ellipsis,
            items: moreItems,
            ...(viewActive === "" ? {} : { active: viewActive }),
            onSelect: chooseView,
          },
          ...(props.onRefresh === undefined
            ? []
            : [
                {
                  kind: "button" as const,
                  id: "diff-refresh",
                  label: "Refresh review",
                  icon: RefreshCw,
                  onSelect: props.onRefresh,
                },
              ]),
        ];
  const barHosted = useDockBarControls(barItems) !== undefined;
  const controls = (
    <div className="code-diff-pane__controls">
      {props.onRefresh === undefined ? null : (
        <OctantIconButton label="Refresh review" onClick={props.onRefresh}>
          <RefreshCw aria-hidden="true" size={16} />
        </OctantIconButton>
      )}
      <OctantMenuRoot>
        <OctantMenuTrigger
          aria-label="More review actions"
          {...(viewActive === "" ? {} : { "aria-description": viewActive, "data-active": "true" })}
          className="octant-menu__trigger window-no-drag"
        >
          <Ellipsis aria-hidden="true" size={16} />
        </OctantMenuTrigger>
        <OctantMenuPortal>
          <OctantMenuPositioner>
            <OctantMenuPopup aria-label="More review actions">
              <MenuEntries
                item={{
                  kind: "menu",
                  id: "diff-more",
                  label: "More review actions",
                  icon: Ellipsis,
                  items: moreItems,
                  onSelect: chooseView,
                }}
              />
            </OctantMenuPopup>
          </OctantMenuPositioner>
        </OctantMenuPortal>
      </OctantMenuRoot>
    </div>
  );

  return (
    <section aria-label="Review" className="code-diff-pane">
      <h1 className="sr-only">{display.text(props.snapshot.title)}</h1>
      {/* With no pane bar to host them, the controls end the status line:
          a row of their own held a lone "⋯" over an empty bar. */}
      {toolbarSlot === undefined || toolbarSlot === null
        ? null
        : createPortal(controls, toolbarSlot)}
      <div className="code-diff-pane__status">
        <div className="code-diff-pane__summary">
          <span
            className="code-diff-pane__totals"
            {...(newNotShown === 0
              ? {}
              : {
                  title: `${newNotShown.toLocaleString("en")} new ${newNotShown === 1 ? "file" : "files"} Git counts ${newNotShown === 1 ? "is" : "are"} not in the diff`,
                })}
          >
            <strong>
              {changedCount.toLocaleString("en")} {changedCount === 1 ? "file" : "files"}
              <span className="code-diff-pane__changed"> changed</span>
            </strong>
            {totals === undefined ? null : (
              <>
                {" · "}
                {/* A zero is not a change: it keeps the line's muted ink. */}
                <span
                  className={totals.additions === 0 ? undefined : "code-diff-pane__file-additions"}
                >
                  +{totals.additions.toLocaleString("en")}
                </span>{" "}
                <span
                  className={totals.deletions === 0 ? undefined : "code-diff-pane__file-deletions"}
                >
                  −{totals.deletions.toLocaleString("en")}
                </span>
              </>
            )}
            {newNotShown === 0
              ? null
              : ` · ${newNotShown.toLocaleString("en")} new ${newNotShown === 1 ? "file" : "files"} not shown`}
          </span>
          <span className="code-diff-pane__trail">{props.statusTrail}</span>
        </div>
        <span className="code-diff-pane__end">
          {props.info === undefined ? null : (
            <OctantIconButton label={props.info}>
              <Info aria-hidden="true" size={16} />
            </OctantIconButton>
          )}
          {toolbarSlot === undefined && !barHosted ? controls : null}
          {props.onCommit === undefined || files.length === 0 ? null : (
            <OctantButton onClick={props.onCommit} type="button" variant="secondary">
              Commit
            </OctantButton>
          )}
        </span>
      </div>

      {hunksOpen && hunkInputs !== undefined ? (
        <CodeSelectedHunks
          client={props.client}
          threadId={hunkInputs.diff.threadId}
          checkoutId={hunkInputs.diff.checkoutId}
          executionPolicy={hunkInputs.executionPolicy}
          createOperationId={hunkInputs.createOperationId}
          createGitOperationId={hunkInputs.createGitOperationId}
          startOpen
          {...(props.requestApproval === undefined
            ? {}
            : { requestApproval: props.requestApproval })}
        />
      ) : null}

      {props.staleNotice === undefined ? null : (
        <OctantAlert className="code-diff-pane__warning" layout="row" tone="warning">
          <strong>{props.staleNotice.message}</strong>
          <OctantButton
            size="sm"
            variant="secondary"
            onClick={props.staleNotice.onRefresh}
            type="button"
          >
            Refresh
          </OctantButton>
        </OctantAlert>
      )}

      {evidence.truncated === true ? (
        <OctantAlert className="code-diff-pane__warning" layout="row" tone="warning">
          <strong>This diff is truncated and is not complete.</strong>
          <p>{evidence.byteLength.toLocaleString("en")} bytes retained</p>
        </OctantAlert>
      ) : null}

      {content.kind === "loading" ? <OctantEmpty state="loading" title="Loading diff" /> : null}
      {content.kind === "unavailable" ? (
        <ChangesUnreadable message={content.message} onRetry={props.onRefresh} />
      ) : null}
      {content.kind === "ready" &&
      props.requestedCodeReviewFile !== undefined &&
      !files.some((file) => file.path === props.requestedCodeReviewFile?.path) ? (
        <OctantAlert layout="row" tone="warning">
          {props.requestedCodeReviewFile.receiptOperationId === undefined
            ? "The file you selected on your phone is missing from this comparison."
            : "The receipt’s file is not in this current comparison. Its original per-turn diff was not retained here; no line has been moved to match."}
        </OctantAlert>
      ) : null}
      {staleLine && (
        <OctantAlert layout="row" tone="warning">
          The checkout changed. The selected line is no longer available.
        </OctantAlert>
      )}
      {content.kind === "ready" && files.length === 0 ? (
        <p role="status">This checkout has no textual changes.</p>
      ) : null}

      {selectionMissing ? (
        <OctantAlert layout="row" tone="warning">
          The previously selected file is absent from this captured version. Existing notes keep
          their original anchors; choose another file.
        </OctantAlert>
      ) : null}
      {props.diff.state === "available" &&
      providerReadsAvailable &&
      providerRead !== undefined &&
      providerFile?.view === viewKey &&
      files.some((file) => file.path === providerFile.path) ? (
        <CodeProviderFileReview
          key={`${viewKey}:${providerFile.path}`}
          read={providerRead}
          {...(policy === undefined ||
          policy === "plan" ||
          props.client.decideProviderFileReview === undefined
            ? {}
            : { decide: props.client.decideProviderFileReview })}
          {...(props.onRefresh === undefined ? {} : { onRevert: props.onRefresh })}
          threadId={props.diff.threadId}
          checkoutId={props.diff.checkoutId}
          path={providerFile.path}
          onClose={() => {
            setProviderFile(undefined);
            checkpointOpener.current?.focus();
          }}
          {...(props.loadRuntime === undefined ? {} : { loadRuntime: props.loadRuntime })}
        />
      ) : null}
      <OctantDialogPresence>
        {confirmingFile !== undefined && confirmingTrackedPath !== undefined ? (
          <OctantConfirmDialog
            title="Discard changes?"
            confirmLabel="Discard changes"
            cancelLabel="Keep changes"
            destructive
            pending={discarding}
            onCancel={() => setConfirmingDiscard(undefined)}
            onConfirm={() => void discard(confirmingTrackedPath)}
          >
            Discard uncommitted changes to {display.text(confirmingFile.path)}? This cannot be
            undone.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
      {discardMessage === undefined ? null : (
        <p className="code-diff-pane__discard-message" role="status">
          {display.text(discardMessage)}
        </p>
      )}
      {selected === undefined ? (
        files.length === 0 ? null : (
          <nav aria-label="Choose a captured file">
            <ul>
              {files.map((file) => (
                <li key={file.path}>
                  <OctantButton type="button" variant="bare" onClick={() => choosePath(file.path)}>
                    {display.text(file.path)}
                  </OctantButton>
                </li>
              ))}
            </ul>
          </nav>
        )
      ) : !sideBySide ? (
        <div className="code-diff-pane__body">
          <ChangedFiles files={files} onChoose={(path) => setJump({ path })} />
          <div
            className="code-diff-pane__stack"
            ref={reviewStack}
            onScroll={(event) =>
              viewStore?.write(viewKey, {
                kind: "review",
                ...(selectedPath === undefined ? {} : { path: selectedPath }),
                scrollTop: event.currentTarget.scrollTop,
              })
            }
          >
            <UnifiedDiffList
              files={displayFiles}
              renderFileAttribution={fileAttribution}
              renderFileMenu={fileMenu}
              renderAttributionLegend={attribution.legend}
              {...(props.commentHost === undefined ||
              props.selectedReviewLine === undefined ||
              props.selectedReviewLine.reviewOperationId !== operationId
                ? {}
                : {
                    comment: {
                      path: props.selectedReviewLine.path,
                      side: props.selectedReviewLine.side,
                      line: props.selectedReviewLine.line,
                      host: props.commentHost,
                    },
                  })}
              {...(attribution.marks === undefined || attribution.fileId === undefined
                ? {}
                : { lineAttribution: { fileId: attribution.fileId, marks: attribution.marks } })}
              getScrollElement={() => reviewStack.current}
              {...(mayDiscard
                ? {
                    canDiscardFile: (file: ParsedDiffFile) => discardPathFor(file) !== undefined,
                    discarding,
                    onDiscardFile: (path: string) => setConfirmingDiscard(path),
                  }
                : {})}
              {...(props.diff.state === "available" && providerReadsAvailable
                ? { onReadProviderFile: readProviderFile }
                : {})}
              {...(jump !== undefined
                ? { requestedFile: jump }
                : props.requestedCodeReviewFile === undefined || staleLine
                  ? {}
                  : { requestedFile: props.requestedCodeReviewFile })}
              {...(props.onSelectReviewLine === undefined
                ? {}
                : {
                    onSelectLine: ({
                      text,
                      ...line
                    }: {
                      path: string;
                      side: "original" | "modified";
                      line: number;
                      text: string;
                    }) =>
                      props.onSelectReviewLine?.(
                        {
                          ...line,
                          reviewOperationId: operationId,
                          ...(props.snapshot.captureCursor === undefined
                            ? {}
                            : { captureCursor: props.snapshot.captureCursor }),
                        },
                        text,
                        true,
                      ),
                  })}
              {...(props.onOpenFile === undefined ? {} : { onOpenFile: props.onOpenFile })}
            />
          </div>
        </div>
      ) : (
        <div className="code-diff-pane__body">
          <ChangedFiles
            currentId={selected.id}
            files={files}
            onChoose={(path) => choosePath(path)}
          />

          <div className="code-diff-pane__detail">
            <div className="code-diff-pane__detail-header">
              <h2 title={selectedPathLabel} aria-label={selectedPathLabel}>
                <FileGlyph path={selectedPathLabel} />
                <DiffPath path={selectedPathLabel} />
              </h2>
              {fileAttribution(selected)}
              {props.diff.state === "available" &&
              providerReadsAvailable &&
              selected.nonUtf8Path !== true ? (
                <OctantButton
                  size="default"
                  variant="secondary"
                  type="button"
                  onClick={() => readProviderFile(selected.path)}
                >
                  Provider checkpoint
                </OctantButton>
              ) : null}
              {selected.previousPath === undefined ? null : (
                <p className="code-diff-pane__renamed-from">
                  Renamed from {display.text(selected.previousPath)}
                </p>
              )}
              {props.onOpenFile === undefined ||
              selected.change === "deleted" ||
              selected.nonUtf8Path === true ? null : (
                <OctantButton
                  size="default"
                  variant="secondary"
                  onClick={() => props.onOpenFile?.(selected.path)}
                  type="button"
                >
                  Open in editor
                </OctantButton>
              )}
              {mayDiscard && trackedPath !== undefined ? (
                <OctantButton
                  size="default"
                  variant="destructive"
                  disabled={discarding}
                  onClick={() => setConfirmingDiscard(selected.path)}
                  type="button"
                >
                  Discard changes
                </OctantButton>
              ) : null}
              {fileMenu(selected, "attribute-in-header")}
            </div>
            {attribution.legend(selected)}
            {selected.binary || sides === undefined ? (
              <p role="status">
                This file changed without a textual diff, so there is nothing to compare.
              </p>
            ) : (
              <MonacoDiffAdapter
                key={String(display.enabled)}
                ariaLabel={`Diff for ${selectedPathLabel}`}
                language={inferDiffLanguage(selected.path)}
                {...(props.loadRuntime === undefined ? {} : { loadRuntime: props.loadRuntime })}
                modelUriBase={modelUriBase(
                  props.diff.checkoutId,
                  props.diff.state === "turn" ? String(operationId) : evidence.contentId,
                  display.enabled
                    ? String(files.indexOf(selected))
                    : props.diff.state === "turn"
                      ? selected.path
                      : selected.id,
                )}
                modified={sides.modified}
                original={sides.original}
                renderSideBySide={sideBySide}
                {...(selectedLineNumbers === undefined ? {} : { lineNumbers: selectedLineNumbers })}
                {...(selectedAttribution === undefined
                  ? {}
                  : { lineAttribution: selectedAttribution })}
                {...(props.diff.state === "turn"
                  ? { ignoreTrimWhitespace: props.ignoreWhitespace?.value === true }
                  : {})}
                {...(props.onSelectReviewLine === undefined
                  ? {}
                  : {
                      onSelectLine: (line: { side: "original" | "modified"; line: number }) => {
                        const source = diffModelRowSources(selected, line.side)[line.line - 1];
                        if (source !== undefined)
                          props.onSelectReviewLine?.(
                            {
                              reviewOperationId: operationId,
                              ...(props.snapshot.captureCursor === undefined
                                ? {}
                                : { captureCursor: props.snapshot.captureCursor }),
                              path: selected.path,
                              side: line.side,
                              line: source.line,
                            },
                            selected[line.side].split("\n")[line.line - 1] ?? "",
                          );
                      },
                    })}
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * One file's rarer actions. Continue on phone always waits here; Attribute
 * lines joins it when the header is too narrow to show its word button.
 */
function FileActionsMenu(props: {
  readonly path: string;
  readonly attributing: boolean;
  readonly phoneLabel: string | undefined;
  readonly onAttribute?: () => void;
  readonly onPhone?: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [attributeHere, setAttributeHere] = useState(false);
  const label = `More actions for ${props.path}`;
  const onAttribute = props.onAttribute;
  const onPhone = props.onPhone;
  const items = [
    ...(onPhone === undefined
      ? []
      : [{ id: "phone", label: props.phoneLabel ?? "Continue on phone" }]),
    ...(onAttribute === undefined || !attributeHere
      ? []
      : [
          {
            id: "attribute",
            label: "Attribute lines",
            choice: "check" as const,
            checked: props.attributing,
          },
        ]),
  ];
  return (
    <OctantMenuRoot
      onOpenChange={(open) => {
        if (!open) return;
        const inline = trigger.current
          ?.closest(".unified-diff__file-header, .code-diff-pane__detail-header")
          ?.querySelector("[data-file-attribution]");
        setAttributeHere(inline == null || getComputedStyle(inline).display === "none");
      }}
    >
      <OctantMenuTrigger
        aria-label={label}
        {...(onPhone === undefined ? { className: "unified-diff__narrow-only" } : {})}
        ref={trigger}
        render={<OctantButton size="icon" variant="ghost" />}
        title={label}
      >
        <Ellipsis aria-hidden="true" size={16} />
      </OctantMenuTrigger>
      <OctantMenuPortal>
        <OctantMenuPositioner align="end">
          <OctantMenuPopup aria-label={label}>
            <MenuEntries
              item={{
                kind: "menu",
                id: "file-more",
                label,
                icon: Ellipsis,
                items,
                onSelect: (id) => {
                  if (id === "phone") onPhone?.();
                  else if (id === "attribute") onAttribute?.();
                },
              }}
            />
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}

/** The changed files, each a row that takes the diff to that file. */
function ChangedFiles(props: {
  readonly files: ReadonlyArray<ParsedDiffFile>;
  readonly currentId?: string;
  readonly onChoose: (path: string) => void;
}) {
  const display = useDiffDisplay();
  return (
    <nav aria-label="Changed files" className="code-diff-pane__files">
      <ul>
        {props.files.map((file) => {
          const path = display.text(file.path);
          return (
            <li key={file.id}>
              <OctantTooltip
                label={<bdi className="code-diff-pane__full-path">{path}</bdi>}
                side="top"
              >
                <OctantButton
                  aria-current={file.id === props.currentId}
                  className="code-diff-pane__file"
                  onClick={() => props.onChoose(file.path)}
                  type="button"
                  variant="bare"
                >
                  <FileGlyph path={path} />
                  <span className="sr-only">{CHANGE_LABELS[file.change]}: </span>
                  <DiffPath path={path} />
                  {file.binary ? null : (
                    <FileChangeCounts additions={file.additions} deletions={file.deletions} />
                  )}
                  <FileChangeMark change={file.change} />
                </OctantButton>
              </OctantTooltip>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function snapshot(
  diff: Extract<CodeDiffProjection, { readonly state: "available" | "run" | "turn" }>,
): DiffSnapshot {
  if (diff.state === "turn")
    return {
      operationId: diff.operationId,
      changedPaths: diff.capture.changedFiles.files.map((file) => file.path),
      evidence: diff.capture.diff,
      status: [],
      title: `${diff.capture.final ? "Final" : "Turn"} capture ${diff.capture.version}`,
      captureCursor: diff.capture.cursor,
    };
  if (diff.state === "run") {
    return {
      operationId: diff.run.operationId,
      changedPaths: diff.run.outcome.changedPaths,
      evidence: diff.run.outcome.diff,
      status: [],
      title: `Changes vs ${diff.run.outcome.baseRef}`,
    };
  }
  return {
    operationId: diff.observation.operationId,
    changedPaths: diff.observation.changedPaths,
    evidence: diff.observation.diff,
    status: diff.observation.status,
    stateToken: diff.observation.stateToken,
    title: "Local changes",
  };
}

function modelUriBase(checkoutId: CodeCheckoutId, contentId: string, fileId: string): string {
  return `octant-code://${checkoutId}/diff/${contentId}/${encodeURIComponent(fileId)}`;
}

/** Only a view transform. Canonical sides, source numbers and evidence identity stay untouched. */
function hideEdgeWhitespaceChanges(
  files: ReadonlyArray<ParsedDiffFile>,
): ReadonlyArray<ParsedDiffFile> {
  return files.map((file) => ({
    ...file,
    hunks: file.hunks.map((hunk) => {
      const lines: Array<ParsedDiffFile["hunks"][number]["lines"][number]> = [];
      let at = 0;
      while (at < hunk.lines.length) {
        const first = hunk.lines[at];
        if (first === undefined) break;
        if (first.kind === "context") {
          lines.push(first);
          at++;
          continue;
        }
        const start = at;
        while (at < hunk.lines.length && hunk.lines[at]?.kind !== "context") at++;
        const run = hunk.lines.slice(start, at);
        const removed = run.filter((line) => line.kind === "removed");
        const added = run.filter((line) => line.kind === "added");
        if (
          removed.length > 0 &&
          removed.length === added.length &&
          removed.every((line, index) => line.text.trim() === added[index]?.text.trim())
        ) {
          removed.forEach((line, index) => {
            const next = added[index];
            lines.push({
              kind: "context",
              text: next?.text ?? line.text,
              ...(line.oldNumber === undefined ? {} : { oldNumber: line.oldNumber }),
              ...(next?.newNumber === undefined ? {} : { newNumber: next.newNumber }),
            });
          });
        } else lines.push(...run);
      }
      return { ...hunk, lines };
    }),
  }));
}
