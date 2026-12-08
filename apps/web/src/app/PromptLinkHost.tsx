import {
  decodeThreadBoardPullRequestIdentity,
  type ThreadBoardPullRequestIdentity,
} from "@octant/contracts";
import type { CodeDeepLink, LinkedRepository } from "@octant/contracts/desktop-bridge";
import type { OctantMode } from "@octant/contracts/modes";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import { isValidBranchName } from "@octant/domain/code-worktree-naming";
import { cleanLinkedPrompt } from "@octant/domain/linked-prompt-policy";
import { useContext, useEffect, useRef, useState } from "react";
import { composerThreadDrafts } from "../composer/composerThreadDraftStore";
import { afterDraftKept } from "../composer/newThreadDrafts";
import {
  NewTaskDraftsContext,
  newThreadDraftHasContent,
  newThreadDraftScope,
} from "../composer/useNewTaskPrompt";
import type { providerGroupsForProject } from "../projects/ProjectProviderPolicySection";
import { matchLinkedModel } from "../providers/linkedModelSelection";
import { NewThreadProjectList } from "../shell/NewThreadProjectList";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantToast } from "../ui/base/OctantToast";
import { Info, X } from "../ui/icons";
import type { CodeController } from "../code/useCodeController";
import type { ShellActions } from "./shellActions";

/** The model a link chose, for the draft it opened only. */
export type LinkedModelPick = ModelPickerSelection & { readonly mode: OctantMode };

type PromptLink = Extract<CodeDeepLink, { kind: "new-thread" | "thread" | "pull-request" }>;

export function isPromptLink(link: CodeDeepLink | undefined): link is PromptLink {
  return link?.kind === "new-thread" || link?.kind === "thread" || link?.kind === "pull-request";
}

export interface PromptLinkHostProps {
  /** The link waiting to be opened; the host takes only the prompt forms. */
  readonly link: CodeDeepLink | undefined;
  /** The link was opened, or refused: it is no longer waiting. */
  readonly onTaken: () => void;
  readonly actions: ShellActions;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly threads: ReadonlyArray<{
    readonly mode: OctantMode;
    readonly threadId: string;
    readonly title: string;
    readonly projectId?: string | undefined;
  }>;
  readonly code: Pick<CodeController, "bootstrap" | "navigation">;
  readonly groups: Readonly<Record<OctantMode, ReadonlyArray<PickerGroup>>>;
  /** A Code Project's provider policy, applied to the Code groups. */
  readonly forProject: typeof providerGroupsForProject;
  /** Clone is offered only where GitHub is on. */
  readonly githubOn: boolean;
  /** The link's model, for that draft only; never saved as a choice or a default. */
  readonly onLinkedModel: (pick: LinkedModelPick | undefined) => void;
}

interface Notice {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  readonly tone?: "warning" | "danger";
  readonly leavesAfterMs?: number;
  readonly action?: { readonly label: string; readonly onSelect: () => void };
}

/** What a link asks to fill, once its Project (if any) is known. */
interface Fill {
  readonly mode: OctantMode;
  readonly projectId: ProjectId | undefined;
  readonly prompt: string | undefined;
  readonly removed: number;
  readonly branch?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  /** Several Projects use the link's repository: the person may switch. */
  readonly switchAmong?: ReadonlyArray<ProjectId>;
  /** A pull request link's pull request, opened beside the draft once it is open. */
  readonly pullRequest?: ThreadBoardPullRequestIdentity | undefined;
}

/** A link whose repository no Project here uses, held until the person chooses. */
interface Held {
  readonly repo: LinkedRepository;
  readonly fill: Omit<Fill, "projectId">;
  /** A pull request link's number, so its pull request opens once a Project appears. */
  readonly pullRequestNumber?: number;
}

const NOTICE_LEAVES_AFTER_MS = 6_000;

/**
 * Opens the prompt forms of a desktop link: a New thread draft, a thread's
 * composer, or a pull request. A link only fills a draft or a composer; it
 * never sends, never sets a level and never counts as text the person typed.
 * Loaded only once a link arrives, so none of this is in the first bundle.
 */
