import "../styles/folder-picker.css";
import type {
  FolderBrowseMode,
  FolderBrowseResult,
  FolderCandidate,
  FolderCandidateId,
} from "@octant/contracts/folder-browse";
import type { HostId } from "@octant/contracts/host";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import { ChevronRight, FolderOpen, GitBranch, House, Search, X } from "../ui/icons";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantListbox, OctantListboxOption } from "../ui/base/OctantListbox";
import { OctantAlert } from "../ui/base/OctantAlert";
import type { ChosenFolder } from "./addSeveralFolders";

export interface FolderPickerProps {
  /**
   * The host's browser. `select` is only needed to bind a Project root; a
   * picker that reports candidates itself takes `onSelectCandidate` instead and
   * never asks the host to bind anything.
   */
  readonly client: Pick<FolderBrowseClient, "browse"> & Partial<Pick<FolderBrowseClient, "select">>;
  readonly mode: FolderBrowseMode;
  readonly hostId: string;
  /** Needed only to bind a Project root; a candidate picker omits it. */
  readonly onSelect?: (
    receiptId: string,
    displayName: string,
    selection?: { readonly initializeGit?: boolean },
  ) => void;
  /**
   * Report the chosen candidate to the caller instead of binding it as a
   * Project root — for a choice that is not a binding, like an export folder.
   */
  readonly onSelectCandidate?: (candidate: FolderCandidate) => void;
  readonly onCancel: () => void;
  /** Overrides the mode-derived title, e.g. when browsing for a clone destination. */
  readonly title?: string;
  readonly hint?: string;
  /** Defaults to on for Code; the clone destination browser has no Git checkbox. */
  readonly showGitInit?: boolean;
  /**
   * Whether the header names the mode above the title. Defaults to on; a
   * picker that is not binding a Project, such as the sync folder, hides it.
   */
  readonly showMode?: boolean;
  /**
   * Tick several folders instead of selecting one. On confirm the host binds
   * each ticked folder and every outcome is reported at once; a folder the
   * host refuses is named, not dropped. Needs `client.select`.
   */
  readonly several?: {
    readonly max: number;
    readonly onChoose: (folders: ReadonlyArray<ChosenFolder>) => void;
  };
}

type PickerStatus = "loading" | "ready" | "error";

/**
 * Host folder browser for Code/Work Project binding. Any directory can be
 * selected in either mode; Git status is shown as information only.
 */
