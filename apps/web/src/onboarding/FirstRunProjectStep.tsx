import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  MAX_IMPORTED_PROVIDER_FOLDERS,
  type DiscoveredFolderProvider,
  type DiscoveredProviderFolder,
  type DiscoveredProviderFolderGroup,
  type DiscoveredProviderFolderId,
  type ImportProviderFoldersResult,
  type ImportedProviderFolderOutcome,
  type ProjectId,
  type ProviderFolderScanResult,
  type ProviderFolderScanStopReason,
} from "@octant/contracts";
import { Check, ChevronDown, ChevronUp, Folder, FolderPlus, MessageSquare } from "../ui/icons";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FirstRunHandoffProject, FirstRunTaskMode } from "./firstRunHandoffModel";
import { interfaceLocale } from "../theme/interfaceLocale";

export interface FirstRunProviderFolderScan {
  readonly strict: boolean;
  readonly scan: (signal?: AbortSignal) => Promise<ProviderFolderScanResult>;
  readonly importFolders: (
    folderIds: readonly [DiscoveredProviderFolderId, ...DiscoveredProviderFolderId[]],
  ) => Promise<ImportProviderFoldersResult>;
}

export interface FirstRunProjectStepProps {
  readonly mode: FirstRunTaskMode;
  /** Active folders the host has made available to this window. */
  readonly projects: ReadonlyArray<FirstRunHandoffProject>;
  readonly selectedProjectId: ProjectId | undefined;
  readonly allowNoProject?: boolean | undefined;
  readonly onSelectProject: (projectId: ProjectId | undefined) => void;
  readonly onChooseFolder: () => void;
  /** Optional host-side read-only scan of folders local providers already used. */
  readonly providerFolderScan?: FirstRunProviderFolderScan | undefined;
  /** Called when a folder import starts or settles so the wizard can hold navigation. */
  readonly onImportingChange?: (importing: boolean) => void;
}

const PROVIDER_LABELS: Readonly<Record<string, string>> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  pi: "Pi",
  "oh-my-pi": "Oh My Pi",
};

const NO_PROJECT = "none";
/** How many choices show before the rest fold. */
const CHOICES_SHOWN = 5;

type ScanState =
  | { readonly status: "idle" }
  | { readonly status: "scanning" }
  | { readonly status: "hidden" }
  | {
      readonly status: "ready";
      readonly result: Extract<ProviderFolderScanResult, { readonly status: "ready" }>;
    }
  | { readonly status: "failed" };

function formatProviders(providers: ReadonlyArray<DiscoveredFolderProvider>): string {
  return providers.map((provider) => PROVIDER_LABELS[provider] ?? provider).join(", ");
}

function formatSessionCount(count: number): string {
  return count === 1 ? "1 session" : `${String(count)} sessions`;
}

function formatLastActivity(isoTimestamp: string): string {
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) return "";
  const date = new Date(parsed);
  return date.toLocaleDateString(interfaceLocale, { month: "short", day: "numeric" });
}

function formatFolderMeta(folder: DiscoveredProviderFolder, requireGitRepository: boolean): string {
  const parts: string[] = [];
  if (folder.alreadyImported) {
    parts.push("Already added");
  } else if (requireGitRepository && !folder.isGitRepository) {
    parts.push("Not a Git repository — use Choose a folder… to initialize Git");
  }
  parts.push(formatProviders(folder.providers));
  parts.push(formatSessionCount(folder.sessionCount));
  const activity = formatLastActivity(folder.lastActivityAt);
  if (activity !== "") parts.push(activity);
  return parts.join(" · ");
}

/**
 * Give clones inside one remote group unique display labels when multiple
 * clones share the same directory basename, without exposing host paths.
 */
