import type {
  CodeProjectPullRequestDetailQuery,
  CodeProjectPullRequestStackRebaseCommand,
  CodeProjectPullRequestStackRebaseOutcome,
  CodeProjectPullRequestStackRebaseRecorded,
  EventActor,
  WindowId,
} from "@octant/contracts";
import { decideStackRebase } from "@octant/domain/code-pull-request-action-policy";
import { parseGithubRemote } from "@octant/domain/github-remote-identity";
import type {
  CodeProjectPullRequestActionAuthority,
  CodeProjectPullRequestCaller,
} from "./codeProjectPullRequestActionService";
import type {
  ForgePullRequestHeadPushTarget,
  ForgePullRequestIdentityRequest,
  ForgePullRequestSummaryResult,
} from "./forgePullRequestPorts";
import type { StackRebaseGitPort, StackRebaseLayer } from "./stackRebaseGitPort";

export interface CodeProjectPullRequestStackRebaseForge {
  summary(
    request: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ): Promise<ForgePullRequestSummaryResult>;
  headPushTarget?(
    request: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ): Promise<ForgePullRequestHeadPushTarget>;
  defaultBranch?(
    request: Omit<ForgePullRequestIdentityRequest, "number">,
    signal: AbortSignal,
  ): Promise<string | undefined>;
}

/** A local Project's repository folder and whether its Strict is on; undefined for a server Project or none. */
export type CodeProjectPullRequestStackRebaseFolder = (
  projectId: CodeProjectPullRequestDetailQuery["projectId"],
) => { readonly repositoryRoot: string; readonly strict: boolean } | undefined;

type RecordedLayer = CodeProjectPullRequestStackRebaseRecorded["layers"][number];
type RecordedResult = CodeProjectPullRequestStackRebaseRecorded["result"];

/**
 * Rebases a whole stack of the person's pull requests onto its base in one
 * action, then force-pushes every layer under a lease on the head it read.
 * Only the person reaches it: the local window or a device paired as the
 * person; the route refuses every other caller and no agent tool sends it.
 * Every pull request is checked before any Git runs, the same way a stack
 * merge is. Thread checkouts on those branches are never reset; the answer
 * names them so the person can pull. Every attempt that passes the
 * authorization check is journaled with who asked.
 */
export class CodeProjectPullRequestStackRebaseService {
  readonly #authority: CodeProjectPullRequestActionAuthority;
  readonly #forge: CodeProjectPullRequestStackRebaseForge;
  readonly #folder: CodeProjectPullRequestStackRebaseFolder;
  readonly #git: Pick<StackRebaseGitPort, "rebase" | "remotes" | "remoteDefaultBranch">;
  readonly #record: (record: CodeProjectPullRequestStackRebaseRecorded, actor?: EventActor) => void;
  /** Repository folders a rebase runs in now: one at a time per repository. */
  readonly #running = new Set<string>();

  constructor(options: {
    readonly authority: CodeProjectPullRequestActionAuthority;
    readonly forge: CodeProjectPullRequestStackRebaseForge;
    readonly folder: CodeProjectPullRequestStackRebaseFolder;
    readonly git: Pick<StackRebaseGitPort, "rebase" | "remotes" | "remoteDefaultBranch">;
    readonly record: (
      record: CodeProjectPullRequestStackRebaseRecorded,
      actor?: EventActor,
    ) => void;
  }) {
    this.#authority = options.authority;
    this.#forge = options.forge;
    this.#folder = options.folder;
    this.#git = options.git;
    this.#record = options.record;
  }

