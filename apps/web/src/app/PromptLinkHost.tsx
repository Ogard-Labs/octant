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
import { useContext, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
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

/** Each mode's linked model, so a link or a pick in one mode leaves another's alone. */
export type LinkedModels = Readonly<Partial<Record<OctantMode, LinkedModelPick | undefined>>>;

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
  /**
   * The workspace is ready, Projects have loaded and provider loading has
   * settled. Until then a link waits: resolved earlier, a link that launched
   * the app lost its provider and model, and a `repo=` link said no Project
   * used its repository.
   */
  readonly ready: boolean;
  /** The Project each mode's New thread draft names. */
  readonly draftProjects: Readonly<Partial<Record<OctantMode, ProjectId>>>;
  /** The link's model, for that mode's draft only; never saved as a choice or a default. */
  readonly onLinkedModels: Dispatch<SetStateAction<LinkedModels>>;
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
  /** A pull request link's pull request, opened beside the draft in whichever Project it opens in. */
  readonly pullRequest?: LinkedPullRequest | undefined;
}

interface LinkedPullRequest {
  readonly repo: LinkedRepository;
  readonly number: number;
}

/** A link whose repository no Project here uses, held until the person chooses. */
interface Held {
  readonly repo: LinkedRepository;
  readonly fill: Omit<Fill, "projectId">;
}

/** Projects the person may switch the link's draft or pull request to, and what the link asked for. */
interface SwitchOffer {
  readonly among: ReadonlyArray<ProjectId>;
  readonly fill: Fill;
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
  const [switchOffer, setSwitchOffer] = useState<SwitchOffer>();
  const latest = useRef(props);
  latest.current = props;
  const { link, projects, threads, code } = props;

  const notify = (notice: Notice) =>
    setNotices((current) => [...current.filter((item) => item.key !== notice.key), notice]);
  const dismiss = (key: string) =>
    setNotices((current) => current.filter((item) => item.key !== key));

