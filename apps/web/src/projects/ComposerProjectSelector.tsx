import { isApplePlatform } from "../platform";
import { homeRelativePath } from "../lib/homeRelativePath";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import type { ProjectId } from "@octant/contracts/projects";
import { ArrowLeft, Check, Folder, FolderOpen, FolderPlus, Monitor, Search } from "../ui/icons";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  Fragment,
} from "react";
import { OctantButton } from "../ui/base/OctantButton";
import {
  OctantListbox,
  OctantListboxInput,
  OctantListboxOption,
  useOctantListbox,
} from "../ui/base/OctantListbox";
import { OctantPopover } from "../ui/base/OctantPopover";
import { ProjectMark } from "./ProjectMark";

const GitHubRepositoryOnboardingFlow = lazy(() =>
  import("../checkout/GitHubRepositoryOnboarding").then((module) => ({
    default: module.GitHubRepositoryOnboardingFlow,
  })),
);

/**
 * The Project picker distinguishes a private folder made on send from the
 * shared default folder provisioned when its row is chosen.
 */
export type ComposerProjectEntry =
  | {
      readonly kind: "saved-project";
      readonly projectId: ProjectId;
      readonly displayName: string;
      readonly rootPath: string;
    }
  | { readonly kind: "unfiled"; readonly clearSelection?: boolean }
  | { readonly kind: "scratch-folder" }
  | { readonly kind: "add-folder" }
  /** A checkout Project bound to a folder on one of the person's servers, listed with where it is. */
  | {
      readonly kind: "server-project";
      readonly projectId: ProjectId;
      readonly displayName: string;
      /** `alias:folder`. */
      readonly location: string;
    }
  | {
      readonly kind: "default-folder";
      readonly rootPath: string;
      /** Code keeps this visible while its opt-in setting is disabled. */
      readonly disabled?: boolean;
      readonly disabledReason?: string;
    };

/** The Project the composer will start the thread in, if the person picked one. */
export interface ComposerProjectSelection {
  readonly projectId: ProjectId;
  readonly displayName: string;
}

/**
 * What "Add Project from GitHub repository" needs: the catalogue to pick
 * from, the managed-clone client, and the way a binding receipt becomes a
 * Project. Absent when the host has no GitHub clients, and the row with it.
 */
export interface ComposerProjectGithubSource {
  readonly client: GithubClient;
  readonly cloneClient: GithubCloneClient;
  readonly hostName: string;
  readonly createProject: (name: string, receiptId: string) => Promise<string | undefined>;
  readonly onProjectCreated: (projectId: string, name: string) => void;
}

export interface ComposerProjectSelectorProps {
  readonly entries: ReadonlyArray<ComposerProjectEntry>;
  readonly emphasize?: boolean;
  readonly selection?: ComposerProjectSelection;
  readonly onSelect: (entry: ComposerProjectEntry) => void;
  readonly onAddFolder: () => void;
  readonly onOpenCheckoutSettings?: () => void;
  readonly github?: ComposerProjectGithubSource;
  readonly disabled?: boolean;
  /**
   * "line" is the quiet control among where a thread starts. "question" is the
   * chosen Project's name standing in the start screen's own sentence, in its
   * type and without a mark.
   */
  readonly presentation?: "line" | "question";
  /** Told when the menu opens and when it has closed. */
  readonly onOpenChange?: (open: boolean) => void;
}

type MenuEntry = ComposerProjectEntry | { readonly kind: "add-github" };

/**
 * A search field appears only when the list is long enough to need one: with
 * seven Projects or fewer every row is on screen without scrolling, and a
 * field over them only adds a stop and a row of height (maintainer request,
 * 2026-11-16).
 */
const SEARCH_PROJECT_THRESHOLD = 7;

export const NEW_PROJECT_FROM_FOLDER_LABEL = "Add Project from folder…";
export const NEW_PROJECT_FROM_GITHUB_LABEL = "Add Project from GitHub repository…";
const NO_PROJECT_LABEL = "No Project";

/**
 * The composer's one Project menu: saved Projects (searchable once there are
 * many), then the ways to make a new one. It is the shared popover float, so
 * it carries the same face, motion, outside press and focus return as every
 * other popup. Choosing GitHub swaps the menu's body for the managed-clone
 * flow in place, so the composer never grows a second repository control
 * beside the Project.
 */
