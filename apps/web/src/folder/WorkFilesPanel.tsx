import { useFileDisplay } from "../privacy/displayMask";
import "../styles/files-viewer.css";
import type { PreviewTarget } from "@octant/contracts/previews";
import { useFileChoice } from "../shell/useFileChoice";
import { isLocalDocumentPath } from "../shell/writtenDocuments";
import { useDockBarControls, useDockBarLead } from "../shell/dockBarControls";
import type {
  PreviewHostId,
  PreviewOpaqueRef,
  PreviewTargetId,
  ProjectId,
  WorkArtifactFormat,
  WorkFileListingEntry,
  ThreadId,
} from "@octant/contracts";
import type { WorkFileListingClient } from "@octant/client-runtime";
import { createWorkFileListingClient } from "@octant/client-runtime/work-file-listing-client";
import { Folder, RefreshCw } from "../ui/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileGlyph } from "../checkout/FileGlyph";
import { HostFileView, type HostFileAnswer } from "../checkout/HostFileView";
import type { CitedFile } from "../markdown/citedFile";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { FileName, pathBasename, pathParent } from "../lib/fileName";
import { OctantAlert } from "../ui/base/OctantAlert";
import { PanelTab, PanelTabStrip } from "../shell/PanelTabs";

type FileEntry = Extract<WorkFileListingEntry, { readonly kind: "file" }>;

/** Everything the shell needs to open one listed file, all of it host-minted. */
export interface WorkFileOpenRequest {
  readonly targetId: PreviewTargetId;
  readonly opaqueRef: PreviewOpaqueRef;
  readonly hostId: PreviewHostId;
  readonly projectId: ProjectId;
  readonly displayName: string;
}

type PanelStatus = "loading" | "ready" | "error";

interface CitedPlace {
  readonly line: number;
  readonly column?: number;
}

interface HostTab {
  readonly answer: HostFileAnswer;
  readonly revealAt?: CitedPlace;
}

const FOLDER_TAB_ID = "work-folder";
const HOST_TAB_PREFIX = "host:";

export interface WorkFilesPanelProps {
  /** A server folder has metadata only; it never supplies local preview actions. */
  readonly serverLocation?: string;
  readonly threadId: ThreadId;
  readonly projectId?: ProjectId | undefined;
  /** Injected in tests; otherwise built from the server URL and capability. */
  readonly client?: WorkFileListingClient;
  readonly serverUrl?: string | undefined;
  readonly windowCapability?: string | undefined;
  /** Absent on a surface that cannot open a preview; rows then stay read-only. */
  readonly onOpenFile?: (request: WorkFileOpenRequest) => void;
  readonly onOpenDocument?: (target: PreviewTarget, origin: string) => void;
  /** A file a reply cited; a new object asks the host to open it again. */
  readonly requestedFile?: { readonly file: CitedFile };
}

/**
 * The files in the folder this folder thread's Project is bound to.
 *
 * The panel answers "what did this work produce" before "what else is here",
 * so the host's own attribution decides the grouping: files Work wrote are
 * named with their format and version, and the rest of the folder follows.
 * Nothing is inferred from an extension — a file the folder already held is
 * shown as a name and a size, which is all the host actually knows about it.
 */
