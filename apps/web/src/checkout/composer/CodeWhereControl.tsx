import { DEFAULT_NEW_THREAD_WORKSPACE } from "@octant/contracts/projects";
import type { NewThreadWorkspace } from "@octant/contracts/projects";
import {
  Check,
  ChevronRight,
  Folder,
  FolderInput,
  GitBranch,
  SlidersHorizontal,
  Worktree,
  type IconComponent,
} from "../../ui/icons";
import { createContext, useId, useRef, useState, type ReactNode } from "react";
import { useComposerControl } from "../../composer/composerControl";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantDialogFooter, OctantDialogHeader } from "../../ui/base/OctantDialogParts";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantPopover } from "../../ui/base/OctantPopover";
import { OctantRadioGroup, OctantRadioGroupItem } from "../../ui/base/OctantRadioGroup";

export interface CodeWhereControlProps {
  /** Opens the menu on first draw — the Environment's branch-switching entry. */
  readonly startOpen?: boolean;
  readonly workspace: NewThreadWorkspace;
  readonly onWorkspaceChange: (workspace: NewThreadWorkspace) => void;
  /** The base a new worktree starts from, and the checkout's own branch where nothing else names it. */
  readonly branch: string;
  /** The branch the Project's checkout is on. A pick for a new worktree does not move it. */
  readonly checkoutBranch?: string | undefined;
  /** The branch a new worktree will be created on. */
  readonly worktreeBranch: string;
  readonly projectRoot?: string;
  /**
   * The base-branch picker, drawn as the menu's "Start from" row
   * (`CodeBranchSelector` with `presentation="row"`).
   */
  readonly baseBranchPicker?: ReactNode;
  /** The branch name field, shown in the Worktree options dialog above the source settings. */
  readonly branchNameControl?: ReactNode;
  /** The worktree's source settings, shown in the Worktree options dialog. */
  readonly sourceControl?: ReactNode;
  /** The working-folder fields, shown in the Subfolder pop-out. */
  readonly subfolder?: ReactNode;
  /** The working subfolder when it is not the whole folder, said on the chip. */
  readonly subfolderName?: string;
  /** False when the subfolder typed is one the host would refuse. */
  readonly subfolderValid?: boolean;
  /**
   * The Project's remembered new-thread workspace. Present only when this
   * surface can record it, so a surface that cannot offers no row.
   */
  readonly remembered?: {
    readonly value: NewThreadWorkspace;
    readonly onChange: (workspace: NewThreadWorkspace) => void;
  };
  readonly disabled?: boolean;
}

/**
 * Counts the branch chord's requests to open the Start from list, so the base
 * branch picker drawn as that row opens beside the menu the chord opened.
 */
export const CodeWhereStartFromRequest = createContext(0);

const CHOICES: ReadonlyArray<{
  readonly id: NewThreadWorkspace;
  readonly label: string;
  readonly icon: IconComponent;
}> = [
  { id: "current-checkout", label: "This checkout", icon: Folder },
  { id: "managed-worktree", label: "New worktree", icon: Worktree },
];

/** One fact on the control: its glyph and its words. A name a person gave is cut at its end; `whole` words are not. */
function WherePart(props: {
  readonly icon: IconComponent;
  readonly children: string;
  readonly whole?: boolean;
}) {
  const { icon: Icon } = props;
  return (
    <span className="code-where__part" data-whole={props.whole === true ? "true" : undefined}>
      <Icon aria-hidden="true" size={16} />
      <span className="code-where__label">{props.children}</span>
    </span>
  );
}

/**
 * Where a new checkout thread works, as one quiet control and a plain menu: the
 * choice between this checkout and a new worktree, the branch it starts from,
 * the subfolder, and whether the Project remembers the choice. A tall form of
 * switches, fields and notes made the most common question (which branch?)
 * the hardest to see (maintainer request, 2026-11-17). The settings a person
 * rarely changes (where a worktree is fetched from, its branch name) and the
 * subfolder field open as small dialogs from their rows. Nothing here creates
 * a worktree; that happens when the thread is created.
 */
