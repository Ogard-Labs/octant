import { useFileDisplay } from "../privacy/displayMask";
import {
  CodeLineAttributionPopover,
  type EditorLineAttributionRequest,
} from "./CodeLineAttributionPopover";
import { LINE_ATTRIBUTION_ACTION, LINE_ATTRIBUTION_COMMAND } from "./lineAttributionAction";
import { MAX_CODE_LINE_ATTRIBUTION_LINES } from "@octant/contracts/code-operations";
import "../styles/code-editor-readonly.css";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { pathBasename } from "../lib/fileName";
import { modelUri, registerFilesCloseEntry, type FilesCloseEntry } from "./filesCloseGuard";
import { CodeSelectionReview, selectionPrompt } from "./CodeSelectionReview";
import type { MonacoTextSelection } from "./MonacoEditorAdapter";
import { MonacoDiffAdapter } from "./MonacoDiffAdapter";
import { WorkspaceViewStateContext } from "../shell/workspaceViewState";
import type {
  CheckoutThreadClient,
  CodeFileSaveResult,
} from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type {
  CodeCheckoutId,
  CodeFileId,
  CodeFileMetadata,
  CodeRelativePath,
  ThreadWithCheckout,
} from "@octant/contracts/checkout-threads";
import type {
  CodeEvidenceReference,
  PreviewableImageMediaType,
} from "@octant/contracts/code-operations";
import {
  RenderedFileModeToggle,
  RenderedImagePreview,
  RenderedTextFilePreview,
  type FileViewMode,
} from "../preview/RenderedFilePreview";
import { previewableTextFileKind } from "../preview/renderedFileKind";
import type { ProjectId } from "@octant/contracts/projects";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { useDockBarControls, type DockBarItem } from "../shell/dockBarControls";
import { Ellipsis, ExternalLink, Save } from "../ui/icons";
import {
  MonacoEditorAdapter,
  type MonacoEditorControls,
  type MonacoAdapterRuntime,
  type MonacoEditorRange,
  type MonacoEditorPosition,
  type MonacoEditorView,
  type MonacoHoveredLine,
  type MonacoLanguageBridge,
} from "./MonacoEditorAdapter";
import { OctantAlert } from "../ui/base/OctantAlert";
import {
  codeEditorRevealKey,
  requestCodeEditorReveal,
  takeCodeEditorReveals,
} from "./codeEditorReveal";
import {
  approvalOutcomeNotice,
  LANGUAGE_APPROVAL_TEXT,
  languageStatusText,
  outsideCheckoutNotice,
  toDefinitionLinks,
  toEditorMarkers,
  toLanguagePosition,
  toEditorRange,
} from "./codeLanguageEditor";
import { CodeReferences } from "./CodeReferences";
import { CodeEditPreviews } from "./CodeEditPreviews";
import type { CodeLanguageDefinitionTarget } from "@octant/contracts/code-language";
import type { CodeLanguageReferencesOutcome } from "./useCodeLanguageServices";
import { useCodeLanguageServices } from "./useCodeLanguageServices";
import {
  MAX_CODE_DEBUG_BREAKPOINT_FILES,
  MAX_CODE_DEBUG_BREAKPOINTS_PER_FILE,
} from "@octant/contracts/code-debug";
import {
  checkoutDebugThreadKey,
  activeBreakpoints,
  useCheckoutDebugThreadState,
  type BreakpointToggle,
} from "../debug/codeDebugWindowState";
import { useCodeDebugWindowStore } from "../debug/CodeDebugWindowProvider";

interface CodeEditorFileFields {
  readonly checkoutId: CodeCheckoutId;
  readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
  readonly fileId: CodeFileId;
  readonly language: string;
  readonly path: CodeRelativePath;
  readonly threadId: ThreadId;
}

export type CodeEditorFileProjection = CodeEditorFileFields &
  (
    | {
        readonly state: "available";
        readonly content: CodeEvidenceReference;
        readonly metadata: CodeFileMetadata;
      }
    | {
        readonly state: "image";
        readonly content: CodeEvidenceReference;
        readonly mediaType: PreviewableImageMediaType;
        readonly metadata: CodeFileMetadata;
      }
    | {
        readonly state: "read-only";
        readonly metadata: CodeFileMetadata;
        readonly reason: "binary" | "oversized";
      }
    | { readonly state: "unavailable"; readonly reason: string }
  );

export interface MonacoEditorPaneProps {
  readonly checkoutLabel?: string;
  readonly agentResponse?: string;
  readonly onAddSelectionToThread?: (prompt: string) => void;
  readonly debugProjectId?: ProjectId;
  /**
   * The language methods are optional: without them the editor keeps
   * Monaco's own single-file services and shows no language state.
   */
  readonly client: Pick<
    CheckoutThreadClient,
    "content" | "save" | "syncLanguageDocument" | "readLanguage" | "approveLanguageServer"
  > &
    Partial<Pick<CheckoutThreadClient, "openFile" | "readLineAttribution">>;
  readonly draftStore?: CodeEditorDraftStore;
  readonly file: CodeEditorFileProjection;
  readonly loadRuntime?: () => Promise<MonacoAdapterRuntime>;
  /** A refused or failed re-open, while the mounted buffer stays. */
  readonly openError?: string;
  /**
   * Shows the file without edits or Save: a paired device reads the thread's
   * files, and the host keeps their edits to this computer.
   */
  readonly readOnly?: boolean;
  /** A line to show once the file is open, as a reply cited it; a new object asks again. */
  readonly revealAt?: { readonly line: number; readonly column?: number };
  /**
   * Initial mode for previewable text files (Markdown, HTML, SVG). Tree opens
   * default to `"source"` for editing; cited read-only document opens pass
   * `"preview"` when no specific line was cited.
   */
  readonly defaultView?: FileViewMode;
  readonly onRequestRefresh?: () => void;
  readonly onOpenExternalEditor?: () => Promise<void>;
  /**
   * Opens a binary or oversized file in the desktop's default application.
   * Provided only on a local desktop window; absent on paired browsers and
   * remote sessions, which keep the read-only notice with no open action.
   */
  readonly onOpenInDefaultApp?: () => Promise<void>;
  /**
   * Opens another file of this thread's checkout as a Code file tab: the
   * ordinary file-open path a definition elsewhere goes through.
   */
  readonly onOpenFile?: (relativePath: string) => void;
  /** Reports whether the buffer holds unsaved edits, so a viewer can keep its tab. */
  readonly onDirtyChange?: (dirty: boolean) => void;
  /**
   * The Files tool's close-guard scope (`filesCloseScope` of its thread and
   * host): set only for a buffer the Files viewer shows, so closing its tab,
   * the tool, or the thread's pane asks about this buffer's draft through the
   * shared registry. Other editors do not register.
   */
  readonly filesCloseScope?: string;
  /** Offers "Open in main area" in the file menu: the file as a workspace tab. */
  readonly onOpenInMainArea?: () => void;
  /**
   * True when a file tab strip right above this pane already names the file,
   * so a top-level file does not repeat its bare filename in a stacked
   * sub-header bar directly underneath the tab strip.
   */
  readonly tabShowsFileName?: boolean;
  /** Language-service timing, for tests. */
  readonly languageTiming?: { readonly debounceMs?: number; readonly pollMs?: number };
}

export interface CodeEditorDraftStore {
  readonly error?: () => string | undefined;
  readonly subscribeError?: (listener: (error: string | undefined) => void) => () => void;
  readonly clear: (key: string) => void;
  readonly read: (key: string) => string | undefined;
  readonly write: (key: string, value: string) => void;
}

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly text: string }
  | { readonly kind: "unavailable"; readonly message: string };