export function FolderPicker(props: FolderPickerProps) {
  const titleId = useId();
  const hintId = useId();
  const [status, setStatus] = useState<PickerStatus>("loading");
  const [result, setResult] = useState<FolderBrowseResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [searchInput, setSearchInput] = useState("");
  const [searching, setSearching] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [initializeGit, setInitializeGit] = useState(true);
  const [folderTrail, setFolderTrail] = useState<ReadonlyArray<FolderCandidate>>([]);
  // Ticks survive moving between folders, so one pick can gather from several.
  const [ticked, setTicked] = useState<ReadonlyMap<string, FolderCandidate>>(new Map());
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);
  const parentCandidateIdRef = useRef<string | undefined>(undefined);
  // Retry must re-issue the exact request that failed, not reset to the root.
  const lastRequestRef = useRef<{
    parentCandidateId: string | undefined;
    search: string | undefined;
  }>({ parentCandidateId: undefined, search: undefined });

  const load = useCallback(
    async (parentCandidateId?: string, search?: string) => {
      lastRequestRef.current = { parentCandidateId, search };
      setStatus("loading");
      setErrorMessage(undefined);
      try {
        const browseResult = await props.client.browse({
          hostId: props.hostId as HostId,
          mode: props.mode,
          ...(parentCandidateId !== undefined
            ? { parentCandidateId: parentCandidateId as FolderCandidateId }
            : {}),
          ...(search !== undefined && search.trim() !== "" ? { search: search.trim() } : {}),
        });
        if (!mounted.current) return;
        parentCandidateIdRef.current = parentCandidateId;
        setResult(browseResult);
        setStatus("ready");
      } catch (error) {
        if (!mounted.current) return;
        const message = error instanceof Error ? error.message : "Cannot browse folders.";
        setErrorMessage(message);
        setStatus("error");
      }
    },
    [props.client, props.hostId, props.mode],
  );

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      if (searchTimer.current !== undefined) clearTimeout(searchTimer.current);
    };
  }, [load]);

  function clearSearchTimer() {
    if (searchTimer.current !== undefined) clearTimeout(searchTimer.current);
  }

  function handleSearchChange(value: string) {
    setSearchInput(value);
    clearSearchTimer();
    searchTimer.current = setTimeout(() => {
      setSearching(true);
      void load(parentCandidateIdRef.current, value).finally(() => {
        if (mounted.current) setSearching(false);
      });
    }, 300);
  }

  function navigateInto(candidate: FolderCandidate) {
    clearSearchTimer();
    setSearchInput("");
    setFolderTrail((current) => [...current, candidate]);
    void load(candidate.candidateId);
  }

  async function selectCandidate(candidate: FolderCandidate) {
    if (!candidate.isSelectable || selecting) return;
    if (props.onSelectCandidate !== undefined) {
      props.onSelectCandidate(candidate);
      return;
    }
    const select = props.client.select;
    if (select === undefined) return;
    setSelecting(true);
    setErrorMessage(undefined);
    try {
      const selection = await select({
        hostId: props.hostId as HostId,
        mode: props.mode,
        candidateId: candidate.candidateId as FolderCandidateId,
      });
      props.onSelect?.(
        selection.receiptId,
        selection.displayName,
        props.mode === "code" ? { initializeGit } : undefined,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Cannot select folder.";
      setErrorMessage(message);
      setSelecting(false);
    }
  }

  function toggleTicked(candidate: FolderCandidate, tick: boolean) {
    setTicked((current) => {
      const next = new Map(current);
      if (tick) next.set(String(candidate.candidateId), candidate);
      else next.delete(String(candidate.candidateId));
      return next;
    });
  }

  function tickGitRepositoriesHere(candidates: ReadonlyArray<FolderCandidate>, max: number) {
    setTicked((current) => {
      const next = new Map(current);
      for (const candidate of candidates) {
        if (next.size >= max) break;
        if (candidate.isSelectable && candidate.isGitRepository) {
          next.set(String(candidate.candidateId), candidate);
        }
      }
      return next;
    });
  }

  async function chooseTicked() {
    const several = props.several;
    const select = props.client.select;
    if (several === undefined || select === undefined || selecting || ticked.size === 0) return;
    setSelecting(true);
    setErrorMessage(undefined);
    const chosen: ChosenFolder[] = [];
    for (const candidate of ticked.values()) {
      try {
        const selection = await select({
          hostId: props.hostId as HostId,
          mode: props.mode,
          candidateId: candidate.candidateId as FolderCandidateId,
        });
        chosen.push({
          status: "chosen",
          receiptId: selection.receiptId,
          displayName: selection.displayName,
        });
      } catch (error) {
        chosen.push({
          status: "refused",
          displayName: candidate.displayName,
          message: error instanceof Error ? error.message : "Cannot select folder.",
        });
      }
    }
    if (!mounted.current) return;
    several.onChoose(chosen);
  }

  function navigateToBreadcrumb(candidateId: FolderCandidateId) {
    clearSearchTimer();
    setSearchInput("");
    setFolderTrail((current) => {
      const index = current.findIndex((entry) => String(entry.candidateId) === String(candidateId));
      return index === -1 ? [] : current.slice(0, index + 1);
    });
    void load(candidateId);
  }

  const currentFolder = folderTrail.at(-1);

  function requestClose() {
    if (selecting) return;
    props.onCancel();
  }

  const several = props.several;
  const title = props.title ?? (props.mode === "work" ? "Add Work folder" : "Add Code folder");
  const hint =
    props.hint ??
    (several !== undefined
      ? `Tick the folders to add, up to ${String(several.max)}. Each becomes its own Project.`
      : props.mode === "code"
        ? "Navigate into a folder, then Select the directory to bind."
        : "Navigate into a folder, then Select the confined project root.");
  const gitRepositoriesHere =
    result?.candidates.filter(
      (candidate) =>
        candidate.isSelectable &&
        candidate.isGitRepository &&
        !ticked.has(String(candidate.candidateId)),
    ) ?? [];

  return (
    <OctantDialog
      className="folder-picker"
      describedBy={hintId}
      label={title}
      labelledBy={titleId}
      onClose={requestClose}
      open
    >
      <div className="folder-picker__header">
        <div>
          {props.showMode === false ? null : <span>{props.mode === "code" ? "Code" : "Work"}</span>}
          <h2 id={titleId}>{title}</h2>
        </div>
        <OctantButton
          aria-label="Cancel"
          disabled={selecting}
          onClick={requestClose}
          size="icon"
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </OctantButton>
      </div>
      <p className="folder-picker__hint" id={hintId}>
        {hint}
      </p>
      <div className="folder-picker__search">
        <Search aria-hidden="true" size={16} />
        <OctantInput
          aria-label="Search folders"
          onChange={(e) => handleSearchChange(e.target.value)}
          placeholder="Search folders…"
          type="search"
          value={searchInput}
        />
      </div>
      {result !== null && result.breadcrumbs.length > 0 ? (
        <nav aria-label="Breadcrumb" className="folder-picker__breadcrumbs">
          {result.breadcrumbs.map((crumb, i) => {
            const candidateId = crumb.candidateId;
            return (
              <span
                className="folder-picker__breadcrumb-wrap"
                key={`${candidateId ?? "current"}-${crumb.label}-${i}`}
              >
                {i > 0 ? <ChevronRight aria-hidden="true" size={12} /> : null}
                {candidateId === undefined ? (
                  <span
                    aria-current="page"
                    className="folder-picker__breadcrumb folder-picker__breadcrumb--current"
                  >
                    {i === 0 ? <House aria-hidden="true" size={12} /> : null}
                    <span>{crumb.label}</span>
                  </span>
                ) : (
                  <OctantButton
                    className="folder-picker__breadcrumb"
                    onClick={() => navigateToBreadcrumb(candidateId)}
                    type="button"
                    variant="bare"
                  >
                    {i === 0 ? <House aria-hidden="true" size={12} /> : null}
                    <span>{crumb.label}</span>
                  </OctantButton>
                )}
              </span>
            );
          })}
        </nav>
      ) : null}
      {several !== undefined && status === "ready" && gitRepositoriesHere.length > 0 ? (
        <div className="folder-picker__tick-row">
          <OctantButton
            disabled={selecting || ticked.size >= several.max}
            onClick={() => tickGitRepositoriesHere(gitRepositoriesHere, several.max)}
            size="sm"
            type="button"
            variant="outline"
          >
            {gitRepositoriesHere.length === 1
              ? "Tick the Git repository here"
              : `Tick the ${String(gitRepositoriesHere.length)} Git repositories here`}
          </OctantButton>
        </div>
      ) : null}
      <OctantListbox
        aria-label="Folders"
        className="folder-picker__list"
        itemSelector=".folder-picker__item-nav"
        navigation="roving"
      >
        {status === "loading" || searching ? (
          <p className="folder-picker__status" role="status">
            Loading…
          </p>
        ) : status === "error" ? (
          <div className="folder-picker__status folder-picker__status--error">
            <p>{errorMessage}</p>
            <OctantButton
              onClick={() => {
                const last = lastRequestRef.current;
                void load(last.parentCandidateId, last.search);
              }}
              type="button"
              variant="outline"
            >
              Retry
            </OctantButton>
          </div>
        ) : result !== null && result.candidates.length === 0 ? (
          <p className="folder-picker__status">No folders found.</p>
        ) : result !== null ? (
          result.candidates.map((candidate) => (
            <OctantListboxOption
              aria-disabled={false}
              as="div"
              className={`folder-picker__item${candidate.isSelectable ? "" : " folder-picker__item--disabled"}`}
              key={candidate.candidateId}
              selected={false}
              title={candidate.unselectableReason}
            >
              <OctantButton
                className="folder-picker__item-nav"
                onClick={() => navigateInto(candidate)}
                type="button"
                variant="bare"
              >
                {candidate.isGitRepository ? (
                  <GitBranch aria-hidden="true" size={16} />
                ) : (
                  <FolderOpen aria-hidden="true" size={16} />
                )}
                <span className="folder-picker__item-name">{candidate.displayName}</span>
                {props.mode === "code" && !candidate.isGitRepository ? (
                  <OctantStatusChip tone="neutral">Not a git repo</OctantStatusChip>
                ) : null}
              </OctantButton>
              {candidate.isSelectable && several !== undefined ? (
                <OctantCheckbox
                  aria-label={`Add ${candidate.displayName}`}
                  checked={ticked.has(String(candidate.candidateId))}
                  className="folder-picker__item-tick"
                  disabled={
                    selecting ||
                    (!ticked.has(String(candidate.candidateId)) && ticked.size >= several.max)
                  }
                  onChange={(event) => toggleTicked(candidate, event.target.checked)}
                />
              ) : candidate.isSelectable ? (
                <OctantButton
                  className="folder-picker__item-select"
                  disabled={selecting}
                  onClick={() => void selectCandidate(candidate)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Select
                </OctantButton>
              ) : (
                <OctantButton
                  className="folder-picker__item-open"
                  onClick={() => navigateInto(candidate)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Open
                </OctantButton>
              )}
            </OctantListboxOption>
          ))
        ) : null}
      </OctantListbox>
      {errorMessage === undefined || status === "error" ? null : (
        <OctantAlert className="folder-picker__error" tone="danger">
          {errorMessage}
        </OctantAlert>
      )}
      {props.mode === "code" && props.showGitInit !== false && several === undefined ? (
        <label className="folder-picker__git-init" htmlFor="folder-picker-initialize-git">
          <OctantCheckbox
            checked={initializeGit}
            disabled={selecting}
            id="folder-picker-initialize-git"
            onChange={(event) => setInitializeGit(event.target.checked)}
          />
          <span>Initialize as a Git repository when needed</span>
        </label>
      ) : null}
      <div className="folder-picker__actions">
        <OctantButton
          className="project-button project-button--quiet"
          disabled={selecting}
          onClick={requestClose}
          type="button"
          variant="secondary"
        >
          Cancel
        </OctantButton>
        {several !== undefined ? (
          <OctantButton
            disabled={selecting || ticked.size === 0}
            onClick={() => void chooseTicked()}
            type="button"
            variant="solid"
          >
            {selecting
              ? "Adding…"
              : ticked.size === 1
                ? "Add 1 folder"
                : `Add ${String(ticked.size)} folders`}
          </OctantButton>
        ) : status === "ready" && currentFolder !== undefined && currentFolder.isSelectable ? (
          <OctantButton
            disabled={selecting}
            onClick={() => void selectCandidate(currentFolder)}
            type="button"
            variant="solid"
          >
            Select this folder
          </OctantButton>
        ) : null}
      </div>
    </OctantDialog>
  );
}