  const linkNotices = (
    removed: number,
    offer?: SwitchOffer,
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
      ...(offer === undefined
        ? {}
        : { action: { label: "Switch Project", onSelect: () => setSwitchOffer(offer) } }),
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
    const { actions } = latest.current;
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
      setLinkedModel(fill.mode, model.pick);
      error = model.error ?? error;
      // A notice, not the draft's error line: opening another mode's draft
      // clears the error line after the draft opens, so a Chat-to-Code link's
      // reason never showed.
      if (error !== undefined) {
        notify({ key: "model", title: "Prompt from a link", detail: error, tone: "warning" });
      }
      void actions.openDraftThread(fill.mode, projectId).then(() => {
        const identity = identityIn(projectId, fill.pullRequest);
        if (identity !== undefined) actions.selectProjectPullRequestIdentity(identity);
      });
      const offer = switchOfferFor(fill);
      if (fill.prompt !== undefined) linkNotices(fill.removed, offer);
      // Without a prompt, a repository more than one Project uses still offers
      // the switch.
      else if (offer !== undefined) linkNotices(0, offer, "no-prompt");
    });
  };

  const switchOfferFor = (fill: Fill): SwitchOffer | undefined =>
    fill.switchAmong === undefined ? undefined : { among: fill.switchAmong, fill };

  /** Opens a pull request link without a prompt in the Side panel, offering the switch. */
  const showPullRequest = (fill: Fill) => {
    const identity = identityIn(fill.projectId, fill.pullRequest);
    if (identity !== undefined) latest.current.actions.selectProjectPullRequestIdentity(identity);
    const offer = switchOfferFor(fill);
    if (offer !== undefined) linkNotices(0, offer, "no-prompt");
  };

  /** Moves what the link opened to another Project, resolving its model and pull request there. */
  const switchTo = (offer: SwitchOffer, projectId: ProjectId) => {
    const { actions } = latest.current;
    const { switchAmong: _offered, ...asked } = offer.fill;
    const fill: Fill = { ...asked, projectId };
    if (fill.prompt === undefined && fill.pullRequest !== undefined) {
      showPullRequest(fill);
      return;
    }
    // The draft moves, words and all: they are the mode's, not the Project's.
    void actions.openDraftThread(fill.mode, projectId).then((accepted) => {
      if (!accepted) return;
      actions.setDraftProjectSelection((current) => ({ ...current, [fill.mode]: projectId }));
      const model = linkedModel(fill, projectId);
      setLinkedModel(fill.mode, model.pick);
      if (model.error !== undefined) {
        notify({ key: "model", title: "Prompt from a link", detail: model.error, tone: "warning" });
      }
      const identity = identityIn(projectId, fill.pullRequest);
      if (identity !== undefined) actions.selectProjectPullRequestIdentity(identity);
    });
  };

  const setLinkedModel = (mode: OctantMode, pick: LinkedModelPick | undefined) =>
    latest.current.onLinkedModels((current) => ({ ...current, [mode]: pick }));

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
    const sameWords = (drafts?.read(scope) ?? "") === (fill.prompt ?? "");
    if (newThreadDraftHasContent(drafts, fill.mode) && sameWords) {
      const open = latest.current.draftProjects[fill.mode];
      if (String(open) === String(fill.projectId)) {
        // The same link opened again: its draft comes to the front unchanged,
        // instead of a second copy among Drafts.
        void latest.current.actions.openDraftThread(fill.mode, fill.projectId);
        return;
      }
    }
    if (newThreadDraftHasContent(drafts, fill.mode) && !sameWords) {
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
      // Only the words change: staged review findings and side-chat returns
      // in the same stored draft stay.
      const current = composerThreadDrafts.read(mode, threadId);
      composerThreadDrafts.write(mode, threadId, {
        ...current,
        text: prompt,
        caretIndex: prompt.length,
        stagedDropped: current?.stagedDropped ?? false,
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

  /** Opens what the link asked for in the Project its repository resolves to. */
  const openIn = (fill: Omit<Fill, "projectId">, matches: ReadonlyArray<ProjectSummary>) => {
    const [project] = matches;
    if (project === undefined) return;
    const resolved: Fill = {
      ...fill,
      projectId: project.id,
      ...(matches.length > 1 ? { switchAmong: matches.map((item) => item.id) } : {}),
    };
    if (resolved.prompt === undefined && resolved.pullRequest !== undefined) {
      showPullRequest(resolved);
      return;
    }
    openDraft(resolved);
  };

  // A held link opens as soon as a Project with its repository appears.
  useEffect(() => {
    if (held === undefined) return;
    const matches = projectsFor(held.repo);
    if (matches.length === 0) return;
    setHeld(undefined);
    openIn(held.fill, matches);
  }, [held, projects]);

  useEffect(() => {
    if (!isPromptLink(link) || !props.ready) return;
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
      const address = pullRequestAddress(link.repo, link.number);
      // Nothing is checked out: the pull request opens beside the draft.
      const fill = {
        mode: "code" as const,
        prompt: cleaned.prompt === undefined ? undefined : `${cleaned.prompt}\n\n${address}`,
        removed: cleaned.removed,
        provider: link.provider,
        model: link.model,
        pullRequest: { repo: link.repo, number: link.number },
      };
      const matches = projectsFor(link.repo);
      if (matches.length === 0) {
        setHeld({ repo: link.repo, fill });
        return;
      }
      openIn(fill, matches);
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
    if (matches.length === 0) {
      setHeld({ repo: link.repo, fill });
      return;
    }
    openIn(fill, matches);
  }, [link, props.ready, projects, threads, code.bootstrap, code.navigation]);

  const repoLabel = held === undefined ? "" : `${held.repo.owner}/${held.repo.name}`;
  const switchChoices =
    switchOffer === undefined
      ? []
      : projects.flatMap((project) =>
          project.type === "code" &&
          switchOffer.among.some((id) => String(id) === String(project.id))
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
                  // Never an empty draft: a pull request link without a
                  // prompt still holds the pull request's address.
                  const words =
                    fill.prompt ??
                    (fill.pullRequest === undefined
                      ? undefined
                      : pullRequestAddress(fill.pullRequest.repo, fill.pullRequest.number));
                  openDraft({
                    ...fill,
                    prompt: words,
                    pullRequest: undefined,
                    projectId: undefined,
                  });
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
      {switchOffer === undefined ? null : (
        <NewThreadProjectList
          offersNoProject={false}
          onClose={() => setSwitchOffer(undefined)}
          onPick={(projectId) => {
            setSwitchOffer(undefined);
            if (projectId !== undefined) switchTo(switchOffer, projectId);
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

/** The pull request's web address on github.com, or `host/owner/name#number` elsewhere. */
function pullRequestAddress(repo: LinkedRepository, number: number): string {
  return repo.host === "github.com"
    ? `https://github.com/${repo.owner}/${repo.name}/pull/${String(number)}`
    : `${repo.host}/${repo.owner}/${repo.name}#${String(number)}`;
}

/** The pull request's identity in a Project, or nothing for one the contract refuses. */
function identityIn(
  projectId: ProjectId | undefined,
  pullRequest: LinkedPullRequest | undefined,
): ThreadBoardPullRequestIdentity | undefined {
  if (projectId === undefined || pullRequest === undefined) return undefined;
  const { repo, number } = pullRequest;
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
