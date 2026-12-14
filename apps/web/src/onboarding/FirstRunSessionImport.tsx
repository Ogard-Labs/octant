import {
  FIRST_RUN_SESSION_WINDOW_DAYS,
  MAX_FIRST_RUN_SESSIONS_PER_IMPORT,
  type FirstRunSession,
  type FirstRunSessionAccount,
  type FirstRunSessionProject,
  type FirstRunSessionWindowDays,
  type ProjectId,
} from "@octant/contracts";
import { useEffect, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import type { FirstRunSessionImportClient } from "./firstRunSessionImportClient";
import type { FirstRunHandoffProject } from "./firstRunHandoffModel";

export interface FirstRunSessionImportProps {
  readonly client: FirstRunSessionImportClient;
  /** The Code Projects first run can bring sessions into. */
  readonly projects: ReadonlyArray<FirstRunHandoffProject>;
  /** Called while an import runs so the wizard can hold navigation. */
  readonly onBusyChange?: (busy: boolean) => void;
}

const MAX_LISTED_PROJECTS = 64;

type Range = `${FirstRunSessionWindowDays}` | "all";
const RANGE_LABEL: Readonly<Record<Range, string>> = {
  "7": "Last 7 days",
  "30": "Last 30 days",
  "90": "Last 90 days",
  all: "All time",
};

type Listing =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "failed"; readonly message: string }
  | {
      readonly status: "ready";
      readonly accounts: ReadonlyArray<FirstRunSessionAccount>;
      readonly projects: ReadonlyArray<FirstRunSessionProject>;
    };

function nonEmpty<T>(items: ReadonlyArray<T>): readonly [T, ...T[]] | undefined {
  const [first, ...rest] = items;
  return first === undefined ? undefined : [first, ...rest];
}

const keyOf = (projectId: ProjectId, session: FirstRunSession): string =>
  `${String(projectId)}\n${String(session.providerInstanceId)}\n${session.nativeSessionId}`;

