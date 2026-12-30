import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useFileDisplay } from "../privacy/displayMask";
import { useFileChoice } from "../shell/useFileChoice";
import { isLocalDocumentPath } from "../shell/writtenDocuments";
import { threadDraftScope } from "@octant/client-runtime/typed-composer-text";
import { appendToResultQuoteDraft } from "../composer/resultQuoteDraft";
import "../styles/files-viewer.css";
import type { CodeFileChangeNotice, CodeRelativePath, CheckoutThreadView } from "@octant/contracts";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useDockBarControls, useDockBarLead, useDockBarPlacement } from "../shell/dockBarControls";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantIconButton } from "../ui/base/OctantButton";
import { PanelTab, PanelTabStrip } from "../shell/PanelTabs";
import { File, ListTree } from "../ui/icons";
import { pathBasename } from "../lib/fileName";
import { ToolUnavailable } from "../shell/ToolUnavailable";
import type { CodeFileChange } from "./CodeFileExplorer";
import { CodeFileExplorerPanel, type CodeFileExplorerPanelProps } from "./CodeFileExplorerPanel";
import { confirmFilesClose, modelUri } from "./filesCloseGuard";
import { noticeTouches } from "./useCodeFileChangeWatch";
import { useCodeEditorFile } from "./useCodeEditorFile";
import type { CheckoutThreadController } from "./useCheckoutThreadController";
import type { CitedFile } from "../markdown/citedFile";
import { OctantAlert } from "../ui/base/OctantAlert";
import { HostFileView, type HostFileAnswer } from "./HostFileView";
import { draftStoreProp, editorDraftsOf } from "../editor/editorDraftStore";

const MonacoEditorPane = lazy(() =>
  import("./MonacoEditorPane").then((module) => ({ default: module.MonacoEditorPane })),
);

/** Below this width the tree and the editor take turns instead of sharing the pane. */
const NARROW_PANE_PX = 480;

/** How long the second click of a double click may take, as macOS and Windows count it. */
const DOUBLE_CLICK_MS = 500;

interface OpenFile {
  readonly path: CodeRelativePath;
  /** A preview tab is replaced by the next single click; keeping it makes it stay. */
  readonly preview: boolean;
  /** Initial view for previewable docs; cited opens without a line default to rendered preview. */
  readonly defaultView?: "preview" | "source";
}

/** A file a reply cited from outside the checkout, open read-only by its host path. */
interface HostTab {
  readonly answer: HostFileAnswer;
  readonly revealAt?: CitedPlace;
}

interface CitedPlace {
  readonly line: number;
  readonly column?: number;
}

const HOST_TAB_PREFIX = "host:";

export interface CodeFilesViewerProps {
  readonly controller: Pick<
    CheckoutThreadController,
    | "client"
    | "conversation"
    | "editorDrafts"
    | "editorDraftSlot"
    | "pendingDraft"
    | "setPendingDraft"
  >;
  readonly view: CheckoutThreadView | undefined;
  /**
   * The close-guard scope this thread's editors register under, so a closing
   * file tab asks the shared coordinator about that file alone.
   */
  readonly filesCloseScope?: string;
  readonly hostBridge?: OctantHostBridge | undefined;
  /** The Files tool's own props for the tree: checkout, extra folders, transport. */
  readonly explorer: Omit<
    CodeFileExplorerPanelProps,
    "onOpenFile" | "onKeepFile" | "selectedPath" | "changes" | "onFilesChanged"
  >;
  /**
   * Opens the file as a workspace tab: an explicit act from the file menu.
   * Absent where there is no workspace to open it in (a paired browser).
   */
  readonly onOpenInMainArea?: (path: CodeRelativePath) => void;
  readonly onOpenDocument?: (path: CodeRelativePath, signal: AbortSignal) => Promise<void>;
  /**
   * Shows every file without edits or Save: a paired device reads the
   * thread's files, and the host keeps edits to its own windows.
   */
  readonly readOnly?: boolean;
  /** A file a reply cited, to open here; a new object asks again. */
  readonly requestedFile?: { readonly file: CitedFile };
}