  async rebaseStack(
    windowId: WindowId,
    command: CodeProjectPullRequestStackRebaseCommand,
    signal: AbortSignal,
    caller: CodeProjectPullRequestCaller,
    actor?: EventActor,
  ): Promise<CodeProjectPullRequestStackRebaseOutcome> {
    // A force-push of every layer is the person's own act; the route refuses
    // any other caller first, and this holds the line if a route forgets.
    if (caller !== "local-window") return { status: "refused", reason: "not-authorized" };
    if (command.items.length === 0) return { status: "refused", reason: "empty" };
    let host = "github.com";
    for (const item of command.items) {
      const authorized = await this.#authority.authorizePullRequest(windowId, {
        projectId: command.projectId,
        repositoryOwner: command.repositoryOwner,
        repositoryName: command.repositoryName,
        number: item.number,
      });
      if (authorized.status === "disconnected")
        return { status: "unavailable", reason: "disconnected" };
      if (authorized.status !== "authorized")
        return { status: "refused", reason: "not-authorized" };
      host = authorized.host;
    }

    const layers: RecordedLayer[] = command.items.map((item) => ({
      number: item.number,
      oldHead: item.headSha,
    }));
    let baseTip: string | undefined;
    const finish = (
      outcome: CodeProjectPullRequestStackRebaseOutcome,
    ): CodeProjectPullRequestStackRebaseOutcome => {
      const result: RecordedResult =
        outcome.status === "rebased"
          ? { status: "rebased" }
          : outcome.status === "conflict"
            ? { status: "conflict", number: outcome.number }
            : outcome.status === "push-refused"
              ? {
                  status: "push-refused",
                  moved: outcome.moved,
                  ...(outcome.unconfirmed === undefined || outcome.unconfirmed.length === 0
                    ? {}
                    : { unconfirmed: outcome.unconfirmed }),
                }
              : outcome;
      this.#record(
        {
          projectId: command.projectId,
          ...(host === "github.com" ? {} : { repositoryHost: host }),
          repositoryOwner: command.repositoryOwner,
          repositoryName: command.repositoryName,
          baseBranch: command.baseBranch,
          ...(baseTip === undefined ? {} : { baseTip }),
          layers,
          result,
        },
        actor,
      );
      return outcome;
    };

    const folder = this.#folder(command.projectId);
    if (folder === undefined) return finish({ status: "unavailable", reason: "unavailable" });
    if (this.#running.has(folder.repositoryRoot)) return finish({ status: "busy" });
    this.#running.add(folder.repositoryRoot);
    try {
      const forge = this.#forge;
      if (forge.headPushTarget === undefined)
        return finish({ status: "unavailable", reason: "unavailable" });
      const read: Array<{
        readonly number: number;
        readonly headBranch: string;
        readonly baseBranch: string;
        readonly target: Extract<ForgePullRequestHeadPushTarget, { status: "read" }>;
      }> = [];
      for (const [index, item] of command.items.entries()) {
        const identity = {
          host,
          projectId: command.projectId,
          owner: command.repositoryOwner,
          name: command.repositoryName,
          number: item.number,
        };
        const summary = await forge.summary(identity, signal);
        if (summary.status !== "read" || summary.state !== "open")
          return finish({ status: "refused", reason: "unreadable" });
        if (summary.headSha.toLowerCase() !== item.headSha.toLowerCase())
          return finish({ status: "refused", reason: "stale" });
        const target = await forge.headPushTarget(identity, signal);
        if (target.status === "permissions-unreadable")
          return finish({ status: "refused", reason: "push-permission-unreadable" });
        if (target.status !== "read") return finish({ status: "refused", reason: "unreadable" });
        layers[index] = {
          number: item.number,
          headRepository: `${target.owner}/${target.name}`,
          branch: summary.headBranch,
          oldHead: item.headSha,
        };
        read.push({
          number: item.number,
          headBranch: summary.headBranch,
          baseBranch: summary.baseBranch,
          target,
        });
      }
      // Each head is fetched from and pushed to its own repository: the
      // Project's remote for the base repository, the person's own remote
      // for a fork when one names it, else the fork's address in the form the
      // base remote uses, so the same credentials reach it.
      const remotes = await this.#git.remotes(folder.repositoryRoot, signal);
      const admitted = new Set([host]);
      const remoteFor = (owner: string, name: string) =>
        remotes.find((remote) => {
          const parsed = parseGithubRemote(remote.url, admitted);
          return (
            parsed.status === "resolved" &&
            parsed.identity.host === host &&
            parsed.identity.owner.toLowerCase() === owner.toLowerCase() &&
            parsed.identity.name.toLowerCase() === name.toLowerCase()
          );
        });
      const base = remoteFor(command.repositoryOwner, command.repositoryName);
      if (base === undefined) return finish({ status: "unavailable", reason: "unavailable" });
      // The default branch is the stack's trunk. The base remote's HEAD
      // naming a layer settles that the layer is the trunk; anything else
      // asks the forge, since that HEAD is only what the remote said at clone
      // time and stays behind a rename of the default branch.
      const remoteDefault = await this.#git.remoteDefaultBranch(
        folder.repositoryRoot,
        base.name,
        signal,
      );
      const defaultBranch = read.some((entry) => entry.headBranch === remoteDefault)
        ? remoteDefault
        : await forge.defaultBranch?.(
            {
              projectId: command.projectId,
              host,
              owner: command.repositoryOwner,
              name: command.repositoryName,
            },
            signal,
          );
      if (defaultBranch === undefined) return finish({ status: "refused", reason: "unreadable" });
      const decision = decideStackRebase({
        baseBranch: command.baseBranch,
        defaultBranch,
        items: read.map((entry) => ({
          number: entry.number,
          headBranch: entry.headBranch,
          baseBranch: entry.baseBranch,
          crossRepository: entry.target.crossRepository,
          pushable: entry.target.pushable,
        })),
      });
      if (decision.decision === "refuse")
        return finish({ status: "refused", reason: decision.reason });
      const gitLayers: StackRebaseLayer[] = [];
      for (const entry of read) {
        const repository = entry.target.crossRepository
          ? (remoteFor(entry.target.owner, entry.target.name)?.name ??
            forkRemoteUrl(
              base.url,
              command.repositoryOwner,
              command.repositoryName,
              entry.target.owner,
              entry.target.name,
            ))
          : base.name;
        if (repository === undefined)
          return finish({ status: "unavailable", reason: "unavailable" });
        const item = command.items.find((candidate) => candidate.number === entry.number);
        gitLayers.push({
          number: entry.number,
          branch: entry.headBranch,
          headSha: item?.headSha ?? "",
          repository,
        });
      }

      const result = await this.#git.rebase(
        {
          repositoryRoot: folder.repositoryRoot,
          git: folder.strict ? "confined" : "host",
          baseRepository: base.name,
          baseBranch: command.baseBranch,
          layers: gitLayers,
          // Journaled before the first push, so a force-push the host started
          // is on record with who allowed it even if the host stops mid-push.
          beforePush: (planned, readTip) => {
            const pushing = layers.map((layer) => {
              const next = planned.find((entry) => entry.number === layer.number);
              return next === undefined || next.newHead === next.oldHead
                ? layer
                : { ...layer, newHead: next.newHead };
            });
            this.#record(
              {
                projectId: command.projectId,
                ...(host === "github.com" ? {} : { repositoryHost: host }),
                repositoryOwner: command.repositoryOwner,
                repositoryName: command.repositoryName,
                baseBranch: command.baseBranch,
                baseTip: readTip,
                layers: pushing,
                result: { status: "pushing" },
              },
              actor,
            );
          },
        },
        signal,
      );
      baseTip = result.baseTip;
      const withNewHeads = (moved: ReadonlyArray<{ number: number; newHead: string }>) => {
        for (const [index, layer] of layers.entries()) {
          const newHead = moved.find((entry) => entry.number === layer.number)?.newHead;
          if (newHead !== undefined) layers[index] = { ...layer, newHead };
        }
      };
      switch (result.status) {
        case "stale":
          return finish({ status: "refused", reason: "stale" });
        case "failed":
          return finish({ status: "unavailable", reason: "unavailable" });
        case "timed-out":
          return finish({ status: "timed-out" });
        case "up-to-date":
          return finish({ status: "up-to-date" });
        case "conflict":
          return finish({ status: "conflict", number: result.number, paths: result.paths });
        case "push-refused":
          // Only layers a push landed moved on the remote; the journal names
          // no new head for a force-push that never happened.
          withNewHeads(result.layers.filter((layer) => result.moved.includes(layer.number)));
          return finish({
            status: "push-refused",
            moved: result.moved,
            ...(result.unconfirmed.length === 0 ? {} : { unconfirmed: result.unconfirmed }),
            ...(result.divergedBranches.length === 0
              ? {}
              : { divergedBranches: result.divergedBranches }),
          });
        case "rebased":
          withNewHeads(result.layers);
          return finish({
            status: "rebased",
            layers: result.layers,
            divergedBranches: result.divergedBranches,
          });
      }
    } finally {
      this.#running.delete(folder.repositoryRoot);
    }
  }
}

/**
 * The fork's address written the way the base remote is (HTTPS or SSH, same
 * host), so Git reaches it with the credentials the person already uses for
 * the base. Undefined when the base remote's address does not end in its
 * own `OWNER/NAME`.
 */
export function forkRemoteUrl(
  baseUrl: string,
  baseOwner: string,
  baseName: string,
  forkOwner: string,
  forkName: string,
): string | undefined {
  const match = /^(.*[/:])([^/:]+)\/([^/]+?)(\.git)?\/?$/.exec(baseUrl);
  if (match === null) return undefined;
  const [, prefix, owner, name, suffix] = match;
  if (
    prefix === undefined ||
    owner?.toLowerCase() !== baseOwner.toLowerCase() ||
    name?.toLowerCase() !== baseName.toLowerCase()
  )
    return undefined;
  return `${prefix}${forkOwner}/${forkName}${suffix ?? ""}`;
}
