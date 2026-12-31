import { useFileDisplay } from "../privacy/displayMask";
import "../styles/files-viewer.css";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileGlyph } from "../checkout/FileGlyph";
import { HostFileView, type HostFileAnswer } from "../checkout/HostFileView";
import { pathBasename } from "../lib/fileName";
import type { CitedFile } from "../markdown/citedFile";
import { useDockBarLead } from "../shell/dockBarControls";
import { OctantAlert } from "../ui/base/OctantAlert";
import { PanelTab, PanelTabStrip } from "../shell/PanelTabs";
import { File } from "../ui/icons";

interface CitedPlace {
  readonly line: number;
  readonly column?: number;
}

interface HostTab {
  readonly answer: HostFileAnswer;
  readonly revealAt?: CitedPlace;
}

export interface FolderlessCitedFilesViewerProps {
  readonly threadId: ThreadId;
  readonly folderlessThreadClient: Pick<
    FolderlessThreadClient,
    "openCitedFile" | "citedFileContent"
  >;
  /** A file a reply cited; a new object asks again. */
  readonly requestedFile?: { readonly file: CitedFile };
}

/**
 * Read-only viewer for files a Chat reply cited. Text threads have no bound
 * Project folder, so every open goes through the host's read-only cited-file
 * route and nothing here edits, saves, lists a folder, or widens thread access.
 */
export function FolderlessCitedFilesViewer(props: FolderlessCitedFilesViewerProps) {
  const [hostFiles, setHostFiles] = useState<ReadonlyArray<HostTab>>([]);
  const [activeHost, setActiveHost] = useState<string | undefined>(undefined);
  const [citeNotice, setCiteNotice] = useState<string | undefined>(undefined);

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
    folderlessThreadClient: props.folderlessThreadClient,
    threadId: props.threadId,
  });
  citeScope.current = {
    folderlessThreadClient: props.folderlessThreadClient,
    threadId: props.threadId,
  };

  const readContent = useCallback((contentId: string): Promise<Uint8Array> => {
    const reader = citeScope.current.folderlessThreadClient.citedFileContent;
    if (reader === undefined) {
      return Promise.reject(new Error("Cited file content is unavailable."));
    }
    return reader(contentId);
  }, []);

  const requested = props.requestedFile;
  useEffect(() => {
    if (requested === undefined) return;
    const { folderlessThreadClient, threadId } = citeScope.current;
    const cited = requested.file;
    if (folderlessThreadClient.openCitedFile === undefined) {
      setCiteNotice(`${cited.path} cannot be opened from here.`);
      return;
    }
    let current = true;
    setCiteNotice(undefined);
    const at: CitedPlace | undefined =
      cited.line === undefined
        ? undefined
        : { line: cited.line, ...(cited.column === undefined ? {} : { column: cited.column }) };
    folderlessThreadClient
      .openCitedFile(threadId, cited.path)
      .then((answer) => {
        if (!current) return;
        if (answer.status === "refused") {
          setCiteNotice(`${cited.path}: ${answer.message}`);
          return;
        }
        const tab: HostTab = { answer, ...(at === undefined ? {} : { revealAt: at }) };
        setHostFiles((tabs) => [...tabs.filter((other) => other.answer.path !== answer.path), tab]);
        setActiveHost(answer.path);
      })
      .catch(() => {
        if (current) setCiteNotice(`Octant could not open ${cited.path}. Reconnect and try again.`);
      });
    return () => {
      current = false;
    };
  }, [requested]);

  const display = useFileDisplay();
  const barLead = useDockBarLead();
  const rovingTab = activeHost ?? hostFiles[0]?.answer.path;
  const shownHost = hostFiles.find((tab) => tab.answer.path === activeHost);

  const tabs =
    hostFiles.length === 0 ? null : (
      <PanelTabStrip className="code-files-viewer__tabs" label="Open files" selectedId={activeHost}>
        {hostFiles.map((tab, index) => (
          <PanelTab
            icon={<FileGlyph name={pathBasename(tab.answer.path)} />}
            id={display.enabled ? `host-${index}` : tab.answer.path}
            key={tab.answer.path}
            label={pathBasename(display.text(tab.answer.path))}
            onClose={() => closeHost(tab.answer.path)}
            onSelect={() => setActiveHost(tab.answer.path)}
            roving={tab.answer.path === rovingTab}
            selected={tab.answer.path === activeHost}
            title={display.text(tab.answer.path)}
          />
        ))}
      </PanelTabStrip>
    );

  return (
    <div className="code-files-viewer">
      {barLead !== null ? (
        tabs === null ? null : (
          createPortal(tabs, barLead)
        )
      ) : tabs === null ? null : (
        <div className="code-files-viewer__strip">{tabs}</div>
      )}
      {citeNotice === undefined ? null : (
        <OctantAlert className="code-files-viewer__notice" layout="row" tone="warning">
          {display.text(citeNotice)}
        </OctantAlert>
      )}
      <div className="code-files-viewer__body">
        {shownHost !== undefined ? (
          <HostFileView
            file={shownHost.answer}
            key={shownHost.answer.path}
            locationNote="Read only"
            readContent={readContent}
            {...(shownHost.revealAt === undefined ? {} : { revealAt: shownHost.revealAt })}
          />
        ) : (
          <p className="code-files-viewer__empty">
            <File aria-hidden="true" size={16} />
            Click a file a reply mentions to read it here.
          </p>
        )}
      </div>
    </div>
  );
}