/**
 * Views of one document share Monaco text but keep their own dirty
 * references, so an authoritative save or discard in one view would leave a
 * peer still answering dirty for a buffer it no longer holds. A notice makes
 * the saved text and revision every registered peer's new baseline; a peer
 * whose buffer moved meanwhile stays dirty against it, never cleared by a
 * save it did not make.
 */
type EditorBaselineNotice =
  | { readonly kind: "saved"; readonly text: string; readonly metadata: CodeFileMetadata }
  | { readonly kind: "discarded" };

const baselineListeners = new Map<string, Set<(notice: EditorBaselineNotice) => void>>();

function publishEditorBaselineNotice(
  key: string,
  notice: EditorBaselineNotice,
  except?: (notice: EditorBaselineNotice) => void,
): void {
  for (const listener of [...(baselineListeners.get(key) ?? [])])
    if (listener !== except) listener(notice);
}

function subscribeEditorBaselineNotice(
  key: string,
  listener: (notice: EditorBaselineNotice) => void,
): () => void {
  const listeners = baselineListeners.get(key) ?? new Set();
  listeners.add(listener);
  baselineListeners.set(key, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) baselineListeners.delete(key);
  };
}

export function MonacoEditorPane(props: MonacoEditorPaneProps) {
  if (props.file.state === "image") {
    return (
      <ImageFilePane
        checkoutLabel={props.checkoutLabel}
        client={props.client}
        file={props.file}
        key={`${props.file.threadId}:${props.file.checkoutId}:${props.file.fileId}`}
        {...(props.onOpenInDefaultApp === undefined
          ? {}
          : { onOpenInDefaultApp: props.onOpenInDefaultApp })}
      />
    );
  }
  if (props.file.state === "read-only")
    return (
      <ReadOnlyFile
        file={props.file}
        {...(props.onOpenInDefaultApp === undefined
          ? {}
          : { onOpenInDefaultApp: props.onOpenInDefaultApp })}
      />
    );
  if (props.file.state === "unavailable") return <UnavailableFile file={props.file} />;
  return (
    <AvailableEditor
      key={`${props.file.threadId}:${props.file.checkoutId}:${props.file.fileId}`}
      {...props}
      file={props.file}
    />
  );
}