/**
 * The Files tool in a checkout thread: files open here, beside the thread, never in
 * its place. A strip of open files stands over the editor, the tree is a column
 * at its right, and a single click previews a file in the one italic tab that
 * the next click replaces. A double click or an edit keeps the tab.
 */
export function CodeFilesViewer(props: CodeFilesViewerProps) {
  const display = useFileDisplay();
  const [files, setFiles] = useState<ReadonlyArray<OpenFile>>([]);
  const [active, setActive] = useState<CodeRelativePath>();
  const [hostFiles, setHostFiles] = useState<ReadonlyArray<HostTab>>([]);
  // The host file on show; while it is set it stands in front of `active`.
  const [activeHost, setActiveHost] = useState<string>();
  const [revealAt, setRevealAt] = useState<{
    readonly path: CodeRelativePath;
    readonly at: CitedPlace;
  }>();
  const [citeNotice, setCiteNotice] = useState<string>();
  const [treeOpen, setTreeOpen] = useState(true);
  // The checkout's listing failed: with no file open there is no tree to
  // browse and no file to choose, so the whole pane is that one state.
  const [listingFailed, setListingFailed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const refreshActive = useRef<(() => void) | undefined>(undefined);
  const [changes, observeChanges] = useCheckoutChanges(props.controller.client, props.view);

  const isNarrow = useCallback(() => {
    const width = root.current?.getBoundingClientRect().width ?? 0;
    return width > 0 && width < NARROW_PANE_PX;
  }, []);
  const closeTreeIfNarrow = useCallback(() => {
    if (isNarrow()) setTreeOpen(false);
  }, [isNarrow]);

  const { beginChoice, cancelChoice } = useFileChoice(
    props.explorer.threadId ?? props.view?.thread.id,
    props.explorer.checkoutId ?? props.view?.checkout.id,
  );
  const documentOpener = useRef(props.onOpenDocument);
  documentOpener.current =
    props.view?.checkout.kind === "remote-root" || props.readOnly
      ? undefined
      : props.onOpenDocument;

  const open = useCallback(
    (
      path: CodeRelativePath,
      keep: boolean,
      fromTree = false,
      defaultView?: "preview" | "source",
      choice = beginChoice(),
    ) => {
      if (choice.signal.aborted) return;
      if (documentOpener.current && isLocalDocumentPath(path)) {
        setCiteNotice(undefined);
        void documentOpener.current(path, choice.signal).catch(() => {
          if (!choice.signal.aborted)
            setCiteNotice("This document is unavailable. Refresh Files and try again.");
        });
        return;
      }
      setFiles((current) => {
        const existing = current.find((file) => file.path === path);
        if (existing !== undefined) {
          return keep && existing.preview
            ? current.map((file) =>
                file === existing
                  ? { path, preview: false, ...(defaultView === undefined ? {} : { defaultView }) }
                  : file,
              )
            : current;
        }
        const entry: OpenFile = {
          path,
          preview: !keep,
          ...(defaultView === undefined ? {} : { defaultView }),
        };
        if (keep) return [...current, entry];
        const previewAt = current.findIndex((file) => file.preview);
        return previewAt < 0
          ? [...current, entry]
          : current.map((file, index) => (index === previewAt ? entry : file));
      });
      setActive(path);
      setActiveHost(undefined);
      setCiteNotice(undefined);
      // In a pane too narrow for both, the tree gives way to the file just chosen.
      if (!fromTree) return;
      closeTreeIfNarrow();
    },
    [beginChoice, closeTreeIfNarrow],
  );

  const filesRef = useRef(files);
  filesRef.current = files;
  const activeRef = useRef(active);
  activeRef.current = active;
  const dirtyPaths = useRef(new Set<string>());
  const [dirtyMarks, setDirtyMarks] = useState<ReadonlySet<string>>(new Set());
  // Each editor's close-registry key, by tab path, so a closing tab asks the
  // coordinator about that document alone.
  const editorKeys = useRef(new Map<string, string>());
  const setDirty = useCallback((path: CodeRelativePath, dirty: boolean) => {
    if (dirtyPaths.current.has(String(path)) === dirty) return;
    if (dirty) dirtyPaths.current.add(String(path));
    else dirtyPaths.current.delete(String(path));
    setDirtyMarks(new Set(dirtyPaths.current));
  }, []);

  const removeTab = useCallback((path: CodeRelativePath) => {
    const current = filesRef.current;
    const index = current.findIndex((file) => file.path === path);
    const remaining = current.filter((file) => file.path !== path);
    dirtyPaths.current.delete(String(path));
    setDirtyMarks(new Set(dirtyPaths.current));
    editorKeys.current.delete(String(path));
    setFiles(remaining);
    if (activeRef.current === path)
      setActive(remaining[Math.min(index, remaining.length - 1)]?.path);
  }, []);

  const filesCloseScope = props.filesCloseScope;
  const close = useCallback(
    (path: CodeRelativePath) => {
      const key = editorKeys.current.get(String(path));
      if (filesCloseScope === undefined || key === undefined) {
        removeTab(path);
        return;
      }
      void confirmFilesClose(filesCloseScope, key).then((ok) => {
        if (ok) removeTab(path);
      });
    },
    [filesCloseScope, removeTab],
  );

  const keep = useCallback((path: CodeRelativePath) => open(path, true), [open]);

  const hostFilesRef = useRef(hostFiles);
  hostFilesRef.current = hostFiles;
  const activeHostRef = useRef(activeHost);
  activeHostRef.current = activeHost;
  const closeHost = useCallback((path: string) => {
    const current = hostFilesRef.current;
    const index = current.findIndex((tab) => tab.answer.path === path);
    const remaining = current.filter((tab) => tab.answer.path !== path);
    setHostFiles(remaining);
    // The last host file closing shows the checkout file behind it again.
    if (activeHostRef.current === path) {
      setActiveHost(remaining[Math.min(index, remaining.length - 1)]?.answer.path);
    }
  }, []);

  // A cited file opens once per request. The client and the thread are read
  // through refs so a re-render of the thread does not open it again.
  const citeScope = useRef({ client: props.controller.client, view: props.view });
  citeScope.current = { client: props.controller.client, view: props.view };
  const requested = props.requestedFile;
  useEffect(() => {
    if (requested === undefined) return;
    const choice = beginChoice();
    const { client, view } = citeScope.current;
    const cited = requested.file;
    if (view === undefined) return;
    if (client.openCitedFile === undefined) {
      setCiteNotice(`${cited.path} cannot be opened from here.`);
      return;
    }
    setCiteNotice(undefined);
    const at: CitedPlace | undefined =
      cited.line === undefined
        ? undefined
        : { line: cited.line, ...(cited.column === undefined ? {} : { column: cited.column }) };
    client
      .openCitedFile(view.thread.id, view.checkout.id, cited.path)
      .then((answer) => {
        if (choice.signal.aborted) return;
        if (answer.status === "checkout") {
          open(answer.relativePath, true, false, at === undefined ? "preview" : "source", choice);
          setRevealAt(at === undefined ? undefined : { path: answer.relativePath, at });
          return;
        }
        if (answer.status === "refused") {
          setCiteNotice(`${cited.path}: ${answer.message}`);
          return;
        }
        const tab: HostTab = { answer, ...(at === undefined ? {} : { revealAt: at }) };
        setHostFiles((tabs) => [...tabs.filter((other) => other.answer.path !== answer.path), tab]);
        setActiveHost(answer.path);
      })
      .catch(() => {
        if (!choice.signal.aborted)
          setCiteNotice(`Octant could not open ${cited.path}. Reconnect and try again.`);
      });
    return () => choice.abort();
  }, [beginChoice, open, requested]);
  const changesTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(changesTimer.current), []);
  const dirtyKeeps = useCallback(
    (path: CodeRelativePath, dirty: boolean) => {
      setDirty(path, dirty);
      if (dirty) keep(path);
    },
    [keep, setDirty],
  );

  const onFilesChanged = useCallback(
    (notice: CodeFileChangeNotice) => {
      if (active !== undefined && noticeTouches(notice, String(active))) refreshActive.current?.();
      // An agent writing many files sends many notices; the marks settle once.
      clearTimeout(changesTimer.current);
      changesTimer.current = setTimeout(observeChanges, 1000);
    },
    [active, observeChanges],
  );

  // In a pane the open files are the bar's tabs, as the Browser's pages are,
  // and Refresh and the tree toggle are the bar's actions. Where nothing hosts
  // a bar (the bottom panel has no tab slot) the viewer draws its own row.
  const barLead = useDockBarLead();
  const placement = useDockBarPlacement();
  const toggleTree = useCallback(() => setTreeOpen((value) => !value), []);
  const unavailable = listingFailed && files.length === 0 && hostFiles.length === 0;
  const selectedTab = activeHost !== undefined ? `${HOST_TAB_PREFIX}${activeHost}` : active;
  const rovingTab =
    selectedTab ??
    files[0]?.path ??
    (hostFiles[0] === undefined ? undefined : `${HOST_TAB_PREFIX}${hostFiles[0].answer.path}`);
  const shownHost = hostFiles.find((tab) => tab.answer.path === activeHost);
  const activeDefaultView = files.find((entry) => entry.path === active)?.defaultView;
  // With no file open the bar has nothing to act on, so it does not stand
  // (an empty pane kept a row of a tree toggle and Refresh): the tree stays
  // open, since it is how a file is chosen, and Refresh sits by its filter.
  const nothingOpen = files.length === 0 && hostFiles.length === 0;
  const treeShown = treeOpen || nothingOpen;
  // The first file brings the bar, which pushes the tree down a row and a
  // half. It waits until a double click is over, so the second click lands on
  // the row the first one did; the file itself opens at once.
  const [barWaits, setBarWaits] = useState(false);
  const barTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(barTimer.current), []);
  const barStands = !nothingOpen && !barWaits;
  const openFromTree = (path: CodeRelativePath) => {
    treeChoice.current = path;
    if (barLead !== null && !barStands && !isNarrow()) {
      setBarWaits(true);
      clearTimeout(barTimer.current);
      barTimer.current = setTimeout(() => setBarWaits(false), DOUBLE_CLICK_MS);
    }
    open(path, false, true);
  };
  const keepFromTree = (path: CodeRelativePath) => {
    clearTimeout(barTimer.current);
    setBarWaits(false);
    open(path, true, true);
  };
  // The browser counts clicks by place and time. A slow second click, or one
  // in a narrow pane where the file took the tree's place, lands on something
  // else: it still belongs to the row the first one opened.
  const treeChoice = useRef<CodeRelativePath | undefined>(undefined);
  const doubleClicked = useRef(false);
  const takeSecondClick = (event: MouseEvent<HTMLDivElement>) => {
    const path = treeChoice.current;
    treeChoice.current = undefined;
    doubleClicked.current =
      event.detail === 2 &&
      path !== undefined &&
      filesRef.current.some((file) => file.path === path);
    if (!doubleClicked.current || path === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    keepFromTree(path);
  };
  useDockBarControls(
    placement === undefined || unavailable || !barStands
      ? []
      : [
          {
            kind: "button",
            id: "files-tree",
            order: 2,
            label: treeOpen ? "Hide file tree" : "Show file tree",
            icon: ListTree,
            pressed: treeOpen,
            onSelect: toggleTree,
          },
        ],
  );
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const path of [
    ...files.map((file) => file.path),
    ...hostFiles.map((tab) => tab.answer.path),
  ]) {
    const name = pathBasename(path);
    if (names.has(name)) duplicates.add(name);
    names.add(name);
  }
  const tabLabel = (path: string) =>
    duplicates.has(pathBasename(path)) ? display.text(path) : pathBasename(display.text(path));
  const tabs =
    files.length === 0 && hostFiles.length === 0 ? null : (
      <PanelTabStrip
        className="code-files-viewer__tabs"
        label="Open files"
        selectedId={selectedTab}
      >
        {files.map((file, index) => (
          <PanelTab
            dirty={dirtyMarks.has(String(file.path))}
            id={display.enabled ? `file-${index}` : String(file.path)}
            key={file.path}
            label={tabLabel(file.path)}
            onClose={() => {
              cancelChoice();
              close(file.path);
            }}
            onKeep={() => keep(file.path)}
            onSelect={() => {
              cancelChoice();
              setActive(file.path);
              setActiveHost(undefined);
              closeTreeIfNarrow();
            }}
            preview={file.preview}
            roving={file.path === rovingTab}
            selected={file.path === selectedTab}
            title={display.text(file.path)}
          />
        ))}
        {hostFiles.map((tab, index) => {
          const id = `${HOST_TAB_PREFIX}${tab.answer.path}`;
          return (
            <PanelTab
              id={display.enabled ? `host-${index}` : id}
              key={id}
              label={tabLabel(tab.answer.path)}
              onClose={() => {
                cancelChoice();
                closeHost(tab.answer.path);
              }}
              onSelect={() => {
                cancelChoice();
                setActiveHost(tab.answer.path);
                closeTreeIfNarrow();
              }}
              roving={id === rovingTab}
              selected={id === selectedTab}
              title={display.text(tab.answer.path)}
            />
          );
        })}
      </PanelTabStrip>
    );

  return (
    <div
      className="code-files-viewer"
      data-unavailable={unavailable ? "true" : undefined}
      onClickCapture={takeSecondClick}
      onDoubleClickCapture={(event) => {
        if (doubleClicked.current) event.stopPropagation();
      }}
      ref={root}
    >
      {barLead !== null ? (
        tabs === null || barWaits ? null : (
          createPortal(tabs, barLead)
        )
      ) : (
        <div className="code-files-viewer__strip">
          {tabs ?? <span className="code-files-viewer__strip-fill" />}
          {placement !== undefined ? null : (
            <OctantIconButton
              aria-pressed={treeOpen}
              className="code-files-viewer__tree-toggle"
              label={treeOpen ? "Hide file tree" : "Show file tree"}
              onClick={toggleTree}
            >
              <ListTree aria-hidden="true" size={16} />
            </OctantIconButton>
          )}
        </div>
      )}
      {citeNotice === undefined ? null : (
        <OctantAlert className="code-files-viewer__notice" layout="row" tone="warning">
          {display.text(citeNotice)}
        </OctantAlert>
      )}
      <div className="code-files-viewer__frame" data-tree={treeShown ? "open" : "closed"}>
        <div className="code-files-viewer__main">
          <div className="code-files-viewer__body">
            {shownHost !== undefined ? (
              <HostFileView
                client={props.controller.client}
                file={shownHost.answer}
                key={shownHost.answer.path}
                {...(shownHost.revealAt === undefined ? {} : { revealAt: shownHost.revealAt })}
              />
            ) : active === undefined || props.view === undefined ? (
              <div className="code-files-viewer__empty" role="status">
                <File aria-hidden="true" size={16} />
                <strong>No file open</strong>
                <span>Choose a file to open it here.</span>
              </div>
            ) : (
              <ActiveFile
                controller={props.controller}
                {...(filesCloseScope === undefined ? {} : { filesCloseScope })}
                hostBridge={props.hostBridge}
                key={active}
                onDirty={(dirty) => dirtyKeeps(active, dirty)}
                onEditorKey={(key) => editorKeys.current.set(String(active), key)}
                onOpen={(path) => open(path, false)}
                {...(props.onOpenInMainArea === undefined
                  ? {}
                  : { onOpenInMainArea: () => props.onOpenInMainArea?.(active) })}
                {...(activeDefaultView === undefined ? {} : { defaultView: activeDefaultView })}
                path={active}
                duplicateName={duplicates.has(pathBasename(active))}
                {...(props.readOnly === true ? { readOnly: true } : {})}
                refreshRef={refreshActive}
                {...(revealAt !== undefined && revealAt.path === active
                  ? { revealAt: revealAt.at }
                  : {})}
                view={props.view}
              />
            )}
          </div>
        </div>
        <aside aria-label="Files" className="code-files-viewer__tree">
          <CodeFileExplorerPanel
            {...props.explorer}
            barControls={barStands}
            changes={changes}
            onFilesChanged={onFilesChanged}
            onUnavailableChange={setListingFailed}
            onKeepFile={(entry) => keepFromTree(entry.path)}
            onOpenFile={(entry) => openFromTree(entry.path)}
            {...(active === undefined ? {} : { selectedPath: active })}
          />
        </aside>
      </div>
    </div>
  );
}