export function PromptLinkHost(props: PromptLinkHostProps) {
  const drafts = useContext(NewTaskDraftsContext);
  const [notices, setNotices] = useState<ReadonlyArray<Notice>>([]);
  const [held, setHeld] = useState<Held>();
  const [switchAmong, setSwitchAmong] = useState<ReadonlyArray<ProjectId>>();
  const latest = useRef(props);
  latest.current = props;
  const { link, projects, threads, code } = props;

  const notify = (notice: Notice) =>
    setNotices((current) => [...current.filter((item) => item.key !== notice.key), notice]);
  const dismiss = (key: string) =>
    setNotices((current) => current.filter((item) => item.key !== key));

  const linkNotices = (
    removed: number,
    among?: ReadonlyArray<ProjectId>,
    prompt: "prompt" | "no-prompt" = "prompt",
  ) => {
    notify({
      key: "link",
      title: prompt === "prompt" ? "Prompt from a link" : "Opened from a link",
      detail:
        prompt === "prompt"
          ? "Read it before you send."
          : "More than one Project uses this repository.",
      leavesAfterMs: NOTICE_LEAVES_AFTER_MS,
      ...(among === undefined
        ? {}
        : { action: { label: "Switch Project", onSelect: () => setSwitchAmong(among) } }),
    });
    if (removed > 0) {
      notify({
        key: "hidden",
        title: "Hidden characters removed",
        detail: `This prompt held ${String(removed)} hidden ${removed === 1 ? "character" : "characters"}. Octant removed them. Read the prompt before you send it.`,
        tone: "warning",
      });
    }
  };

  /** Fills the mode's New thread draft, after keeping the open one among Drafts. */
  const fillDraft = (fill: Fill) => {
    const { actions, onLinkedModel } = latest.current;
    void afterDraftKept(actions.resetNewTaskDraft(fill.mode), () => {
      actions.closeWorkspaceReaders();
      actions.setDraftError(undefined);
      actions.setDraftPendingMessage(undefined);
      actions.aimDraftAtThisComputer();
      // Written to the mode's own draft, not handed to whichever draft is
      // open: a Chat draft still on screen took a Work link's prompt.
      if (fill.prompt !== undefined) {
        if (drafts === undefined) actions.setPendingDraftPrompt(fill.prompt);
        else drafts.write(newThreadDraftScope(fill.mode), fill.prompt);
      }
      let error: string | undefined;
      if (fill.branch !== undefined) {
        if (isValidBranchName(fill.branch)) actions.setPendingDraftBranch(fill.branch);
        else {
          error =
            "The link named a branch Octant can't use, so the draft starts from your usual branch.";
        }
      }
      const { projectId } = fill;
      actions.setDraftProjectSelection((current) => {
        if (projectId !== undefined) return { ...current, [fill.mode]: projectId };
        const { [fill.mode]: _previous, ...rest } = current;
        return rest;
      });
      const model = linkedModel(fill, projectId);
      onLinkedModel(model.pick);
      error = model.error ?? error;
      // A notice, not the draft's error line: opening another mode's draft
      // clears the error line after the draft opens, so a Chat-to-Code link's
      // reason never showed.
      if (error !== undefined) {
        notify({ key: "model", title: "Prompt from a link", detail: error, tone: "warning" });
      }
      void actions.openDraftThread(fill.mode, projectId).then(() => {
        if (fill.pullRequest !== undefined) {
          actions.selectProjectPullRequestIdentity(fill.pullRequest);
        }
      });
      if (fill.prompt !== undefined) linkNotices(fill.removed, fill.switchAmong);
      // Without a prompt, a repository more than one Project uses still offers
      // the switch.
      else if (fill.switchAmong !== undefined) linkNotices(0, fill.switchAmong, "no-prompt");
    });
  };

  const linkedModel = (
    fill: Fill,
    projectId: ProjectId | undefined,
  ): { readonly pick?: LinkedModelPick; readonly error?: string } => {
    const { groups, forProject } = latest.current;
    const project =
      projectId === undefined
        ? undefined
        : latest.current.projects.find((candidate) => String(candidate.id) === String(projectId));
    const available =
      fill.mode === "code" && project?.type === "code"
        ? forProject(project, groups.code)
        : groups[fill.mode];
    const match = matchLinkedModel(available, fill.provider, fill.model);
    if (match === undefined) return {};
    if (match.status === "exact") return { pick: { ...match.selection, mode: fill.mode } };
    if (match.status === "provider-first-model") {
      return {
        pick: { ...match.selection, mode: fill.mode },
        error:
          "The link asked for a model this provider doesn't offer here, so the draft uses its first model.",
      };
    }
    return {
      error:
        match.status === "no-provider"
          ? "The link asked for a provider that isn't set up here, so the draft uses your usual model."
          : "The link asked for a model this Project can't use here, so the draft uses your usual model.",
    };
  };

  /** Asks before a link replaces words already in the New thread draft. */
  const openDraft = (fill: Fill) => {
    const scope = newThreadDraftScope(fill.mode);
    if (
      newThreadDraftHasContent(drafts, fill.mode) &&
      (drafts?.read(scope) ?? "") !== (fill.prompt ?? "")
    ) {
      notify({
        key: "replace",
        title: "Prompt from a link",
        detail:
          "A draft is already open. Open the linked prompt in its place? Your draft stays in Drafts.",
        action: {
          label: "Replace draft",
          onSelect: () => {
            dismiss("replace");
            fillDraft(fill);
          },
        },
      });
      return;
    }
    fillDraft(fill);
  };

  /** Puts a linked prompt in a thread's own composer, asking before it replaces words. */
  const fillThread = (mode: OctantMode, threadId: string, prompt: string, removed: number) => {
    const write = () => {
      composerThreadDrafts.write(mode, threadId, {
        text: prompt,
        caretIndex: prompt.length,
        stagedDropped: false,
      });
      linkNotices(removed);
    };
    const existing = composerThreadDrafts.read(mode, threadId)?.text ?? "";
    if (existing.trim().length > 0 && existing !== prompt) {
      notify({
        key: "replace",
        title: "Prompt from a link",
        detail: "This thread's composer already holds words. Replace them with the linked prompt?",
        action: {
          label: "Replace",
          onSelect: () => {
            dismiss("replace");
            write();
          },
        },
      });
      return;
    }
    write();
  };

  /** Active Code Projects using the repository, most recently used first. */
  const projectsFor = (repo: LinkedRepository): ReadonlyArray<ProjectSummary> => {
    const key = repositoryKey(repo.host, repo.owner, repo.name);
    const matches = projects.filter(
      (project) =>
        project.type === "code" &&
        project.lifecycle === "active" &&
        project.connectedRepository !== undefined &&
        repositoryKey(
          project.connectedRepository.host,
          project.connectedRepository.owner,
          project.connectedRepository.repository,
        ) === key,
    );
    const lastUsed = (project: ProjectSummary) => {
      let latestSequence = -1;
      for (const thread of code.bootstrap?.threads ?? []) {
        if (String(thread.projectId) !== String(project.id)) continue;
        const activity = code.bootstrap?.activity.find(
          (row) => String(row.threadId) === String(thread.id),
        );
        if (activity !== undefined) {
          latestSequence = Math.max(latestSequence, Number(activity.lastSequence));
        }
      }
      return latestSequence;
    };
    // A stable sort keeps the Project list's order among Projects never used.
    return [...matches].sort((a, b) => lastUsed(b) - lastUsed(a));
  };

  const cleanPrompt = (
    prompt: string | undefined,
  ): { readonly prompt: string | undefined; readonly removed: number } | undefined => {
    if (prompt === undefined) return { prompt: undefined, removed: 0 };
    const cleaned = cleanLinkedPrompt(prompt);
    if (cleaned.text.trim().length === 0) {
      if (cleaned.removed === 0) return { prompt: undefined, removed: 0 };
      notify({
        key: "hidden",
        title: "Nothing opened",
        detail: "The link's prompt held only hidden characters, so Octant opened nothing.",
        tone: "danger",
      });
      return undefined;
    }
    return { prompt: cleaned.text, removed: cleaned.removed };
  };

  // A held link opens as soon as a Project with its repository appears.
  useEffect(() => {
    if (held === undefined) return;
    const [project] = projectsFor(held.repo);
    if (project === undefined) return;
    setHeld(undefined);
    const identity =
      held.pullRequestNumber === undefined
        ? undefined
        : pullRequestIdentity(project.id, held.repo, held.pullRequestNumber);
    if (held.fill.prompt === undefined && identity !== undefined) {
      latest.current.actions.selectProjectPullRequestIdentity(identity);
      return;
    }
    openDraft({ ...held.fill, projectId: project.id, pullRequest: identity });
  }, [held, projects]);

  useEffect(() => {
    if (!isPromptLink(link)) return;
    const { onTaken } = latest.current;
    if (link.kind === "thread") {
      const thread = threads.find(
        (candidate) => candidate.mode === link.mode && candidate.threadId === link.threadId,
      );
      // An unknown thread leaves the link waiting, as a thread link always has.
      if (thread === undefined) return;
      onTaken();
      // A prompt of hidden characters only opens nothing, as its notice says.
      const cleaned = cleanPrompt(link.prompt);
      if (cleaned === undefined) return;
      openThread(latest.current.actions, thread);
      if (cleaned.prompt !== undefined) {
        fillThread(link.mode, link.threadId, cleaned.prompt, cleaned.removed);
      }
      return;
    }
    const cleaned = cleanPrompt(link.prompt);
    if (cleaned === undefined) {
      onTaken();
      return;
    }
    if (link.kind === "pull-request") {
      const pullRequestThread = pullRequestThreadOf(code.navigation, link.repo, link.number);
      if (pullRequestThread !== undefined) {
        const thread = threads.find(
          (candidate) =>
            candidate.mode === "code" && candidate.threadId === String(pullRequestThread),
        );
        if (thread === undefined) return;
        onTaken();
        openThread(latest.current.actions, thread);
        if (cleaned.prompt !== undefined) {
          fillThread("code", thread.threadId, cleaned.prompt, cleaned.removed);
        }
        return;
      }
      onTaken();
      const url =
        link.repo.host === "github.com"
          ? `https://github.com/${link.repo.owner}/${link.repo.name}/pull/${String(link.number)}`
          : undefined;
      const words =
        cleaned.prompt === undefined
          ? undefined
          : url === undefined
            ? cleaned.prompt
            : `${cleaned.prompt}\n\n${url}`;
      const fill = {
        mode: "code" as const,
        prompt: words,
        removed: cleaned.removed,
        provider: link.provider,
        model: link.model,
      };
      const matches = projectsFor(link.repo);
      const [project] = matches;
      if (project === undefined) {
        setHeld({ repo: link.repo, fill, pullRequestNumber: link.number });
        return;
      }
      // Nothing is checked out: the pull request opens beside the draft.
      const identity = pullRequestIdentity(project.id, link.repo, link.number);
      if (words === undefined) {
        if (identity !== undefined)
          latest.current.actions.selectProjectPullRequestIdentity(identity);
        return;
      }
      openDraft({
        ...fill,
        projectId: project.id,
        pullRequest: identity,
        ...(matches.length > 1 ? { switchAmong: matches.map((item) => item.id) } : {}),
      });
      return;
    }
    const fill = {
      mode: link.mode,
      prompt: cleaned.prompt,
      removed: cleaned.removed,
      branch: link.mode === "code" ? link.branch : undefined,
      provider: link.provider,
      model: link.model,
    };
    if (link.projectId !== undefined) {
      const project = projects.find(
        (candidate) => String(candidate.id) === link.projectId && candidate.type === link.mode,
      );
      // A Project not listed yet leaves the link waiting; an archived one opens nothing.
      if (project === undefined) return;
      onTaken();
      if (project.lifecycle === "active") openDraft({ ...fill, projectId: project.id });
      return;
    }
    onTaken();
    if (link.repo === undefined) {
      openDraft({ ...fill, projectId: undefined });
      return;
    }
    const matches = projectsFor(link.repo);
    const [project] = matches;
    if (project === undefined) {
      setHeld({ repo: link.repo, fill });
      return;
    }
    openDraft({
      ...fill,
      projectId: project.id,
      ...(matches.length > 1 ? { switchAmong: matches.map((item) => item.id) } : {}),
    });
  }, [link, projects, threads, code.bootstrap, code.navigation]);

  const repoLabel = held === undefined ? "" : `${held.repo.owner}/${held.repo.name}`;
  const switchChoices =
    switchAmong === undefined
      ? []
      : projects.flatMap((project) =>
          project.type === "code" && switchAmong.some((id) => String(id) === String(project.id))
            ? [
                {
                  id: project.id,
                  name: project.name,
                  location: "Local",
                  folder: project.binding.canonicalRoot,
                },
              ]
            : [],
        );
  return (
    <>
      {notices.map((notice) => (
        <OctantToast
          key={notice.key}
          {...(notice.action === undefined
            ? {}
            : { action: { ...notice.action, inPlace: true as const } })}
          detail={notice.detail}
          {...(notice.leavesAfterMs === undefined ? {} : { leavesAfterMs: notice.leavesAfterMs })}
          onDismiss={() => dismiss(notice.key)}
          title={notice.title}
          {...(notice.tone === undefined ? {} : { tone: notice.tone })}
        />
      ))}
      {held === undefined ? null : (
        <div className="toast" role="status">
          <Info aria-hidden="true" className="toast__icon" size={16} />
          <div className="toast__content">
            <strong className="toast-title">Prompt from a link</strong>
            <p>
              No Project here uses {repoLabel}.{" "}
              {props.githubOn && held.repo.host === "github.com" ? (
                <OctantButton
                  className="toast__action"
                  onClick={() =>
                    latest.current.actions.openProjectCreate("code", { source: "github" })
                  }
                  type="button"
                  variant="link"
                >
                  Clone
                </OctantButton>
              ) : null}{" "}
              <OctantButton
                className="toast__action"
                onClick={() => {
                  const { fill } = held;
                  setHeld(undefined);
                  openDraft({ ...fill, projectId: undefined });
                }}
                type="button"
                variant="link"
              >
                Start without a Project
              </OctantButton>
            </p>
          </div>
          <OctantIconButton
            className="toast__dismiss"
            label="Dismiss notification"
            onClick={() => setHeld(undefined)}
            size="icon-sm"
            variant="ghost"
          >
            <X aria-hidden="true" size={14} />
          </OctantIconButton>
        </div>
      )}
      {switchAmong === undefined ? null : (
        <NewThreadProjectList
          offersNoProject={false}
          onClose={() => setSwitchAmong(undefined)}
          onPick={(projectId) => {
            setSwitchAmong(undefined);
            if (projectId === undefined) return;
            // The draft moves, words and all: they are the mode's, not the Project's.
            const { actions } = latest.current;
            void actions.openDraftThread("code", projectId).then((accepted) => {
              if (accepted) {
                actions.setDraftProjectSelection((current) => ({ ...current, code: projectId }));
              }
            });
          }}
          projects={switchChoices}
        />
      )}
    </>
  );
}

