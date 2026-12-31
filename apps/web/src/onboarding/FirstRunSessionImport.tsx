import {
  FIRST_RUN_SESSION_WINDOW_DAYS,
  MAX_FIRST_RUN_SESSIONS_PER_IMPORT,
  type FirstRunSession,
  type FirstRunSessionAccount,
  type FirstRunSessionProject,
  type FirstRunSessionWindowDays,
  type ProjectId,
} from "@octant/contracts";
import { useEffect, useId, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { CircleAlert } from "../ui/icons";
import { FirstRunOption } from "./FirstRunOption";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import type { FirstRunSessionImportClient } from "./firstRunSessionImportClient";
import type { FirstRunHandoffProject } from "./firstRunHandoffModel";
import { interfaceLocale } from "../theme/interfaceLocale";

export interface FirstRunSessionImportProps {
  readonly client: FirstRunSessionImportClient;
  /** The checkout Project chosen for the first thread: the one sessions come into. */
  readonly project: FirstRunHandoffProject;
  /** Called while an import runs so the wizard can hold navigation. */
  readonly onBusyChange?: (busy: boolean) => void;
}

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
  return new Date(lastModified).toLocaleDateString(interfaceLocale, {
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
 * sessions the chosen checkout Project already has. The person scopes it (provider
 * accounts, how far back), then ticks the sessions to bring in; nothing is
 * ticked at first and leaving it closed imports nothing.
 *
 * The host lists only Projects this window has bound, and a Project added in
 * first run is bound to none yet: the step listed nothing for it. Opening the
 * step therefore first brings the Project into this window through the shell's
 * own Project switch, the same authority transition Start makes.
 */
export function FirstRunSessionImport(props: FirstRunSessionImportProps) {
  const { client, onBusyChange, project } = props;
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState<Range>("30");
  const [skippedAccounts, setSkippedAccounts] = useState<ReadonlySet<string>>(() => new Set());
  const [accountsSeen, setAccountsSeen] = useState<ReadonlyArray<FirstRunSessionAccount>>([]);
  const [listing, setListing] = useState<Listing>({ status: "idle" });
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [importing, setImporting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [refusals, setRefusals] = useState<ReadonlyMap<string, string>>(() => new Map());
  const reasonId = useId();
  const [notice, setNotice] = useState<{
    readonly summary: string;
    readonly problems: ReadonlyArray<string>;
  }>();
  const importAbortRef = useRef<AbortController | undefined>(undefined);
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;

  // Whether this window holds the Project yet: bound once, then listed again freely.
  const boundRef = useRef(false);
  const scopedAccountIds = accountsSeen
    .filter((account) => !skippedAccounts.has(String(account.providerInstanceId)))
    .map((account) => account.providerInstanceId);
  // What the person left out, so the first answer naming the accounts does not list twice.
  const accountScope = [...skippedAccounts].sort().join(",");
  const scopeRef = useRef({ scopedAccountIds, accountsSeen });
  scopeRef.current = { scopedAccountIds, accountsSeen };

  useEffect(() => {
    if (!open) return;
    setNotice(undefined);
    setRefusals(new Map());
    const scope = scopeRef.current;
    const accountIds = nonEmpty(scope.scopedAccountIds);
    if (accountIds === undefined && scope.accountsSeen.length > 0) {
      setListing({ status: "ready", accounts: scope.accountsSeen, projects: [] });
      setSelected(new Set());
      return;
    }
    const controller = new AbortController();
    setListing({ status: "loading" });
    const bound = boundRef.current
      ? Promise.resolve(true)
      : client.bindProject(project.id, project.name);
    void bound
      .then((held) => {
        if (controller.signal.aborted) return undefined;
        if (!held) {
          setListing({
            status: "failed",
            message: `Could not open ${project.name} in this window, so its sessions cannot be listed.`,
          });
          return undefined;
        }
        boundRef.current = true;
        return client.list(
          {
            projectIds: [project.id],
            // Before the first answer names the accounts, none are excluded yet.
            ...(accountIds === undefined ? {} : { providerInstanceIds: accountIds }),
            ...(range === "all" ? {} : { withinDays: Number(range) as FirstRunSessionWindowDays }),
          },
          controller.signal,
        );
      })
      .then(
        (answer) => {
          if (answer === undefined || controller.signal.aborted) return;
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
  }, [client, open, project.id, project.name, accountScope, range, refresh]);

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
    // A retry may cover only part of the list. Preserve the other rows' guidance.
    const reasons = new Map(refusals);
    const problems: string[] = [];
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
              for (const session of chunk)
                reasons.set(keyOf(project.projectId, session), answer.message);
              continue;
            }
            answer.results.forEach((result, index) => {
              const session = chunk[index];
              if (result.kind === "code-native-session-imported") imported += 1;
              else if (result.kind === "code-native-session-skipped") skipped += 1;
              else {
                refused += 1;
                if (session !== undefined)
                  reasons.set(keyOf(project.projectId, session), result.message);
              }
              if (session !== undefined && result.kind !== "code-native-session-refused")
                done.add(keyOf(project.projectId, session));
            });
          }
        }
      }
    } catch {
      // A stopped import is the person's choice; any other failure is told.
      if (!controller.signal.aborted)
        problems.push("Could not finish bringing in the selected sessions.");
    } finally {
      importAbortRef.current = undefined;
      setImporting(false);
      onBusyChangeRef.current?.(false);
    }
    for (const key of done) reasons.delete(key);
    setRefusals(reasons);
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
    if (controller.signal.aborted) {
      problems.unshift("Stopped. Sessions not yet brought in stay listed.");
    }
    setNotice({
      summary: `${String(imported)} imported · ${String(skipped)} skipped · ${String(refused)} refused`,
      problems,
    });
  }

  // Keep choices across a refresh, but only offer sessions confirmed by the current list.
  const selectedCount = listing.status === "ready" ? selected.size : 0;
  const retry = selectedCount > 0 && [...selected].every((key) => refusals.has(key));
  const totalListed =
    listing.status === "ready"
      ? listing.projects.reduce((sum, project) => sum + project.sessions.length, 0)
      : 0;
  const nameOf = (projectId: ProjectId): string =>
    String(projectId) === String(project.id) ? project.name : "Project";
  const accountName = (session: FirstRunSession): string =>
    accountsSeen.find(
      (account) => String(account.providerInstanceId) === String(session.providerInstanceId),
    )?.displayName ?? "Provider";

  return (
    <FirstRunOption
      className="first-run__sessions"
      open={open}
      label="Bring in past sessions"
      onOpenChange={(next) => {
        if (!importing) setOpen(next);
      }}
    >
      <p className="first-run__caveat" role="note">
        Import sessions as threads. Your original files stay in place.
      </p>

      <fieldset className="first-run__session-scope" disabled={importing}>
        <legend>Date range</legend>
        <OctantRadioGroup
          appearance="segmented"
          aria-label="Date range"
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
            <OctantRadioGroupItem
              appearance="segmented"
              aria-label={RANGE_LABEL[value]}
              key={value}
              value={value}
            >
              {value === "all" ? RANGE_LABEL[value] : `${value} days`}
            </OctantRadioGroupItem>
          ))}
        </OctantRadioGroup>
        {accountsSeen.length > 1 ? (
          <div
            className="first-run__session-accounts"
            role="group"
            aria-label="Provider accounts to read"
          >
            <span aria-hidden="true">Accounts</span>
            {accountsSeen.map((account) => (
              <label key={String(account.providerInstanceId)}>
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
                <span className="first-run__discovered-text">
                  <span className="first-run__discovered-title">{account.displayName}</span>
                  {account.unavailable === undefined ? null : (
                    <span className="first-run__discovered-meta">{account.unavailable}</span>
                  )}
                </span>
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
          {accountsSeen.length > 1 && scopedAccountIds.length === 0
            ? "Choose an account to see its sessions."
            : "No matching sessions found."}
        </p>
      ) : null}
      <div className="first-run__session-selection" role="group" aria-label="Session import">
        {listing.status === "ready" &&
          listing.projects
            .filter((project) => project.sessions.length > 0)
            .map((project, projectIndex) => {
              const checked = project.sessions.filter((session) =>
                selected.has(keyOf(project.projectId, session)),
              ).length;
              const name = nameOf(project.projectId);
              return (
                <section
                  aria-label={`Sessions in ${name}`}
                  className="first-run__session-project"
                  key={String(project.projectId)}
                >
                  <div className="first-run__session-header">
                    <span className="first-run__discovered-title">
                      {name}
                      <span className="first-run__session-total">
                        {project.sessions.length}
                        <span className="sr-only">
                          {project.sessions.length === 1 ? " session" : " sessions"}
                        </span>
                      </span>
                    </span>
                    <span className="first-run__session-tools">
                      <OctantButton
                        aria-label={`Select all in ${name}`}
                        disabled={importing || checked === project.sessions.length}
                        onClick={() => setProjectSelection(project, true)}
                        type="button"
                        size="sm"
                        variant="ghost"
                      >
                        <span>
                          <span className="first-run__select-prefix">Select </span>all
                        </span>
                      </OctantButton>
                      <OctantButton
                        aria-label={`Select none in ${name}`}
                        disabled={importing || checked === 0}
                        onClick={() => setProjectSelection(project, false)}
                        type="button"
                        size="sm"
                        variant="ghost"
                      >
                        <span>
                          <span className="first-run__select-prefix">Select </span>none
                        </span>
                      </OctantButton>
                    </span>
                  </div>
                  <ul aria-label={`Sessions in ${name}`} className="first-run__session-list">
                    {project.sessions.map((session, index) => {
                      const key = keyOf(project.projectId, session);
                      const refusal = refusals.get(key);
                      const description = `${reasonId}-${projectIndex}-${index}`;
                      const title = session.title ?? "Untitled session";
                      return (
                        <li key={key}>
                          <label>
                            <OctantCheckbox
                              aria-label={title}
                              aria-describedby={refusal === undefined ? undefined : description}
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
                              {refusal === undefined ? null : (
                                <span className="first-run__session-reason" id={description}>
                                  <CircleAlert aria-hidden="true" size={16} />
                                  {refusal}
                                </span>
                              )}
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
            })}

        <div className="first-run__session-actions">
          {notice === undefined ? null : (
            <div className="first-run__session-result" role="status">
              <p>{notice.summary}</p>
              {notice.problems.length > 0 ? (
                <ul className="grid gap-1 mt-2">
                  {notice.problems.map((reason, index) => (
                    <li key={index}>{reason}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          )}
          {importing || refusals.size === 0 ? (
            <p className="first-run__caveat" role="status">
              {importing
                ? "Bringing in sessions…"
                : `${countLabel(selectedCount, "session")} selected`}
            </p>
          ) : null}
          <div className="first-run__session-buttons">
            {importing ? (
              <OctantButton
                onClick={() => importAbortRef.current?.abort()}
                type="button"
                variant="secondary"
              >
                Stop
              </OctantButton>
            ) : (
              <OctantButton
                disabled={selectedCount === 0}
                onClick={() => void bringIn()}
                type="button"
                variant="secondary"
                size="sm"
              >
                {selectedCount === 0
                  ? "Import selected"
                  : `${retry ? "Retry" : "Import"} ${countLabel(selectedCount, "session")}`}
              </OctantButton>
            )}
            {!importing && refusals.size > 0 ? (
              <OctantButton
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setRefresh((value) => value + 1)}
              >
                Refresh list
              </OctantButton>
            ) : null}
          </div>
        </div>
      </div>
    </FirstRunOption>
  );
}