export function WorkFilesPanel(props: WorkFilesPanelProps) {
  const [status, setStatus] = useState<PanelStatus>("loading");
  const [entries, setEntries] = useState<ReadonlyArray<WorkFileListingEntry>>([]);
  const [truncated, setTruncated] = useState(false);
  const [previewHostId, setPreviewHostId] = useState<PreviewHostId | undefined>(undefined);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [reloadKey, setReloadKey] = useState(0);
  const [hostFiles, setHostFiles] = useState<ReadonlyArray<HostTab>>([]);
  const [activeHost, setActiveHost] = useState<string | undefined>(undefined);
  const [citeNotice, setCiteNotice] = useState<string | undefined>(undefined);

  const projectId = props.projectId;
  const injected = props.client;
  const serverUrl = props.serverUrl;
  const windowCapability = props.windowCapability;

  const client = useMemo((): WorkFileListingClient | undefined => {
    if (injected !== undefined) return injected;
    if (serverUrl === undefined || windowCapability === undefined) return undefined;
    try {
      return createWorkFileListingClient({
        baseUrl: serverUrl,
        fetch: globalThis.fetch,
        windowCapability,
      });
    } catch {
      return undefined;
    }
  }, [injected, serverUrl, windowCapability]);

  useEffect(() => {
    // A refusal clears the rows with it. Left standing, the panel kept showing
    // file names beside an alert saying the host had just declined to confirm
    // them, and a truncation notice about a listing that no longer exists.
    if (client === undefined || projectId === undefined) {
      setStatus("error");
      setMessage("Project files are unavailable in this window.");
      setEntries([]);
      setTruncated(false);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    // Keep the rows already on screen during a refresh; the loading line is for
    // the first read, not for every reload.
    setStatus((current) => (current === "ready" ? "ready" : "loading"));
    setMessage(undefined);
    void client
      .list({ threadId: props.threadId, projectId }, controller.signal)
      .then((result) => {
        if (cancelled) return;
        if (result.status === "failed") {
          setStatus("error");
          setMessage(result.failure.message);
          setEntries([]);
          setTruncated(false);
          return;
        }
        setEntries(result.listing.entries);
        setPreviewHostId(result.listing.previewHostId);
        setTruncated(result.listing.truncated);
        setStatus("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setStatus("error");
        setMessage("Project files could not be read.");
        setEntries([]);
        setTruncated(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [client, projectId, props.threadId, reloadKey]);

  const refresh = useCallback(() => setReloadKey((current) => current + 1), []);

  const { beginChoice, cancelChoice } = useFileChoice(props.threadId, projectId);
  const { onOpenFile, onOpenDocument } = props;
  const openChoice = useCallback(
    (request: WorkFileOpenRequest, path: string) => {
      if (onOpenDocument !== undefined && isLocalDocumentPath(path)) {
        onOpenDocument(
          { ...request, kind: "file" },
          pathBasename(pathParent(path)) || "Main folder",
        );
      } else onOpenFile?.(request);
    },
    [onOpenDocument, onOpenFile],
  );
  const hostFilesRef = useRef(hostFiles);
  hostFilesRef.current = hostFiles;
  const activeHostRef = useRef(activeHost);
  activeHostRef.current = activeHost;
  const closeHost = useCallback((path: string) => {
    const current = hostFilesRef.current;
    const index = current.findIndex((tab) => tab.answer.path === path);
    const remaining = current.filter((tab) => tab.answer.path !== path);
    setHostFiles(remaining);
    if (activeHostRef.current === path) {
      setActiveHost(remaining[Math.min(index, remaining.length - 1)]?.answer.path);
    }
  }, []);

  const citeScope = useRef({
    client,
    onOpenFile: onOpenFile === undefined ? undefined : openChoice,
    projectId,
    serverLocation: props.serverLocation,
    threadId: props.threadId,
  });
  citeScope.current = {
    client,
    onOpenFile: onOpenFile === undefined ? undefined : openChoice,
    projectId,
    serverLocation: props.serverLocation,
    threadId: props.threadId,
  };

  const readHostContent = useCallback((contentId: string): Promise<Uint8Array> => {
    const reader = citeScope.current.client?.citedContent;
    if (reader === undefined) {
      return Promise.reject(new Error("Cited file content is unavailable."));
    }
    return reader(contentId);
  }, []);

  const requested = props.requestedFile;
  useEffect(() => {
    if (requested === undefined) return;
    const {
      client: activeClient,
      onOpenFile: openProjectFile,
      projectId: activeProjectId,
      serverLocation,
      threadId,
    } = citeScope.current;
    const cited = requested.file;
    if (
      activeClient === undefined ||
      activeProjectId === undefined ||
      activeClient.openCitedFile === undefined
    ) {
      setCiteNotice(`${cited.path} cannot be opened from here.`);
      return;
    }
    const choice = beginChoice();
    setCiteNotice(undefined);
    const at: CitedPlace | undefined =
      cited.line === undefined
        ? undefined
        : { line: cited.line, ...(cited.column === undefined ? {} : { column: cited.column }) };
    activeClient
      .openCitedFile(activeProjectId, threadId, cited.path)
      .then((answer) => {
        if (choice.signal.aborted) return;
        if (answer.status === "project-file") {
          if (serverLocation !== undefined || openProjectFile === undefined) {
            setCiteNotice(
              serverLocation !== undefined
                ? `${cited.path}: Files on ${serverLocation} cannot be opened here.`
                : `${cited.path}: Opening files is unavailable in this window.`,
            );
            return;
          }
          setActiveHost(undefined);
          openProjectFile(
            {
              targetId: answer.preview.targetId,
              opaqueRef: answer.preview.opaqueRef,
              hostId: answer.previewHostId,
              projectId: activeProjectId,
              displayName: pathBasename(answer.path),
            },
            answer.path,
          );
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
  }, [beginChoice, requested]);

  // Opening needs the host's own target and the host it belongs to. A listing
  // that carries neither leaves the rows readable and inert rather than letting
  // the renderer assemble a target of its own.
  const open = useMemo(() => {
    if (
      props.serverLocation !== undefined ||
      onOpenFile === undefined ||
      previewHostId === undefined ||
      projectId === undefined
    ) {
      return undefined;
    }
    return (entry: FileEntry) => {
      if (entry.preview === undefined) return;
      cancelChoice();
      openChoice(
        {
          targetId: entry.preview.targetId,
          opaqueRef: entry.preview.opaqueRef,
          hostId: previewHostId,
          projectId,
          displayName: pathBasename(entry.path),
        },
        entry.path,
      );
    };
  }, [cancelChoice, onOpenFile, openChoice, previewHostId, projectId, props.serverLocation]);

  const authored = entries.filter(
    (entry): entry is FileEntry => entry.kind === "file" && entry.origin === "authored",
  );
  const rest = entries.filter((entry) => entry.kind !== "file" || entry.origin !== "authored");

  // Refresh sits on the first group's heading row, so it is not a row of its own
  // holding one control; with no group to join (loading, empty, failed) it keeps
  // its own row.
  const hasGroups = authored.length > 0 || rest.length > 0;
  const shownHost = hostFiles.find((tab) => tab.answer.path === activeHost);
  const display = useFileDisplay();
  const barLead = useDockBarLead();
  // Refresh is an action: a bar or the single row hosts it beside the tool's
  // name, and the headings and the lone toolbar keep their own only where
  // nothing does. While a read-only host file is in front, Refresh stays off.
  const hosted = useDockBarControls(
    shownHost !== undefined
      ? []
      : [
          {
            kind: "button",
            id: "refresh",
            label: "Refresh files",
            icon: RefreshCw,
            onSelect: refresh,
            disabled: status === "loading",
          },
        ],
  );
  const refreshButton =
    hosted !== undefined ? null : (
      <OctantIconButton
        disabled={status === "loading"}
        label="Refresh files"
        onClick={refresh}
        type="button"
      >
        <RefreshCw aria-hidden="true" size={16} />
      </OctantIconButton>
    );

  const noticeAlert =
    citeNotice === undefined ? null : (
      <OctantAlert className="code-files-viewer__notice" layout="row" tone="warning">
        {props.serverLocation === undefined ? display.text(citeNotice) : display.host(citeNotice)}
      </OctantAlert>
    );

  const folderView = (
    <div className="work-files-panel" data-bar-hosted={hosted !== undefined ? "true" : undefined}>
      {hostFiles.length === 0 ? noticeAlert : null}
      {props.serverLocation === undefined ? null : (
        <p className="work-files-panel__status">
          Files on {display.host(props.serverLocation)}. Names and sizes only; opening files is
          unavailable here. Use Refresh to check for changes.
        </p>
      )}
      {hasGroups || hosted !== undefined ? null : (
        <div className="work-files-panel__toolbar">{refreshButton}</div>
      )}

      {status === "loading" ? (
        <p className="work-files-panel__status" role="status">
          Reading this Project&rsquo;s folder…
        </p>
      ) : null}

      {status === "error" ? (
        <OctantAlert className="work-files-panel__error" tone="danger">
          {display.text(message ?? "Project files are unavailable.")}
        </OctantAlert>
      ) : null}

      {truncated ? (
        <p className="work-files-panel__status" role="status">
          Octant listed part of this folder. The list is incomplete.
        </p>
      ) : null}

      {status === "ready" && entries.length === 0 ? (
        <p className="work-files-panel__status" role="status">
          <Folder aria-hidden="true" size={16} />
          This folder is empty.
        </p>
      ) : null}

      {authored.length > 0 ? (
        <section aria-label="Made here" className="work-files-panel__group">
          <div className="work-files-panel__heading">
            <h3 className="oct-section-label">Made here</h3>
            {refreshButton}
          </div>
          <ul className="work-files-panel__list">
            {authored.map((entry) => (
              <FileRow
                detail={
                  entry.artifact === undefined
                    ? formatBytes(entry.byteLength)
                    : `${formatLabel(entry.artifact.format)} · v${entry.artifact.sequence} · ${formatBytes(entry.byteLength)}`
                }
                entry={entry}
                key={entry.path}
                {...(open === undefined ? {} : { onOpen: open })}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {rest.length > 0 ? (
        <section aria-label="In this folder" className="work-files-panel__group">
          {authored.length > 0 ? (
            <h3 className="oct-section-label">In this folder</h3>
          ) : (
            <div className="work-files-panel__heading">
              <h3 className="oct-section-label">In this folder</h3>
              {refreshButton}
            </div>
          )}
          <ul className="work-files-panel__list">
            {rest.map((entry) =>
              entry.kind === "directory" ? (
                <li
                  className="work-files-panel__row"
                  key={entry.path}
                  title={display.text(entry.path)}
                >
                  <Folder aria-hidden="true" className="work-files-panel__mark" size={16} />
                  <FileName
                    className="oct-row-label"
                    name={pathBasename(display.text(entry.path))}
                  />
                  <span className="oct-row-detail">{folderDetail(display.text(entry.path))}</span>
                </li>
              ) : (
                <FileRow
                  detail={formatBytes(entry.byteLength)}
                  entry={entry}
                  key={entry.path}
                  {...(open === undefined ? {} : { onOpen: open })}
                />
              ),
            )}
          </ul>
        </section>
      ) : null}
    </div>
  );

  if (hostFiles.length === 0) {
    return folderView;
  }

  const selectedTab = activeHost !== undefined ? `${HOST_TAB_PREFIX}${activeHost}` : FOLDER_TAB_ID;
  const tabs = (
    <PanelTabStrip className="code-files-viewer__tabs" label="Open files" selectedId={selectedTab}>
      <PanelTab
        id={FOLDER_TAB_ID}
        label="Folder"
        onSelect={() => {
          cancelChoice();
          setActiveHost(undefined);
        }}
        roving={selectedTab === FOLDER_TAB_ID}
        selected={selectedTab === FOLDER_TAB_ID}
      />
      {hostFiles.map((tab, index) => {
        const id = `${HOST_TAB_PREFIX}${tab.answer.path}`;
        return (
          <PanelTab
            icon={<FileGlyph path={tab.answer.path} />}
            id={display.enabled ? `host-${index}` : id}
            key={id}
            label={pathBasename(display.text(tab.answer.path))}
            onClose={() => {
              cancelChoice();
              closeHost(tab.answer.path);
            }}
            onSelect={() => {
              cancelChoice();
              setActiveHost(tab.answer.path);
            }}
            roving={id === selectedTab}
            selected={id === selectedTab}
            title={display.text(tab.answer.path)}
          />
        );
      })}
    </PanelTabStrip>
  );

  return (
    <div className="code-files-viewer">
      {barLead !== null ? (
        createPortal(tabs, barLead)
      ) : (
        <div className="code-files-viewer__strip">{tabs}</div>
      )}
      {noticeAlert}
      <div className="code-files-viewer__body">
        {shownHost !== undefined ? (
          <HostFileView
            file={shownHost.answer}
            key={shownHost.answer.path}
            locationNote="Outside this Project · read only"
            readContent={readHostContent}
            {...(shownHost.revealAt === undefined ? {} : { revealAt: shownHost.revealAt })}
          />
        ) : (
          folderView
        )}
      </div>
    </div>
  );
}

/** The format names a person uses for these files, not the host's literals. */
function formatLabel(format: WorkArtifactFormat): string {
  switch (format) {
    case "markdown":
      return "Markdown";
    case "markdown-deck":
      return "Deck";
    case "docx":
      return "Word";
    case "pptx":
      return "Slides";
    case "xlsx":
      return "Spreadsheet";
    case "csv":
      return "CSV";
    case "pdf":
      return "PDF";
    case "image":
      return "Image";
  }
}

function formatBytes(byteLength: number): string {
  if (byteLength < 1_024) return `${byteLength} B`;
  if (byteLength < 1_024 * 1_024) return `${Math.round(byteLength / 1_024)} KB`;
  return `${(byteLength / (1_024 * 1_024)).toFixed(1)} MB`;
}

/** A folder inside this one: its own name, and where it sits. */
function folderDetail(path: string): string {
  const parent = pathParent(path);
  return parent === "" ? "Folder" : `${parent} · Folder`;
}

/** A file's own name with any format line's parent folder kept separate. */
function fileDetail(path: string, detail: string): string {
  const parent = pathParent(path);
  return parent === "" ? detail : `${parent} · ${detail}`;
}

/**
 * One listed file. It is a button only when the host gave it a target to open;
 * otherwise it stays a row, because a control that looks interactive and does
 * nothing is worse than one that never claimed to be. The name shows the file
 * itself; the folder it lives in rides beside the size, and the whole path is
 * the row's hover title and accessible label.
 */
function FileRow(props: {
  readonly entry: FileEntry;
  readonly detail: string;
  readonly onOpen?: (entry: FileEntry) => void;
}) {
  const path = useFileDisplay().text(props.entry.path);
  const openable = props.onOpen !== undefined && props.entry.preview !== undefined;
  const mark = <FileGlyph className="work-files-panel__mark" path={props.entry.path} />;
  if (!openable) {
    return (
      <li className="work-files-panel__row" title={path}>
        {mark}
        <FileName className="oct-row-label" name={pathBasename(path)} />
        <span className="oct-row-detail">{fileDetail(path, props.detail)}</span>
      </li>
    );
  }
  return (
    <li>
      <OctantButton
        className="work-files-panel__row work-files-panel__row--openable"
        onClick={() => props.onOpen?.(props.entry)}
        title={`Open ${path}`}
        type="button"
        variant="bare"
      >
        {mark}
        <FileName className="oct-row-label" name={pathBasename(path)} />
        <span className="oct-row-detail">{fileDetail(path, props.detail)}</span>
      </OctantButton>
    </li>
  );
}