export function ComposerProjectSelector(props: ComposerProjectSelectorProps) {
  const [open, setOpen] = useState(false);
  const inQuestion = props.presentation === "question";
  const place = useRef<HTMLSpanElement>(null);
  // A place chosen is a step on the way to writing, so the keyboard goes back
  // to the prompt and not to this button. A finger keeps the button: focus in
  // the prompt would bring up the phone's own keyboard.
  const prompt = useRef<HTMLElement | null>(null);
  const changeOpen = (next: boolean) => {
    setOpen(next);
    props.onOpenChange?.(next);
  };
  const selectionLabel =
    props.selection?.displayName ??
    (props.entries.some((entry) => entry.kind === "unfiled" || entry.kind === "scratch-folder")
      ? NO_PROJECT_LABEL
      : "Choose a Project");

  return (
    <span className="composer-folder-selector" ref={place}>
      <OctantPopover
        align={inQuestion ? "center" : "start"}
        className="composer-folder-selector__menu"
        onOpenChange={(next) => {
          if (next) prompt.current = null;
          changeOpen(next);
        }}
        open={open}
        returnFocus={prompt}
        // Under its button, where the start screen has its room; the popover
        // turns it over only when there is none below. Preferring the top put
        // a short list over the screen's own question.
        side="bottom"
        title="Choose a Project"
        trigger={
          inQuestion ? (
            <span className="welcome__project" title={selectionLabel}>
              {selectionLabel}
            </span>
          ) : (
            // The same quiet control as "where this thread works" beside it: a
            // mark and a name.
            <>
              <ProjectMark
                name={selectionLabel}
                {...(props.selection === undefined
                  ? {}
                  : { projectId: String(props.selection.projectId) })}
              />
              <span className="composer-folder-selector__label">{selectionLabel}</span>
            </>
          )
        }
        triggerClassName={
          inQuestion ? "welcome__project-trigger" : "composer-folder-selector__trigger"
        }
        triggerLabel={`Project: ${selectionLabel}`}
        // The one thing left to choose before sending takes the primary ink.
        {...(props.emphasize === true ? { triggerDataAttributes: { "data-needed": true } } : {})}
        {...(inQuestion ? {} : { triggerVariant: "ghost" as const })}
        {...(props.disabled === undefined ? {} : { triggerDisabled: props.disabled })}
      >
        <ProjectMenu
          {...props}
          close={() => changeOpen(false)}
          onSelect={(entry) => {
            if (window.matchMedia?.("(pointer: coarse)").matches !== true) {
              prompt.current =
                place.current
                  ?.closest(".welcome, .composer")
                  ?.querySelector<HTMLElement>(".composer-input") ?? null;
            }
            props.onSelect(entry);
          }}
        />
      </OctantPopover>
    </span>
  );
}