function cloneDisplayLabels(
  folders: ReadonlyArray<DiscoveredProviderFolder>,
): ReadonlyArray<string> {
  const totals = new Map<string, number>();
  for (const folder of folders) {
    totals.set(folder.folderName, (totals.get(folder.folderName) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return folders.map((folder) => {
    const count = totals.get(folder.folderName) ?? 1;
    if (count <= 1) return folder.folderName;
    const ordinal = (seen.get(folder.folderName) ?? 0) + 1;
    seen.set(folder.folderName, ordinal);
    return `${folder.folderName} (${String(ordinal)})`;
  });
}

function stoppedEarlyCopy(reason: ProviderFolderScanStopReason | undefined): string {
  if (reason === "file-limit") {
    return "The scan stopped early after reaching its file limit, so some older folders may not be listed. You can still choose any folder below.";
  }
  if (reason === "entry-limit") {
    return "The scan stopped early after reaching its folder limit, so some folders may not be listed. You can still choose any folder below.";
  }
  if (reason === "time-limit") {
    return "The scan stopped early after reaching its time limit, so some folders may not be listed. You can still choose any folder below.";
  }
  return "The scan stopped early, so some folders may not be listed. You can still choose any folder below.";
}

function markFoldersImported(
  groups: ReadonlyArray<DiscoveredProviderFolderGroup>,
  importedIds: ReadonlySet<string>,
): ReadonlyArray<DiscoveredProviderFolderGroup> {
  return groups.map((group) => {
    const updated = group.folders.map((folder) =>
      importedIds.has(String(folder.id)) ? { ...folder, alreadyImported: true } : folder,
    );
    const [first, ...rest] = updated;
    if (first === undefined) return group;
    return { ...group, folders: [first, ...rest] };
  });
}

function batchFolderIds(
  ids: ReadonlyArray<DiscoveredProviderFolderId>,
): ReadonlyArray<readonly [DiscoveredProviderFolderId, ...DiscoveredProviderFolderId[]]> {
  const batches: Array<readonly [DiscoveredProviderFolderId, ...DiscoveredProviderFolderId[]]> = [];
  for (let offset = 0; offset < ids.length; offset += MAX_IMPORTED_PROVIDER_FOLDERS) {
    const slice = ids.slice(offset, offset + MAX_IMPORTED_PROVIDER_FOLDERS);
    const [first, ...rest] = slice;
    if (first !== undefined) batches.push([first, ...rest]);
  }
  return batches;
}

/**
 * The folder the first task works in.
 *
 * Choosing one opens the same Project create surface as the empty Work and
 * Code pages, so first run grants nothing that surface would not, and making
 * the folder a Git repository stays the explicit choice it is there. That
 * surface conceals first run and returns here when it closes.
 *
 * In Code mode (outside Strict), this step also offers a read-only scan of
 * folders the person's providers already used, importing only ticked opaque
 * IDs as Projects through the existing Project create path and receipts.
 */
export function FirstRunProjectStep(props: FirstRunProjectStepProps) {
  const metaPrefix = useId();
  const hasProjects = props.projects.length > 0;
  const providerScan = props.providerFolderScan;
  const providerScanRef = useRef(providerScan);
  providerScanRef.current = providerScan;
  const onImportingChangeRef = useRef(props.onImportingChange);
  onImportingChangeRef.current = props.onImportingChange;
  const scanAllowed =
    props.mode === THREAD_ROUTE.checkout && providerScan !== undefined && !providerScan.strict;

  const [scanState, setScanState] = useState<ScanState>({ status: "idle" });
  const [tickedIds, setTickedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState<string>();
  const scanControllerRef = useRef<AbortController | undefined>(undefined);
  const scanSeqRef = useRef(0);
  const [showAll, setShowAll] = useState(false);

  const cancelActiveScan = useCallback(() => {
    scanSeqRef.current += 1;
    scanControllerRef.current?.abort();
    scanControllerRef.current = undefined;
  }, []);

  const runScan = useCallback(async () => {
    const active = providerScanRef.current;
    if (active === undefined || active.strict) return;
    scanControllerRef.current?.abort();
    const controller = new AbortController();
    scanControllerRef.current = controller;
    const seq = scanSeqRef.current + 1;
    scanSeqRef.current = seq;
    setScanState({ status: "scanning" });
    setImportNotice(undefined);
    try {
      const result = await active.scan(controller.signal);
      if (controller.signal.aborted || scanSeqRef.current !== seq) return;
      if (result.status === "hidden") {
        setScanState({ status: "hidden" });
        setTickedIds(new Set());
        return;
      }
      setScanState({ status: "ready", result });
      setTickedIds(new Set());
    } catch {
      if (controller.signal.aborted || scanSeqRef.current !== seq) return;
      setScanState({ status: "failed" });
    } finally {
      if (scanControllerRef.current === controller) {
        scanControllerRef.current = undefined;
      }
    }
  }, []);

  useEffect(() => {
    if (!scanAllowed) {
      cancelActiveScan();
      setScanState({ status: "idle" });
      setTickedIds(new Set());
      return;
    }
    void runScan();
    return () => {
      cancelActiveScan();
    };
  }, [scanAllowed, runScan, cancelActiveScan]);

  useEffect(() => {
    return () => {
      onImportingChangeRef.current?.(false);
    };
  }, []);

  function toggleFolder(id: DiscoveredProviderFolderId, checked: boolean): void {
    setTickedIds((previous) => {
      const next = new Set(previous);
      if (checked) {
        next.add(String(id));
      } else {
        next.delete(String(id));
      }
      return next;
    });
  }

  async function handleImport(): Promise<void> {
    if (providerScan === undefined || scanState.status !== "ready" || importing) return;
    const requireGit = scanState.result.requireGitRepository;
    const allFolders = scanState.result.groups.flatMap((group) => group.folders);
    const chosen = allFolders
      .filter(
        (folder) =>
          !folder.alreadyImported &&
          (!requireGit || folder.isGitRepository) &&
          tickedIds.has(String(folder.id)),
      )
      .map((folder) => folder.id);
    const batches = batchFolderIds(chosen);
    if (batches.length === 0) return;

    setImporting(true);
    onImportingChangeRef.current?.(true);
    setImportNotice(undefined);
    try {
      const aggregated: ImportedProviderFolderOutcome[] = [];
      let strictRefused = false;
      for (const batch of batches) {
        const outcome = await providerScan.importFolders(batch);
        if (outcome.status === "refused") {
          if (outcome.reason === "strict") {
            strictRefused = true;
            setScanState({ status: "hidden" });
            setTickedIds(new Set());
          } else {
            setImportNotice(outcome.message);
          }
          break;
        }
        aggregated.push(...outcome.results);
        if (outcome.results.some((item) => item.status === "refused" && item.reason === "strict")) {
          strictRefused = true;
          setScanState({ status: "hidden" });
          setTickedIds(new Set());
          break;
        }
      }
      if (strictRefused || aggregated.length === 0) return;

      const importedIds = new Set(
        aggregated
          .filter((item) => item.status === "created" || item.status === "already-imported")
          .map((item) => String(item.folderId)),
      );
      const createdCount = aggregated.filter((item) => item.status === "created").length;
      const refusedCount = aggregated.filter((item) => item.status === "refused").length;

      setScanState((previous) =>
        previous.status === "ready"
          ? {
              status: "ready",
              result: {
                ...previous.result,
                groups: markFoldersImported(previous.result.groups, importedIds),
              },
            }
          : previous,
      );
      setTickedIds((previous) => {
        const next = new Set(previous);
        for (const id of importedIds) next.delete(id);
        return next;
      });
      if (createdCount > 0 && refusedCount === 0) {
        setImportNotice(
          createdCount === 1 ? "Imported 1 Project." : `Imported ${String(createdCount)} Projects.`,
        );
      } else if (createdCount > 0 && refusedCount > 0) {
        setImportNotice(
          `Imported ${String(createdCount)} ${createdCount === 1 ? "Project" : "Projects"}. ${String(refusedCount)} could not be imported.`,
        );
      } else if (refusedCount > 0) {
        const firstRefusal = aggregated.find((item) => item.status === "refused");
        setImportNotice(
          firstRefusal?.status === "refused"
            ? firstRefusal.message
            : "Selected folders could not be imported.",
        );
      }
    } catch {
      setImportNotice("Could not import the selected folders.");
    } finally {
      setImporting(false);
      onImportingChangeRef.current?.(false);
    }
  }

  const readyGroups = scanState.status === "ready" ? scanState.result.groups : [];
  const requireGitRepository =
    scanState.status === "ready" ? scanState.result.requireGitRepository : false;
  const showScanSection =
    scanAllowed &&
    (scanState.status === "scanning" ||
      scanState.status === "failed" ||
      (scanState.status === "ready" && (readyGroups.length > 0 || scanState.result.stoppedEarly)));

  const folderRow = (folder: DiscoveredProviderFolder, name: string, label: string) => {
    const needsGit = requireGitRepository && !folder.isGitRepository;
    const metaId = `${metaPrefix}-${String(folder.id)}`;
    return (
      <label className="first-run__folder">
        <OctantCheckbox
          aria-describedby={metaId}
          aria-label={label}
          checked={folder.alreadyImported || tickedIds.has(String(folder.id))}
          disabled={folder.alreadyImported || needsGit || importing}
          onChange={(event) => toggleFolder(folder.id, event.target.checked)}
        />
        <span className="first-run__row-name">{name}</span>
        <span className="first-run__row-note" id={metaId}>
          {formatFolderMeta(folder, requireGitRepository)}
        </span>
      </label>
    );
  };

  const tickedCount = tickedIds.size;
  const importButtonLabel = importing
    ? "Importing…"
    : tickedCount === 1
      ? "Import 1 Project"
      : tickedCount > 1
        ? `Import ${String(tickedCount)} Projects`
        : "Import selected";

  const choices = [
    ...(props.allowNoProject
      ? [
          {
            id: NO_PROJECT,
            name: "No Project",
            note: "Octant creates a private folder when you send your first message.",
          },
        ]
      : []),
    ...props.projects.map((project) => ({
      id: String(project.id),
      name: project.name,
      note: undefined,
    })),
  ];
  const chosen =
    props.selectedProjectId === undefined ? NO_PROJECT : String(props.selectedProjectId);
  // The chosen one is in view, also where it stands among the folded ones.
  const shown = showAll
    ? choices
    : choices.filter((choice, index) => index < CHOICES_SHOWN || choice.id === chosen);
  const folded = choices.length - shown.length;
  const FoldIcon = showAll ? ChevronUp : ChevronDown;

  return (
    <div className="first-run__step">
      <div className="first-run__intro">
        <p>
          {props.allowNoProject
            ? "A Project is a folder your agents work in. You can start without one."
            : "Choose a folder for your first thread. Your access settings stay the same."}
        </p>
      </div>

      <div>
        {choices.length === 0 ? null : (
          <OctantRadioGroup
            aria-label="First thread folder"
            className="first-run__rows first-run__choices"
            disabled={importing}
            onValueChange={(next) =>
              props.onSelectProject(
                props.projects.find((project) => String(project.id) === next)?.id,
              )
            }
            value={chosen}
          >
            {shown.map((choice) => (
              // The whole line is the choice, and so is what the focus ring goes round.
              <OctantRadioGroupItem
                aria-label={choice.name}
                className="first-run__row"
                key={choice.id}
                value={choice.id}
              >
                <span aria-hidden="true" className="first-run__row-icon">
                  {choice.id === NO_PROJECT ? <MessageSquare size={16} /> : <Folder size={16} />}
                </span>
                <span className="first-run__row-words">
                  <span className="first-run__row-name">{choice.name}</span>
                  {choice.note === undefined ? null : (
                    <span className="first-run__row-note">{choice.note}</span>
                  )}
                </span>
                <span aria-hidden="true" className="first-run__row-control">
                  {choice.id === chosen ? <Check size={16} /> : null}
                </span>
              </OctantRadioGroupItem>
            ))}
          </OctantRadioGroup>
        )}
        <div className="first-run__under">
          {folded > 0 || showAll ? (
            <OctantButton
              aria-expanded={showAll}
              aria-label={showAll ? "Fewer Projects" : `${String(folded)} more Projects`}
              onClick={() => setShowAll((current) => !current)}
              type="button"
              variant="ghost"
            >
              {showAll ? "Fewer" : `${String(folded)} more`}
              <FoldIcon aria-hidden="true" size={16} />
            </OctantButton>
          ) : null}
          <span className="first-run__gap" />
          <OctantButton
            disabled={importing}
            onClick={props.onChooseFolder}
            type="button"
            variant={choices.length === 0 ? "secondary" : "ghost"}
          >
            <FolderPlus aria-hidden="true" size={16} />
            {hasProjects ? "Add another folder" : "Choose a folder…"}
          </OctantButton>
        </div>
      </div>

      {showScanSection ? (
        <section aria-label="Folders from your providers" className="first-run__found">
          <header className="first-run__part">
            <h4>Folders from your providers</h4>
            {scanState.status === "scanning" ? (
              <span role="status">Looking…</span>
            ) : (
              <OctantButton
                disabled={importing}
                onClick={() => void runScan()}
                size="sm"
                type="button"
                variant="ghost"
              >
                Scan again
              </OctantButton>
            )}
            {readyGroups.length > 0 ? (
              <OctantButton
                disabled={tickedCount === 0 || importing}
                onClick={() => void handleImport()}
                size="sm"
                type="button"
                variant="secondary"
              >
                {importButtonLabel}
              </OctantButton>
            ) : null}
          </header>
          {scanState.status === "failed" ? (
            <p className="first-run__caveat" role="status">
              Could not scan provider folders on this computer.
            </p>
          ) : null}
          {importNotice === undefined ? null : (
            <p className="first-run__caveat" role="status">
              {importNotice}
            </p>
          )}
          {scanState.status === "ready" ? (
            <>
              <p className="first-run__caveat">
                Select folders to add as Projects at your first-run access level. This scan reads
                provider session lists only. It leaves conversations and files in place.
              </p>
              {scanState.result.stoppedEarly ? (
                <p className="first-run__caveat" role="note">
                  {stoppedEarlyCopy(scanState.result.stoppedEarlyReason)}
                </p>
              ) : null}
              {readyGroups.length > 0 ? (
                <ul aria-label="Discovered provider folders" className="first-run__folders">
                  {readyGroups.map((group) => {
                    const [single] = group.folders;
                    if (group.folders.length === 1)
                      return (
                        <li key={String(single.id)}>
                          {folderRow(single, group.label, group.label)}
                        </li>
                      );
                    const cloneLabels = cloneDisplayLabels(group.folders);
                    return (
                      <li key={`${group.label}:${String(single.id)}`}>
                        <div className="first-run__folder-group">
                          <span className="first-run__row-name">{group.label}</span>
                          <span className="first-run__row-note">
                            {`${String(group.folders.length)} clones · ${formatProviders(group.providers)} · ${formatSessionCount(group.sessionCount)}`}
                          </span>
                        </div>
                        <ul aria-label={`Clones of ${group.label}`} className="first-run__folders">
                          {group.folders.map((clone, index) => {
                            const name = cloneLabels[index] ?? clone.folderName;
                            return (
                              <li key={String(clone.id)}>
                                {folderRow(clone, name, `${group.label} (${name})`)}
                              </li>
                            );
                          })}
                        </ul>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
