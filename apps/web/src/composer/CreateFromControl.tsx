import type { GithubClient } from "@octant/client-runtime/github-client";
import type { IntegrationClient } from "@octant/client-runtime/integration-client";
import type { TerminalSessionClient } from "@octant/client-runtime/terminal-session-client";
import type {
  GithubIssueContextRequest,
  LinearIssueContextRequest,
  ProjectId,
  ProjectLinearTarget,
  TerminalSessionImportRequest,
  TerminalSessionSummary,
} from "@octant/contracts";
import { lazy, Suspense, useEffect } from "react";
import { moveWithinTabList } from "../ui/base/radioGroupKeys";
import {
  loadGithubRecentRepositories,
  loadGithubRepositories,
} from "../checkout/githubRepositoriesReadAhead";
import { loadLinearIssues } from "../linear/linearIssuesReadAhead";
import { PopupSkeletonRows } from "../ui/base/PopupSkeletonRows";

const LazyCreateFromIssuePicker = lazy(() =>
  import("../github/CreateFromIssuePicker").then((module) => ({
    default: module.CreateFromIssuePicker,
  })),
);

const LazyCreateFromLinearIssuePicker = lazy(() =>
  import("../linear/CreateFromLinearIssuePicker").then((module) => ({
    default: module.CreateFromLinearIssuePicker,
  })),
);
import { loadTerminalSessions } from "../terminalSessions/terminalSessionsReadAhead";
import { useSessionLabel } from "../terminalSessions/useSessionLabel";

const LazyCreateFromTerminalSessionPicker = lazy(() =>
  import("../terminalSessions/CreateFromTerminalSessionPicker").then((module) => ({
    default: module.CreateFromTerminalSessionPicker,
  })),
);
import { OctantButton } from "../ui/base/OctantButton";
import { Issue, X } from "../ui/icons";
import { ComposerPanelMark } from "./ComposerPanelMark";

export type CreateFromTab = "github" | "linear" | "terminal";

export interface CreateFromSources {
  readonly githubClient?: GithubClient | undefined;
  readonly linearClient?: IntegrationClient | undefined;
  readonly defaultLinearTarget?: ProjectLinearTarget | undefined;
  readonly terminalSessions?:
    | { readonly client: TerminalSessionClient; readonly projectId: ProjectId }
    | undefined;
}

/**
 * Reads the lists the popup shows before anyone opens it, so the rows are on
 * screen from its first frame. Safe to call every time it opens: an answer that
 * is still fresh is not asked for again.
 */
function readAhead(sources: CreateFromSources): void {
  const ignore = () => undefined;
  if (sources.githubClient !== undefined) {
    void loadGithubRepositories(sources.githubClient).catch(ignore);
    void loadGithubRecentRepositories(sources.githubClient).catch(ignore);
  }
  if (sources.linearClient !== undefined) {
    void loadLinearIssues(sources.linearClient, sources.defaultLinearTarget).catch(ignore);
  }
  if (sources.terminalSessions !== undefined) {
    void loadTerminalSessions(
      sources.terminalSessions.client,
      sources.terminalSessions.projectId,
    ).catch(ignore);
  }
}

/**
 * "Create from…" on a start screen: a row of the plus menu, and a quiet mark
 * inside the box once a source is chosen or while its popup is open. The mark
 * takes the source's name, and its remove mark lets the source go. The popup is
 * one fixed frame: its tabs, its search and its list area stand in the same
 * boxes whether the rows have arrived or not, so nothing in it resizes, moves
 * or jumps while it loads or while a tab is chosen.
 */