function openThread(actions: ShellActions, thread: PromptLinkHostProps["threads"][number]): void {
  actions.closeWorkspaceReaders();
  if (thread.mode === "chat") actions.selectChatThread(thread.threadId);
  else if (thread.mode === "work") actions.selectWorkThread(thread.threadId);
  else actions.selectCodeThread(thread.threadId);
}

/** The Code thread that links the pull request, as the side panel finds one. */
function pullRequestThreadOf(
  navigation: CodeController["navigation"],
  repo: LinkedRepository,
  number: number,
): string | undefined {
  if (repo.host !== "github.com") return undefined;
  const row = navigation.find((candidate) =>
    candidate.pullRequestSummaries?.items.some(
      (item) =>
        item.identity.repositoryOwner.toLowerCase() === repo.owner.toLowerCase() &&
        item.identity.repositoryName.toLowerCase() === repo.name.toLowerCase() &&
        item.identity.number === number,
    ),
  );
  return row === undefined ? undefined : String(row.threadId);
}

/** The pull request's identity in a Project, or nothing for one the contract refuses. */
function pullRequestIdentity(
  projectId: ProjectId,
  repo: LinkedRepository,
  number: number,
): ThreadBoardPullRequestIdentity | undefined {
  try {
    return decodeThreadBoardPullRequestIdentity({
      projectId,
      repositoryOwner: repo.owner,
      repositoryName: repo.name,
      number,
    });
  } catch {
    return undefined;
  }
}

/** The lower-case `host/owner/name` Home matches Projects by. */
function repositoryKey(host: string, owner: string, name: string): string {
  return `${host}/${owner}/${name}`.toLowerCase();
}