function formatActivity(lastModified: number): string {
  return new Date(lastModified).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function countLabel(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * An optional, collapsed step on the readiness view: bring in the provider
 * sessions Projects already have. The person scopes it (Projects, provider
 * accounts, how far back), then ticks the sessions to bring in; nothing is
 * ticked at first and leaving it closed imports nothing.
 */
export function FirstRunSessionImport(props: FirstRunSessionImportProps) {
  const { client, onBusyChange } = props;
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState<Range>("30");
  const [skippedProjects, setSkippedProjects] = useState<ReadonlySet<string>>(() => new Set());
  const [skippedAccounts, setSkippedAccounts] = useState<ReadonlySet<string>>(() => new Set());
  const [accountsSeen, setAccountsSeen] = useState<ReadonlyArray<FirstRunSessionAccount>>([]);
  const [listing, setListing] = useState<Listing>({ status: "idle" });
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<string>();
  const importAbortRef = useRef<AbortController | undefined>(undefined);
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;

  const scopedProjectIds = props.projects
    // The host reads at most this many Projects in one listing.
    .slice(0, MAX_LISTED_PROJECTS)
    .filter((project) => !skippedProjects.has(String(project.id)))
    .map((project) => project.id);
  const scopedAccountIds = accountsSeen
    .filter((account) => !skippedAccounts.has(String(account.providerInstanceId)))
    .map((account) => account.providerInstanceId);
  // What the person left out, so the first answer naming the accounts does not list twice.
  const projectScope = [...skippedProjects].sort().join(",");
  const accountScope = [...skippedAccounts].sort().join(",");
  const scopeRef = useRef({ scopedProjectIds, scopedAccountIds, accountsSeen });
  scopeRef.current = { scopedProjectIds, scopedAccountIds, accountsSeen };

  useEffect(() => {
    if (!open) return;
    const scope = scopeRef.current;
    const projectIds = nonEmpty(scope.scopedProjectIds);
    if (projectIds === undefined) {
      setListing({ status: "ready", accounts: scope.accountsSeen, projects: [] });
      return;
    }
    const accountIds = nonEmpty(scope.scopedAccountIds);
    if (accountIds === undefined && scope.accountsSeen.length > 0) {
      setListing({ status: "ready", accounts: scope.accountsSeen, projects: [] });
      return;
    }
    const controller = new AbortController();
    setListing({ status: "loading" });
    setNotice(undefined);
    void client
      .list(
        {
          projectIds,
          // Before the first answer names the accounts, none are excluded yet.
          ...(accountIds === undefined ? {} : { providerInstanceIds: accountIds }),
          ...(range === "all" ? {} : { withinDays: Number(range) as FirstRunSessionWindowDays }),
        },
        controller.signal,
      )
      .then(
        (answer) => {
          if (controller.signal.aborted) return;
          if (answer.kind === "first-run-sessions-refused") {
            setListing({ status: "failed", message: answer.message });
            return;
          }
          if (scope.accountsSeen.length === 0) setAccountsSeen(answer.accounts);
          setListing({ status: "ready", accounts: answer.accounts, projects: answer.projects });
          // What was ticked stays ticked only while it is still listed.
          const listed = new Set(
            answer.projects.flatMap((project) =>
              project.sessions.map((session) => keyOf(project.projectId, session)),
            ),
          );
          setSelected((previous) => new Set([...previous].filter((key) => listed.has(key))));
        },
        () => {
          if (controller.signal.aborted) return;
          setListing({
            status: "failed",
            message: "Could not read the sessions on this computer.",
          });
        },
      );
    return () => controller.abort();
  }, [client, open, projectScope, accountScope, range]);

  useEffect(
    () => () => {
      importAbortRef.current?.abort();
      onBusyChangeRef.current?.(false);
    },
    [],
  );

  function setProjectSelection(project: FirstRunSessionProject, ticked: boolean): void {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const session of project.sessions) {
        const key = keyOf(project.projectId, session);
        if (ticked) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  async function bringIn(): Promise<void> {
    if (listing.status !== "ready" || importing || selected.size === 0) return;
    const controller = new AbortController();
    importAbortRef.current = controller;
    setImporting(true);
    onBusyChangeRef.current?.(true);
    setNotice(undefined);
    let imported = 0;
    let skipped = 0;
    let refused = 0;
    let problem: string | undefined;
    const done = new Set<string>();
    try {
      for (const project of listing.projects) {
        // One request per Project and account, in chunks the host accepts.
        const byAccount = new Map<string, FirstRunSession[]>();
        for (const session of project.sessions) {
          if (!selected.has(keyOf(project.projectId, session))) continue;
          const account = String(session.providerInstanceId);
          byAccount.set(account, [...(byAccount.get(account) ?? []), session]);
        }
        for (const sessions of byAccount.values()) {
          for (
            let offset = 0;
            offset < sessions.length;
            offset += MAX_FIRST_RUN_SESSIONS_PER_IMPORT
          ) {
            const chunk = sessions.slice(offset, offset + MAX_FIRST_RUN_SESSIONS_PER_IMPORT);
            const [head, ...rest] = chunk;
            if (head === undefined) continue;
            // Stop is checked between requests; the request in flight is aborted too.
            if (controller.signal.aborted) break;
            const answer = await client.importSessions(
              {
                projectId: project.projectId,
                providerInstanceId: head.providerInstanceId,
                nativeSessionIds: [
                  head.nativeSessionId,
                  ...rest.map((session) => session.nativeSessionId),
                ],
              },
              controller.signal,
            );
            if (answer.kind === "first-run-sessions-refused") {
              refused += chunk.length;
              problem = answer.message;
              continue;
            }
            answer.results.forEach((result, index) => {
              const session = chunk[index];
              if (result.kind === "code-native-session-imported") imported += 1;
              else if (result.kind === "code-native-session-skipped") skipped += 1;
              else refused += 1;
              if (session !== undefined && result.kind !== "code-native-session-refused")
                done.add(keyOf(project.projectId, session));
            });
          }
        }
      }
    } catch {
      // A stopped import is the person's choice; any other failure is told.
      if (!controller.signal.aborted)
        problem = "Could not finish bringing in the selected sessions.";
    } finally {
      importAbortRef.current = undefined;
      setImporting(false);
      onBusyChangeRef.current?.(false);
    }
    setSelected((previous) => new Set([...previous].filter((key) => !done.has(key))));
    setListing((previous) =>
      previous.status === "ready"
        ? {
            ...previous,
            projects: previous.projects.map((project) => ({
              ...project,
              sessions: project.sessions.filter(
                (session) => !done.has(keyOf(project.projectId, session)),
              ),
            })),
          }
        : previous,
    );
    setNotice(
      [
        `Imported ${countLabel(imported, "session")}; skipped ${String(skipped)}; refused ${String(refused)}.`,
        controller.signal.aborted ? "Stopped. Sessions not yet brought in stay listed." : undefined,
        problem,
      ]
        .filter((part) => part !== undefined)
        .join(" "),
    );
  }

  const totalListed =
    listing.status === "ready"
      ? listing.projects.reduce((sum, project) => sum + project.sessions.length, 0)
      : 0;
  const nameOf = (projectId: ProjectId): string =>
    props.projects.find((project) => String(project.id) === String(projectId))?.name ?? "Project";
  const accountName = (session: FirstRunSession): string =>
    accountsSeen.find(
      (account) => String(account.providerInstanceId) === String(session.providerInstanceId),
    )?.displayName ?? "Provider";

  return (
    <OctantCollapsible
      className="first-run__optional"
      open={open}
      summary="Bring in past sessions (optional)"
      summaryProps={{
        onClick: (event) => {
          // A controlled `<details>`: the click would also flip it natively.
          event.preventDefault();
          if (!importing) setOpen((current) => !current);
        },
      }}
    >
      <p className="first-run__caveat" role="note">
        Pick which sessions your providers already hold to bring in as threads. Nothing is picked
        until you pick it, and leaving this closed imports nothing. Octant reads these lists only
        and never changes another tool’s files.
      </p>

      <fieldset className="first-run__session-scope" disabled={importing}>
        <legend className="first-run__caveat">How far back</legend>
        <OctantRadioGroup
          appearance="segmented"
          aria-label="How far back"
          onValueChange={(next) => {
            if (
              next === "all" ||
              FIRST_RUN_SESSION_WINDOW_DAYS.some((days) => String(days) === next)
            )
              setRange(next as Range);
          }}
          value={range}
        >
          {(Object.keys(RANGE_LABEL) as ReadonlyArray<Range>).map((value) => (
            <OctantRadioGroupItem appearance="segmented" key={value} value={value}>
              {RANGE_LABEL[value]}
            </OctantRadioGroupItem>
          ))}
        </OctantRadioGroup>
        {props.projects.length > 1 ? (
          <div role="group" aria-label="Projects to look in">
            {props.projects.map((project) => (
              <label className="first-run__discovered-choice" key={String(project.id)}>
                <OctantCheckbox
                  aria-label={`Look in ${project.name}`}
                  checked={!skippedProjects.has(String(project.id))}
                  onChange={(event) =>
                    setSkippedProjects((previous) => {
                      const next = new Set(previous);
                      if (event.target.checked) next.delete(String(project.id));
                      else next.add(String(project.id));
                      return next;
                    })
                  }
                />
                <span className="first-run__discovered-title">{project.name}</span>
              </label>
            ))}
          </div>
        ) : null}
        {accountsSeen.length > 1 ? (
          <div role="group" aria-label="Provider accounts to read">
            {accountsSeen.map((account) => (
              <label
                className="first-run__discovered-choice"
                key={String(account.providerInstanceId)}
              >
                <OctantCheckbox
                  aria-label={`Read ${account.displayName}`}
                  checked={!skippedAccounts.has(String(account.providerInstanceId))}
                  onChange={(event) =>
                    setSkippedAccounts((previous) => {
                      const next = new Set(previous);
                      if (event.target.checked) next.delete(String(account.providerInstanceId));
                      else next.add(String(account.providerInstanceId));
                      return next;
                    })
                  }
                />
                <span className="first-run__discovered-title">{account.displayName}</span>
                {account.unavailable === undefined ? null : (
                  <span className="first-run__discovered-meta">{account.unavailable}</span>
                )}
              </label>
            ))}
          </div>
        ) : null}
      </fieldset>

      {listing.status === "loading" ? (
        <p className="first-run__caveat" role="status">
          Looking for sessions…
        </p>
      ) : null}
      {listing.status === "failed" ? (
        <p className="first-run__caveat" role="status">
          {listing.message}
        </p>
      ) : null}
      {listing.status === "ready" && accountsSeen.length <= 1
        ? listing.accounts
            .filter((account) => account.unavailable !== undefined)
            .map((account) => (
              <p
                className="first-run__caveat"
                key={String(account.providerInstanceId)}
                role="status"
              >
                {`${account.displayName}: ${account.unavailable ?? ""}`}
              </p>
            ))
        : null}
      {listing.status === "ready" && totalListed === 0 ? (
        <p className="first-run__caveat" role="status">
          No sessions to bring in for this scope.
        </p>
      ) : null}
      {listing.status === "ready"
        ? listing.projects
            .filter((project) => project.sessions.length > 0)
            .map((project) => {
              const ticked = project.sessions.filter((session) =>
                selected.has(keyOf(project.projectId, session)),
              ).length;
              return (
                <section
                  aria-label={`Sessions in ${nameOf(project.projectId)}`}
                  className="first-run__session-project"
                  key={String(project.projectId)}
                >
                  <div className="first-run__discovered-group-header">
                    <span className="first-run__discovered-title">{nameOf(project.projectId)}</span>
                    <span className="first-run__discovered-meta">
                      {`${String(ticked)} of ${countLabel(project.sessions.length, "session")} selected`}
                    </span>
                    <span>
                      <OctantButton
                        aria-label={`Select all in ${nameOf(project.projectId)}`}
                        disabled={importing}
                        onClick={() => setProjectSelection(project, true)}
                        type="button"
                        variant="link"
                      >
                        Select all
                      </OctantButton>{" "}
                      <OctantButton
                        aria-label={`Select none in ${nameOf(project.projectId)}`}
                        disabled={importing}
                        onClick={() => setProjectSelection(project, false)}
                        type="button"
                        variant="link"
                      >
                        Select none
                      </OctantButton>
                    </span>
                  </div>
                  <ul
                    aria-label={`Sessions in ${nameOf(project.projectId)}`}
                    className="first-run__discovered-clones"
                  >
                    {project.sessions.map((session) => {
                      const key = keyOf(project.projectId, session);
                      const title = session.title ?? "Untitled session";
                      return (
                        <li className="first-run__discovered-clone" key={key}>
                          <label className="first-run__discovered-choice">
                            <OctantCheckbox
                              aria-label={title}
                              checked={selected.has(key)}
                              disabled={importing}
                              onChange={(event) =>
                                setSelected((previous) => {
                                  const next = new Set(previous);
                                  if (event.target.checked) next.add(key);
                                  else next.delete(key);
                                  return next;
                                })
                              }
                            />
                            <span className="first-run__discovered-text">
                              <span className="first-run__discovered-clone-name">{title}</span>
                              <span className="first-run__discovered-meta">
                                {[
                                  accountName(session),
                                  formatActivity(session.lastModified),
                                  session.sizeBytes === undefined
                                    ? undefined
                                    : formatSize(session.sizeBytes),
                                  session.worktreeBranch ?? session.gitBranch,
                                ]
                                  .filter((part) => part !== undefined && part !== "")
                                  .join(" · ")}
                              </span>
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                  {project.more === true ? (
                    <p className="first-run__caveat" role="note">
                      More sessions match. Choose a shorter range or fewer accounts to see them.
                    </p>
                  ) : null}
                </section>
              );
            })
        : null}

      <div className="first-run__discovered-footer">
        <p className="first-run__caveat" role="status">
          {importing ? "Bringing in sessions…" : `${countLabel(selected.size, "session")} selected`}
        </p>
        {importing ? (
          <OctantButton
            onClick={() => importAbortRef.current?.abort()}
            type="button"
            variant="secondary"
          >
            Stop
          </OctantButton>
        ) : null}
        <OctantButton
          disabled={importing || selected.size === 0}
          onClick={() => void bringIn()}
          type="button"
          variant="secondary"
        >
          {selected.size === 0
            ? "Import selected"
            : `Import ${countLabel(selected.size, "session")}`}
        </OctantButton>
      </div>
      {notice === undefined ? null : (
        <p className="first-run__caveat" role="status">
          {notice}
        </p>
      )}
    </OctantCollapsible>
  );
}