export function CreateFromControl(
  props: CreateFromSources & {
    readonly creating: boolean;
    readonly open: boolean;
    readonly tab: CreateFromTab;
    readonly onTabChange: (tab: CreateFromTab) => void;
    readonly selectedGithub?: GithubIssueContextRequest;
    readonly selectedLinear?: LinearIssueContextRequest;
    readonly selectedTerminal?: TerminalSessionImportRequest;
    readonly onSelectTerminal: (session: TerminalSessionSummary) => void;
    readonly selectedLabel?: string;
    readonly onSelectGithub: (issue: GithubIssueContextRequest, title: string) => void;
    readonly onSelectLinear: (
      issue: LinearIssueContextRequest & { readonly identifier: string },
      title: string,
    ) => void;
    readonly onClear: () => void;
    readonly onToggle: () => void;
  },
) {
  const { githubClient, linearClient, defaultLinearTarget, terminalSessions } = props;
  const terminalProject = terminalSessions?.projectId;
  const showGithub = githubClient !== undefined;
  const showLinear = linearClient !== undefined;
  const showTerminal = terminalSessions !== undefined;
  const sessionLabel = useSessionLabel();
  const selectedLabel =
    props.selectedTerminal !== undefined && props.selectedLabel !== undefined
      ? sessionLabel(props.selectedLabel)
      : props.selectedLabel;

  // When the control mounts and whenever the Project changes, so a reopen is instant.
  useEffect(() => {
    readAhead({ githubClient, linearClient, defaultLinearTarget, terminalSessions });
  }, [githubClient, linearClient, defaultLinearTarget, terminalSessions?.client, terminalProject]);

  const activeTab: CreateFromTab =
    props.tab === "linear" && showLinear
      ? "linear"
      : props.tab === "github" && showGithub
        ? "github"
        : props.tab === "terminal" && showTerminal
          ? "terminal"
          : showGithub
            ? "github"
            : showLinear
              ? "linear"
              : "terminal";
  const tabs: ReadonlyArray<{ readonly id: CreateFromTab; readonly label: string }> = [
    ...(showGithub ? [{ id: "github" as const, label: "GitHub" }] : []),
    ...(showLinear ? [{ id: "linear" as const, label: "Linear" }] : []),
    ...(showTerminal ? [{ id: "terminal" as const, label: "Terminal" }] : []),
  ];
  const panel = (
    <div className="create-from-popup__panel">
      {/* One source is no choice, and its tab alone read as a wide button. */}
      {tabs.length < 2 ? null : (
        <div
          aria-label="Create from"
          className="create-from-popup__tabs"
          onKeyDown={moveWithinTabList}
          role="tablist"
        >
          {tabs.map((tab) => (
            <OctantButton
              aria-selected={activeTab === tab.id}
              className="create-from-popup__tab"
              key={tab.id}
              onClick={() => props.onTabChange(tab.id)}
              role="tab"
              tabIndex={activeTab === tab.id ? 0 : -1}
              type="button"
              variant="bare"
            >
              {tab.label}
            </OctantButton>
          ))}
        </div>
      )}
      <div
        className="create-from-popup__body"
        {...(tabs.length < 2 ? {} : { role: "tabpanel" as const })}
      >
        {activeTab === "github" && githubClient !== undefined ? (
          <Suspense fallback={<PopupSkeletonRows label="Loading issues…" />}>
            <LazyCreateFromIssuePicker
              client={githubClient}
              disabled={props.creating}
              onSelect={props.onSelectGithub}
              {...(props.selectedGithub === undefined ? {} : { selected: props.selectedGithub })}
            />
          </Suspense>
        ) : null}
        {activeTab === "linear" && linearClient !== undefined ? (
          <Suspense fallback={<PopupSkeletonRows label="Loading issues…" />}>
            <LazyCreateFromLinearIssuePicker
              client={linearClient}
              disabled={props.creating}
              onSelect={props.onSelectLinear}
              {...(defaultLinearTarget === undefined ? {} : { defaultLinearTarget })}
              {...(props.selectedLinear === undefined ? {} : { selected: props.selectedLinear })}
            />
          </Suspense>
        ) : null}
        {activeTab === "terminal" && terminalSessions !== undefined ? (
          <Suspense fallback={<PopupSkeletonRows label="Loading sessions…" />}>
            <LazyCreateFromTerminalSessionPicker
              client={terminalSessions.client}
              disabled={props.creating}
              onSelect={props.onSelectTerminal}
              projectId={terminalSessions.projectId}
              {...(props.selectedTerminal === undefined
                ? {}
                : { selected: props.selectedTerminal })}
            />
          </Suspense>
        ) : null}
      </div>
    </div>
  );
  return (
    <>
      <ComposerPanelMark
        action="Create from…"
        align="start"
        disabled={props.creating}
        icon={<Issue aria-hidden="true" size={16} />}
        menuKey="composer-create-from"
        onOpenChange={(open) => {
          if (open === props.open) return;
          if (open)
            readAhead({ githubClient, linearClient, defaultLinearTarget, terminalSessions });
          props.onToggle();
        }}
        open={props.open}
        panelClassName="create-from-popup"
        set={
          selectedLabel === undefined
            ? undefined
            : {
                name: selectedLabel,
                label: `Starts from ${selectedLabel}, change`,
              }
        }
        side="bottom"
        title={
          showGithub || showLinear ? "Create from an issue or session" : "Create from a session"
        }
      >
        {panel}
      </ComposerPanelMark>
      {selectedLabel === undefined ? null : (
        <OctantButton
          aria-label="Remove what this thread starts from"
          disabled={props.creating}
          onClick={props.onClear}
          size="icon"
          title="Remove"
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" size={12} />
        </OctantButton>
      )}
    </>
  );
}