function ActiveFile(props: {
  readonly duplicateName: boolean;
  readonly controller: CodeFilesViewerProps["controller"];
  readonly filesCloseScope?: string;
  readonly hostBridge: OctantHostBridge | undefined;
  readonly onDirty: (dirty: boolean) => void;
  /** Reports the editor's close-registry key for this file once its identity is known. */
  readonly onEditorKey: (key: string) => void;
  readonly onOpen: (path: CodeRelativePath) => void;
  readonly onOpenInMainArea?: () => void;
  readonly defaultView?: "preview" | "source";
  readonly path: CodeRelativePath;
  readonly readOnly?: boolean;
  readonly refreshRef: { current: (() => void) | undefined };
  readonly revealAt?: CitedPlace;
  readonly view: CheckoutThreadView;
}): ReactNode {
  const { controller, view } = props;
  const editorFile = useCodeEditorFile({
    client: controller.client,
    enabled: true,
    relativePath: props.path,
    threadId: view.thread.id,
    checkoutId: view.checkout.id,
    executionPolicy: view.thread.executionPolicy,
  });
  const refresh = editorFile.refresh;
  useEffect(() => {
    props.refreshRef.current = refresh;
    return () => {
      props.refreshRef.current = undefined;
    };
  }, [props.refreshRef, refresh]);
  const file = editorFile.file;
  const onEditorKey = props.onEditorKey;
  const fileId = file?.fileId;
  const fileCheckoutId = file?.checkoutId;
  useEffect(() => {
    if (fileId === undefined || fileCheckoutId === undefined) return;
    onEditorKey(modelUri(fileCheckoutId, fileId));
  }, [fileCheckoutId, fileId, onEditorKey]);
  const response = controller.conversation.findLast(
    (message) =>
      message.role === "assistant" &&
      message.status === "completed" &&
      (message.sourceThreadId === undefined || message.sourceThreadId === view.thread.id) &&
      (message.checkoutId === undefined || message.checkoutId === view.checkout.id),
  );
  const checkoutLabel =
    view.checkout.head.kind === "branch"
      ? view.checkout.head.name
      : view.checkout.head.kind === "detached"
        ? "Detached checkout"
        : "Project folder";
  const display = useFileDisplay();
  const openExternal = props.hostBridge?.openCodeExternalEditor;
  const placeholder = (
    <p className="code-files-viewer__empty" role="status">
      Opening {pathBasename(display.text(props.path))}…
    </p>
  );
  if (file === undefined) {
    // A refused or failed open says so in place of the loading line, which
    // would otherwise read as an open that never finishes.
    return editorFile.openError === undefined ? (
      placeholder
    ) : (
      <ToolUnavailable
        action={{ label: "Try again", onClick: refresh }}
        failed
        reason={display.text(editorFile.openError)}
        title={`${pathBasename(display.text(props.path))} can't be opened`}
        tool="files"
      />
    );
  }
  return (
    <Suspense fallback={placeholder}>
      <MonacoEditorPane
        checkoutLabel={checkoutLabel}
        client={controller.client}
        debugProjectId={view.thread.projectId}
        {...draftStoreProp(editorDraftsOf(controller))}
        file={file}
        onAddSelectionToThread={(prompt) =>
          controller.setPendingDraft(
            appendToResultQuoteDraft(
              threadDraftScope(THREAD_ROUTE.checkout, String(view.thread.id)),
              controller.pendingDraft,
              controller.pendingDraft === "" ? prompt : `${controller.pendingDraft}\n\n${prompt}`,
            ),
          )
        }
        onDirtyChange={props.onDirty}
        {...(props.filesCloseScope === undefined ? {} : { filesCloseScope: props.filesCloseScope })}
        onOpenFile={(path) => props.onOpen(path as CodeRelativePath)}
        {...(props.onOpenInMainArea === undefined
          ? {}
          : { onOpenInMainArea: props.onOpenInMainArea })}
        onRequestRefresh={refresh}
        {...(props.defaultView === undefined ? {} : { defaultView: props.defaultView })}
        {...(props.readOnly === true ? { readOnly: true } : {})}
        {...(props.revealAt === undefined ? {} : { revealAt: props.revealAt })}
        tabShowsFileName={!props.duplicateName}
        {...(response === undefined ? {} : { agentResponse: response.text })}
        {...(editorFile.openError === undefined ? {} : { openError: editorFile.openError })}
        {...(openExternal === undefined || view.checkout.kind === "remote-root"
          ? {}
          : {
              onOpenExternalEditor: () =>
                openExternal({
                  threadId: file.threadId,
                  checkoutId: file.checkoutId,
                  fileId: file.fileId,
                  line: 1,
                  column: 1,
                }),
              onOpenInDefaultApp: () =>
                openExternal({
                  threadId: file.threadId,
                  checkoutId: file.checkoutId,
                  fileId: file.fileId,
                  line: 1,
                  column: 1,
                  defaultApplication: true,
                }),
            })}
      />
    </Suspense>
  );
}