export function CodeWhereControl(props: CodeWhereControlProps) {
  const [open, setOpen] = useState(props.startOpen === true);
  const worktreeTitle = useId();
  const [dialog, setDialog] = useState<"worktree" | undefined>(undefined);
  const [subfolderOpen, setSubfolderOpen] = useState(false);
  const headingId = useId();
  const rememberedNote = useId();
  const worktree = props.workspace === "managed-worktree";
  const subfolder =
    props.subfolderName === undefined || props.subfolderName === "." ? "" : props.subfolderName;
  const subfolderUsable = props.subfolderValid !== false;
  const checkoutBranch = props.checkoutBranch ?? props.branch;
  const place = worktree ? `New worktree · from ${props.branch}` : checkoutBranch;
  const label = [
    place,
    ...(subfolder === "" ? [] : [subfolder]),
    ...(subfolderUsable ? [] : ["subfolder not usable"]),
  ].join(" · ");
  const remembered = props.remembered;
  const chip = useRef<HTMLSpanElement>(null);
  // The dialog opens from a row in this menu, and the menu closes as it
  // opens, so the row cannot take focus back: the chip does (review finding,
  // 2026-11-17: focus was left on the page's body).
  const chipButton = useRef<HTMLElement | null>(null);
  const rememberedHere = remembered !== undefined && remembered.value === props.workspace;
  const [startFromRequest, setStartFromRequest] = useState(0);
  useComposerControl("where", () => {
    if (props.disabled === true) return false;
    setOpen(true);
    return true;
  });
  // With This checkout chosen there is no Start from list: the branch chord
  // opens the menu as the worktree chord does.
  useComposerControl("branch", () => {
    if (props.disabled === true) return false;
    setOpen(true);
    if (worktree && props.baseBranchPicker !== undefined) setStartFromRequest((count) => count + 1);
    return true;
  });
  const openDialog = (which: "worktree") => {
    chipButton.current = chip.current?.closest("button") ?? null;
    setOpen(false);
    setDialog(which);
  };

  return (
    <>
      <OctantPopover
        align="start"
        className="code-where__panel"
        keepMounted
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setSubfolderOpen(false);
        }}
        open={open}
        side="bottom"
        titledBy={headingId}
        trigger={
          // Each fact stands behind its own mark, as the line's other controls
          // do, and all of them open the one menu.
          <span className="code-where__chip" ref={chip}>
            {worktree ? (
              <WherePart icon={Worktree} whole>
                New worktree
              </WherePart>
            ) : null}
            <WherePart icon={GitBranch}>
              {worktree ? `From ${props.branch}` : checkoutBranch}
            </WherePart>
            {subfolder === "" ? null : <WherePart icon={FolderInput}>{subfolder}</WherePart>}
            {subfolderUsable ? null : (
              <WherePart icon={FolderInput} whole>
                Subfolder not usable
              </WherePart>
            )}
          </span>
        }
        triggerClassName="code-where__trigger"
        triggerVariant="ghost"
        {...(props.disabled === true ? { triggerDisabled: true } : {})}
        {...(subfolderUsable ? {} : { triggerDataAttributes: { "data-invalid": true } })}
        triggerLabel={`Where this thread works: ${label}`}
      >
        <p className="code-where__caption" id={headingId}>
          Where this thread works
        </p>
        <OctantRadioGroup
          aria-labelledby={headingId}
          className="code-where__choices"
          onValueChange={props.onWorkspaceChange}
          value={props.workspace}
        >
          {CHOICES.map((candidate) => {
            const value =
              candidate.id === "current-checkout"
                ? `On ${checkoutBranch}`
                : `Own branch, from ${props.branch}`;
            const Icon = candidate.icon;
            return (
              <OctantRadioGroupItem
                className="code-where__row code-where__row--choice"
                key={candidate.id}
                {...(candidate.id === "current-checkout" && props.projectRoot !== undefined
                  ? { title: props.projectRoot }
                  : {})}
                value={candidate.id}
              >
                <Icon aria-hidden="true" className="code-where__icon" size={16} />
                <span className="code-where__choice-copy">
                  <span>{candidate.label}</span>
                  <span className="code-where__choice-place">{value}</span>
                </span>
                {/* The tick's room is kept on both, so choosing never re-wraps a long branch. */}
                <span aria-hidden="true" className="code-where__tick">
                  {candidate.id === props.workspace ? <Check size={16} /> : null}
                </span>
              </OctantRadioGroupItem>
            );
          })}
        </OctantRadioGroup>
        <div aria-hidden="true" className="code-where__separator" />
        {/* The branch row is the same row in both states: a new worktree
            chooses where it starts, this checkout says the branch it is on,
            so the menu keeps its size and nothing moves when the choice
            changes. */}
        {worktree && props.baseBranchPicker !== undefined ? (
          <CodeWhereStartFromRequest.Provider value={startFromRequest}>
            {props.baseBranchPicker}
          </CodeWhereStartFromRequest.Provider>
        ) : (
          <div className="code-where__row code-where__row--fact">
            <span className="code-where__row-name">
              <GitBranch aria-hidden="true" className="code-where__icon" size={16} />
              Branch
            </span>
            <span className="code-where__row-value">
              <span className="code-where__row-value-text" title={checkoutBranch}>
                {checkoutBranch}
              </span>
            </span>
          </div>
        )}
        {props.subfolder === undefined ? null : (
          // A pop-out beside its row, like Start from, that stays mounted:
          // a subfolder the host refuses keeps what was typed when the
          // pop-out closes and opens again.
          <OctantPopover
            align="start"
            className="code-where__subfolder"
            keepMounted
            onOpenChange={setSubfolderOpen}
            open={subfolderOpen}
            side="inline-end"
            title="Working subfolder"
            trigger={
              <>
                <span className="code-where__row-name">
                  <FolderInput aria-hidden="true" className="code-where__icon" size={16} />
                  Subfolder
                </span>
                <span className="code-where__row-value">
                  <span className="code-where__row-value-text">
                    {subfolderUsable ? subfolder || "Whole folder" : "Not usable"}
                  </span>
                  <ChevronRight aria-hidden="true" size={12} />
                </span>
              </>
            }
            triggerClassName="code-where__row code-where__row--action"
            {...(subfolderUsable ? {} : { triggerDataAttributes: { "data-invalid": true } })}
            triggerLabel={`Subfolder: ${subfolderUsable ? subfolder || "Whole folder" : "Not usable"}`}
          >
            {props.subfolder}
          </OctantPopover>
        )}
        <div aria-hidden="true" className="code-where__separator" />
        {remembered === undefined ? null : rememberedHere && !worktree ? (
          // The Project already starts in its own checkout, so there is nothing
          // to remember: the row says so as a fact. It is as tall as the choice
          // that stands here otherwise, so choosing a place never moves the menu.
          <div className="code-where__row code-where__row--check">
            <span className="code-where__row-name">
              <span aria-hidden="true" className="code-where__tick" />
              <span className="code-where__choice-copy">
                <span>New threads in this Project</span>
                <span className="code-where__choice-place">Start in this checkout.</span>
              </span>
            </span>
          </div>
        ) : (
          <OctantButton
            aria-checked={rememberedHere}
            className="code-where__row code-where__row--check"
            onClick={() =>
              remembered.onChange(rememberedHere ? DEFAULT_NEW_THREAD_WORKSPACE : props.workspace)
            }
            role="checkbox"
            aria-describedby={rememberedNote}
            aria-label="Remember for this Project"
            type="button"
            variant="bare"
          >
            <span className="code-where__row-name">
              <span aria-hidden="true" className="code-where__tick">
                {rememberedHere ? <Check size={16} /> : null}
              </span>
              <span className="code-where__choice-copy">
                <span>Remember for this Project</span>
                <span className="code-where__choice-place" id={rememberedNote}>
                  {remembered.value === DEFAULT_NEW_THREAD_WORKSPACE
                    ? "New threads here start in this checkout."
                    : "New threads here start in a new worktree."}
                </span>
              </span>
            </span>
          </OctantButton>
        )}
        {props.sourceControl === undefined || props.sourceControl === null ? null : (
          <OctantButton
            className="code-where__row code-where__row--action"
            disabled={!worktree}
            onClick={() => openDialog("worktree")}
            {...(worktree ? {} : { title: "Choose New worktree first." })}
            type="button"
            variant="bare"
          >
            <span className="code-where__row-name">
              <SlidersHorizontal aria-hidden="true" className="code-where__icon" size={16} />
              Worktree options…
            </span>
          </OctantButton>
        )}
      </OctantPopover>
      <OctantDialog
        className="code-where-dialog"
        label="Worktree options"
        labelledBy={worktreeTitle}
        onClose={() => setDialog(undefined)}
        open={dialog === "worktree"}
        restoreFocus={chipButton}
      >
        <OctantDialogHeader
          description={
            <>
              The new worktree gets its own branch, <code>{props.worktreeBranch}</code>, made from{" "}
              {props.branch}.
            </>
          }
          title="Worktree options"
          titleId={worktreeTitle}
        />
        <div className="code-where-dialog__body">
          {props.branchNameControl}
          {props.sourceControl}
        </div>
        <OctantDialogFooter>
          <OctantButton onClick={() => setDialog(undefined)} type="button">
            Done
          </OctantButton>
        </OctantDialogFooter>
      </OctantDialog>
    </>
  );
}
