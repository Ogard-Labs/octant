import type { DiskCleanupClient } from "@octant/client-runtime/disk-cleanup-client";
import type {
  HostWorktree,
  HostWorktreeScan,
  RemoveHostWorktreeResult,
  UnpushedCommit,
} from "@octant/contracts/disk-cleanup";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatBytes } from "../ui/formatBytes";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantFieldError } from "../ui/base/OctantField";
import { SettingRow, SettingsSection, SettingsState } from "./primitives";
import { absoluteTimeFormatter, absoluteDay } from "../lib/relativeTime";

export interface HostWorktreesSettingsProps {
  /** Absent where the host lists no worktrees, such as a paired device. */
  readonly client: DiskCleanupClient | undefined;
  readonly focusedSetting?: string | undefined;
}

export const HOST_WORKTREES_FACT =
  "Made by other tools and agents. Removing one keeps its branch, and Octant refuses one with uncommitted changes.";

interface Target {
  readonly repositoryPath: string;
  readonly worktree: HostWorktree;
}

type Asking =
  | { readonly kind: "remove"; readonly target: Target }
  | { readonly kind: "bulk"; readonly targets: ReadonlyArray<Target> }
  | {
      readonly kind: "unpushed";
      readonly target: Target;
      readonly commits: ReadonlyArray<UnpushedCommit>;
      readonly count: number;
    }
  | {
      readonly kind: "recent";
      readonly target: Target;
      readonly confirmedCommits?: ReadonlyArray<string>;
    };

function worktrees(count: number): string {
  return count === 1 ? "1 worktree" : `${String(count)} worktrees`;
}

/** Safe to remove without asking more: its folder is gone, or its work is pushed or merged. */
function looksSafe(worktree: HostWorktree): boolean {
  return !worktree.locked && (worktree.missing || worktree.delivered === true);
}

/** How many of the worktrees that stayed the line under the list names. */
const NAMED_KEPT = 5;

/** Why one worktree stayed when several were removed at once. */
function whyKept(
  result: Extract<
    RemoveHostWorktreeResult,
    { readonly kind: "host-worktree-refused" | "host-worktree-needs-confirmation" }
  >,
): string {
  if (result.kind === "host-worktree-refused") return result.message;
  return result.reason === "unpushed-commits"
    ? "It has commits that are only on its branch."
    : "It was used in the last 15 minutes.";
}

function describe(worktree: HostWorktree): string {
  const facts: string[] = [];
  if (worktree.missing) facts.push("Folder is gone");
  if (worktree.locked) facts.push("Locked by Git");
  if (!worktree.missing && worktree.delivered === true) facts.push("Merged or pushed");
  if (!worktree.missing && worktree.delivered === false) facts.push("Has commits only here");
  if (worktree.sizeBytes !== undefined) {
    facts.push(
      worktree.sizeComplete === false
        ? `more than ${formatBytes(worktree.sizeBytes)}`
        : formatBytes(worktree.sizeBytes),
    );
  }
  if (worktree.lastActivityAt !== undefined) {
    facts.push(`last used ${absoluteDay(worktree.lastActivityAt)}`);
  }
  return facts.join(" · ");
}

/**
 * Settings › Worktrees › Worktrees on this computer. The host scans when asked and
 * keeps the result until it restarts. Remove asks first; the host then works
 * out again what the worktree holds and may ask about commits only it has, or
 * about recent use, before it removes anything.
 */
