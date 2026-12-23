import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type {
  BrowserDownloadEntry,
  BrowserDownloadRefusalReason,
  BrowserThreadId,
} from "@octant/contracts";
import { useCallback, useEffect, useState } from "react";
import {
  useRemoteShellSettings,
  type RemoteShellSettingsPort,
} from "../remote/useRemoteShellSettings";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { Download, RotateCw } from "../ui/icons";

export interface BrowserDownloadsPanelProps {
  readonly client: Pick<BrowserAutomationClient, "listDownloads">;
  readonly threadId: BrowserThreadId;
  /**
   * Present only for a Full person-paired browser so the direct host-level
   * "Let agents download files" switch can read and update `/api/shell/settings`.
   */
  readonly shellSettingsPort?: RemoteShellSettingsPort | undefined;
}

const REFUSAL_LABELS: Readonly<Record<BrowserDownloadRefusalReason, string>> = {
  "too-large": "Over size limit",
  executable: "Blocked program or installer",
  denied: "Denied",
  cancelled: "Cancelled",
  expired: "Expired",
  symlink: "Symlink refused",
  unavailable: "Unavailable",
  changed: "Changed while saving",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Direct Browser downloads controls and thread download history for a Full
 * person-paired browser: toggles "Let agents download files" directly without
 * an extra dialog and lets the person inspect saved and refused agent downloads
 * for the open thread.
 */
export function BrowserDownloadsPanel(props: BrowserDownloadsPanelProps) {
  const { client, threadId, shellSettingsPort } = props;
  const shellSettings = useRemoteShellSettings(shellSettingsPort);
  const [open, setOpen] = useState(false);
  const [downloads, setDownloads] = useState<ReadonlyArray<BrowserDownloadEntry>>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string>();

  const listDownloads = client.listDownloads;

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      if (listDownloads === undefined) return;
      setLoading(true);
      setLoadError(undefined);
      try {
        const response = await listDownloads.call(client, { threadId }, signal);
        if (signal?.aborted) return;
        setDownloads(response.downloads);
      } catch {
        if (!signal?.aborted) {
          setLoadError("Thread downloads could not be loaded.");
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [client, listDownloads, threadId],
  );

  useEffect(() => {
    const controller = new AbortController();
    setDownloads([]);
    setLoadError(undefined);
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  const currentShellSettings = shellSettingsPort === undefined ? undefined : shellSettings.settings;
  if (currentShellSettings === undefined && listDownloads === undefined) return null;

  return (
    <section
      aria-label="Browser downloads"
      className="remote-browser-downloads flex flex-col gap-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {currentShellSettings !== undefined ? (
          <div className="flex items-center gap-2">
            <OctantSwitch
              checked={currentShellSettings.agentBrowserDownloads}
              disabled={shellSettings.busy}
              label="Let agents download files"
              onCheckedChange={(checked) =>
                void shellSettings.update({ agentBrowserDownloads: checked })
              }
            />
            <span className="text-xs">Let agents download files</span>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">Agent downloads</span>
        )}
        {listDownloads === undefined ? null : (
          <div className="flex items-center gap-1">
            <OctantButton
              aria-expanded={open}
              onClick={() => setOpen((current) => !current)}
              size="sm"
              type="button"
              variant="ghost"
            >
              <Download aria-hidden="true" size={16} />
              {downloads.length > 0 ? `Downloads (${String(downloads.length)})` : "Downloads"}
            </OctantButton>
            {open ? (
              <OctantButton
                aria-label="Refresh downloads"
                disabled={loading}
                onClick={() => void refresh()}
                size="sm"
                type="button"
                variant="ghost"
              >
                <RotateCw aria-hidden="true" size={16} />
              </OctantButton>
            ) : null}
          </div>
        )}
      </div>
      {shellSettings.error === undefined ? null : (
        <OctantAlert tone="warning">
          {shellSettings.error}{" "}
          <OctantButton type="button" size="sm" variant="secondary" onClick={shellSettings.retry}>
            Reload settings
          </OctantButton>
        </OctantAlert>
      )}
      {open ? (
        <div className="flex flex-col gap-1">
          {loadError !== undefined ? (
            <OctantAlert tone="warning">{loadError}</OctantAlert>
          ) : loading && downloads.length === 0 ? (
            <p className="text-xs text-muted-foreground" role="status">
              Loading downloads…
            </p>
          ) : downloads.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No agent downloads in this thread yet. Saved files land in downloads/ of this thread’s
              workspace.
            </p>
          ) : (
            <ul aria-label="Thread browser downloads" className="flex flex-col gap-1">
              {downloads.map((entry, index) => (
                <li
                  className="flex flex-wrap items-baseline justify-between gap-2 text-xs"
                  key={
                    entry.kind === "saved"
                      ? `saved:${entry.savedAt}:${entry.sha256}:${String(index)}`
                      : `refused:${entry.refusedAt}:${entry.name}:${String(index)}`
                  }
                >
                  <span className="font-mono break-all">
                    {entry.kind === "saved"
                      ? entry.destination === undefined
                        ? entry.path
                        : `${entry.destination.label}/${entry.path}`
                      : entry.name}
                  </span>
                  <span className="text-muted-foreground">
                    {entry.kind === "saved"
                      ? `Saved · ${formatBytes(entry.sizeBytes)} · ${entry.mediaType} · ${entry.origin}`
                      : `${REFUSAL_LABELS[entry.reason]} · ${entry.origin}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