/** Mounted only while the popup is open, so every open starts from a clean search and view. */
function ProjectMenu(props: ComposerProjectSelectorProps & { readonly close: () => void }) {
  const { github, close } = props;
  const [view, setView] = useState<"projects" | "github">("projects");
  const [query, setQuery] = useState("");
  // The menu is as tall as its content is when it opens and stays that tall:
  // typing in the search, a list that arrives late and the swap to the GitHub
  // flow scroll inside the frame instead of resizing the menu.
  const [frameHeight, setFrameHeight] = useState<number>();
  const bodyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const projectsLabelId = `${listboxId}-projects`;
  const serversLabelId = `${listboxId}-servers`;

  const projectCount = props.entries.filter(
    (entry) => entry.kind === "saved-project" || entry.kind === "server-project",
  ).length;
  const searchShown = projectCount > SEARCH_PROJECT_THRESHOLD;
  // Both groups are labelled only when both exist; a lone group reads fine
  // without a label over it.
  const labelGroups =
    props.entries.some((entry) => entry.kind === "saved-project") &&
    props.entries.some((entry) => entry.kind === "server-project");

  const savedEntries = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    return props.entries.filter(
      (entry): entry is Extract<ComposerProjectEntry, { kind: "saved-project" }> =>
        entry.kind === "saved-project" &&
        (trimmed === "" ||
          entry.displayName.toLowerCase().includes(trimmed) ||
          entry.rootPath.toLowerCase().includes(trimmed)),
    );
  }, [props.entries, query]);
  const serverEntries = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    return props.entries.filter(
      (entry): entry is Extract<ComposerProjectEntry, { kind: "server-project" }> =>
        entry.kind === "server-project" &&
        (trimmed === "" ||
          entry.displayName.toLowerCase().includes(trimmed) ||
          entry.location.toLowerCase().includes(trimmed)),
    );
  }, [props.entries, query]);
  const actionEntries = useMemo((): ReadonlyArray<MenuEntry> => {
    const actions: MenuEntry[] = props.entries.filter(
      (entry) =>
        entry.kind === "unfiled" ||
        entry.kind === "scratch-folder" ||
        entry.kind === "default-folder" ||
        entry.kind === "add-folder",
    );
    if (github !== undefined) actions.push({ kind: "add-github" });
    return actions;
  }, [github, props.entries]);
  const flatEntries = useMemo(
    (): ReadonlyArray<MenuEntry> => [...savedEntries, ...serverEntries, ...actionEntries],
    [actionEntries, savedEntries, serverEntries],
  );

  const isChosen = useCallback(
    (entry: MenuEntry) => {
      if (entry.kind === "saved-project" || entry.kind === "server-project") {
        return String(entry.projectId) === String(props.selection?.projectId);
      }
      return (
        (entry.kind === "unfiled" || entry.kind === "scratch-folder") &&
        props.selection === undefined
      );
    },
    [props.selection],
  );

  // Opening starts on the chosen Project; with none chosen, on the first row,
  // or in the search field when there is one.
  const [activeIndex, setActiveIndex] = useState(() => {
    const chosen = flatEntries.findIndex(isChosen);
    if (chosen >= 0) return chosen;
    return searchShown ? -1 : 0;
  });

  // The highlight follows the keyboard only. Drawn from the moment the list
  // opened, the chosen row read as a filled, pressed row before anything was
  // pressed (2026-11-17); the pointer has its own hover fill.
  const [keyboardMoved, setKeyboardMoved] = useState(false);

  const activate = useCallback(
    (entry: MenuEntry) => {
      if (entry.kind === "add-github") {
        setView("github");
        setActiveIndex(-1);
        return;
      }
      if (entry.kind === "default-folder" && entry.disabled === true) return;
      if (entry.kind === "add-folder") props.onAddFolder();
      else props.onSelect(entry);
      close();
    },
    [close, props],
  );

  const listbox = useOctantListbox({
    activeIndex,
    allowHomeEnd: (event) => event.target !== searchRef.current,
    allowSpaceActivate: (event) => event.target !== searchRef.current,
    count: flatEntries.length,
    disabled: view !== "projects",
    onActivate: (index) => {
      const entry = flatEntries[index];
      if (entry !== undefined) activate(entry);
    },
    onActiveIndexChange: setActiveIndex,
    onKeyboardMove: () => setKeyboardMoved(true),
  });

  useEffect(() => {
    if (view !== "projects") return;
    (searchRef.current ?? listboxRef.current)?.focus();
  }, [view]);

  const prevQueryRef = useRef(query);
  // Highlight the first matching Project while filtering so pressing Enter
  // selects the top search result without an extra ArrowDown.
  useEffect(() => {
    if (prevQueryRef.current === query) return;
    prevQueryRef.current = query;
    if (query.trim() !== "" && savedEntries.length + serverEntries.length > 0) {
      setActiveIndex(0);
      setKeyboardMoved(true);
    } else {
      setActiveIndex(-1);
      setKeyboardMoved(false);
    }
  }, [query, savedEntries.length, serverEntries.length]);

  // The list can shrink while the popup is open (a Project removed elsewhere,
  // a narrower search): the highlight then moves to the last row instead of
  // pointing at a row that is gone.
  useEffect(() => {
    if (activeIndex >= flatEntries.length) setActiveIndex(flatEntries.length - 1);
  }, [activeIndex, flatEntries.length]);

  useLayoutEffect(() => {
    if (frameHeight !== undefined) return;
    // The layout height, not the drawn box: the popup is still at 98% scale
    // on the frame it arrives, and a height measured from its box came out a
    // few pixels short, which gave a short list a needless scrollbar.
    const natural = bodyRef.current?.offsetHeight;
    if (natural !== undefined && natural > 0) setFrameHeight(natural);
  }, [frameHeight]);

  const optionProps = (index: number) => ({
    className: "octant-popover-option composer-folder-selector__option",
    "data-active": keyboardMoved && index === activeIndex ? "true" : undefined,
    id: `${listboxId}-option-${index}`,
  });
  const check = (chosen: boolean): ReactNode =>
    chosen ? <Check aria-hidden="true" className="octant-popover-option__check" size={16} /> : null;

  const activeDescendant = activeIndex < 0 ? undefined : `${listboxId}-option-${activeIndex}`;
  const nothingToList = savedEntries.length === 0 && serverEntries.length === 0;

  return (
    <div
      className={`composer-folder-selector__body${view === "github" ? " composer-folder-selector__body--github" : ""}`}
      onKeyDown={(event) => {
        if (event.target !== listboxRef.current && event.target !== searchRef.current) return;
        const mod = isApplePlatform() ? event.metaKey : event.ctrlKey;
        if (mod && !event.shiftKey) {
          const entry =
            event.altKey && event.key.toLowerCase() === "n"
              ? actionEntries.find((row) => row.kind === "unfiled" || row.kind === "scratch-folder")
              : !event.altKey && /^[1-9]$/.test(event.key)
                ? [...savedEntries, ...serverEntries][Number(event.key) - 1]
                : undefined;
          if (entry !== undefined) {
            event.preventDefault();
            event.stopPropagation();
            activate(entry);
            return;
          }
        }
        listbox.handleKeyDown(event);
      }}
      ref={bodyRef}
      {...(frameHeight === undefined || view === "github"
        ? {}
        : { style: { height: frameHeight } })}
    >
      {view === "github" && github !== undefined ? (
        <>
          <div className="composer-folder-selector__head">
            <OctantButton
              aria-label="Back to Projects"
              onClick={() => setView("projects")}
              size="sm"
              type="button"
              variant="ghost"
            >
              <ArrowLeft aria-hidden="true" size={16} />
            </OctantButton>
            <span className="composer-folder-selector__head-title">
              Add Project from GitHub repository
            </span>
          </div>
          <Suspense
            fallback={
              <p className="octant-popover-empty" role="status">
                Loading GitHub…
              </p>
            }
          >
            <GitHubRepositoryOnboardingFlow
              allowBulk={false}
              allowDiskOnly={false}
              client={github.client}
              cloneClient={github.cloneClient}
              createProject={github.createProject}
              hostName={github.hostName}
              onDone={close}
              onProjectCreated={github.onProjectCreated}
            />
          </Suspense>
        </>
      ) : (
        <>
          {searchShown ? (
            <label className="octant-popover-search">
              <Search aria-hidden="true" size={16} />
              <OctantListboxInput
                activeDescendantId={activeDescendant}
                aria-label="Search Projects"
                controlsId={listboxId}
                expanded
                onChange={(e) => {
                  setQuery(e.target.value);
                }}
                placeholder="Search Projects…"
                ref={searchRef}
                type="search"
                unstyled
                value={query}
              />
            </label>
          ) : null}
          {nothingToList ? (
            <p className="octant-popover-empty composer-folder-selector__empty" role="status">
              {query.trim() === "" ? "No Projects yet" : "No Projects match your search"}
            </p>
          ) : null}
          <OctantListbox
            activeDescendantId={searchShown ? undefined : activeDescendant}
            aria-label="Project options"
            className="composer-folder-selector__list"
            id={listboxId}
            ref={listboxRef}
            tabIndex={searchShown ? -1 : 0}
          >
            {nothingToList ? null : (
              <div className="composer-folder-selector__scroll">
                {savedEntries.length === 0 ? null : (
                  <div
                    {...(labelGroups ? { "aria-labelledby": projectsLabelId, role: "group" } : {})}
                    className="composer-folder-selector__group"
                  >
                    {labelGroups ? (
                      <p className="octant-popover-group" id={projectsLabelId}>
                        Projects
                      </p>
                    ) : null}
                    {savedEntries.map((entry, index) => {
                      const chosen = isChosen(entry);
                      return (
                        <OctantListboxOption
                          key={String(entry.projectId)}
                          onClick={() => activate(entry)}
                          selected={chosen}
                          title={entry.rootPath}
                          {...optionProps(index)}
                        >
                          <ProjectMark
                            name={entry.displayName}
                            projectId={String(entry.projectId)}
                          />
                          <span className="composer-folder-selector__option-copy">
                            <span className="composer-folder-selector__option-name">
                              {entry.displayName}
                            </span>
                            {entry.rootPath === "" ? null : (
                              <span className="composer-folder-selector__option-path">
                                {homeRelativePath(entry.rootPath)}
                              </span>
                            )}
                          </span>
                          {check(chosen)}
                        </OctantListboxOption>
                      );
                    })}
                  </div>
                )}
                {serverEntries.length === 0 ? null : (
                  <div
                    {...(labelGroups ? { "aria-labelledby": serversLabelId, role: "group" } : {})}
                    className="composer-folder-selector__group"
                  >
                    {labelGroups ? (
                      <p className="octant-popover-group" id={serversLabelId}>
                        On your servers
                      </p>
                    ) : null}
                    {serverEntries.map((entry, offset) => {
                      const index = savedEntries.length + offset;
                      const chosen = isChosen(entry);
                      return (
                        <OctantListboxOption
                          key={String(entry.projectId)}
                          onClick={() => activate(entry)}
                          selected={chosen}
                          title={entry.location}
                          {...optionProps(index)}
                        >
                          <Monitor aria-hidden="true" size={16} />
                          <span className="composer-folder-selector__option-copy">
                            <span className="composer-folder-selector__option-name">
                              {entry.displayName}
                            </span>
                            <span className="composer-folder-selector__option-path">
                              {entry.location}
                            </span>
                          </span>
                          {check(chosen)}
                        </OctantListboxOption>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {actionEntries.length === 0 ? null : (
              <div className="composer-folder-selector__actions">
                {actionEntries.map((entry, offset) => {
                  const index = savedEntries.length + serverEntries.length + offset;
                  const chosen = isChosen(entry);
                  const label =
                    entry.kind === "add-github"
                      ? NEW_PROJECT_FROM_GITHUB_LABEL
                      : entry.kind === "add-folder"
                        ? NEW_PROJECT_FROM_FOLDER_LABEL
                        : NO_PROJECT_LABEL;
                  const reason =
                    entry.kind === "default-folder" && entry.disabled === true
                      ? entry.disabledReason
                      : undefined;
                  const refused = entry.kind === "default-folder" && entry.disabled === true;
                  const nameId = `${listboxId}-option-${index}-name`;
                  // The ways to make a Project are a group of their own, apart
                  // from the place a thread can start without one.
                  const startsCreate =
                    (entry.kind === "add-folder" || entry.kind === "add-github") &&
                    offset > 0 &&
                    actionEntries[offset - 1]?.kind !== "add-folder" &&
                    actionEntries[offset - 1]?.kind !== "add-github";
                  const reasonId = `${listboxId}-option-${index}-reason`;
                  return (
                    <Fragment key={entry.kind}>
                      {startsCreate ? (
                        <div aria-hidden="true" className="composer-folder-selector__divider" />
                      ) : null}
                      <OctantListboxOption
                        {...(refused ? { "aria-disabled": true } : {})}
                        {...(reason === undefined
                          ? {}
                          : { "aria-describedby": reasonId, "aria-labelledby": nameId })}
                        // A create row's whole name is its label. Named from its
                        // contents alone, macOS reported the option with no
                        // title, so neither assistive technology nor the
                        // packaged smoke could find it (2026-11-17).
                        {...(entry.kind === "add-folder" || entry.kind === "add-github"
                          ? { "aria-label": label }
                          : {})}
                        onClick={() => activate(entry)}
                        selected={chosen}
                        {...(entry.kind === "default-folder" && reason === undefined
                          ? { title: entry.rootPath }
                          : {})}
                        {...optionProps(index)}
                        {...(reason === undefined
                          ? {}
                          : {
                              className:
                                "octant-popover-option composer-folder-selector__option composer-folder-selector__option--two-line",
                            })}
                      >
                        {entry.kind === "add-github" ? (
                          <Folder aria-hidden="true" size={16} />
                        ) : entry.kind === "default-folder" ||
                          entry.kind === "unfiled" ||
                          entry.kind === "scratch-folder" ? (
                          <FolderOpen aria-hidden="true" size={16} />
                        ) : (
                          <FolderPlus aria-hidden="true" size={16} />
                        )}
                        <span className="composer-folder-selector__option-copy">
                          <span className="composer-folder-selector__option-name" id={nameId}>
                            {label}
                          </span>
                          {reason !== undefined ? (
                            // A refused row says why in full under its name, wrapping
                            // if it must; the reason is also the row's description.
                            <span
                              className="composer-folder-selector__option-path composer-folder-selector__option-reason"
                              id={reasonId}
                            >
                              {reason}
                            </span>
                          ) : entry.kind === "unfiled" ? (
                            <span className="composer-folder-selector__option-path">
                              {entry.clearSelection
                                ? "Clear the draft’s Project"
                                : "Start an unfiled thread"}
                            </span>
                          ) : entry.kind === "scratch-folder" ? (
                            <span className="composer-folder-selector__option-path">
                              Start in a new folder for this thread
                            </span>
                          ) : entry.kind === "default-folder" ? (
                            <span className="composer-folder-selector__option-path">
                              {homeRelativePath(entry.rootPath)}
                            </span>
                          ) : null}
                        </span>
                        {check(chosen)}
                      </OctantListboxOption>
                    </Fragment>
                  );
                })}
              </div>
            )}
          </OctantListbox>
          {props.onOpenCheckoutSettings === undefined ? null : (
            <OctantButton
              onClick={() => {
                close();
                props.onOpenCheckoutSettings?.();
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              Open Threads settings
            </OctantButton>
          )}
        </>
      )}
    </div>
  );
}
