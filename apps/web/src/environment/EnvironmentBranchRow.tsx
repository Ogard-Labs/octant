import type { EnvironmentChangedFile } from "@octant/contracts";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { GitBranch } from "../ui/icons";
import type { CodeCheckoutFacts } from "./CodeCheckoutContext";
import { EnvironmentChangedFiles } from "./EnvironmentChangedFiles";
import {
  EnvironmentItem,
  EnvironmentMenuMark,
  EnvironmentRow,
  EnvironmentTile,
  WholeWords,
} from "./EnvironmentGroup";

export type GitMenuItem = OctantMenuItem & { readonly run: () => void };

type CheckoutBranch = CodeCheckoutFacts["branch"];

export function branchLabel(branch: CheckoutBranch): string {
  return branch.kind === "named" ? branch.name : `Detached ${branch.oid.slice(0, 7)}`;
}

/** The row whose name or button opens a Git menu: the menu stands beside it, level with it. */
export const besideItsRow = (trigger: Element): Element | null =>
  trigger.closest(".environment-item");

const counted = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

/**
 * The branch. Its name opens what a person does now and then with Git, and
 * what they do most stands at the row's end: opening Git to commit or push. A
 * checkout on no branch names its commit instead, whole in the tooltip. A
 * pinned Environment has the room to name the files a commit would take, under
 * the branch; the card says how many they are.
 */
export function EnvironmentBranchRow(props: {
  readonly branch: CheckoutBranch;
  /** True with changes to commit, also where the host could not count their files. */
  readonly uncommitted: boolean;
  readonly filesToCommit: number | undefined;
  /** The first of those files, where the host names them. */
  readonly files: ReadonlyArray<EnvironmentChangedFile>;
  readonly commitsAhead: number | undefined;
  readonly menu: ReadonlyArray<GitMenuItem>;
  readonly onCommitOrPush: (() => void) | undefined;
  /** Opens Review at one file; absent, the files are plain rows. */
  readonly onOpenFile: ((path: string) => void) | undefined;
}) {
  const { branch, commitsAhead, files, filesToCommit, menu } = props;
  const label = branchLabel(branch);
  const toCommit =
    filesToCommit === undefined || filesToCommit === 0
      ? undefined
      : counted(filesToCommit, "file", "files");
  const toPush =
    commitsAhead === undefined ? undefined : counted(commitsAhead, "commit", "commits");
  const next = [
    ...(toCommit === undefined ? [] : [`${toCommit} to commit`]),
    ...(toPush === undefined ? [] : [`${toPush} to push`]),
  ];
  const name = branch.kind === "named" ? `Branch ${label}` : `Detached HEAD at ${branch.oid}`;
  const title = [branch.kind === "named" ? label : name, ...next].join(", ");
  // The count is of what the button beside it takes; the name's tooltip has both.
  const count = props.uncommitted ? toCommit : toPush;
  return (
    <div className="environment-branch" data-files={files.length > 0 ? "named" : undefined}>
      <EnvironmentItem group="branch">
        {menu.length === 0 ? (
          <EnvironmentRow
            icon={GitBranch}
            label={label}
            title={title}
            {...(branch.kind === "named" ? {} : { spoken: `, ${name}` })}
            {...(count === undefined ? {} : { detail: count })}
          />
        ) : (
          // Opens beside the row, level with it: under the row it covered the
          // changes and pull requests that a switch or a move changes.
          <OctantMenu
            align="start"
            beside={besideItsRow}
            side="left"
            items={menu}
            onValueChange={(value) => menu.find((entry) => entry.value === value)?.run()}
            selectionMode="action"
            trigger={
              <>
                <EnvironmentTile icon={GitBranch} />
                <span className="environment-row__title">{label}</span>
                <EnvironmentMenuMark />
                {count === undefined ? null : <WholeWords>{count}</WholeWords>}
              </>
            }
            triggerClassName="environment-row environment-link"
            triggerLabel={`${[name, ...next].join(", ")}. More Git actions`}
            triggerTitle={title}
            value=""
          />
        )}
        {props.onCommitOrPush === undefined ? null : (
          <div className="environment-item__actions">
            <OctantTooltip align="end" label="Commit or push">
              <OctantButton
                aria-label="Commit or push"
                className="window-no-drag"
                onClick={props.onCommitOrPush}
                size="sm"
                type="button"
                variant="secondary"
              >
                {props.uncommitted ? "Commit" : "Push"}
              </OctantButton>
            </OctantTooltip>
          </div>
        )}
      </EnvironmentItem>
      {files.length === 0 ? null : (
        <EnvironmentChangedFiles
          files={files}
          onOpenAll={props.onCommitOrPush}
          onOpenFile={props.onOpenFile}
          total={filesToCommit ?? files.length}
        />
      )}
    </div>
  );
}