/**
 * The checkout's changed files, read from the host's Git observation, for the
 * dot at the end of a changed row. It is a hint: a host that cannot answer
 * leaves the tree unmarked rather than failing it.
 */
function useCheckoutChanges(
  client: CodeFilesViewerProps["controller"]["client"],
  view: CheckoutThreadView | undefined,
): readonly [ReadonlyMap<string, CodeFileChange>, () => void] {
  const [changes, setChanges] = useState<ReadonlyMap<string, CodeFileChange>>(new Map());
  const threadId = view?.thread.id;
  const checkoutId = view?.checkout.id;
  const observe = useCallback(async () => {
    if (threadId === undefined || checkoutId === undefined) return undefined;
    try {
      const result = await client.executeOperation({
        kind: "observe-git",
        operationId: crypto.randomUUID() as never,
        gitOperationId: crypto.randomUUID() as never,
        maxDiffBytes: 1,
        threadId,
        checkoutId,
      });
      if (result.kind !== "git-observed") return undefined;
      const next = new Map<string, CodeFileChange>();
      for (const entry of result.status) {
        const codes = `${entry.index}${entry.worktree}`;
        if (codes.includes("D")) continue;
        next.set(
          String(entry.path),
          codes.includes("?") || codes.includes("A") ? "added" : "modified",
        );
      }
      return next;
    } catch {
      return undefined;
    }
  }, [client, threadId, checkoutId]);
  useEffect(() => {
    let live = true;
    void observe().then((next) => {
      if (live && next !== undefined) setChanges(next);
    });
    return () => {
      live = false;
    };
  }, [observe]);
  const refresh = useCallback(() => {
    void observe().then((next) => {
      if (next !== undefined) setChanges(next);
    });
  }, [observe]);
  return [changes, refresh];
}