export function HostWorktreesSettings(props: HostWorktreesSettingsProps) {
  const { client } = props;
  const [scan, setScan] = useState<HostWorktreeScan>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [asking, setAsking] = useState<Asking>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (client === undefined) return;
    try {
      const next = await client.worktrees();
      if (!mounted.current) return;
      setScan(next);
      setLoadFailed(false);
    } catch {
      if (!mounted.current) return;
      setLoadFailed(true);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  async function scanNow() {
    if (client === undefined) return;
    setScanning(true);
    setMessage(undefined);
    try {
      const next = await client.scanWorktrees();
      if (!mounted.current) return;
      setScan(next);
    } catch {
      if (!mounted.current) return;
      setMessage("This computer could not be scanned for worktrees.");
    } finally {
      if (mounted.current) setScanning(false);
    }
  }

  async function attempt(
    target: Target,
    confirmedCommits?: ReadonlyArray<string>,
    confirmedRecentActivity?: boolean,
  ): Promise<RemoveHostWorktreeResult | undefined> {
    if (client === undefined) return undefined;
    return client.removeWorktree({
      repositoryPath: target.repositoryPath,
      worktreePath: target.worktree.path,
      confirmed: true,
      ...(confirmedCommits === undefined ? {} : { confirmedCommits: [...confirmedCommits] }),
      ...(confirmedRecentActivity === undefined ? {} : { confirmedRecentActivity }),
    });
  }

  async function remove(
    target: Target,
    confirmedCommits?: ReadonlyArray<string>,
    confirmedRecentActivity?: boolean,
  ) {
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await attempt(target, confirmedCommits, confirmedRecentActivity);
      if (!mounted.current || result === undefined) return;
      if (result.kind === "host-worktree-needs-confirmation") {
        if (result.reason === "unpushed-commits") {
          setAsking({
            kind: "unpushed",
            target,
            commits: result.commits ?? [],
            count: result.commitCount ?? result.commits?.length ?? 0,
          });
        } else {
          setAsking({
            kind: "recent",
            target,
            ...(confirmedCommits === undefined ? {} : { confirmedCommits }),
          });
        }
        return;
      }
      if (result.kind === "host-worktree-refused") setMessage(result.message);
      await load();
    } catch {
      if (!mounted.current) return;
      setMessage("The worktree could not be removed.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  /** Removes every worktree that looks safe, skipping any the host still asks about. */
  async function removeSafe(targets: ReadonlyArray<Target>) {
    setBusy(true);
    setMessage(undefined);
    let removed = 0;
    const kept: string[] = [];
    let failed = 0;
    try {
      for (const target of targets) {
        if (!mounted.current) return;
        let result: RemoveHostWorktreeResult | undefined;
        try {
          result = await attempt(target);
        } catch {
          failed += 1;
          continue;
        }
        if (result === undefined) failed += 1;
        else if (
          result.kind === "host-worktree-refused" ||
          result.kind === "host-worktree-needs-confirmation"
        ) {
          kept.push(`${target.worktree.branch ?? target.worktree.path}: ${whyKept(result)}`);
        } else removed += 1;
      }
      if (!mounted.current) return;
      const parts: Array<string> = [`Removed ${worktrees(removed)}`];
      if (kept.length > 0) parts.push(`${String(kept.length)} stayed`);
      if (failed > 0) parts.push(`${String(failed)} could not be removed`);
      const named = kept.slice(0, NAMED_KEPT);
      const more = kept.length - named.length;
      setMessage(
        [`${parts.join("; ")}.`, ...named, ...(more > 0 ? [`And ${String(more)} more.`] : [])].join(
          " ",
        ),
      );
      await load();
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const targets: ReadonlyArray<Target> =
    scan?.repositories.flatMap((repo) =>
      repo.worktrees.map((worktree) => ({ repositoryPath: repo.path, worktree })),
    ) ?? [];
  const safe = targets.filter((target) => looksSafe(target.worktree));

  const body =
    client === undefined ? (
      <SettingsState kind="empty">
        Worktrees are managed on the computer running Octant.
      </SettingsState>
    ) : scan === undefined ? (
      <SettingsState kind={loadFailed ? "error" : "loading"}>
        {loadFailed ? "Worktrees could not be read from this computer." : "Reading worktrees…"}
      </SettingsState>
    ) : (
      <>
        <div className="setgroup">
          <SettingRow
            description={
              scan.scannedAt === undefined
                ? "Not scanned since Octant started."
                : `Scanned ${absoluteTimeFormatter.format(scan.scannedAt)}${scan.complete ? "" : ", stopped early in a very large home folder"}. ${String(targets.length)} found.`
            }
            focused={props.focusedSetting === "host-worktrees"}
            label="Scan this computer"
            scope="host"
            settingId="host-worktrees"
          >
            <div className="host-worktrees__actions">
              {safe.length === 0 ? null : (
                <OctantButton
                  disabled={busy || scanning}
                  onClick={() => setAsking({ kind: "bulk", targets: safe })}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Remove {String(safe.length)} merged or gone…
                </OctantButton>
              )}
              <OctantButton
                disabled={busy || scanning}
                onClick={() => void scanNow()}
                size="sm"
                type="button"
                variant="secondary"
              >
                {scanning ? "Scanning…" : "Scan"}
              </OctantButton>
            </div>
          </SettingRow>
        </div>
        {scan.repositories.map((repo) => (
          <div className="setgroup" key={repo.path}>
            {/* The repository its worktrees belong to: a heading of the group. */}
            <h3 className="host-worktrees__repo archived-worktrees__mono">{repo.path}</h3>
            {repo.worktrees.map((worktree) => (
              <SettingRow
                description={
                  <>
                    {describe(worktree)}
                    <br />
                    <span className="archived-worktrees__mono">{worktree.path}</span>
                  </>
                }
                key={worktree.path}
                label={worktree.branch ?? "Detached HEAD"}
                scope="host"
                settingId="host-worktrees"
              >
                <OctantButton
                  disabled={busy || scanning || worktree.locked}
                  onClick={() =>
                    setAsking({ kind: "remove", target: { repositoryPath: repo.path, worktree } })
                  }
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {worktree.missing ? "Forget…" : "Remove…"}
                </OctantButton>
              </SettingRow>
            ))}
          </div>
        ))}
        <div className="settings-feedback-slot" aria-live="polite">
          {message === undefined ? null : message.startsWith("Removed ") ? (
            <p className="settings-section-line">{message}</p>
          ) : (
            <OctantFieldError className="settings-section-line">{message}</OctantFieldError>
          )}
        </div>
      </>
    );

  return (
    <SettingsSection description={HOST_WORKTREES_FACT} title="Worktrees on this computer">
      {body}
      <OctantDialogPresence>
        {asking === undefined ? null : asking.kind === "bulk" ? (
          <OctantConfirmDialog
            confirmLabel="Remove worktrees"
            destructive
            onCancel={() => setAsking(undefined)}
            onConfirm={() => {
              const { targets } = asking;
              setAsking(undefined);
              void removeSafe(targets);
            }}
            pending={busy}
            title={`Remove ${worktrees(asking.targets.length)} whose work is merged or whose folder is gone?`}
          >
            Deletes each folder, including ignored files such as build output and installed
            dependencies, and forgets those already gone. Branches and their commits stay. Any that
            now have changes, commits only on their branch, or recent use are kept for you to look
            at.
          </OctantConfirmDialog>
        ) : asking.kind === "remove" ? (
          <OctantConfirmDialog
            confirmLabel={asking.target.worktree.missing ? "Forget worktree" : "Remove worktree"}
            destructive
            onCancel={() => setAsking(undefined)}
            onConfirm={() => {
              const target = asking.target;
              setAsking(undefined);
              void remove(target);
            }}
            pending={busy}
            title={
              asking.target.worktree.missing ? "Forget this worktree?" : "Remove this worktree?"
            }
          >
            {asking.target.worktree.missing
              ? `Its folder is already gone. Git's record of ${asking.target.worktree.path} is removed${asking.target.worktree.branch === undefined ? "." : "; the branch stays."}`
              : `Deletes ${asking.target.worktree.path}, including ignored files such as build output and installed dependencies.${asking.target.worktree.branch === undefined ? "" : " The branch and its commits stay."}`}
          </OctantConfirmDialog>
        ) : asking.kind === "unpushed" ? (
          <OctantConfirmDialog
            confirmLabel="Remove worktree"
            destructive
            onCancel={() => setAsking(undefined)}
            onConfirm={() => {
              const { target, commits } = asking;
              setAsking(undefined);
              void remove(
                target,
                commits.map((commit) => commit.hash),
              );
            }}
            pending={busy}
            title={
              asking.count === 1
                ? "Remove this worktree and keep its 1 commit on the branch?"
                : `Remove this worktree and keep its ${String(asking.count)} commits on the branch?`
            }
          >
            {asking.count === 1 ? "The commit is" : "The commits are"} not pushed or merged
            anywhere. The branch {asking.target.worktree.branch} stays, so{" "}
            {asking.count === 1 ? "it is" : "they are"} kept on it:{" "}
            {asking.commits
              .slice(0, 10)
              .map((commit) => `${commit.hash.slice(0, 8)} ${commit.subject}`)
              .join("; ")}
            {asking.count > 10 ? `; and ${String(asking.count - 10)} more.` : "."}
          </OctantConfirmDialog>
        ) : (
          <OctantConfirmDialog
            confirmLabel="Remove worktree"
            destructive
            onCancel={() => setAsking(undefined)}
            onConfirm={() => {
              const { target, confirmedCommits } = asking;
              setAsking(undefined);
              void remove(target, confirmedCommits, true);
            }}
            pending={busy}
            title="Remove a worktree in recent use?"
          >
            It was used in the last 15 minutes. Another program or agent may be working in{" "}
            {asking.target.worktree.path} right now.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </SettingsSection>
  );
}