function AvailableEditor(
  props: MonacoEditorPaneProps & {
    readonly file: Extract<CodeEditorFileProjection, { readonly state: "available" }>;
  },
) {
  const display = useFileDisplay();
  const shownPath = display.text(props.file.path);
  const viewStore = useContext(WorkspaceViewStateContext);

  const [loadState, setLoadState] = useState<LoadState>({ kind: "loading" });
  const previewKind = previewableTextFileKind(props.file.path);
  const [viewMode, setViewMode] = useState<FileViewMode>(() =>
    previewKind !== undefined && props.defaultView === "preview" && props.revealAt === undefined
      ? "preview"
      : "source",
  );
  useEffect(() => {
    if (props.revealAt !== undefined) setViewMode("source");
  }, [props.revealAt]);
  const [draft, setDraft] = useState("");
  const [agentSelection, setAgentSelection] = useState<{
    readonly selection: MonacoTextSelection;
    readonly baseline: string;
  }>();
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const editorSave = useRef<(() => Promise<void>) | undefined>(undefined);
  const [message, setMessage] = useState<string>();
  useEffect(() => {
    let shownError: string | undefined;
    return props.draftStore?.subscribeError?.((next) => {
      if (next !== undefined) {
        shownError = next;
        setMessage(next);
      } else if (shownError !== undefined) {
        const clearing = shownError;
        shownError = undefined;
        setMessage((current) => (current === clearing ? undefined : current));
      }
    });
  }, [props.draftStore]);
  const [comparison, setComparison] = useState<{
    readonly text: string;
    readonly metadata: CodeFileMetadata;
  }>();
  const [conflict, setConflict] = useState<"external" | "save">();
  const [reloadGeneration, setReloadGeneration] = useState(0);
  const dirtyRef = useRef(false);
  const draftRef = useRef("");
  const metadataRef = useRef(props.file.metadata);
  const viewKey = `editor:${JSON.stringify([props.file.threadId, props.file.checkoutId, props.file.fileId, metadataRef.current.identity, metadataRef.current.digest])}`;
  const savedView = viewStore?.read(viewKey);
  const debugLoadedFile = useRef<
    { readonly key: string; readonly metadata: CodeFileMetadata } | undefined
  >(undefined);
  const debugFileKey = JSON.stringify([
    props.file.threadId,
    props.file.checkoutId,
    props.file.fileId,
    props.file.path,
    props.file.content.contentId,
  ]);
  const currentDebugFileKey = useRef(debugFileKey);
  currentDebugFileKey.current = debugFileKey;
  const requestGeneration = useRef(0);
  const mounted = useRef(true);
  // Manual edits are the user's own action; only Plan mode, and a surface
  // whose host keeps edits to its own windows, is read-only.
  const writable = props.file.executionPolicy !== "plan" && props.readOnly !== true;
  const draftKey = modelUri(props.file.checkoutId, props.file.fileId);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestGeneration.current += 1;
    };
  }, []);

  useEffect(() => {
    // A watched change re-opens the file underneath a pane that stays mounted.
    // While the user holds unsaved work, the pane keeps both the draft and the
    // identity and digest that draft was based on: adopting the external
    // revision here would let Save carry the new digest and overwrite the
    // external edit without the host ever seeing a conflict.
    if (dirtyRef.current && !sameRevision(metadataRef.current, props.file.metadata)) {
      setConflict("external");
      void props.client
        .content(props.file.content.contentId)
        .then((bytes) => {
          if (mounted.current && currentDebugFileKey.current === debugFileKey)
            setComparison({
              text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
              metadata: props.file.metadata,
            });
        })
        .catch(() =>
          setMessage("The current disk version could not be loaded. Refresh before comparing."),
        );
      setMessage(undefined);
      return;
    }
    metadataRef.current = props.file.metadata;
    debugLoadedFile.current = undefined;
    const request = ++requestGeneration.current;
    setLoadState({ kind: "loading" });
    setConflict(undefined);
    setMessage(undefined);
    void props.client
      .content(props.file.content.contentId)
      .then((bytes) => {
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          throw new Error("The file is not valid UTF-8 and cannot be edited.");
        }
        if (!mounted.current || request !== requestGeneration.current) return;
        debugLoadedFile.current = { key: debugFileKey, metadata: props.file.metadata };
        const restoredDraft = props.draftStore?.read(draftKey);
        const baseline = props.draftStore?.read(`${draftKey}:base`);
        if (
          restoredDraft !== undefined &&
          baseline !== undefined &&
          baseline !== editorFileRevision(props.file.metadata)
        ) {
          setConflict("external");
          setComparison({ text, metadata: props.file.metadata });
        }
        const nextDraft = restoredDraft ?? text;
        const nextDirty = nextDraft !== text;
        setLoadState({ kind: "ready", text });
        setDraft(nextDraft);
        draftRef.current = nextDraft;
        setDirty(nextDirty);
        dirtyRef.current = nextDirty;
      })
      .catch((error: unknown) => {
        if (!mounted.current || request !== requestGeneration.current) return;
        setLoadState({
          kind: "unavailable",
          message: safeMessage(error, "File content is unavailable."),
        });
      });
  }, [
    props.client,
    props.draftStore,
    props.file.content.contentId,
    props.file.metadata,
    reloadGeneration,
    draftKey,
    debugFileKey,
  ]);

  const save = useCallback(async () => {
    if (
      !writable ||
      draftRef.current === (loadState.kind === "ready" ? loadState.text : undefined) ||
      savingRef.current ||
      conflict !== undefined ||
      loadState.kind !== "ready"
    )
      return;
    const savedDraft = draftRef.current;
    savingRef.current = true;
    setSaving(true);
    setConflict(undefined);
    setMessage(undefined);
    try {
      const result = await props.client.save({
        threadId: props.file.threadId,
        checkoutId: props.file.checkoutId,
        path: props.file.path,
        expectedIdentity: metadataRef.current.identity,
        expectedDigest: metadataRef.current.digest,
        text: savedDraft,
      });
      if (!mounted.current) return;
      applySaveResult(result);
    } catch (error) {
      if (mounted.current) setMessage(saveFailureMessage(error));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }

    function applySaveResult(result: CodeFileSaveResult) {
      switch (result.status) {
        case "completed":
          metadataRef.current = result.metadata;
          if (currentDebugFileKey.current === debugFileKey)
            debugLoadedFile.current = { key: debugFileKey, metadata: result.metadata };
          setLoadState({ kind: "ready", text: savedDraft });
          const nextDirty = draftRef.current !== savedDraft;
          setDirty(nextDirty);
          dirtyRef.current = nextDirty;
          if (nextDirty) {
            props.draftStore?.write(draftKey, draftRef.current);
            props.draftStore?.write(`${draftKey}:base`, editorFileRevision(result.metadata));
          } else {
            props.draftStore?.clear(draftKey);
            props.draftStore?.clear(`${draftKey}:base`);
          }
          // Every view of this document shares this new baseline: peers holding
          // the saved text go clean, peers edited meanwhile stay dirty.
          publishEditorBaselineNotice(draftKey, {
            kind: "saved",
            text: savedDraft,
            metadata: result.metadata,
          });
          setMessage(
            props.draftStore?.error?.() ??
              (nextDirty ? "Saved earlier changes. New edits remain unsaved." : "Saved"),
          );
          return;
        case "conflict":
          setConflict("save");
          return;
        case "interrupted":
          setMessage("Save was interrupted. Rescan the file before retrying.");
          return;
        case "failed":
          setMessage("The file could not be saved. The draft remains in this editor.");
      }
    }
  }, [
    conflict,
    dirty,
    debugFileKey,
    draftKey,
    loadState,
    props.client,
    props.draftStore,
    props.file,
    saving,
    writable,
  ]);

  const discardDraftAndReload = useCallback(() => {
    dirtyRef.current = false;
    setDirty(false);
    setConflict(undefined);
    setMessage(undefined);
    props.draftStore?.clear(draftKey);
    props.draftStore?.clear(`${draftKey}:base`);
    setComparison(undefined);
    setReloadGeneration((value) => value + 1);
    props.onRequestRefresh?.();
  }, [draftKey, props.draftStore, props.onRequestRefresh]);

  // This view's own listener, so a discard it already applied locally is not
  // re-applied through its own subscription.
  const baselineListenerRef = useRef<((notice: EditorBaselineNotice) => void) | undefined>(
    undefined,
  );
  useEffect(() => {
    const listener = (notice: EditorBaselineNotice) => {
      if (!mounted.current) return;
      if (notice.kind === "discarded") {
        discardDraftAndReload();
        return;
      }
      // A buffer already in conflict keeps it: a peer's save does not resolve
      // the version this view is being asked to reconcile.
      if (conflict !== undefined) return;
      // The saved revision is the document's baseline even where an older
      // load is still pending: superseding the generation drops its late
      // resolve or reject, so stale bytes never land under the new metadata.
      requestGeneration.current += 1;
      metadataRef.current = notice.metadata;
      if (currentDebugFileKey.current === debugFileKey)
        debugLoadedFile.current = { key: debugFileKey, metadata: notice.metadata };
      setLoadState({ kind: "ready", text: notice.text });
      // Unsaved work — held in this buffer or retained for the document —
      // still stands against the saved revision; a buffer holding only the
      // old baseline adopts the saved text as its draft.
      const retained = props.draftStore?.read(draftKey);
      const nextDraft = dirtyRef.current ? draftRef.current : (retained ?? notice.text);
      setDraft(nextDraft);
      draftRef.current = nextDraft;
      const nextDirty = nextDraft !== notice.text;
      setDirty(nextDirty);
      dirtyRef.current = nextDirty;
      if (nextDirty) {
        props.draftStore?.write(draftKey, nextDraft);
        props.draftStore?.write(`${draftKey}:base`, editorFileRevision(notice.metadata));
      } else {
        props.draftStore?.clear(draftKey);
        props.draftStore?.clear(`${draftKey}:base`);
      }
    };
    baselineListenerRef.current = listener;
    return subscribeEditorBaselineNotice(draftKey, listener);
  }, [draftKey, discardDraftAndReload, debugFileKey, conflict, props.draftStore]);

  const saveAndReport = useRef<() => Promise<boolean>>(async () => true);
  saveAndReport.current = async () => {
    await (editorSave.current?.() ?? save());
    return !dirtyRef.current;
  };
  // The Files tool registers this buffer for close decisions. While mounted,
  // Save and Discard are the editor's own paths; after unmount the retained
  // record still answers for the draft the store kept, saving through the
  // same client call and the revision the draft was based on, and clearing
  // the recovery keys only when they still hold what was sent.
  const filesCloseScope = props.filesCloseScope;
  const draftStore = props.draftStore;
  useEffect(() => {
    if (filesCloseScope === undefined) return;
    const client = props.client;
    const file = props.file;
    const entry: FilesCloseEntry = {
      scope: filesCloseScope,
      key: draftKey,
      name: pathBasename(file.path),
      // A draft still in the store counts as dirty even while this editor is
      // mounted: it may be a retained draft whose restoration has not reached
      // the editor yet, and reporting clean would hide it from a close.
      isDirty: () =>
        (mounted.current && dirtyRef.current) || draftStore?.read(draftKey) !== undefined,
      save: async () => {
        if (mounted.current && dirtyRef.current) {
          if (!(await saveAndReport.current())) return false;
        }
        const text = draftStore?.read(draftKey);
        if (text === undefined) return true;
        // A draft the mounted editor has not restored yet — or one whose
        // editor left — still lives in the store and saves through the same
        // client call and the revision the draft was based on.
        if (draftStore === undefined || !writable) return false;
        const base = draftStore.read(`${draftKey}:base`);
        const metadata = metadataRef.current;
        // The draft's recorded base must still be the revision this editor
        // held: saving an old draft against a newer disk identity would let it
        // overwrite the newer version without a conflict ever being seen.
        if (base === undefined || base !== editorFileRevision(metadata)) return false;
        let result: CodeFileSaveResult;
        try {
          result = await client.save({
            threadId: file.threadId,
            checkoutId: file.checkoutId,
            path: file.path,
            expectedIdentity: metadata.identity,
            expectedDigest: metadata.digest,
            text,
          });
        } catch {
          return false;
        }
        if (result.status !== "completed") return false;
        // The draft that was sent must still be the draft that stands. A
        // newer one written under the save is not covered by this consent:
        // the close refuses so it can be asked about on its own.
        if (draftStore.read(draftKey) !== text || draftStore.read(`${draftKey}:base`) !== base)
          return false;
        draftStore.clear(draftKey);
        draftStore.clear(`${draftKey}:base`);
        publishEditorBaselineNotice(draftKey, {
          kind: "saved",
          text,
          metadata: result.metadata,
        });
        return true;
      },
      discard: () => {
        if (mounted.current) discardDraftAndReload();
        else {
          draftStore?.clear(draftKey);
          draftStore?.clear(`${draftKey}:base`);
        }
        // The shared document was discarded once here: every other view of it
        // drops its own copy of the draft rather than asking again.
        publishEditorBaselineNotice(draftKey, { kind: "discarded" }, baselineListenerRef.current);
      },
    };
    return registerFilesCloseEntry(entry);
  }, [
    filesCloseScope,
    discardDraftAndReload,
    draftKey,
    draftStore,
    props.client,
    props.file,
    writable,
  ]);

  const { checkoutId, path, threadId } = props.file;
  const onOpenFile = props.onOpenFile;
  const language = useCodeLanguageServices({
    client: props.client,
    enabled: loadState.kind === "ready",
    threadId,
    checkoutId,
    path,
    text: draft,
    ...(props.languageTiming === undefined ? {} : { timing: props.languageTiming }),
  });
  const [languageNotice, setLanguageNotice] = useState<string>();
  const [reveal, setReveal] = useState<{ readonly range: MonacoEditorRange }>();
  const revealAt = props.revealAt;
  const textReady = loadState.kind === "ready";
  useEffect(() => {
    if (revealAt === undefined || !textReady) return;
    const column = revealAt.column ?? 1;
    setReveal({
      range: {
        startLineNumber: revealAt.line,
        startColumn: column,
        endLineNumber: revealAt.line,
        endColumn: column,
      },
    });
  }, [revealAt, textReady]);
  const cursor = useRef<MonacoEditorPosition>({ lineNumber: 1, column: 1 });
  const referenceSequence = useRef(0);
  const paneRef = useRef<HTMLElement>(null);
  const attributionHoverStore = useMemo(() => createAttributionHoverStore(), []);
  const [attributionTop, setAttributionTop] = useState(0);
  const [attribution, setAttribution] = useState<EditorLineAttributionRequest>();
  const fileDiagnostics = useMemo(
    () => language.diagnostics?.filter((item) => item.path === path),
    [language.diagnostics, path],
  );
  const readLineAttribution = path.startsWith("/") ? undefined : props.client.readLineAttribution;
  function askLineAttribution(startLine: number, endLine: number, top: number) {
    setAttributionTop(top);
    if (dirtyRef.current) {
      setAttribution({ kind: "unavailable", message: "Save the file to attribute these lines." });
    } else if (endLine - startLine >= MAX_CODE_LINE_ATTRIBUTION_LINES) {
      setAttribution({ kind: "unavailable", message: "Select 5,000 lines or fewer." });
    } else {
      setAttribution({
        kind: "read",
        query: {
          threadId,
          checkoutId,
          path,
          startLine,
          endLine,
          expectedDigest: metadataRef.current.digest,
        },
      });
    }
  }
  const editorControls = useRef<MonacoEditorControls | undefined>(undefined);
  const [editAction, setEditAction] = useState<"rename" | "quick-fixes">();
  const restoreReferenceFocus = useRef(false);
  const referenceKey = JSON.stringify([
    threadId,
    checkoutId,
    props.file.fileId,
    path,
    props.file.content.contentId,
  ]);
  const currentReferenceKey = useRef(referenceKey);
  currentReferenceKey.current = referenceKey;
  const [referenceView, setReferenceView] = useState<{
    readonly key: string;
    readonly text: string;
    readonly client: MonacoEditorPaneProps["client"];
    readonly position: MonacoEditorPosition;
    readonly busy: boolean;
    readonly result?: CodeLanguageReferencesOutcome;
  }>();
  const { references: readReferences, cancelReferences } = language;
  const findReferences = useCallback(
    async (position: MonacoEditorPosition) => {
      const sequence = ++referenceSequence.current;
      const currentText = draftRef.current;
      setReferenceView({
        key: referenceKey,
        text: currentText,
        client: props.client,
        position,
        busy: true,
      });
      const result = await readReferences(toLanguagePosition(position));
      if (
        !mounted.current ||
        sequence !== referenceSequence.current ||
        currentReferenceKey.current !== referenceKey ||
        draftRef.current !== currentText
      )
        return;
      setReferenceView(
        result === undefined
          ? undefined
          : {
              key: referenceKey,
              text: currentText,
              client: props.client,
              position,
              busy: false,
              result,
            },
      );
    },
    [props.client, readReferences, referenceKey],
  );
  const visibleReferences =
    referenceView?.key === referenceKey &&
    referenceView.text === draft &&
    referenceView.client === props.client
      ? referenceView
      : undefined;
  const closeReferences = useCallback(() => {
    referenceSequence.current += 1;
    cancelReferences();
    restoreReferenceFocus.current = true;
    setReferenceView(undefined);
  }, [cancelReferences]);
  useLayoutEffect(() => {
    if (visibleReferences === undefined && restoreReferenceFocus.current) {
      restoreReferenceFocus.current = false;
      paneRef.current?.querySelector<HTMLElement>('[aria-label^="Editor for"]')?.focus();
    }
  }, [visibleReferences]);
  const chooseReference = useCallback(
    (target: Extract<CodeLanguageDefinitionTarget, { readonly kind: "checkout-location" }>) => {
      const range = toEditorRange(target.range);
      if (target.path === path) setReveal({ range });
      else if (onOpenFile !== undefined) {
        requestCodeEditorReveal(
          codeEditorRevealKey(String(threadId), String(checkoutId), target.path),
          range,
        );
        onOpenFile(target.path);
      }
    },
    [checkoutId, onOpenFile, path, threadId],
  );
  const languageMarkers = useMemo(
    () =>
      language.diagnostics === undefined ? undefined : toEditorMarkers(language.diagnostics, path),
    [language.diagnostics, path],
  );
  const { definition, refresh: refreshLanguage, retry: retryLanguage } = language;
  const languageBridge = useMemo<MonacoLanguageBridge>(
    () => ({
      intelligence: (position, feature, formatting) =>
        language.intelligence(toLanguagePosition(position), feature, formatting),
      definitions: async (position) => {
        setLanguageNotice(undefined);
        const outcome = await definition(toLanguagePosition(position));
        if (outcome.status === "unserved") return undefined;
        return outcome.status === "targets" ? toDefinitionLinks(outcome.targets, path) : [];
      },
      open: (link) => {
        if (link.kind === "outside") {
          setLanguageNotice(outsideCheckoutNotice(link.label));
          return;
        }
        if (onOpenFile === undefined) {
          setLanguageNotice(`The definition is in ${link.path}.`);
          return;
        }
        requestCodeEditorReveal(
          codeEditorRevealKey(String(threadId), String(checkoutId), link.path),
          link.range,
        );
        onOpenFile(link.path);
      },
    }),
    [checkoutId, definition, language.intelligence, onOpenFile, path, threadId],
  );
  // A definition that opened this file asks for its place once the text is in.
  const ready = loadState.kind === "ready";
  useEffect(() => {
    if (!ready) return;
    return takeCodeEditorReveals(
      codeEditorRevealKey(String(threadId), String(checkoutId), path),
      (range) => setReveal({ range }),
    );
  }, [checkoutId, path, ready, threadId]);
  // Only a local window ever sees this state: the host answers a paired
  // device and a Plan thread with their own refusals before it.
  const { approve } = language;
  const approvalAsked =
    approve !== undefined &&
    language.state.kind === "refused" &&
    language.state.reason === "approval-required";
  const [approving, setApproving] = useState(false);
  const approveLanguage = useCallback(
    (scope: "checkout" | "project") => {
      if (approve === undefined) return;
      setApproving(true);
      setLanguageNotice(undefined);
      void approve(scope).then((outcome) => {
        setApproving(false);
        setLanguageNotice(approvalOutcomeNotice(outcome));
      });
    },
    [approve],
  );
  // Nothing to report takes no line above the code: it is said aloud only.
  const allClear =
    !approvalAsked && language.state.kind === "ready" && language.state.problems === 0;
  const languageStatus = approvalAsked
    ? LANGUAGE_APPROVAL_TEXT
    : allClear
      ? undefined
      : languageStatusText(language.state);
  const languageRetry = language.state.kind === "crashed" || language.state.kind === "timed-out";
  // With problems to list, the list's own heading says how many, so the status
  // line does not say it a second time above it.
  const problemsListed = fileDiagnostics !== undefined && fileDiagnostics.length > 0;
  const countedByList = problemsListed && language.state.kind === "ready" && !approvalAsked;

  // Breakpoints are this window's state for the thread, shared with the Run
  // and debug panel, which sends them at Start and while a session runs.
  const debugStore = useCodeDebugWindowStore();
  const debugKey = checkoutDebugThreadKey(String(threadId), String(checkoutId));
  const debugState = useCheckoutDebugThreadState(debugKey, debugStore);
  const debugEditorOwner = useRef({});
  useEffect(() => {
    let active = true;
    const release = debugStore.trackEditor(
      debugKey,
      path,
      debugEditorOwner.current,
      () => active && dirtyRef.current,
    );
    return () => {
      active = false;
      release();
      // A live pane owns its own dirty ref. After release, only the existing
      // retained draft store may keep a hold, never another pane's clean ref.
      if (props.draftStore !== undefined)
        debugStore.trackEditor(
          debugKey,
          path,
          props.draftStore,
          () => props.draftStore?.read(draftKey) !== undefined,
        )();
    };
  }, [debugStore, debugKey, path, props.draftStore, draftKey]);
  const breakpointLines = activeBreakpoints(debugState).get(path);
  const unresolvedLines =
    debugState.breakpointFiles?.get(path)?.status === "unresolved"
      ? debugState.breakpoints
          .get(path)
          ?.filter(
            (line) =>
              loadState.kind === "ready" &&
              debugLoadedFile.current?.key === debugFileKey &&
              line <= loadState.text.split("\n").length,
          )
      : undefined;
  const stoppedLine = debugState.stopped?.path === path ? debugState.stopped.line : undefined;
  const debugDecorations = useMemo(
    () => ({
      breakpoints: breakpointLines ?? [],
      ...(unresolvedLines?.length ? { unresolvedBreakpoints: unresolvedLines } : {}),
      ...(stoppedLine === undefined ? {} : { stoppedLine }),
    }),
    [breakpointLines, unresolvedLines, stoppedLine],
  );
  const debugObservation = useCallback(() => {
    const loaded = debugLoadedFile.current;
    return props.debugProjectId === undefined ||
      loadState.kind !== "ready" ||
      loaded?.key !== debugFileKey
      ? undefined
      : {
          projectId: props.debugProjectId,
          fileId: props.file.fileId,
          metadata: loaded.metadata,
          lineCount: loadState.text.split("\n").length,
          clean: !dirty,
        };
  }, [props.debugProjectId, props.file.fileId, debugFileKey, loadState, dirty]);
  useEffect(() => {
    if (props.debugProjectId !== undefined)
      debugStore.observeFile(debugKey, path, debugObservation(), "unavailable");
  }, [props.debugProjectId, debugStore, debugKey, path, debugObservation]);
  // A toggle past the bounds the host takes at Start sets nothing; the
  // person hears why rather than seeing the gutter ignore them.
  const [breakpointNotice, setBreakpointNotice] = useState<string>();
  const toggleBreakpoint = useCallback(
    (lineNumber: number) => {
      const outcome = debugStore.toggleBreakpoint(debugKey, path, lineNumber, debugObservation());
      setBreakpointNotice(breakpointLimitText(outcome));
    },
    [debugKey, path, debugStore, debugObservation],
  );
  // The panel's launch file proposals fill `${file}` from the file the person
  // last had in front of them.
  useEffect(() => {
    if (ready) debugStore.setCurrentFile(debugKey, path);
  }, [debugKey, path, ready, debugStore]);

  const onDirtyChange = props.onDirtyChange;
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
  const languageOn =
    props.client.readLanguage !== undefined && props.client.syncLanguageDocument !== undefined;
  const editorReady = loadState.kind === "ready";
  const menuItems = [
    { id: "commands", label: "Commands", disabled: !editorReady },
    { id: "find", label: "Find", disabled: !editorReady },
    { id: "replace", label: "Replace", disabled: !editorReady || !writable },
    { id: "format", label: "Format", disabled: !editorReady || !writable },
    { id: "goto", label: "Go to line", disabled: !editorReady },
    ...(props.client.readLanguage === undefined
      ? []
      : [{ id: "outline", label: "Outline", disabled: !editorReady }]),
    ...(props.onAddSelectionToThread === undefined
      ? []
      : [{ id: "send-selection", label: "Send selection to agent", disabled: !editorReady }]),
    { id: "settings", label: "Editor settings", disabled: !editorReady },
    ...(languageOn
      ? [
          {
            id: "references",
            label: "Find references in checkout",
            disabled: !editorReady || visibleReferences?.busy === true,
          },
          { id: "rename", label: "Preview rename", disabled: !editorReady },
          { id: "quick-fixes", label: "Find quick fixes", disabled: !editorReady },
        ]
      : []),
    ...(readLineAttribution === undefined
      ? []
      : [{ id: "line-attribution", label: LINE_ATTRIBUTION_ACTION, disabled: !editorReady }]),
    ...(props.onOpenInMainArea === undefined
      ? []
      : [{ id: "open-main", label: "Open in main area" }]),
  ];
  const runMenuItem = (id: string) => {
    const controls = editorControls.current;
    switch (id) {
      case "commands":
        return void controls?.run("editor.action.quickCommand");
      case "find":
        return void controls?.run("actions.find");
      case "replace":
        return void controls?.run("editor.action.startFindReplaceAction");
      case "format":
        return void controls?.run("editor.action.formatDocument");
      case "goto":
        return void controls?.run("editor.action.gotoLine");
      case "outline":
        return void controls?.toggleOutline();
      case "send-selection":
        return controls?.sendSelection();
      case "settings":
        return controls?.toggleSettings();
      case "references":
        return void findReferences(cursor.current);
      case "rename":
      case "quick-fixes":
        return setEditAction(id);
      case "line-attribution":
        return void controls?.run(LINE_ATTRIBUTION_COMMAND);
      case "open-main":
        return props.onOpenInMainArea?.();
    }
  };
  const openExternal = () =>
    void props
      .onOpenExternalEditor?.()
      .then(() => setMessage("Opened in the configured external editor."))
      .catch(() => setMessage("Octant could not open the configured external editor."));
  // Save stands only while there is something to save, at the cluster's left
  // end so the buttons beside it do not move when it appears.
  const showSave = writable && (dirty || saving);
  const saveDisabled = saving || conflict !== undefined || loadState.kind !== "ready";
  const saveNow = () => void (editorSave.current?.() ?? save());
  const barItems: ReadonlyArray<DockBarItem> = [
    ...(showSave
      ? [
          {
            kind: "button" as const,
            id: "save",
            label: `Save ${shownPath}`,
            title: "Save",
            icon: Save,
            onSelect: saveNow,
            disabled: saveDisabled,
          },
        ]
      : []),
    ...(props.onOpenExternalEditor === undefined
      ? []
      : [
          {
            kind: "button" as const,
            id: "open-external",
            label: `Open ${shownPath} externally`,
            title: "Open externally",
            icon: ExternalLink,
            onSelect: openExternal,
          },
        ]),
    {
      kind: "menu" as const,
      id: "file-actions",
      order: 3,
      label: "File actions",
      icon: Ellipsis,
      items: menuItems,
      onSelect: runMenuItem,
    },
  ];
  // Hosted in a dock tile the actions stand in the tile's bar; shown on its own
  // (a workspace tab, Files with no tile around it) they end the path's row.
  const placement = useDockBarControls(barItems);
  const hasNestedPath = props.file.path.includes("/");
  const hasExtraControls = !writable || previewKind !== undefined;
  const repeatFileNameSuppressed = props.tabShowsFileName === true && !hasNestedPath;
  const showHostedCrumbs = !repeatFileNameSuppressed || hasExtraControls;
  const crumbs = (
    <nav aria-label="File location" className="code-editor-pane__crumbs">
      {repeatFileNameSuppressed ? null : (
        <span className="code-editor-pane__path" title={shownPath}>
          {shownPath.split("/").map((part, index) => (
            <span key={index}>
              {index > 0 ? <span aria-hidden="true"> / </span> : null}
              {part}
            </span>
          ))}
        </span>
      )}
      {!writable ? (
        <span className="code-editor-pane__crumb-note">
          {props.readOnly === true ? "Read only on this device" : "Plan · read-only"}
        </span>
      ) : null}
      {/* The checkout names where the path is: beside no path, its branch
          stood alone before Preview and Source and named nothing. */}
      {repeatFileNameSuppressed ? null : (
        <span className="code-editor-pane__crumb-note">
          {display.text(props.checkoutLabel ?? String(checkoutId).slice(0, 8))}
        </span>
      )}
      {previewKind === undefined ? null : (
        <RenderedFileModeToggle mode={viewMode} onChange={setViewMode} />
      )}
    </nav>
  );

  return (
    <section
      aria-label={`Code editor for ${shownPath}`}
      className="code-editor-pane"
      onPointerLeave={() => attributionHoverStore.set(undefined)}
      ref={paneRef}
      onFocus={(event) => {
        // Coming back to a file is when another file's edits may have changed
        // its errors, or the person may have turned language services back
        // on in Settings; focus moving within the pane is neither.
        const from = event.relatedTarget;
        if (from instanceof Node && event.currentTarget.contains(from)) return;
        debugStore.setCurrentFile(debugKey, path);
        if (language.state.kind === "ready") refreshLanguage();
        else if (language.state.kind === "off") retryLanguage();
      }}
    >
      {/* When hosted under a Files tab strip, omit the stacked sub-header for
          top-level files that add neither a nested directory path nor extra
          read-only/preview controls, so the bare filename is never repeated. */}
      {placement !== undefined ? (
        showHostedCrumbs ? (
          crumbs
        ) : null
      ) : (
        <header className="code-editor-pane__head">
          <h1 className="sr-only">{shownPath}</h1>
          {crumbs}
          <div className="code-editor-pane__actions">
            {showSave ? (
              <OctantIconButton
                disabled={saveDisabled}
                label={`Save ${shownPath}`}
                onClick={saveNow}
                type="button"
              >
                <Save aria-hidden="true" size={16} />
              </OctantIconButton>
            ) : null}
            {props.onOpenExternalEditor === undefined ? null : (
              <OctantIconButton
                label={`Open ${shownPath} externally`}
                onClick={openExternal}
                type="button"
              >
                <ExternalLink aria-hidden="true" size={16} />
              </OctantIconButton>
            )}
            <OctantMenu
              items={menuItems.map((item) => ({
                label: item.label,
                value: item.id,
                ...(item.disabled === true ? { disabled: true } : {}),
              }))}
              onValueChange={runMenuItem}
              selectionMode="action"
              trigger={<Ellipsis aria-hidden="true" size={16} />}
              triggerClassName="shell-icon-button"
              triggerLabel="File actions"
              value=""
            />
          </div>
        </header>
      )}

      {conflict !== undefined ? (
        <OctantAlert className="code-editor-pane__warning" tone="warning">
          <strong>
            {conflict === "save"
              ? "This file changed outside this editor."
              : "A new external revision is available."}
          </strong>
          <p>Your draft is preserved. Reload only after deciding how to reconcile it.</p>
          {comparison === undefined ? (
            <OctantButton
              size="sm"
              variant="ghost"
              onClick={() => {
                props.onRequestRefresh?.();
                if (props.client.openFile === undefined) {
                  setMessage("Refresh this file to load the current disk version.");
                  return;
                }
                void props.client
                  .openFile(props.file.threadId, props.file.checkoutId, props.file.path)
                  .then(async (file) => {
                    if (file.status !== "editable") throw new Error("unavailable");
                    const bytes = await props.client.content(file.content.contentId);
                    if (mounted.current)
                      setComparison({
                        text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
                        metadata: file.metadata,
                      });
                  })
                  .catch(() =>
                    setMessage(
                      "The current disk version could not be loaded. Refresh before comparing.",
                    ),
                  );
              }}
            >
              Compare disk and draft
            </OctantButton>
          ) : (
            <>
              <MonacoDiffAdapter
                ariaLabel="Disk and draft comparison"
                language={props.file.language}
                modelUriBase={`octant-code:/conflict/${props.file.fileId}`}
                original={comparison.text}
                modified={draft}
                renderSideBySide={false}
              />
              <OctantButton
                size="sm"
                variant="secondary"
                onClick={() => {
                  metadataRef.current = comparison.metadata;
                  setLoadState({ kind: "ready", text: comparison.text });
                  props.draftStore?.write(
                    `${draftKey}:base`,
                    editorFileRevision(comparison.metadata),
                  );
                  setDirty(draft !== comparison.text);
                  dirtyRef.current = draft !== comparison.text;
                  setConflict(undefined);
                  setComparison(undefined);
                }}
              >
                Keep draft against this version
              </OctantButton>
            </>
          )}
          <OctantButton
            onClick={() => {
              discardDraftAndReload();
              publishEditorBaselineNotice(
                draftKey,
                { kind: "discarded" },
                baselineListenerRef.current,
              );
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Discard draft and reload
          </OctantButton>
        </OctantAlert>
      ) : null}

      {props.openError === undefined ? null : (
        <OctantAlert layout="row" onRetry={props.onRequestRefresh} tone="danger">
          <p>{props.openError}</p>
        </OctantAlert>
      )}

      {message !== undefined ? (
        /* ui-boundary-exception: compact-status */
        <p role={message === "Saved" ? "status" : "alert"}>{message}</p>
      ) : dirty && conflict === undefined ? (
        <p role="status">Unsaved changes</p>
      ) : null}

      {allClear ? (
        <p className="visually-hidden" role="status">
          {languageStatusText(language.state)}
        </p>
      ) : null}
      {(languageStatus === undefined || countedByList) && languageNotice === undefined ? null : (
        <div className="code-editor-pane__language" data-state={language.state.kind}>
          {languageStatus === undefined || countedByList ? null : (
            <p role="status">{languageStatus}</p>
          )}
          {languageRetry ? (
            <OctantButton onClick={retryLanguage} size="sm" type="button" variant="secondary">
              Retry
            </OctantButton>
          ) : null}
          {approvalAsked ? (
            <>
              <OctantButton
                disabled={approving}
                onClick={() => approveLanguage("checkout")}
                size="sm"
                type="button"
                variant="secondary"
              >
                Allow in this checkout
              </OctantButton>
              <OctantButton
                disabled={approving}
                onClick={() => approveLanguage("project")}
                size="sm"
                type="button"
                variant="secondary"
              >
                Allow in this Project
              </OctantButton>
            </>
          ) : null}
          {languageNotice === undefined ? null : <p role="status">{languageNotice}</p>}
        </div>
      )}

      {!languageOn || editAction === undefined ? null : (
        <CodeEditPreviews
          key={`${referenceKey}:${editAction}`}
          intent={editAction}
          onDismiss={() => {
            setEditAction(undefined);
            paneRef.current?.querySelector<HTMLElement>('[aria-label^="Editor for"]')?.focus();
          }}
          text={draft}
          writable={writable && props.draftStore !== undefined}
          prepare={(query) => language.prepareEdits(toLanguagePosition(cursor.current), query)}
          apply={async (preview) => {
            if (!writable || props.draftStore === undefined)
              return "The editor cannot confirm draft safety. Reopen the file in its workspace.";
            let completed = 0;
            const held = () => mounted.current && currentReferenceKey.current === referenceKey;
            for (const file of preview.files) {
              if (!held())
                return `Stopped after ${completed} saved files because the editor changed.`;
              const draft = props.draftStore.read(modelUri(checkoutId, file.fileId));
              if (
                (draft !== undefined && draft !== file.before) ||
                (file.path === path && draftRef.current !== file.before)
              )
                return `Unsaved changes in ${file.path}. Nothing further was saved; ${completed} files were saved.`;
            }
            for (const file of preview.files) {
              if (!held())
                return `Stopped after ${completed} saved files because the editor changed.`;
              const draft = props.draftStore.read(modelUri(checkoutId, file.fileId));
              if (
                (draft !== undefined && draft !== file.before) ||
                (file.path === path && draftRef.current !== file.before)
              )
                return `Stopped at unsaved changes in ${file.path}; ${completed} files were saved.`;
              const result = await props.client.save({
                threadId,
                checkoutId,
                path: file.path,
                expectedIdentity: file.identity,
                expectedDigest: file.digest,
                text: file.after,
              });
              if (result.status !== "completed") {
                props.onRequestRefresh?.();
                return `Stopped at ${file.path}: ${result.status}. ${completed} files were saved. Check the files before preparing again.`;
              }
              completed++;
              if (file.path === path && held()) {
                metadataRef.current = result.metadata;
                setLoadState({ kind: "ready", text: file.after });
                if (draftRef.current === file.before) {
                  draftRef.current = file.after;
                  setDraft(file.after);
                  dirtyRef.current = false;
                  setDirty(false);
                  props.draftStore.clear(draftKey);
                }
              }
            }
            props.onRequestRefresh?.();
            return `Saved ${completed} reviewed files.`;
          }}
          {...(props.onOpenExternalEditor === undefined
            ? {}
            : { onOpenExternal: props.onOpenExternalEditor })}
        />
      )}
      {visibleReferences === undefined ? null : (
        <CodeReferences
          onReloadLanguage={() => {
            closeReferences();
            retryLanguage();
          }}
          checkout={display.text(props.checkoutLabel ?? String(checkoutId).slice(0, 8))}
          busy={visibleReferences.busy}
          {...(visibleReferences.result === undefined ? {} : { result: visibleReferences.result })}
          onChoose={chooseReference}
          canOpen={(target) => target === path || onOpenFile !== undefined}
          onRecheck={() => void findReferences(visibleReferences.position)}
          onClose={closeReferences}
          {...(props.onOpenExternalEditor === undefined
            ? {}
            : {
                onOpenExternal: () => {
                  void props
                    .onOpenExternalEditor?.()
                    .catch(() =>
                      setMessage("Octant could not open the configured external editor."),
                    );
                },
              })}
        />
      )}
      {!problemsListed ? null : (
        <OctantCollapsible
          className="code-editor-pane__references"
          summary={countedByList ? languageStatus : `Problems (${String(fileDiagnostics.length)})`}
        >
          <ul>
            {fileDiagnostics.map((diagnostic, index) => (
              <li key={index}>
                <OctantButton
                  size="sm"
                  variant="ghost"
                  onClick={() => setReveal({ range: toEditorRange(diagnostic.range) })}
                >
                  {diagnostic.range.start.line + 1}: {diagnostic.message}
                </OctantButton>
              </li>
            ))}
          </ul>
        </OctantCollapsible>
      )}
      {breakpointNotice === undefined ? null : <p role="status">{breakpointNotice}</p>}

      {agentSelection === undefined ? null : (
        <CodeSelectionReview
          selection={agentSelection.selection}
          baseline={agentSelection.baseline}
          currentText={draft}
          {...(props.agentResponse === undefined ? {} : { response: props.agentResponse })}
          language={props.file.language}
          modelUri={modelUri(props.file.checkoutId, props.file.fileId)}
          readOnly={!writable}
          onClose={() => setAgentSelection(undefined)}
          onApply={(text) => {
            setDraft(text);
            draftRef.current = text;
            const dirty = loadState.kind === "ready" && text !== loadState.text;
            setDirty(dirty);
            dirtyRef.current = dirty;
            if (dirty) {
              props.draftStore?.write(draftKey, text);
              if (props.draftStore?.read(`${draftKey}:base`) === undefined)
                props.draftStore?.write(
                  `${draftKey}:base`,
                  editorFileRevision(metadataRef.current),
                );
            } else {
              props.draftStore?.clear(draftKey);
              props.draftStore?.clear(`${draftKey}:base`);
            }
            setAgentSelection(undefined);
          }}
        />
      )}
      {loadState.kind === "loading" ? <p role="status">Loading file…</p> : null}
      {loadState.kind === "unavailable" ? (
        <OctantAlert tone="warning">{loadState.message}</OctantAlert>
      ) : null}
      {loadState.kind === "ready" ? (
        previewKind !== undefined && viewMode === "preview" ? (
          <RenderedTextFilePreview fileName={props.file.path} kind={previewKind} text={draft} />
        ) : (
          <MonacoEditorAdapter
            controlsRef={editorControls}
            toolbar={false}
            ariaLabel={`Editor for ${shownPath}`}
            {...(props.onAddSelectionToThread === undefined
              ? {}
              : {
                  onAddSelectionToThread: (selection: MonacoTextSelection) => {
                    setAgentSelection({ selection, baseline: draftRef.current });
                    props.onAddSelectionToThread?.(selectionPrompt(props.file.path, selection));
                  },
                })}
            viewState={savedView?.kind === "editor" ? savedView : undefined}
            {...(viewStore === undefined
              ? {}
              : {
                  onViewState: (view: MonacoEditorView) =>
                    viewStore.write(viewKey, { kind: "editor", ...view }),
                })}
            language={props.file.language}
            {...(props.client.readLanguage === undefined ? {} : { languageBridge })}
            languageMarkers={languageMarkers}
            reveal={reveal}
            {...(props.loadRuntime === undefined ? {} : { loadRuntime: props.loadRuntime })}
            modelUri={modelUri(props.file.checkoutId, props.file.fileId)}
            {...(props.client.readLanguage === undefined ||
            props.client.syncLanguageDocument === undefined
              ? {}
              : {
                  onCursorPosition: (position: MonacoEditorPosition) => {
                    cursor.current = position;
                  },
                  onReferences: (position: MonacoEditorPosition) => void findReferences(position),
                })}
            {...(readLineAttribution === undefined
              ? {}
              : {
                  onLineAttribution: askLineAttribution,
                  onLineAttributionHover: attributionHoverStore.set,
                })}
            onChange={(value) => {
              setAttribution(undefined);
              setDraft(value);
              draftRef.current = value;
              const nextDirty = value !== loadState.text;
              setDirty(nextDirty);
              dirtyRef.current = nextDirty;
              if (nextDirty) {
                props.draftStore?.write(draftKey, value);
                if (props.draftStore?.read(`${draftKey}:base`) === undefined)
                  props.draftStore?.write(
                    `${draftKey}:base`,
                    editorFileRevision(metadataRef.current),
                  );
              } else {
                props.draftStore?.clear(draftKey);
                props.draftStore?.clear(`${draftKey}:base`);
              }
              setMessage(props.draftStore?.error?.());
            }}
            {...(writable ? { onSave: save } : {})}
            onReadySave={(save) => {
              editorSave.current = save;
            }}
            debugDecorations={debugDecorations}
            onToggleBreakpoint={toggleBreakpoint}
            readOnly={!writable}
            value={draft}
          />
        )
      ) : null}
      {readLineAttribution === undefined || loadState.kind !== "ready" ? null : (
        <LiveLineAttributionPopover
          store={attributionHoverStore}
          client={readLineAttribution}
          threadId={threadId}
          top={attributionTop}
          request={
            attribution?.kind !== "read" ||
            (!dirty && attribution.query.expectedDigest === metadataRef.current.digest)
              ? attribution
              : undefined
          }
          onAsk={askLineAttribution}
          onClose={() => setAttribution(undefined)}
        />
      )}
    </section>
  );
}

interface AttributionHoverStore {
  readonly get: () => MonacoHoveredLine | undefined;
  readonly set: (next: MonacoHoveredLine | undefined) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

function createAttributionHoverStore(): AttributionHoverStore {
  let value: MonacoHoveredLine | undefined;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      if (value?.line === next?.line && value?.top === next?.top) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function LiveLineAttributionPopover(props: {
  readonly store: AttributionHoverStore;
  readonly client: NonNullable<CheckoutThreadClient["readLineAttribution"]>;
  readonly threadId: ThreadId;
  readonly top: number;
  readonly request: EditorLineAttributionRequest | undefined;
  readonly onAsk: (startLine: number, endLine: number, top: number) => void;
  readonly onClose: () => void;
}) {
  const hoveredLine = useSyncExternalStore(props.store.subscribe, props.store.get, props.store.get);
  return (
    <CodeLineAttributionPopover
      client={props.client}
      threadId={props.threadId}
      hoveredLine={hoveredLine}
      top={props.top}
      request={props.request}
      onAsk={props.onAsk}
      onClose={props.onClose}
    />
  );
}

function breakpointLimitText(outcome: BreakpointToggle): string | undefined {
  switch (outcome) {
    case "added":
    case "removed":
      return undefined;
    case "file-full":
      return `This file already has ${MAX_CODE_DEBUG_BREAKPOINTS_PER_FILE} breakpoints, the most a debug session takes. Remove one to add another.`;
    case "files-full":
      return `Breakpoints are already set in ${MAX_CODE_DEBUG_BREAKPOINT_FILES} files, the most a debug session takes. Clear another file's breakpoints to set one here.`;
    case "invalid-line":
      return "This is not a valid breakpoint line.";
  }
}

function ImageFilePane(props: {
  readonly checkoutLabel?: string | undefined;
  readonly client: Pick<CheckoutThreadClient, "content">;
  readonly file: Extract<CodeEditorFileProjection, { readonly state: "image" }>;
  readonly onOpenInDefaultApp?: () => Promise<void>;
}) {
  const display = useFileDisplay();
  const shownPath = display.text(props.file.path);
  const [load, setLoad] = useState<
    | { readonly kind: "loading" }
    | { readonly kind: "ready"; readonly bytes: Uint8Array }
    | { readonly kind: "unavailable" }
  >({ kind: "loading" });
  const contentId = props.file.content.contentId;
  useEffect(() => {
    let active = true;
    setLoad({ kind: "loading" });
    void props.client
      .content(contentId)
      .then((bytes) => {
        if (active) setLoad({ kind: "ready", bytes });
      })
      .catch(() => {
        if (active) setLoad({ kind: "unavailable" });
      });
    return () => {
      active = false;
    };
  }, [props.client, contentId]);

  return (
    <section aria-label={`Image preview for ${shownPath}`} className="code-editor-pane">
      <nav aria-label="File location" className="code-editor-pane__crumbs">
        <span className="code-editor-pane__path" title={shownPath}>
          {shownPath.split("/").map((part, index) => (
            <span key={index}>
              {index > 0 ? <span aria-hidden="true"> / </span> : null}
              {part}
            </span>
          ))}
        </span>
        <span className="code-editor-pane__crumb-note">Read only</span>
        <span className="code-editor-pane__crumb-note">
          {display.text(props.checkoutLabel ?? String(props.file.checkoutId).slice(0, 8))}
        </span>
      </nav>
      {load.kind === "loading" ? <p role="status">Loading image…</p> : null}
      {load.kind === "unavailable" ? (
        <OctantAlert tone="warning">
          The image could not be loaded. Reconnect and open it again.
        </OctantAlert>
      ) : null}
      {load.kind === "ready" ? (
        <RenderedImagePreview
          byteLength={props.file.metadata.byteLength}
          bytes={load.bytes}
          fileName={props.file.path}
          mediaType={props.file.mediaType}
          {...(props.onOpenInDefaultApp === undefined
            ? {}
            : { onOpenInDefaultApp: props.onOpenInDefaultApp })}
        />
      ) : null}
    </section>
  );
}

function ReadOnlyFile(props: {
  readonly file: Extract<CodeEditorFileProjection, { readonly state: "read-only" }>;
  readonly onOpenInDefaultApp?: () => Promise<void>;
}) {
  const shownPath = useFileDisplay().text(props.file.path);
  const [opening, setOpening] = useState(false);
  const [failure, setFailure] = useState<string>();

  const openInDefaultApp = async () => {
    if (props.onOpenInDefaultApp === undefined || opening) return;
    setFailure(undefined);
    setOpening(true);
    try {
      await props.onOpenInDefaultApp();
    } catch {
      setFailure("Octant could not open this file in its default app.");
    } finally {
      setOpening(false);
    }
  };

  return (
    <section aria-label={`Read-only file ${shownPath}`} className="code-editor-pane">
      <div className="code-editor-pane__readonly">
        <h1>{shownPath}</h1>
        <p>
          {props.file.reason === "binary"
            ? "Binary files are read-only."
            : "Files larger than 5 MiB are read-only."}
        </p>
        <p>{props.file.metadata.byteLength.toLocaleString("en")} bytes</p>
        {props.onOpenInDefaultApp === undefined ? null : (
          <div className="code-editor-pane__readonly-actions">
            <OctantButton
              disabled={opening}
              onClick={() => void openInDefaultApp()}
              size="sm"
              type="button"
              variant="secondary"
            >
              {opening ? "Opening…" : "Open in default app"}
            </OctantButton>
          </div>
        )}
        {failure === undefined ? null : (
          <OctantAlert layout="row" tone="warning">
            {failure}
          </OctantAlert>
        )}
      </div>
    </section>
  );
}

function UnavailableFile(props: {
  readonly file: Extract<CodeEditorFileProjection, { readonly state: "unavailable" }>;
}) {
  const display = useFileDisplay();
  const shownPath = display.text(props.file.path);
  return (
    <section aria-label={`Unavailable file ${shownPath}`} className="code-editor-pane">
      <h1>{shownPath}</h1>
      <OctantAlert tone="warning">{display.text(props.file.reason)}</OctantAlert>
    </section>
  );
}

/**
 * Whether two open answers describe the same bytes of the same file. A reopen
 * restages the content under a fresh reference, so only the file's identity and
 * digest say whether what is on disk still matches what a draft was based on.
 */
function sameRevision(observed: CodeFileMetadata, opened: CodeFileMetadata): boolean {
  return (
    observed.digest === opened.digest &&
    observed.identity.device === opened.identity.device &&
    observed.identity.inode === opened.identity.inode
  );
}

function safeMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

function saveFailureMessage(error: unknown): string {
  const category =
    typeof error === "object" && error !== null && "category" in error
      ? (error as { readonly category?: unknown }).category
      : undefined;
  if (category === "disconnected") {
    return "Octant is disconnected. Your draft remains in this editor; reconnect and retry save.";
  }
  if (category === "unavailable") {
    return "Saving is unavailable. Your draft remains in this editor. Check that editing is enabled for this thread and try again.";
  }
  return safeMessage(error, "The file could not be saved.");
}

function editorFileRevision(metadata: CodeFileMetadata): string {
  return JSON.stringify([metadata.identity.device, metadata.identity.inode, metadata.digest]);
}
