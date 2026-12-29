import {
  MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_FAILURES,
  type CodeProjectPullRequestAutoFixFailure,
  type CodeProjectPullRequestMergeMethod,
  type CodeProjectPullRequestMergeWait,
  type PullRequestBabysitRules,
  type PullRequestBabysitStatus,
} from "@octant/contracts";
import type { CoordinatorDoneWhenPullRequestFact } from "@octant/domain";
import {
  ghHostnameArguments,
  ghRepositoryArguments,
  sanitizeGhEnvironment,
  validRepository,
  type GhCommandPort,
  type GhCommandResult,
} from "./ghPullRequestPort";
import { redactHostSecrets } from "../process/secretRedaction";
import type {
  ForgePullRequestSwitchPort,
  ForgePullRequestMergeRead,
  ForgeAutoFixFailureDetail,
  ForgeAutoMergeResult,
  ForgeAutoMergeSettings,
  ForgeCiLogEntry,
  ForgeCiLogsResult,
  ForgeCiRerunPlan,
  ForgeCiRerunResult,
  ForgePullRequestActivity,
  ForgePullRequestHistoryWindow,
  ForgePullRequestObservationEvidence,
  ForgePullRequestSwitchObservation,
  ForgePullRequestSwitchReads,
  ForgePullRequestSwitchRequest,
} from "./forgePullRequestPorts";

/** Failed checks whose log Auto-fix fetches on one observation. */
const MAX_LOGGED_CHECKS = 4;
const REVIEW_THREADS_PAGE = 50;
/** Pages read before giving up, so a huge pull request cannot hold a pass open. */
const MAX_REVIEW_THREAD_PAGES = 10;
const MAX_COMMENT_BYTES = 2_048;

/** Failed checks one CI read fetches a log for when no check is named. */
const MAX_CI_LOGGED_CHECKS = 4;
/** Check names a CI read reports as still running. */
const MAX_CI_RUNNING_NAMES = 20;
/** How much of a failed job's log is kept from its end while it is read. */
const CI_LOG_TAIL_BYTES = 256 * 1024;

const VIEW_FIELDS =
  "id,url,state,headRefOid,headRefName,baseRefName,mergeable,autoMergeRequest,reviewDecision";
const ACTIVITY_VIEW_FIELDS = `${VIEW_FIELDS},statusCheckRollup,mergeStateStatus,mergeCommit,mergedBy`;
/** The newest reviews and comments a watch keeps from one read. */
const MAX_ACTIVITY_ENTRIES = 50;
/**
 * A watch's reviews and comments come from their own query, not from
 * `gh pr view --json reviews,comments`: that pages through the pull request's
 * whole history, and a long enough discussion outgrows the command's 1 MiB
 * output cap, so every pass would fail. Only the newest window is asked for.
 */
const discussionQuery = (waitEvidence: boolean) =>
  `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewRequests(first:8){nodes{asCodeOwner requestedReviewer{... on User{login} ... on Team{combinedSlug}}}} reviews(last:${MAX_ACTIVITY_ENTRIES}){${waitEvidence ? "totalCount " : ""}nodes{id authorAssociation author{login __typename} state submittedAt body viewerDidAuthor}} comments(last:${MAX_ACTIVITY_ENTRIES}){nodes{id authorAssociation author{login __typename} createdAt body viewerDidAuthor}}}}}`;
/**
 * Bodies are cut inside `gh`, before they reach stdout. jq slices by code
 * point, one past the byte clamp, so a body over the clamp still reaches
 * `clampBytes` long enough to be marked cut. Control characters are dropped
 * because `tojson` escapes each to six bytes; what is left costs at most four
 * bytes per code point, so 2 × 50 bodies stay near 820 KB, under the cap
 * however long the history is. (`tojson` is printed raw; gh's own encoder
 * would also escape `<`, `>` and `&` to six bytes.)
 */
const discussionFilter = (waitEvidence: boolean) =>
  `def cut: (.body // "")[0:${MAX_COMMENT_BYTES + 1}] | explode | map(select(. == 9 or . == 10 or . == 13 or (. > 31 and . != 127))) | implode; .data.repository.pullRequest | {${waitEvidence ? 'reviewCount: (if (.reviews.nodes | type) == "array" then .reviews.totalCount else null end), ' : ""}reviewRequests: (.reviewRequests.nodes // []), reviews: [(.reviews.nodes // [])[] | .body = cut], comments: [(.comments.nodes // [])[] | .body = cut]} | tojson`;
/** Queue removals and workflow names a watch keeps from one read. */
const MAX_QUEUE_REMOVALS = 10;
const MAX_AWAITING_APPROVAL = 10;
const MAX_CHECK_SUITES = 50;
/**
 * What a watch reads beside the discussion while the pull request is open:
 * the host's own login (to leave out its own queue removals), the newest merge
 * queue removals, and the head's check suites with whether a run waits for a
 * person. Its own query, so a failure loses only these facts.
 */
const standingQuery = (waitEvidence: boolean) =>
  `query($owner:String!,$name:String!,$number:Int!){viewer{login} repository(owner:$owner,name:$name){pullRequest(number:$number){timelineItems(last:${MAX_QUEUE_REMOVALS},itemTypes:[REMOVED_FROM_MERGE_QUEUE_EVENT]){${waitEvidence ? "filteredCount " : ""}nodes{... on RemovedFromMergeQueueEvent{id createdAt reason actor{login}}}} commits(last:1){nodes{commit{oid checkSuites(first:${MAX_CHECK_SUITES}){${waitEvidence ? "totalCount " : ""}nodes{status conclusion workflowRun{workflow{name} pendingDeploymentRequests{totalCount}}}}}}}}}}`;
const PASSING_CHECK_CONCLUSIONS = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);
const REVIEW_THREADS_QUERY = `query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:${REVIEW_THREADS_PAGE},after:$after){pageInfo{hasNextPage endCursor} nodes{id isResolved isOutdated path line comments(first:10){nodes{authorAssociation author{login __typename} body}}}}}}}`;

/**
 * The forge calls behind Merge when ready and Auto-fix, through the host's
 * own `gh` login. Turning auto-merge on is the forge's own feature: the host
 * never merges in a loop of its own. Observations only read.
 */
export class GhPullRequestSwitchPort implements ForgePullRequestSwitchPort {
  readonly #command: GhCommandPort;
  readonly #environment: NodeJS.ProcessEnv;
  readonly #logBytes: number;

  constructor(options: {
    readonly command: GhCommandPort;
    readonly inheritedEnvironment?: NodeJS.ProcessEnv;
    /** How much of the end of a failed job's log one failure carries. */
    readonly logBytes?: number;
  }) {
    this.#command = options.command;
    this.#environment = sanitizeGhEnvironment(options.inheritedEnvironment ?? process.env);
    this.#logBytes = options.logBytes ?? 4_096;
  }

  async readAutoMergeSettings(
    request: Pick<ForgePullRequestSwitchRequest, "host" | "owner" | "name">,
    signal: AbortSignal,
  ): Promise<ForgeAutoMergeSettings> {
    const { host } = request;
    const repository = `${request.owner}/${request.name}`;
    if (!validRepository(repository)) return { status: "unavailable", reason: "unavailable" };
    const result = await this.#run(
      ["api", `repos/${repository}`, ...ghHostnameArguments(host)],
      signal,
    );
    if (result === undefined) return { status: "unavailable", reason: "disconnected" };
    if (result.exitCode !== 0) {
      const failure = classifyFailure(result);
      return {
        status: "unavailable",
        reason: failure.status === "unavailable" ? failure.reason : "unavailable",
      };
    }
    const value = parseJson(result.stdout);
    if (!isRecord(value)) return { status: "unavailable", reason: "unavailable" };
    return {
      status: "read",
      allowAutoMerge: value.allow_auto_merge === true,
      methods: {
        merge: value.allow_merge_commit === true,
        squash: value.allow_squash_merge === true,
        rebase: value.allow_rebase_merge === true,
      },
    };
  }

  /**
   * Turns on the forge's auto-merge, pinned to the head the person saw, so a
   * push between the click and the forge's merge is refused by the forge.
   */
  async enableAutoMerge(
    request: ForgePullRequestSwitchRequest & {
      readonly method: CodeProjectPullRequestMergeMethod;
      readonly headSha: string;
      /**
       * Expected GitHub pull request node ID from the identity owner. When
       * supplied, verified before enabling auto-merge so a head check can
       * never pass against another pull request's row.
       */
      readonly expectedPullRequestNodeId?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgeAutoMergeResult> {
    const { host } = request;
    const repository = `${request.owner}/${request.name}`;
    if (!validRepository(repository) || !validNumber(request.number)) {
      return { status: "refused", reason: "failed" };
    }
    if (request.expectedPullRequestNodeId !== undefined) {
      const check = await this.#run(
        [
          "pr",
          "view",
          String(request.number),
          ...ghRepositoryArguments(host, repository),
          "--json",
          "id,headRefOid,state",
        ],
        signal,
      );
      if (check === undefined) return { status: "unavailable", reason: "disconnected" };
      if (check.exitCode !== 0) return classifyFailure(check);
      const parsed = parseJson(check.stdout);
      if (!isRecord(parsed)) return { status: "unavailable", reason: "unavailable" };
      if (
        typeof parsed.id === "string" &&
        /^[A-Za-z0-9+/=_-]{1,128}$/.test(parsed.id) &&
        parsed.id !== request.expectedPullRequestNodeId
      ) {
        return { status: "refused", reason: "stale" };
      }
      if (typeof parsed.headRefOid === "string" && parsed.headRefOid !== request.headSha) {
        return { status: "refused", reason: "stale" };
      }
      if (normalizeState(parsed.state) !== "open") {
        return { status: "refused", reason: "not-open" };
      }
    }
    const result = await this.#run(
      [
        "pr",
        "merge",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        "--auto",
        `--${request.method}`,
        "--match-head-commit",
        request.headSha,
      ],
      signal,
    );
    if (result === undefined) return { status: "unavailable", reason: "disconnected" };
    if (result.exitCode === 0) return { status: "enabled" };
    return classifyFailure(result);
  }

  async disableAutoMerge(
    request: ForgePullRequestSwitchRequest,
    signal: AbortSignal,
  ): Promise<ForgeAutoMergeResult> {
    const { host } = request;
    const repository = `${request.owner}/${request.name}`;
    if (!validRepository(repository) || !validNumber(request.number)) {
      return { status: "refused", reason: "failed" };
    }
    const result = await this.#run(
      [
        "pr",
        "merge",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        "--disable-auto",
      ],
      signal,
    );
    if (result === undefined) return { status: "unavailable", reason: "disconnected" };
    if (result.exitCode === 0) return { status: "disabled" };
    return classifyFailure(result);
  }

  /**
   * One read of what the switches watch: state, head, whether the forge still
   * holds auto-merge, failed required checks with a trimmed log tail,
   * unresolved review threads with their comments, and a merge conflict; and,
   * for a watch, every check on the head with the reviews and comments.
   */
  async observe(
    request: ForgePullRequestSwitchRequest,
    signal: AbortSignal,
    reads: ForgePullRequestSwitchReads = { failures: true, activity: false },
  ): Promise<ForgePullRequestSwitchObservation> {
    const { host } = request;
    const repository = `${request.owner}/${request.name}`;
    if (!validRepository(repository) || !validNumber(request.number)) {
      return { status: "unavailable" };
    }
    const waitEvidence = reads.waitEvidence === true;
    const policies = [reads.babysit, ...(reads.additionalBabysit ?? [])];
    const babysitting = policies.some((rule) => rule !== undefined);
    const labels = policies.some((rule) => rule?.requiredLabel !== undefined);
    let fields = reads.activity ? ACTIVITY_VIEW_FIELDS : VIEW_FIELDS;
    if (waitEvidence) fields += ",closedAt,mergedAt";
    if (reads.checkSnooze) fields += reads.activity ? ",number" : ",number,statusCheckRollup";
    if (babysitting) fields += reads.activity ? ",isDraft" : ",isDraft,mergeStateStatus";
    if (labels) fields += ",labels";
    const viewArguments = [
      "pr",
      "view",
      String(request.number),
      ...ghRepositoryArguments(host, repository),
      "--json",
      fields,
    ];
    const view = await this.#run(viewArguments, signal);
    if (view === undefined) return { status: "unavailable" };
    if (view.exitCode !== 0) {
      if (waitEvidence) {
        const failure = classifyFailure(view);
        if (
          (failure.status === "unavailable" && failure.reason === "unauthenticated") ||
          /gh auth login|set the GH_(ENTERPRISE_)?TOKEN environment variable|Resource not accessible by (?:integration|personal access token)|permission denied for (?:this )?repository/i.test(
            view.stderr ?? "",
          )
        )
          return { status: "unavailable", waitRefusal: "unauthenticated" };
        if (
          /Could not resolve to a (?:PullRequest with the number of|Repository with the name)/i.test(
            view.stderr ?? "",
          )
        )
          return { status: "unavailable", waitRefusal: "no-pull-request" };
      }
      return { status: "unavailable" };
    }
    const pullRequest = parseJson(view.stdout);
    if (!isRecord(pullRequest)) return { status: "unavailable" };
    const pullRequestNodeId =
      typeof pullRequest.id === "string" && /^[A-Za-z0-9+/=_-]{1,128}$/.test(pullRequest.id)
        ? pullRequest.id
        : undefined;
    // A snooze can also end on the link, state or head, even without a rollup.
    const observedRepository = (row: Record<string, unknown>) => {
      if (typeof row.url !== "string") return;
      if (
        reads.checkSnooze &&
        (row.number !== request.number ||
          row.url.toLowerCase() !==
            `https://${host}/${repository}/pull/${request.number}`.toLowerCase())
      )
        return;
      return repositoryFromPullRequestUrl(row.url, host);
    };
    const baseRepository = observedRepository(pullRequest);
    if (reads.checkSnooze && (!pullRequestNodeId || !baseRepository))
      return { status: "unavailable" };
    const state = normalizeState(pullRequest.state);
    const headSha = typeof pullRequest.headRefOid === "string" ? pullRequest.headRefOid : "";
    if (state === undefined || headSha === "") return { status: "unavailable" };
    const conflicting = pullRequest.mergeable === "CONFLICTING";
    const reviewsPending =
      pullRequest.reviewDecision === "REVIEW_REQUIRED" ||
      pullRequest.reviewDecision === "CHANGES_REQUESTED";
    let activity: ForgePullRequestActivity | undefined;
    let evidence: ForgePullRequestObservationEvidence | undefined;
    let switchActivityUnavailable = false;
    if (reads.activity || (babysitting && state === "open")) {
      const discussion = await this.#recentDiscussion(request, signal, waitEvidence);
      const discussionUnavailable =
        discussion === undefined ||
        (babysitting &&
          (!Array.isArray(discussion.reviews) || !Array.isArray(discussion.comments)));
      if (discussionUnavailable && !waitEvidence) return { status: "unavailable" };
      switchActivityUnavailable =
        discussionUnavailable && (reads.switchActivity === true || babysitting);
      activity = pullRequestActivity(pullRequest, discussion ?? {}, conflicting, waitEvidence);
      if (reads.activity) {
        const standing =
          state === "open" || waitEvidence
            ? await this.#branchStanding(
                request,
                state === "open" ? headSha : undefined,
                signal,
                waitEvidence,
              )
            : undefined;
        activity = {
          ...activity,
          ...watchStanding(pullRequest, state, conflicting),
          ...standing?.activity,
        };
        if (waitEvidence) {
          const reviews = historyWindow(
            discussion?.reviews,
            discussion?.reviewCount,
            MAX_ACTIVITY_ENTRIES,
            "submittedAt",
          );
          evidence = { ...standing?.evidence, ...(reviews === undefined ? {} : { reviews }) };
        }
      }
    }
    const terminalTime =
      state === "merged"
        ? pullRequest.mergedAt
        : state === "closed"
          ? pullRequest.closedAt
          : undefined;
    const stateAt =
      waitEvidence &&
      typeof terminalTime === "string" &&
      parseTimestampMs(terminalTime) !== undefined
        ? terminalTime
        : undefined;
    const base = {
      status: "observed" as const,
      state,
      ...(stateAt === undefined ? {} : { stateAt }),
      headSha,
      headBranch: typeof pullRequest.headRefName === "string" ? pullRequest.headRefName : "",
      baseBranch: typeof pullRequest.baseRefName === "string" ? pullRequest.baseRefName : "",
      autoMergeEnabled: isRecord(pullRequest.autoMergeRequest),
      ...(pullRequestNodeId === undefined ? {} : { pullRequestNodeId }),
      ...(baseRepository === undefined ? {} : { baseRepository }),
      ...(activity === undefined ? {} : { activity }),
      ...(evidence === undefined ? {} : { evidence }),
    };
    const snapshot = (row: Record<string, unknown>) => {
      const checkSnooze = reads.checkSnooze && checkSnoozeRollup(row.statusCheckRollup);
      return { ...base, ...(checkSnooze && { checkSnooze }), waitingOn: [], failures: [] };
    };
    const unavailable = (keepWaitSnapshot = waitEvidence): ForgePullRequestSwitchObservation => ({
      status: "unavailable",
      ...(keepWaitSnapshot ? { waitSnapshot: snapshot(pullRequest) } : {}),
    });
    if (switchActivityUnavailable) return unavailable();
    if (state !== "open" || !reads.failures) return snapshot(pullRequest);

    // A policy selects a view of the same head. Read each scope once, and
    // keep the ordinary discussion separate from trusted babysitter feedback.
    const allChecks = policies.some((rule) => rule?.checks === "all")
      ? await this.#checks(request, signal, "all")
      : undefined;
    const needRequired =
      policies.some((rule) => rule?.checks !== "all") ||
      (base.autoMergeEnabled &&
        allChecks !== undefined &&
        (allChecks.pending || allChecks.failed.length > 0));
    const requiredChecks = needRequired
      ? await this.#checks(
          request,
          signal,
          policies.some((rule) => rule?.checks === "required") ? "required" : undefined,
        )
      : undefined;
    if (
      (needRequired && !requiredChecks) ||
      (policies.some((rule) => rule?.checks === "all") && !allChecks)
    )
      return unavailable();
    const reviewThreads = await this.#unresolvedReviewThreads(
      request,
      signal,
      babysitting,
      reads.babysit === undefined,
    );
    if (reviewThreads === undefined) return unavailable();

    const logs = new Map<string, string | undefined>();
    let deployment: Promise<string | undefined> | undefined;
    let unstable:
      | Promise<{
          readonly status: "green" | "pending" | "failing" | "unavailable";
          readonly checksHeadSha?: string;
        }>
      | undefined;
    const assess = async (babysit: PullRequestBabysitRules | undefined) => {
      const checks = babysit?.checks === "all" ? allChecks : requiredChecks;
      if (checks === undefined) return;
      const threads = babysit === undefined ? reviewThreads.ordinary : reviewThreads.babysit;
      const failures: ForgeAutoFixFailureDetail[] = [];
      let logged = 0;
      for (const check of checks.failed) {
        let log: string | undefined;
        if (logged < MAX_LOGGED_CHECKS && check.jobId !== undefined) {
          if (!logs.has(check.jobId))
            logs.set(check.jobId, await this.#failedJobLog(host, repository, check.jobId, signal));
          log = logs.get(check.jobId);
        }
        if (log !== undefined) logged += 1;
        failures.push({
          failure: { kind: "check", key: check.name },
          detail: log === undefined ? "No log excerpt was available." : log,
        });
      }
      failures.push(...threads.filter((thread) => !thread.outsideReviewer));
      if (conflicting) {
        failures.push({
          failure: { kind: "conflict", key: "base" },
          detail: `The branch ${base.headBranch} conflicts with ${base.baseBranch}.`,
        });
      }
      if (babysit && pullRequest.mergeStateStatus === "BEHIND" && !conflicting) {
        failures.push({
          failure: { kind: "behind", key: "base" },
          detail: "GitHub requires the branch to be brought up to date with its base.",
        });
      }
      let babysitReady = false;
      let babysitBlockerDetail: string | undefined;
      let babysitBlocker: PullRequestBabysitStatus | undefined;
      if (babysit !== undefined) {
        const label = babysit.requiredLabel;
        const hasLabel =
          label === undefined ||
          (Array.isArray(pullRequest.labels) &&
            pullRequest.labels.some(
              (entry) =>
                isRecord(entry) &&
                typeof entry.name === "string" &&
                entry.name.toLowerCase() === label.toLowerCase(),
            ));
        if (pullRequest.isDraft === true) babysitBlocker = "draft";
        else if (!hasLabel) babysitBlocker = "label";
        else if (pullRequest.reviewDecision === "REVIEW_REQUIRED") babysitBlocker = "approval";
        else if (checks.pending) babysitBlocker = "checks";
        else if (reviewsPending && failures.length === 0) babysitBlocker = "approval";
        else if (threads.some((entry) => entry.outsideReviewer)) babysitBlocker = "outside-review";
        else babysitBlocker = "repository";
        if (babysitBlocker === "approval") {
          babysitBlockerDetail =
            pullRequest.reviewDecision === "CHANGES_REQUESTED"
              ? "Changes requested in review"
              : activity?.requestedApproval;
        }
        if (
          babysitBlocker === "repository" &&
          pullRequest.mergeStateStatus === "BLOCKED" &&
          failures.length === 0
        ) {
          deployment ??= this.#requiredDeploymentBlocker(request, base.baseBranch, headSha, signal);
          babysitBlockerDetail = await deployment;
        }
        const candidate =
          failures.length === 0 &&
          threads.length === 0 &&
          !checks.pending &&
          !reviewsPending &&
          pullRequest.isDraft === false &&
          pullRequest.mergeable === "MERGEABLE" &&
          hasLabel;
        // UNSTABLE can mean only an optional job failed. In that case check the
        // base's requirements, including any required check that has yet to report.
        babysitReady =
          candidate &&
          (pullRequest.mergeStateStatus === "CLEAN" ||
            (pullRequest.mergeStateStatus === "UNSTABLE" &&
              babysit.checks === "required" &&
              (
                await (unstable ??= this.#requiredChecksForCondition(
                  request,
                  repository,
                  base.baseBranch,
                  "UNSTABLE",
                  headSha,
                  signal,
                ))
              ).status === "green"));
      }
      const waitingOn: CodeProjectPullRequestMergeWait[] = [];
      const mergeChecks =
        babysit?.checks === "all" &&
        base.autoMergeEnabled &&
        (checks.pending || checks.failed.length > 0)
          ? requiredChecks
          : checks;
      if (mergeChecks === undefined) return;
      if (mergeChecks.pending || mergeChecks.failed.length > 0) waitingOn.push("checks");
      if (reviewsPending || threads.length > 0) waitingOn.push("reviews");
      if (conflicting) waitingOn.push("conflicts");
      return {
        waitingOn,
        failures: failures.slice(0, MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_FAILURES),
        ...(babysitBlockerDetail && !babysitReady ? { babysitBlockerDetail } : {}),
        ...(babysitBlocker && !babysitReady ? { babysitBlocker } : {}),
        ...(babysit === undefined ? {} : { babysitReady }),
      };
    };
    const first = await assess(reads.babysit);
    if (first === undefined) return unavailable();
    const additionalBabysit = [];
    for (const rule of reads.additionalBabysit ?? []) {
      const extra = await assess(rule);
      if (extra === undefined) return unavailable();
      additionalBabysit.push(extra);
    }
    let verifiedView = pullRequest;
    if (babysitting) {
      // Checks and discussions were read separately. A push during that work
      // invalidates both a repair prompt and a ready notification.
      const latest = await this.#run(viewArguments, signal);
      const finalView = latest?.exitCode === 0 ? parseJson(latest.stdout) : undefined;
      if (
        !isRecord(finalView) ||
        (reads.checkSnooze &&
          (!observedRepository(finalView) || finalView.id !== pullRequestNodeId)) ||
        finalView.headRefOid !== headSha ||
        finalView.baseRefName !== pullRequest.baseRefName ||
        finalView.state !== pullRequest.state ||
        finalView.mergeStateStatus !== pullRequest.mergeStateStatus ||
        finalView.mergeable !== pullRequest.mergeable ||
        finalView.isDraft !== pullRequest.isDraft ||
        finalView.reviewDecision !== pullRequest.reviewDecision ||
        (labels && JSON.stringify(finalView.labels) !== JSON.stringify(pullRequest.labels))
      ) {
        return unavailable(false);
      }
      // A rerun may have replaced the first rollup without changing the head.
      verifiedView = finalView;
    }
    const verified = snapshot(verifiedView);
    return {
      ...verified,
      ...first,
      ...(additionalBabysit.length > 0 && {
        additionalBabysit: additionalBabysit.map((extra) => ({ ...verified, ...extra })),
      }),
    };
  }

  /** Only forge identity and merge facts cross into a scheduled continuation. */
  async readPullRequestMerge(
    request: ForgePullRequestSwitchRequest,
    signal: AbortSignal,
  ): Promise<ForgePullRequestMergeRead> {
    const { host } = request;
    const repository = `${request.owner}/${request.name}`;
    const unavailable = { status: "unavailable" } as const;
    if (!validRepository(repository) || !validNumber(request.number)) return unavailable;
    const view = await this.#run(
      [
        "pr",
        "view",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        "--json",
        "number,url,id,state,baseRefName,mergeCommit",
      ],
      signal,
    );
    if (view?.exitCode !== 0) return unavailable;
    const pr = parseJson(view.stdout);
    if (
      !isRecord(pr) ||
      pr.number !== request.number ||
      typeof pr.url !== "string" ||
      pr.url.toLowerCase() !==
        `https://${host}/${repository.toLowerCase()}/pull/${request.number}` ||
      typeof pr.id !== "string" ||
      !/^[A-Za-z0-9+/=_-]{1,128}$/.test(pr.id) ||
      typeof pr.baseRefName !== "string" ||
      pr.baseRefName.length === 0 ||
      pr.baseRefName.length > 255
    )
      return unavailable;
    const status = normalizeState(pr.state);
    const identity = { pullRequestId: pr.id, baseBranch: pr.baseRefName };
    if (status === "open" || status === "closed") return { status, ...identity };
    if (
      status !== "merged" ||
      !isRecord(pr.mergeCommit) ||
      typeof pr.mergeCommit.oid !== "string" ||
      !/^[0-9a-f]{40}$/i.test(pr.mergeCommit.oid)
    )
      return unavailable;
    return { status, ...identity, mergeCommit: pr.mergeCommit.oid };
  }

  /**
   * Closed-set read for a coordinator's done-when condition: only verified PR
   * identity, remote head SHA, merge state, and (when requested) required checks
   * status with its independently observed checked commit SHA — never PR titles,
   * comments, or check logs.
   */
  async observePullRequestCondition(
    request: ForgePullRequestSwitchRequest,
    options: { readonly requiredChecks: boolean },
    signal: AbortSignal,
  ): Promise<CoordinatorDoneWhenPullRequestFact> {
    const { host } = request;
    const repository = `${request.owner}/${request.name}`;
    if (!validRepository(repository) || !validNumber(request.number)) {
      return { status: "unavailable" };
    }
    const view = await this.#run(
      [
        "pr",
        "view",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        "--json",
        options.requiredChecks
          ? "number,url,state,baseRefName,mergeStateStatus,headRefOid"
          : "number,url,state,headRefOid",
      ],
      signal,
    );
    if (view === undefined || view.exitCode !== 0) return { status: "unavailable" };
    const pullRequest = parseJson(view.stdout);
    if (!isRecord(pullRequest)) return { status: "unavailable" };
    if (pullRequest.number !== undefined && pullRequest.number !== request.number) {
      return { status: "unavailable" };
    }
    if (
      pullRequest.url !== undefined &&
      (typeof pullRequest.url !== "string" ||
        pullRequest.url.toLowerCase() !==
          `https://${host}/${repository.toLowerCase()}/pull/${request.number}`)
    ) {
      return { status: "unavailable" };
    }
    const state = normalizeState(pullRequest.state);
    if (state === undefined) return { status: "unavailable" };
    const headSha =
      typeof pullRequest.headRefOid === "string" &&
      /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(pullRequest.headRefOid)
        ? pullRequest.headRefOid
        : undefined;
    const identity = {
      repositoryOwner: request.owner,
      repositoryName: request.name,
      number: request.number,
      ...(headSha === undefined ? {} : { headSha }),
    };
    if (!options.requiredChecks) return { status: "observed", state, ...identity };
    const mergeStateStatus =
      typeof pullRequest.mergeStateStatus === "string"
        ? pullRequest.mergeStateStatus.toUpperCase()
        : undefined;
    const baseBranch =
      typeof pullRequest.baseRefName === "string" && pullRequest.baseRefName.trim() !== ""
        ? pullRequest.baseRefName.trim()
        : undefined;
    const requiredChecks = await this.#requiredChecksForCondition(
      request,
      repository,
      baseBranch,
      mergeStateStatus,
      headSha,
      signal,
    );
    return {
      status: "observed",
      state,
      ...identity,
      requiredChecks: requiredChecks.status,
      ...(requiredChecks.checksHeadSha === undefined
        ? {}
        : { checksHeadSha: requiredChecks.checksHeadSha }),
    };
  }

  /**
   * Distinguishes passing required checks from unreported checks independently
   * of review or other merge gates. Because `gh pr checks --required` only
   * lists checks that have reported on the PR head (and omits GitHub App ids),
   * whenever `mergeStateStatus` is not `CLEAN` and required checks exist we
   * load the base branch's required status checks (preserving pinned GitHub
   * App ids) and inspect the GraphQL commit rollups cohesively: when
   * `potentialMergeCommit` has reported statuses it is authoritative, falling
   * back to the head commit only when the test-merge commit has none.
   */
  async #requiredChecksForCondition(
    request: ForgePullRequestSwitchRequest,
    repository: string,
    baseBranch: string | undefined,
    mergeStateStatus: string | undefined,
    observedHeadSha: string | undefined,
    signal: AbortSignal,
  ): Promise<{
    readonly status: "green" | "pending" | "failing" | "unavailable";
    readonly checksHeadSha?: string;
  }> {
    const { host } = request;
    const result = await this.#run(
      [
        "pr",
        "checks",
        String(request.number),
        ...ghRepositoryArguments(host, repository),
        "--required",
        "--json",
        "name,bucket",
      ],
      signal,
    );
    if (result === undefined) return { status: "unavailable" };
    const value = parseJson(result.stdout);
    const noChecksReported = !Array.isArray(value)
      ? lacksChecksJson(result) ||
        /no required checks|no checks reported/i.test(`${result.stderr ?? ""}\n${result.stdout}`)
      : value.length === 0;
    if (!noChecksReported) {
      if (!Array.isArray(value)) return { status: "unavailable" };
      let pending = false;
      for (const entry of value) {
        if (!isRecord(entry)) return { status: "unavailable" };
        if (entry.bucket === "fail" || entry.bucket === "cancel") {
          return {
            status: "failing",
            ...(observedHeadSha === undefined ? {} : { checksHeadSha: observedHeadSha }),
          };
        }
        if (entry.bucket === "pending") {
          pending = true;
        } else if (entry.bucket !== "pass" && entry.bucket !== "skipping") {
          return { status: "unavailable" };
        }
      }
      if (pending) {
        return {
          status: "pending",
          ...(observedHeadSha === undefined ? {} : { checksHeadSha: observedHeadSha }),
        };
      }
    }
    // `mergeStateStatus === "CLEAN"` came from the same atomic `gh pr view`
    // response as `headRefOid`, verifying required checks on that exact head.
    if (mergeStateStatus === "CLEAN") {
      return {
        status: "green",
        ...(observedHeadSha === undefined ? {} : { checksHeadSha: observedHeadSha }),
      };
    }
    const required = await this.#baseBranchRequiredChecks(host, repository, baseBranch, signal);
    if (required.status !== "ready") return { status: "unavailable" };
    if (required.checks.length === 0) {
      return {
        status: "green",
        ...(observedHeadSha === undefined ? {} : { checksHeadSha: observedHeadSha }),
      };
    }

    const rollups = await this.#pullRequestCommitRollups(
      host,
      request.owner,
      request.name,
      request.number,
      signal,
    );
    if (rollups.status !== "ready") return { status: "unavailable" };
    const status =
      rollups.testMergeChecks !== undefined && rollups.testMergeChecks.length > 0
        ? evaluateCommitRequiredChecks(required.checks, rollups.testMergeChecks)
        : evaluateCommitRequiredChecks(required.checks, rollups.headChecks);
    return {
      status,
      ...(rollups.headOid === undefined ? {} : { checksHeadSha: rollups.headOid }),
    };
  }

  /**
   * Read-only lookup of every required status check configured on `baseBranch`
   * via classic branch protection or paginated repository rulesets, preserving
   * pinned GitHub App ids (`app_id` / `integration_id`) so same-name checks
   * from distinct apps are tracked separately. Fails closed as `unknown` when
   * either endpoint cannot be read or any page/entry cannot be decoded.
   */
  async #baseBranchRequiredChecks(
    host: string,
    repository: string,
    baseBranch: string | undefined,
    signal: AbortSignal,
  ): Promise<
    | { readonly status: "ready"; readonly checks: ReadonlyArray<RequiredStatusCheck> }
    | { readonly status: "unknown" }
  > {
    if (
      baseBranch === undefined ||
      baseBranch.length > 255 ||
      /[\s\\?#:[\]^~*@{}\0]/.test(baseBranch) ||
      baseBranch.includes("..")
    ) {
      return { status: "unknown" };
    }
    const encodedBranch = encodeURIComponent(baseBranch);
    const checksByKey = new Map<string, RequiredStatusCheck>();
    const addRequiredCheck = (context: string, appId?: number) => {
      const key = `${context}\0${appId === undefined ? "*" : String(appId)}`;
      if (!checksByKey.has(key)) {
        checksByKey.set(key, appId === undefined ? { context } : { context, appId });
      }
    };

    const branchResult = await this.#run(
      ["api", `repos/${repository}/branches/${encodedBranch}`, ...ghHostnameArguments(host)],
      signal,
    );
    if (branchResult === undefined || branchResult.exitCode !== 0) return { status: "unknown" };
    const branchJson = parseJson(branchResult.stdout);
    if (!isRecord(branchJson)) return { status: "unknown" };
    const protection = isRecord(branchJson.protection) ? branchJson.protection : undefined;
    const protectionChecks =
      protection?.enabled === true && isRecord(protection.required_status_checks)
        ? protection.required_status_checks
        : undefined;
    if (protectionChecks !== undefined) {
      const hasStructuredChecks =
        Array.isArray(protectionChecks.checks) && protectionChecks.checks.length > 0;
      if (hasStructuredChecks && Array.isArray(protectionChecks.checks)) {
        for (const check of protectionChecks.checks) {
          if (
            !isRecord(check) ||
            typeof check.context !== "string" ||
            check.context.trim().length === 0
          ) {
            return { status: "unknown" };
          }
          const appId = parseRequiredCheckAppId(check.app_id);
          if (appId === "invalid") return { status: "unknown" };
          addRequiredCheck(check.context, appId);
        }
      } else if (Array.isArray(protectionChecks.contexts)) {
        for (const context of protectionChecks.contexts) {
          if (typeof context !== "string" || context.trim().length === 0) {
            return { status: "unknown" };
          }
          addRequiredCheck(context);
        }
      }
    }

    const rulesResult = await this.#run(
      [
        "api",
        "--paginate",
        "--slurp",
        `repos/${repository}/rules/branches/${encodedBranch}`,
        ...ghHostnameArguments(host),
      ],
      signal,
    );
    if (rulesResult === undefined || rulesResult.exitCode !== 0) return { status: "unknown" };
    const rulesPages = parseJson(rulesResult.stdout);
    if (!Array.isArray(rulesPages)) return { status: "unknown" };
    for (const page of rulesPages) {
      if (!Array.isArray(page)) return { status: "unknown" };
      for (const rule of page) {
        if (!isRecord(rule)) return { status: "unknown" };
        if (rule.type !== "required_status_checks") continue;
        const params = isRecord(rule.parameters) ? rule.parameters : undefined;
        if (!Array.isArray(params?.required_status_checks)) return { status: "unknown" };
        for (const check of params.required_status_checks) {
          if (
            !isRecord(check) ||
            typeof check.context !== "string" ||
            check.context.trim().length === 0
          ) {
            return { status: "unknown" };
          }
          const appId = parseRequiredCheckAppId(check.integration_id);
          if (appId === "invalid") return { status: "unknown" };
          addRequiredCheck(check.context, appId);
        }
      }
    }
    return { status: "ready", checks: [...checksByKey.values()] };
  }

  /**
   * Reads the check rollups for the PR head commit and optional test merge
   * commit (`potentialMergeCommit`) so each commit can be evaluated cohesively
   * with full GitHub App identity (`checkSuite.app.databaseId`).
   */
  async #pullRequestCommitRollups(
    host: string,
    owner: string,
    name: string,
    number: number,
    signal: AbortSignal,
  ): Promise<
    | {
        readonly status: "ready";
        readonly headOid?: string;
        readonly headChecks: ReadonlyArray<ObservedCommitCheck>;
        readonly testMergeChecks?: ReadonlyArray<ObservedCommitCheck>;
      }
    | { readonly status: "unavailable" }
  > {
    const result = await this.#run(
      [
        "api",
        "graphql",
        "-f",
        `owner=${owner}`,
        "-f",
        `name=${name}`,
        "-F",
        `number=${String(number)}`,
        "-f",
        `query=${PR_COMMIT_ROLLUPS_QUERY}`,
        ...ghHostnameArguments(host),
      ],
      signal,
    );
    if (result === undefined || result.exitCode !== 0) return { status: "unavailable" };
    const parsed = parseJson(result.stdout);
    const data = isRecord(parsed) && isRecord(parsed.data) ? parsed.data : undefined;
    const repo = data !== undefined && isRecord(data.repository) ? data.repository : undefined;
    const pr = repo !== undefined && isRecord(repo.pullRequest) ? repo.pullRequest : undefined;
    const commits = pr !== undefined && isRecord(pr.commits) ? pr.commits : undefined;
    const commitNodes = Array.isArray(commits?.nodes) ? commits.nodes : undefined;
    const firstNode =
      commitNodes !== undefined && isRecord(commitNodes[0]) ? commitNodes[0] : undefined;
    const headCommit =
      firstNode !== undefined && isRecord(firstNode.commit) ? firstNode.commit : undefined;
    if (headCommit === undefined) return { status: "unavailable" };
    const headOid =
      typeof headCommit.oid === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(headCommit.oid)
        ? headCommit.oid
        : undefined;

    const headChecks = await this.#collectCommitRollupChecks(
      host,
      owner,
      name,
      number,
      "head",
      headCommit,
      signal,
    );
    if (headChecks === undefined) return { status: "unavailable" };

    if (pr?.potentialMergeCommit === null || pr?.potentialMergeCommit === undefined) {
      return { status: "ready", ...(headOid === undefined ? {} : { headOid }), headChecks };
    }
    if (!isRecord(pr.potentialMergeCommit)) return { status: "unavailable" };
    const testMergeChecks = await this.#collectCommitRollupChecks(
      host,
      owner,
      name,
      number,
      "merge",
      pr.potentialMergeCommit,
      signal,
    );
    if (testMergeChecks === undefined) return { status: "unavailable" };
    return {
      status: "ready",
      ...(headOid === undefined ? {} : { headOid }),
      headChecks,
      testMergeChecks,
    };
  }

  async #collectCommitRollupChecks(
    host: string,
    owner: string,
    name: string,
    number: number,
    target: "head" | "merge",
    commit: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<ObservedCommitCheck> | undefined> {
    const collected: ObservedCommitCheck[] = [];
    const firstPage = parseCommitRollupPage(commit.statusCheckRollup);
    if (firstPage === "invalid") return undefined;
    if (firstPage === "empty") return collected;
    collected.push(...firstPage.checks);
    let hasNextPage = firstPage.hasNextPage;
    let cursor = firstPage.endCursor;
    const expectedOid =
      typeof commit.oid === "string" && commit.oid.length > 0 ? commit.oid : undefined;
    let pagesRead = 1;
    while (hasNextPage) {
      if (expectedOid === undefined || cursor === undefined || pagesRead >= MAX_ROLLUP_PAGES) {
        return undefined;
      }
      const nextResult = await this.#run(
        [
          "api",
          "graphql",
          "-f",
          `owner=${owner}`,
          "-f",
          `name=${name}`,
          "-F",
          `number=${String(number)}`,
          "-f",
          `cursor=${cursor}`,
          "-f",
          `query=${target === "head" ? PR_HEAD_ROLLUP_PAGE_QUERY : PR_MERGE_ROLLUP_PAGE_QUERY}`,
          ...ghHostnameArguments(host),
        ],
        signal,
      );
      if (nextResult === undefined || nextResult.exitCode !== 0) return undefined;
      const nextParsed = parseJson(nextResult.stdout);
      const data = isRecord(nextParsed) && isRecord(nextParsed.data) ? nextParsed.data : undefined;
      const repo = data !== undefined && isRecord(data.repository) ? data.repository : undefined;
      const pr = repo !== undefined && isRecord(repo.pullRequest) ? repo.pullRequest : undefined;
      let nextCommit: Record<string, unknown> | undefined;
      if (target === "head") {
        const commits = pr !== undefined && isRecord(pr.commits) ? pr.commits : undefined;
        const nodes = Array.isArray(commits?.nodes) ? commits.nodes : undefined;
        const first = nodes !== undefined && isRecord(nodes[0]) ? nodes[0] : undefined;
        nextCommit = first !== undefined && isRecord(first.commit) ? first.commit : undefined;
      } else {
        nextCommit =
          pr !== undefined && isRecord(pr.potentialMergeCommit)
            ? pr.potentialMergeCommit
            : undefined;
      }
      if (nextCommit === undefined || nextCommit.oid !== expectedOid) return undefined;
      const page = parseCommitRollupPage(nextCommit.statusCheckRollup);
      if (page === "invalid" || page === "empty") return undefined;
      collected.push(...page.checks);
      hasNextPage = page.hasNextPage;
      cursor = page.endCursor;
      pagesRead += 1;
    }
    return collected;
  }

  async #checks(
    request: ForgePullRequestSwitchRequest,
    signal: AbortSignal,
    scope?: "required" | "all",
  ): Promise<
    | {
        readonly pending: boolean;
        readonly failed: ReadonlyArray<{ readonly name: string; readonly jobId?: string }>;
      }
    | undefined
  > {
    const { host } = request;
    const result = await this.#run(
      [
        "pr",
        "checks",
        String(request.number),
        ...ghRepositoryArguments(host, `${request.owner}/${request.name}`),
        ...(scope === "all" ? [] : ["--required"]),
        "--json",
        "name,bucket,link",
      ],
      signal,
    );
    if (result === undefined) return undefined;
    if (lacksChecksJson(result)) {
      const rollups = await this.#pullRequestCommitRollups(
        host,
        request.owner,
        request.name,
        request.number,
        signal,
      );
      if (rollups.status !== "ready") return undefined;
      const latest = selectLatestCommitChecks(
        rollups.testMergeChecks?.length ? rollups.testMergeChecks : rollups.headChecks,
      );
      if (scope !== "all" && latest.some((check) => check.isRequired === undefined))
        return undefined;
      const selected = scope === "all" ? latest : latest.filter((check) => check.isRequired);
      return {
        pending:
          (scope === "all" && selected.length === 0) ||
          selected.some((check) => check.bucket === "pending"),
        failed: selected
          .filter((check) => check.bucket === "failing")
          .map((check) => ({
            name: check.context.slice(0, 512),
            ...(check.jobId === undefined ? {} : { jobId: check.jobId }),
          })),
      };
    }
    // `gh pr checks` exits non-zero while a check is failing or pending, and
    // also when the repository requires none; only unreadable output is a
    // failed observation.
    const value = parseJson(result.stdout);
    if (!Array.isArray(value)) {
      return /no required checks|no checks reported/i.test(
        `${result.stderr ?? ""}\n${result.stdout}`,
      )
        ? { pending: scope === "all", failed: [] }
        : undefined;
    }
    const failed: Array<{ readonly name: string; readonly jobId?: string }> = [];
    let pending = scope === "all" && value.length === 0;
    for (const entry of value) {
      if (!isRecord(entry) || typeof entry.name !== "string" || entry.name.trim() === "") {
        if (scope !== undefined) return undefined;
        continue;
      }
      if (
        scope !== undefined &&
        !["pass", "pending", "fail", "cancel", "skipping"].includes(String(entry.bucket))
      )
        return undefined;
      if (entry.bucket === "pending") pending = true;
      if (entry.bucket !== "fail" && entry.bucket !== "cancel") continue;
      const jobId =
        typeof entry.link === "string"
          ? /\/actions\/runs\/\d+\/job\/(\d+)/.exec(entry.link)?.[1]
          : undefined;
      failed.push({
        name: entry.name.trim().slice(0, 512),
        ...(jobId === undefined ? {} : { jobId }),
      });
    }
    return { pending, failed };
  }

  /** Explain a blocked head only when an active base rule and its deployment evidence agree. */
  async #requiredDeploymentBlocker(
    request: ForgePullRequestSwitchRequest,
    branch: string,
    head: string,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    const { host } = request;
    if (!branch || branch.includes("..") || !/^[0-9a-f]{40}$/i.test(head)) return;
    const rules = await this.#run(
      [
        "api",
        `repos/${request.owner}/${request.name}/rules/branches/${encodeURIComponent(branch)}`,
        ...ghHostnameArguments(host),
      ],
      signal,
    );
    const rows = rules?.exitCode === 0 ? parseJson(rules.stdout) : undefined;
    if (!Array.isArray(rows)) return;
    const environments = rows
      .filter(isRecord)
      .filter((r) => r.type === "required_deployments")
      .flatMap((rule) => {
        const names = readPath(rule, ["parameters", "required_deployment_environments"]);
        return Array.isArray(names)
          ? names.filter(
              (name): name is string =>
                typeof name === "string" &&
                name.length > 0 &&
                name.length <= 100 &&
                !/\p{Cc}/u.test(name),
            )
          : [];
      });
    if (!environments.length) return;
    const wanted = [...new Set(environments)].slice(0, 10);
    const query =
      "query($owner:String!,$repo:String!,$head:String!,$env:[String!]!){repository(owner:$owner,name:$repo){object(expression:$head){... on Commit{deployments(first:50,environments:$env,orderBy:{field:CREATED_AT,direction:DESC}){nodes{environment latestStatus{state}} pageInfo{hasNextPage}}}}}}";
    const result = await this.#run(
      [
        "api",
        "graphql",
        "-f",
        `query=${query}`,
        "-f",
        `owner=${request.owner}`,
        "-f",
        `repo=${request.name}`,
        "-f",
        `head=${head}`,
        ...wanted.flatMap((name) => ["-f", `env[]=${name}`]),
        ...ghHostnameArguments(host),
      ],
      signal,
    );
    const deployments =
      result?.exitCode === 0
        ? readPath(parseJson(result.stdout), ["data", "repository", "object", "deployments"])
        : undefined;
    if (!isRecord(deployments) || !Array.isArray(deployments.nodes)) return;
    for (const name of wanted) {
      const latest = deployments.nodes.find(
        (entry) => isRecord(entry) && entry.environment === name,
      );
      if (
        latest
          ? readPath(latest, ["latestStatus", "state"]) !== "SUCCESS"
          : readPath(deployments, ["pageInfo", "hasNextPage"]) === false
      )
        return `Waiting for required deployment to ${name}`;
    }
    return;
  }

  async #unresolvedReviewThreads(
    request: ForgePullRequestSwitchRequest,
    signal: AbortSignal,
    verifyComplete: boolean,
    includeOrdinary: boolean,
  ) {
    const { host } = request;
    const threads: ForgeAutoFixFailureDetail[] = [];
    const ordinary: ForgeAutoFixFailureDetail[] = [];
    let outsideThread: ForgeAutoFixFailureDetail | undefined;
    let after: string | undefined;
    // Resolved and outdated threads count against a page, so an unresolved one
    // can sit past the first page: follow the cursor until there is enough to
    // report or no more pages.
    for (let page = 0; page < MAX_REVIEW_THREAD_PAGES; page += 1) {
      const result = await this.#run(
        [
          "api",
          "graphql",
          "-f",
          `query=${REVIEW_THREADS_QUERY}`,
          "-F",
          `owner=${request.owner}`,
          "-F",
          `name=${request.name}`,
          "-F",
          `number=${request.number}`,
          ...(after === undefined ? [] : ["-f", `after=${after}`]),
          ...ghHostnameArguments(host),
        ],
        signal,
      );
      if (result === undefined || result.exitCode !== 0) return undefined;
      const connection = readPath(parseJson(result.stdout), [
        "data",
        "repository",
        "pullRequest",
        "reviewThreads",
      ]);
      const nodes = readPath(connection, ["nodes"]);
      if (!Array.isArray(nodes)) return undefined;
      for (const node of nodes) {
        if (
          verifyComplete &&
          (!isRecord(node) ||
            typeof node.id !== "string" ||
            typeof node.isResolved !== "boolean" ||
            typeof node.isOutdated !== "boolean")
        )
          return undefined;
        if (
          includeOrdinary &&
          verifyComplete &&
          ordinary.length < MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_FAILURES
        ) {
          const plain = reviewThreadFailure(node, false);
          if (plain) ordinary.push(plain);
        }
        const thread = reviewThreadFailure(node, verifyComplete);
        if (thread?.outsideReviewer) outsideThread ??= thread;
        else if (thread) threads.push(thread);
      }
      if (threads.length >= MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_FAILURES) break;
      const next = readPath(connection, ["pageInfo", "endCursor"]);
      const more = readPath(connection, ["pageInfo", "hasNextPage"]);
      if (
        verifyComplete &&
        threads.length === 0 &&
        outsideThread === undefined &&
        (typeof more !== "boolean" ||
          (more && (typeof next !== "string" || page + 1 === MAX_REVIEW_THREAD_PAGES)))
      )
        return undefined;
      if (more !== true || typeof next !== "string") {
        break;
      }
      after = next;
    }
    // One outside thread is enough to explain the human gate. Keep repair slots for eligible findings.
    if (outsideThread) threads.push(outsideThread);
    return { ordinary: verifyComplete ? ordinary : threads, babysit: threads };
  }

  /**
   * Which workflows on the head await a person's approval and when the merge
   * queue removed the pull request. A failed read loses only these facts: the
   * watch still sees everything else on this pass.
   */
  async #branchStanding(
    request: ForgePullRequestSwitchRequest,
    headSha: string | undefined,
    signal: AbortSignal,
    waitEvidence: boolean,
  ): Promise<
    | {
        readonly activity: Pick<
          ForgePullRequestActivity,
          "awaitingApproval" | "awaitingApprovalUnnamed" | "queueRemovals"
        >;
        readonly evidence?: ForgePullRequestObservationEvidence;
      }
    | undefined
  > {
    const { host } = request;
    const result = await this.#run(
      [
        "api",
        "graphql",
        "-f",
        `query=${standingQuery(waitEvidence)}`,
        "-F",
        `owner=${request.owner}`,
        "-F",
        `name=${request.name}`,
        "-F",
        `number=${request.number}`,
        ...ghHostnameArguments(host),
      ],
      signal,
    );
    if (result === undefined || result.exitCode !== 0) return undefined;
    const answer = parseJson(result.stdout);
    const viewer = readPath(answer, ["data", "viewer", "login"]);
    const pullRequest = readPath(answer, ["data", "repository", "pullRequest"]);
    if (typeof viewer !== "string" || viewer === "" || !isRecord(pullRequest)) return undefined;
    const removals = readPath(pullRequest, ["timelineItems", "nodes"]);
    const commits = readPath(pullRequest, ["commits", "nodes"]);
    if (!Array.isArray(removals) || (headSha !== undefined && !Array.isArray(commits)))
      return undefined;
    const queueRemovals = removals.filter(isRecord).flatMap((removal) =>
      typeof removal.id !== "string" ||
      removal.id === "" ||
      typeof removal.createdAt !== "string" ||
      readPath(removal, ["actor", "login"]) === viewer ||
      // The queue logs a removal when it merges the pull request; the merge
      // itself is what the watch reports, not a removal to act on.
      (typeof removal.reason === "string" && removal.reason.trim().toLowerCase() === "merged")
        ? []
        : [
            {
              id: removal.id.slice(0, 512),
              at: removal.createdAt,
              reason: clampBytes(
                typeof removal.reason === "string" ? removal.reason : "",
                MAX_COMMENT_BYTES,
              ),
            },
          ],
    );
    // Suites of a commit the head has since moved past say nothing about it.
    const window = historyWindow(
      removals,
      readPath(pullRequest, ["timelineItems", "filteredCount"]),
      MAX_QUEUE_REMOVALS,
      "createdAt",
    );
    // A queue removal can predate the merge or close. Retain the timeline
    // across downtime without treating the terminal head as awaiting approval.
    if (headSha === undefined || !Array.isArray(commits)) {
      return {
        activity: { queueRemovals: queueRemovals.slice(-MAX_QUEUE_REMOVALS) },
        ...(window === undefined ? {} : { evidence: { queueRemovals: window } }),
      };
    }
    const head = commits.filter(isRecord).map((node) => node.commit)[0];
    const checkSuites = isRecord(head) && head.oid === headSha ? head.checkSuites : undefined;
    const suites = readPath(checkSuites, ["nodes"]);
    const awaitingApproval = new Set<string>();
    let unknownWorkflow = false;
    for (const suite of Array.isArray(suites) ? suites.filter(isRecord) : []) {
      const name = readPath(suite, ["workflowRun", "workflow", "name"]);
      const pendingDeployments = readPath(suite, [
        "workflowRun",
        "pendingDeploymentRequests",
        "totalCount",
      ]);
      if (
        suite.conclusion === "ACTION_REQUIRED" ||
        (typeof pendingDeployments === "number" && pendingDeployments > 0)
      ) {
        const workflow = typeof name === "string" ? checkName(name) : "";
        if (workflow !== "") awaitingApproval.add(workflow);
        else unknownWorkflow = true;
      }
    }
    const named = [...awaitingApproval].toSorted();
    const unnamed = named.length - MAX_AWAITING_APPROVAL;
    const activity = {
      awaitingApproval: named.slice(0, MAX_AWAITING_APPROVAL),
      ...(unnamed > 0 && { awaitingApprovalUnnamed: unnamed }),
      queueRemovals: queueRemovals.slice(-MAX_QUEUE_REMOVALS),
    };
    if (!waitEvidence) return { activity };
    const workflowApprovals =
      Array.isArray(suites) && suites.every(isRecord)
        ? !unknownWorkflow &&
          unnamed <= 0 &&
          readPath(checkSuites, ["totalCount"]) === suites.length
          ? "complete"
          : "partial"
        : undefined;
    return {
      activity,
      evidence: {
        ...(window === undefined ? {} : { queueRemovals: window }),
        ...(workflowApprovals === undefined ? {} : { workflowApprovals }),
      },
    };
  }

  /** The newest reviews and comments, bodies already cut inside gh. */
  async #recentDiscussion(
    request: ForgePullRequestSwitchRequest,
    signal: AbortSignal,
    waitEvidence = false,
  ): Promise<Record<string, unknown> | undefined> {
    const { host } = request;
    const result = await this.#run(
      [
        "api",
        "graphql",
        "-f",
        `query=${discussionQuery(waitEvidence)}`,
        "-F",
        `owner=${request.owner}`,
        "-F",
        `name=${request.name}`,
        "-F",
        `number=${request.number}`,
        "--jq",
        discussionFilter(waitEvidence),
        ...ghHostnameArguments(host),
      ],
      signal,
    );
    if (result === undefined || result.exitCode !== 0) return undefined;
    const discussion = parseJson(result.stdout);
    return isRecord(discussion) ? discussion : undefined;
  }

  /**
   * The ends of the failed jobs' logs on the pull request's current head, for
   * the thread's agent. Only the head's checks are read, so a log from a
   * superseded push never reaches it. Every log is redacted before it leaves.
   */
  async readCiLogs(
    request: ForgePullRequestSwitchRequest,
    input: {
      readonly check?: string;
      readonly tailLines: number;
      readonly maxBytes: number;
      readonly expectedPullRequestNodeId?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgeCiLogsResult> {
    const { host } = request;
    const repository = `${request.owner}/${request.name}`;
    if (!validRepository(repository) || !validNumber(request.number)) {
      return { status: "unavailable" };
    }
    const head = await this.#openHead(request, signal, input.expectedPullRequestNodeId);
    if (head.status !== "open") return head;
    const checks = await this.#ciChecks(request, signal);
    if (checks === undefined) return { status: "unavailable" };
    const running = checks
      .filter((check) => check.bucket === "pending")
      .map((check) => check.name)
      .slice(0, MAX_CI_RUNNING_NAMES);
    let selected: ReadonlyArray<CiCheck>;
    if (input.check !== undefined) {
      const wanted = checkName(input.check);
      const named = checks.filter((check) => check.name === wanted);
      if (named.length === 0) return { status: "refused", reason: "no-such-check" };
      selected = named;
    } else {
      selected = checks.filter((check) => check.bucket === "fail" || check.bucket === "cancel");
    }
    const failedWithLog = selected.filter(
      (check) => (check.bucket === "fail" || check.bucket === "cancel") && check.jobId,
    ).length;
    const perLogBytes = Math.max(
      1_024,
      Math.floor(input.maxBytes / Math.max(1, Math.min(failedWithLog, MAX_CI_LOGGED_CHECKS))),
    );
    const logs: ForgeCiLogEntry[] = [];
    // A run is read once per log read, however many of its jobs failed.
    const runHeads = new Map<string, CiRunState | undefined>();
    let read = 0;
    for (const check of selected) {
      if (check.bucket === "pending") {
        logs.push({ check: check.name, status: "no-log", reason: "running" });
        continue;
      }
      if (check.bucket !== "fail" && check.bucket !== "cancel") {
        logs.push({ check: check.name, status: "no-log", reason: "passed" });
        continue;
      }
      if (check.jobId === undefined || check.runId === undefined) {
        logs.push({ check: check.name, status: "no-log", reason: "external" });
        continue;
      }
      if (read >= MAX_CI_LOGGED_CHECKS) {
        logs.push({ check: check.name, status: "no-log", reason: "not-read" });
        continue;
      }
      read += 1;
      // A commit status can link any run in the repository; only a run of the
      // current head is this pull request's CI.
      if (!runHeads.has(check.runId)) {
        runHeads.set(check.runId, await this.#runState(host, repository, check.runId, signal));
      }
      const run = runHeads.get(check.runId);
      if (run === undefined) {
        logs.push({ check: check.name, status: "no-log", reason: "unavailable" });
        continue;
      }
      if (run.headSha !== head.headSha) {
        logs.push({ check: check.name, status: "no-log", reason: "other-commit" });
        continue;
      }
      // The link names its run and job separately, and a commit status can
      // pair the head's run with any job of the repository's: only a job of
      // that run is this pull request's.
      if (!run.jobIds.has(check.jobId)) {
        logs.push({ check: check.name, status: "no-log", reason: "external" });
        continue;
      }
      const log = await this.#jobLog(
        host,
        repository,
        check.jobId,
        signal,
        check.bucket === "cancel",
      );
      if (log.status !== "log") {
        logs.push({ check: check.name, status: "no-log", reason: log.status });
        continue;
      }
      const tail = tailLinesAndBytes(redactHostSecrets(log.text), input.tailLines, perLogBytes);
      logs.push({ check: check.name, status: "log", log: tail.text, truncated: tail.truncated });
    }
    return { status: "read", headSha: head.headSha, logs, running };
  }

  /**
   * Reads what a rerun would start, without starting it: every run must
   * belong to the pull request's current head, have finished, and have fewer
   * than `maxReruns` reruns already. GitHub's own run attempt counts the
   * reruns, so the cap holds across restarts and counts reruns started
   * elsewhere.
   */
  async planCiRerun(
    request: ForgePullRequestSwitchRequest,
    input: {
      readonly check?: string;
      readonly headSha?: string;
      readonly maxReruns: number;
      readonly expectedPullRequestNodeId?: string;
    },
    signal: AbortSignal,
  ): Promise<ForgeCiRerunPlan> {
    const { host } = request;
    const repository = `${request.owner}/${request.name}`;
    if (!validRepository(repository) || !validNumber(request.number)) {
      return { status: "unavailable" };
    }
    const head = await this.#openHead(request, signal, input.expectedPullRequestNodeId);
    if (head.status !== "open") return head;
    if (input.headSha !== undefined && input.headSha !== head.headSha) {
      return { status: "refused", reason: "superseded-head" };
    }
    const checks = await this.#ciChecks(request, signal);
    if (checks === undefined) return { status: "unavailable" };
    let selected: ReadonlyArray<CiCheck>;
    if (input.check !== undefined) {
      const wanted = checkName(input.check);
      const named = checks.filter((check) => check.name === wanted);
      if (named.length === 0) return { status: "refused", reason: "no-such-check" };
      // Two workflows may report a job of the same name, as ci-logs shows;
      // the rerun takes every failed one, never whichever GitHub listed first.
      const failed = named.filter((check) => check.bucket === "fail" || check.bucket === "cancel");
      const rerunnable = failed.filter(
        (check) => check.runId !== undefined && check.jobId !== undefined,
      );
      if (rerunnable.length > 0) selected = rerunnable;
      else if (failed.length > 0) return { status: "refused", reason: "external-check" };
      else if (named.some((check) => check.bucket === "pending")) {
        return { status: "refused", reason: "still-running" };
      } else return { status: "refused", reason: "not-failed" };
    } else {
      const failed = checks.filter((check) => check.bucket === "fail" || check.bucket === "cancel");
      if (failed.length === 0) return { status: "refused", reason: "no-failed-checks" };
      selected = failed.filter((check) => check.runId !== undefined);
      if (selected.length === 0) return { status: "refused", reason: "external-check" };
    }
    // A named check reruns its job alone; a run keyed by job keeps two
    // same-named jobs of one run apart.
    const byRun = new Map<string, { runId: string; jobId?: string; checks: string[] }>();
    for (const check of selected) {
      if (check.runId === undefined) continue;
      const jobId = input.check === undefined ? undefined : check.jobId;
      const key = jobId === undefined ? check.runId : `${check.runId}/${jobId}`;
      const entry = byRun.get(key) ?? {
        runId: check.runId,
        ...(jobId === undefined ? {} : { jobId }),
        checks: [],
      };
      entry.checks.push(check.name);
      byRun.set(key, entry);
    }
    const runs: Array<{
      runId: string;
      jobId?: string;
      checks: ReadonlyArray<string>;
      attempt: number;
    }> = [];
    for (const entry of byRun.values()) {
      const checked = await this.#rerunnable(
        host,
        repository,
        entry.runId,
        head.headSha,
        input.maxReruns,
        signal,
        entry.jobId,
      );
      if (checked.status !== "rerunnable") return checked;
      runs.push({ ...entry, attempt: checked.attempt });
    }
    return {
      status: "planned",
      headSha: head.headSha,
      ...(head.pullRequestNodeId === undefined
        ? {}
        : { pullRequestNodeId: head.pullRequestNodeId }),
      maxReruns: input.maxReruns,
      runs,
    };
  }

  /**
   * Starts a planned rerun, but only while the pull request's head is still
   * the one the plan was read on: a push since then supersedes every run in it.
   */
  async rerunCi(
    request: ForgePullRequestSwitchRequest,
    plan: Extract<ForgeCiRerunPlan, { status: "planned" }>,
    signal: AbortSignal,
  ): Promise<ForgeCiRerunResult> {
    const { host } = request;
    const repository = `${request.owner}/${request.name}`;
    if (!validRepository(repository) || !validNumber(request.number)) {
      return { status: "unavailable" };
    }
    const head = await this.#openHead(request, signal, plan.pullRequestNodeId);
    if (head.status === "unavailable") return head;
    if (head.status === "refused" && head.reason === "pull-request-replaced") {
      return { status: "refused", reason: "pull-request-replaced" };
    }
    if (head.status !== "open" || head.headSha !== plan.headSha) {
      return { status: "refused", reason: "superseded-head" };
    }
    // The person may have answered long after the plan was read, and another
    // approved rerun may have run meanwhile: every run is checked again.
    for (const run of plan.runs) {
      const checked = await this.#rerunnable(
        host,
        repository,
        run.runId,
        plan.headSha,
        plan.maxReruns,
        signal,
        run.jobId,
      );
      if (checked.status === "unavailable") return checked;
      if (checked.status === "refused") {
        return {
          status: "refused",
          reason:
            checked.reason === "rerun-limit" || checked.reason === "still-running"
              ? checked.reason
              : checked.reason === "external-check"
                ? "run-changed"
                : "superseded-head",
        };
      }
      // Someone reran the run while the person read the approval: the jobs
      // `--failed` would rerun now are not the ones the approval named.
      if (run.attempt !== undefined && checked.attempt !== run.attempt) {
        return { status: "refused", reason: "run-changed" };
      }
    }
    const rerun: string[] = [];
    for (const run of plan.runs) {
      if (
        !/^\d{1,20}$/.test(run.runId) ||
        (run.jobId !== undefined && !/^\d{1,20}$/.test(run.jobId))
      ) {
        return { status: "failed", rerun };
      }
      const result = await this.#run(
        run.jobId === undefined
          ? ["run", "rerun", run.runId, "--failed", ...ghRepositoryArguments(host, repository)]
          : ["run", "rerun", "--job", run.jobId, ...ghRepositoryArguments(host, repository)],
        signal,
      );
      if (result === undefined || result.exitCode !== 0) return { status: "failed", rerun };
      rerun.push(...run.checks);
    }
    return { status: "rerun", checks: rerun };
  }

  /**
   * Whether one run may be rerun now: on this head, finished, under the
   * limit, and holding the named job. Answers the run's attempt when it may.
   */
  async #rerunnable(
    host: string,
    repository: string,
    runId: string,
    headSha: string,
    maxReruns: number,
    signal: AbortSignal,
    jobId?: string,
  ): Promise<
    | Readonly<{
        status: "refused";
        reason: "superseded-head" | "still-running" | "rerun-limit" | "external-check";
      }>
    | Readonly<{ status: "unavailable" }>
    | Readonly<{ status: "rerunnable"; attempt: number }>
  > {
    const run = await this.#runState(host, repository, runId, signal);
    if (run === undefined) return { status: "unavailable" };
    if (run.headSha !== headSha) return { status: "refused", reason: "superseded-head" };
    // A link pairing the head's run with another run's job reaches no job of this pull request.
    if (jobId !== undefined && !run.jobIds.has(jobId)) {
      return { status: "refused", reason: "external-check" };
    }
    // The limit first: a rerun another approval just started is both, and the
    // limit is what tells the agent not to try again.
    if (run.attempt - 1 >= maxReruns) return { status: "refused", reason: "rerun-limit" };
    if (run.status !== "completed") return { status: "refused", reason: "still-running" };
    return { status: "rerunnable", attempt: run.attempt };
  }

  async #runState(
    host: string,
    repository: string,
    runId: string,
    signal: AbortSignal,
  ): Promise<CiRunState | undefined> {
    if (!/^\d{1,20}$/.test(runId)) return undefined;
    const run = await this.#run(
      // Only the job ids: a large matrix's full job listing, every step
      // included, can pass the command's output limit.
      [
        "run",
        "view",
        runId,
        ...ghRepositoryArguments(host, repository),
        "--json",
        "headSha,attempt,status,jobs",
        "--jq",
        "{headSha, attempt, status, jobs: [.jobs[] | {databaseId}]}",
      ],
      signal,
    );
    if (run === undefined || run.exitCode !== 0) return undefined;
    const value = parseJson(run.stdout);
    if (!isRecord(value) || typeof value.headSha !== "string") return undefined;
    const jobIds = new Set<string>();
    if (Array.isArray(value.jobs)) {
      for (const job of value.jobs) {
        if (isRecord(job) && typeof job.databaseId === "number") jobIds.add(String(job.databaseId));
      }
    }
    return {
      headSha: value.headSha,
      status: typeof value.status === "string" ? value.status : "",
      attempt: typeof value.attempt === "number" ? value.attempt : 1,
      jobIds,
    };
  }

  /**
   * The pull request's current head, refused when the number now names a
   * different pull request than the one linked: a link's node id is its
   * identity, and owner, name and number only find it.
   */
  async #openHead(
    request: ForgePullRequestSwitchRequest,
    signal: AbortSignal,
    expectedPullRequestNodeId?: string,
  ): Promise<
    | { readonly status: "open"; readonly headSha: string; readonly pullRequestNodeId?: string }
    | { readonly status: "refused"; readonly reason: "not-open" | "pull-request-replaced" }
    | { readonly status: "unavailable" }
  > {
    const { host } = request;
    const view = await this.#run(
      [
        "pr",
        "view",
        String(request.number),
        ...ghRepositoryArguments(host, `${request.owner}/${request.name}`),
        "--json",
        "id,state,headRefOid",
      ],
      signal,
    );
    if (view === undefined || view.exitCode !== 0) return { status: "unavailable" };
    const value = parseJson(view.stdout);
    if (!isRecord(value) || typeof value.headRefOid !== "string" || value.headRefOid === "") {
      return { status: "unavailable" };
    }
    const pullRequestNodeId =
      typeof value.id === "string" && /^[A-Za-z0-9+/=_-]{1,128}$/.test(value.id)
        ? value.id
        : undefined;
    if (
      expectedPullRequestNodeId !== undefined &&
      pullRequestNodeId !== undefined &&
      pullRequestNodeId !== expectedPullRequestNodeId
    ) {
      return { status: "refused", reason: "pull-request-replaced" };
    }
    if (normalizeState(value.state) !== "open") return { status: "refused", reason: "not-open" };
    return {
      status: "open",
      headSha: value.headRefOid,
      ...(pullRequestNodeId === undefined ? {} : { pullRequestNodeId }),
    };
  }

  /** Every check on the head, with the Actions run and job behind it when it has one. */
  async #ciChecks(
    request: ForgePullRequestSwitchRequest,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<CiCheck> | undefined> {
    const { host } = request;
    const result = await this.#run(
      [
        "pr",
        "checks",
        String(request.number),
        ...ghRepositoryArguments(host, `${request.owner}/${request.name}`),
        "--json",
        "name,bucket,link",
      ],
      signal,
    );
    if (result === undefined) return undefined;
    const value = parseJson(result.stdout);
    // `gh pr checks` exits non-zero while a check fails or runs, so only
    // unreadable output is a failed read.
    if (!Array.isArray(value)) {
      return /no checks reported/i.test(`${result.stderr ?? ""}\n${result.stdout}`)
        ? []
        : undefined;
    }
    const checks: CiCheck[] = [];
    for (const entry of value) {
      if (!isRecord(entry) || typeof entry.name !== "string") continue;
      const name = checkName(entry.name);
      if (name === "") continue;
      const bucket = String(entry.bucket);
      if (!["pass", "pending", "fail", "cancel", "skipping"].includes(bucket)) continue;
      // Only a job in this repository's Actions, on the pull request's own
      // host, is this pull request's to read or rerun; any other link is
      // treated as an outside service's.
      const ids =
        typeof entry.link === "string"
          ? new RegExp(
              `^https://${hostPattern(host)}/([^/]+)/([^/]+)/actions/runs/(\\d+)/job/(\\d+)(?:[/?#].*)?$`,
              "i",
            ).exec(entry.link)
          : null;
      const sameRepository =
        ids !== null &&
        ids[1]?.toLowerCase() === request.owner.toLowerCase() &&
        ids[2]?.toLowerCase() === request.name.toLowerCase();
      checks.push({
        name,
        bucket: bucket as CiCheck["bucket"],
        ...(sameRepository && ids?.[3] !== undefined ? { runId: ids[3] } : {}),
        ...(sameRepository && ids?.[4] !== undefined ? { jobId: ids[4] } : {}),
      });
    }
    return checks;
  }

  async #failedJobLog(
    host: string,
    repository: string,
    jobId: string,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    const log = await this.#jobLog(host, repository, jobId, signal);
    return log.status === "log" ? tailBytes(log.text, this.#logBytes) : undefined;
  }

  /**
   * The failed steps' log of one job, and why there is none when there is
   * not. A cancelled job often has no failed step, so its whole log is read
   * when the failed steps' is empty.
   */
  async #jobLog(
    host: string,
    repository: string,
    jobId: string,
    signal: AbortSignal,
    cancelled = false,
  ): Promise<
    | { readonly status: "log"; readonly text: string }
    | { readonly status: "expired" | "unavailable" | "running" }
  > {
    const read = async (flag: "--log-failed" | "--log") => {
      const result = await this.#run(
        ["run", "view", ...ghRepositoryArguments(host, repository), "--job", jobId, flag],
        signal,
        CI_LOG_TAIL_BYTES,
      );
      if (result === undefined) return { status: "unavailable" } as const;
      if (result.exitCode !== 0) {
        const output = `${result.stderr ?? ""}\n${result.stdout}`;
        // gh gives no job's log until its whole workflow run has finished.
        if (/still in progress|logs will be available when it is complete/i.test(output)) {
          return { status: "running" } as const;
        }
        // GitHub answers 410 Gone once a log is past the repository's retention.
        return /HTTP 410|log not found|expired|no longer available/i.test(output)
          ? ({ status: "expired" } as const)
          : ({ status: "unavailable" } as const);
      }
      if (result.stdout.trim() === "") return { status: "unavailable" } as const;
      return { status: "log", text: result.stdout } as const;
    };
    const failed = await read("--log-failed");
    return cancelled && failed.status === "unavailable" ? read("--log") : failed;
  }

  async #run(arguments_: readonly string[], signal: AbortSignal, stdoutTailBytes?: number) {
    try {
      const result = await this.#command.run(
        arguments_,
        {
          environment: this.#environment,
          stdin: undefined,
          ...(stdoutTailBytes === undefined ? {} : { stdoutTailBytes }),
        },
        signal,
      );
      return result.timedOut === true ? undefined : result;
    } catch {
      return undefined;
    }
  }
}

function trustedFeedback(item: unknown): boolean {
  if (
    !isRecord(item) ||
    !isRecord(item.author) ||
    typeof item.author.login !== "string" ||
    !item.author.login.trim()
  )
    return false;
  return (
    item.author.__typename === "Bot" ||
    ["OWNER", "MEMBER", "COLLABORATOR"].includes(String(item.authorAssociation))
  );
}

function requestedApproval(requests: unknown): string | undefined {
  if (!Array.isArray(requests)) return undefined;
  const names = requests.filter(isRecord).flatMap((entry) => {
    const actor = entry.requestedReviewer;
    if (!isRecord(actor)) return [];
    const name = actor.login ?? actor.combinedSlug;
    return typeof name === "string" &&
      /^[a-zA-Z0-9_.-]{1,100}(?:\/[a-zA-Z0-9_.-]{1,100})?$/.test(name) &&
      name.length <= 120
      ? [{ name, owner: entry.asCodeOwner === true }]
      : [];
  });
  const owners = names.filter((entry) => entry.owner);
  const selected = owners.length ? owners : names;
  if (!selected.length) return undefined;
  return `Approval required · ${owners.length ? "Code owner review" : "Review"} requested from ${selected
    .slice(0, 3)
    .map(({ name }) => "@" + name)
    .join(", ")}`;
}

function reviewThreadFailure(
  node: unknown,
  babysitting: boolean,
): ForgeAutoFixFailureDetail | undefined {
  if (!isRecord(node) || typeof node.id !== "string" || node.id === "") return undefined;
  if (node.isResolved === true || node.isOutdated === true) return undefined;
  const comments = readPath(node, ["comments", "nodes"]);
  const entries = Array.isArray(comments) ? comments : [];
  const outsideReviewer = babysitting && !trustedFeedback(entries[0]);
  const lines = entries
    .filter(isRecord)
    .filter((comment) => !babysitting || trustedFeedback(comment))
    .map((comment) => {
      const author = readPath(comment, ["author", "login"]);
      const body = typeof comment.body === "string" ? comment.body : "";
      return `${typeof author === "string" ? author : "someone"}: ${clampBytes(body, MAX_COMMENT_BYTES)}`;
    });
  const where =
    typeof node.path === "string"
      ? `${node.path}${typeof node.line === "number" ? `:${node.line}` : ""}`
      : "the pull request";
  return {
    failure: { kind: "review-thread", key: node.id.slice(0, 512) },
    ...(outsideReviewer && { outsideReviewer: true as const }),
    detail: `On ${where}:\n${lines.join("\n")}`,
  };
}

/** Missing rows do not prove that a forge connection was empty or rolled over. */
function historyWindow(
  nodes: unknown,
  totalCount: unknown,
  limit: number,
  timeField: "submittedAt" | "createdAt",
): ForgePullRequestHistoryWindow | undefined {
  if (
    !Array.isArray(nodes) ||
    typeof totalCount !== "number" ||
    !Number.isSafeInteger(totalCount) ||
    nodes.length !== Math.min(totalCount, limit)
  )
    return undefined;
  const ids = new Set<string>();
  for (const node of nodes) {
    if (
      !isRecord(node) ||
      typeof node.id !== "string" ||
      !/^[A-Za-z0-9+/=_-]{1,512}$/.test(node.id) ||
      ids.has(node.id) ||
      (!(timeField === "submittedAt" && node.state === "PENDING") &&
        parseTimestampMs(node[timeField]) === undefined)
    )
      return undefined;
    ids.add(node.id);
  }
  return { ids: [...ids], totalCount };
}

/** The list and watch tolerate missing rows. A snooze needs affirmative evidence.
 * At the page bound gh cannot prove another pending check was not omitted. */
function checkSnoozeRollup(rollup: unknown): "pending" | "passed" | "failed" | undefined {
  if (!Array.isArray(rollup) || rollup.length === 0) return;
  let failed = false;
  let passed = false;
  let incomplete = rollup.length >= 100;
  for (const row of rollup) {
    if (!isRecord(row)) {
      incomplete = true;
      continue;
    }
    if (row.__typename === "StatusContext" || typeof row.context === "string") {
      if (row.state === "PENDING" || row.state === "EXPECTED") return "pending";
      if (row.state === "SUCCESS") passed = true;
      else if (row.state === "FAILURE" || row.state === "ERROR") failed = true;
      else incomplete = true;
      continue;
    }
    const conclusion =
      typeof row.conclusion === "string" ? row.conclusion.toUpperCase() : undefined;
    const result = classifyCheckRun(row.status, conclusion);
    if (result === "pending") return "pending";
    if (result === undefined || conclusion === "STALE" || conclusion === "CANCELLED")
      incomplete = true;
    else if (result === "failing") failed = true;
    else if (conclusion === "SUCCESS") passed = true;
  }
  return incomplete ? undefined : failed ? "failed" : passed ? "passed" : undefined;
}

function pullRequestActivity(
  pullRequest: Record<string, unknown>,
  discussion: Record<string, unknown>,
  conflicting: boolean,
  waitEvidence: boolean,
): ForgePullRequestActivity {
  let pending = false;
  const failedChecks: string[] = [];
  const rollup = Array.isArray(pullRequest.statusCheckRollup) ? pullRequest.statusCheckRollup : [];
  // A rollup entry is either a check run (status, then conclusion) or a
  // commit status (one state); both name what they report on the head.
  for (const entry of rollup) {
    if (!isRecord(entry)) {
      if (waitEvidence) pending = true;
      continue;
    }
    const name =
      typeof entry.name === "string"
        ? entry.name
        : typeof entry.context === "string"
          ? entry.context
          : "a check";
    if (entry.__typename === "StatusContext" || typeof entry.context === "string") {
      if (
        entry.state === "PENDING" ||
        entry.state === "EXPECTED" ||
        (waitEvidence &&
          entry.state !== "SUCCESS" &&
          entry.state !== "FAILURE" &&
          entry.state !== "ERROR")
      )
        pending = true;
      else if (entry.state !== "SUCCESS") failedChecks.push(name.slice(0, 512));
      continue;
    }
    if (
      entry.status !== "COMPLETED" ||
      (waitEvidence && classifyCheckRun(entry.status, entry.conclusion) === undefined)
    )
      pending = true;
    else if (
      typeof entry.conclusion !== "string" ||
      !PASSING_CHECK_CONCLUSIONS.has(entry.conclusion)
    ) {
      failedChecks.push(name.slice(0, 512));
    }
  }
  const checks =
    rollup.length === 0
      ? "none"
      : pending
        ? "pending"
        : failedChecks.length > 0
          ? "failed"
          : "passed";
  const reviewDecision =
    pullRequest.reviewDecision === "APPROVED"
      ? "approved"
      : pullRequest.reviewDecision === "CHANGES_REQUESTED"
        ? "changes-requested"
        : pullRequest.reviewDecision === "REVIEW_REQUIRED"
          ? "review-required"
          : undefined;
  const reviews = (Array.isArray(discussion.reviews) ? discussion.reviews : [])
    .filter(isRecord)
    .flatMap((review) =>
      // A pending review is the reviewer's unsent draft: nobody said it yet.
      typeof review.id !== "string" ||
      review.id === "" ||
      typeof review.submittedAt !== "string" ||
      review.state === "PENDING"
        ? []
        : [
            {
              id: review.id.slice(0, 512),
              ...(review.viewerDidAuthor === true ? { viewerDidAuthor: true as const } : {}),
              author: authorLogin(review),
              ...(trustedFeedback(review) && { trustedFeedback: true as const }),
              state:
                typeof review.state === "string"
                  ? review.state.toLowerCase().replaceAll("_", " ")
                  : "commented",
              at: review.submittedAt,
              body: clampBytes(
                typeof review.body === "string" ? review.body : "",
                MAX_COMMENT_BYTES,
              ),
            },
          ],
    )
    .slice(-MAX_ACTIVITY_ENTRIES);
  const comments = (Array.isArray(discussion.comments) ? discussion.comments : [])
    .filter(isRecord)
    .flatMap((comment) =>
      // The host's own login wrote it: the person, or the agent posting under
      // their name with their approval. Neither is news to the thread.
      typeof comment.id !== "string" ||
      comment.id === "" ||
      typeof comment.createdAt !== "string" ||
      comment.viewerDidAuthor === true
        ? []
        : [
            {
              id: comment.id.slice(0, 512),
              author: authorLogin(comment),
              ...(trustedFeedback(comment) && { trustedFeedback: true as const }),
              at: comment.createdAt,
              body: clampBytes(
                typeof comment.body === "string" ? comment.body : "",
                MAX_COMMENT_BYTES,
              ),
            },
          ],
    )
    .slice(-MAX_ACTIVITY_ENTRIES);
  const approval = requestedApproval(discussion.reviewRequests);
  return {
    checks,
    ...(approval && { requestedApproval: approval }),
    failedChecks,
    ...(reviewDecision === undefined ? {} : { reviewDecision }),
    conflicting,
    reviews,
    comments,
  };
}

/** Whether the open branch is behind its base, and a merged one's merge commit and merger. */
function watchStanding(
  pullRequest: Record<string, unknown>,
  state: "open" | "merged" | "closed",
  conflicting: boolean,
): Pick<ForgePullRequestActivity, "behind" | "merged"> {
  if (state === "merged") {
    const commit = readPath(pullRequest, ["mergeCommit", "oid"]);
    if (typeof commit !== "string" || !/^[0-9a-f]{40}$/i.test(commit)) return {};
    const by = readPath(pullRequest, ["mergedBy", "login"]);
    return {
      merged: { commit, ...(typeof by === "string" && by !== "" && { by: by.slice(0, 128) }) },
    };
  }
  const mergeState = pullRequest.mergeStateStatus;
  if (state !== "open" || typeof mergeState !== "string" || mergeState === "UNKNOWN") return {};
  return { behind: !conflicting && mergeState === "BEHIND" };
}

function authorLogin(entry: Record<string, unknown>): string {
  const login = readPath(entry, ["author", "login"]);
  return typeof login === "string" && login !== "" ? login.slice(0, 128) : "someone";
}

// Older GitHub CLI releases provide check data through GraphQL but lack the
// structured output option on the checks command itself.
function lacksChecksJson(result: GhCommandResult): boolean {
  return result.exitCode !== 0 && /unknown flag: --json\b/.test(result.stderr ?? "");
}

function classifyFailure(result: GhCommandResult):
  | Readonly<{ status: "refused"; reason: "not-open" | "stale" | "failed" }>
  | Readonly<{ status: "unsupported"; reason: "auto-merge-not-allowed" }>
  | Readonly<{
      status: "unavailable";
      reason: "disconnected" | "unauthenticated" | "unavailable";
    }> {
  const diagnostic = `${result.stderr ?? ""}\n${result.stdout}`;
  if (/HTTP 401|bad credentials|authentication required|not logged in/i.test(diagnostic)) {
    return { status: "unavailable", reason: "unauthenticated" };
  }
  if (
    /Could not resolve host|no such host|connection refused|network is unreachable|TLS handshake|connection reset/i.test(
      diagnostic,
    )
  ) {
    return { status: "unavailable", reason: "disconnected" };
  }
  if (
    /auto[- ]?merge is not allowed|auto merge is not allowed|enablePullRequestAutoMerge/i.test(
      diagnostic,
    )
  ) {
    return { status: "unsupported", reason: "auto-merge-not-allowed" };
  }
  if (/expected head|head commit|not at the expected|head branch was modified/i.test(diagnostic)) {
    return { status: "refused", reason: "stale" };
  }
  if (/is closed|already merged|not open/i.test(diagnostic)) {
    return { status: "refused", reason: "not-open" };
  }
  return { status: "refused", reason: "failed" };
}

function normalizeState(value: unknown): "open" | "merged" | "closed" | undefined {
  if (value === "OPEN") return "open";
  if (value === "MERGED") return "merged";
  if (value === "CLOSED") return "closed";
  return undefined;
}

function validNumber(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function readPath(value: unknown, path: ReadonlyArray<string>): unknown {
  let current = value;
  for (const key of path) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampBytes(value: string, maxBytes: number): string {
  const bytes = Buffer.from(value, "utf8");
  return bytes.byteLength <= maxBytes ? value : `${bytes.subarray(0, maxBytes).toString("utf8")}…`;
}

/**
 * A check's name as a single line: a job name is the repository's text, and
 * it is shown whole in a rerun approval, so line breaks, control and format
 * characters (bidirectional overrides among them) cannot reshape that prompt.
 */
function checkName(value: string): string {
  return value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ")
    .trim()
    .slice(0, 512);
}

/** One Actions run as `gh run view` reads it. */
interface CiRunState {
  readonly headSha: string;
  readonly status: string;
  readonly attempt: number;
  readonly jobIds: ReadonlySet<string>;
}

interface CiCheck {
  readonly name: string;
  readonly bucket: "pass" | "pending" | "fail" | "cancel" | "skipping";
  readonly runId?: string;
  readonly jobId?: string;
}

/** The last `lines` lines of a log, then at most `maxBytes` of their end. */
function tailLinesAndBytes(
  value: string,
  lines: number,
  maxBytes: number,
): { readonly text: string; readonly truncated: boolean } {
  const all = value.replace(/\n$/, "").split("\n");
  const kept = all.length > lines ? all.slice(all.length - lines).join("\n") : all.join("\n");
  const text = tailBytes(kept, maxBytes);
  return { text, truncated: all.length > lines || text !== kept };
}

/** The end of a log is where a failure is reported, so the tail is kept. */
function tailBytes(value: string, maxBytes: number): string {
  const bytes = Buffer.from(value, "utf8");
  return bytes.byteLength <= maxBytes
    ? value
    : `…${bytes.subarray(bytes.byteLength - maxBytes).toString("utf8")}`;
}

/**
 * A host as it appears in a link, matched literally. Host names compare
 * without case, so callers match with the `i` flag.
 */
function hostPattern(host: string): string {
  return host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function repositoryFromPullRequestUrl(url: string, host: string): string | undefined {
  const match = new RegExp(
    `^https://${hostPattern(host)}/([^/]+)/([^/]+)/pull/\\d+(?:/.*)?$`,
    "i",
  ).exec(url);
  if (match === null) return undefined;
  const full = `${match[1]}/${match[2]}`;
  return validRepository(full) ? full : undefined;
}

interface RequiredStatusCheck {
  readonly context: string;
  readonly appId?: number;
}

interface ObservedCommitCheck {
  readonly kind: "check-run" | "status-context";
  readonly databaseId?: number;
  readonly context: string;
  readonly appId?: number;
  readonly checkSuiteId?: string;
  readonly workflowId?: string;
  readonly isRequired?: boolean;
  readonly jobId?: string;
  readonly timestampMs?: number;
  readonly bucket: "pass" | "pending" | "failing";
}

const MAX_ROLLUP_PAGES = 20;

const ROLLUP_CONTEXT_NODES_SELECTION = `
  nodes {
    __typename
    ... on CheckRun {
      detailsUrl
      databaseId
      name
      status
      conclusion
      startedAt
      completedAt
      isRequired(pullRequestNumber: $number)
      checkSuite {
        id
        app { databaseId }
        workflowRun { workflow { id } }
      }
    }
    ... on StatusContext {
      context
      state
      createdAt
      isRequired(pullRequestNumber: $number)
    }
  }
  pageInfo { hasNextPage endCursor }
`;

const PR_COMMIT_ROLLUPS_QUERY = `
  query($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        commits(last: 1) {
          nodes {
            commit {
              oid
              statusCheckRollup {
                contexts(first: 100) {
                  ${ROLLUP_CONTEXT_NODES_SELECTION}
                }
              }
            }
          }
        }
        potentialMergeCommit {
          oid
          statusCheckRollup {
            contexts(first: 100) {
              ${ROLLUP_CONTEXT_NODES_SELECTION}
            }
          }
        }
      }
    }
  }
`;

const PR_HEAD_ROLLUP_PAGE_QUERY = `
  query($owner: String!, $name: String!, $number: Int!, $cursor: String) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        commits(last: 1) {
          nodes {
            commit {
              oid
              statusCheckRollup {
                contexts(first: 100, after: $cursor) {
                  ${ROLLUP_CONTEXT_NODES_SELECTION}
                }
              }
            }
          }
        }
      }
    }
  }
`;

const PR_MERGE_ROLLUP_PAGE_QUERY = `
  query($owner: String!, $name: String!, $number: Int!, $cursor: String) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        potentialMergeCommit {
          oid
          statusCheckRollup {
            contexts(first: 100, after: $cursor) {
              ${ROLLUP_CONTEXT_NODES_SELECTION}
            }
          }
        }
      }
    }
  }
`;

function parseRequiredCheckAppId(value: unknown): number | undefined | "invalid" {
  if (value === undefined || value === null || value === -1) return undefined;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  return "invalid";
}

function parseTimestampMs(value: unknown): number | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseCommitRollupPage(rollup: unknown):
  | "empty"
  | "invalid"
  | {
      readonly checks: ReadonlyArray<ObservedCommitCheck>;
      readonly hasNextPage: boolean;
      readonly endCursor?: string;
    } {
  if (rollup === null || rollup === undefined) return "empty";
  if (!isRecord(rollup) || !isRecord(rollup.contexts)) return "invalid";
  const nodes = rollup.contexts.nodes;
  const pageInfo = rollup.contexts.pageInfo;
  if (!Array.isArray(nodes) || !isRecord(pageInfo) || typeof pageInfo.hasNextPage !== "boolean") {
    return "invalid";
  }
  const checks: ObservedCommitCheck[] = [];
  for (const node of nodes) {
    if (!isRecord(node)) return "invalid";
    if (node.__typename === "CheckRun") {
      if (typeof node.name !== "string" || node.name.length === 0) return "invalid";
      const bucket = classifyCheckRun(node.status, node.conclusion);
      if (bucket === undefined) return "invalid";
      const databaseId =
        typeof node.databaseId === "number" &&
        Number.isSafeInteger(node.databaseId) &&
        node.databaseId > 0
          ? node.databaseId
          : undefined;
      const suite = isRecord(node.checkSuite) ? node.checkSuite : undefined;
      const checkSuiteId =
        typeof suite?.id === "string" && suite.id.length > 0 ? suite.id : undefined;
      const app = suite !== undefined && isRecord(suite.app) ? suite.app : undefined;
      const appId =
        typeof app?.databaseId === "number" &&
        Number.isSafeInteger(app.databaseId) &&
        app.databaseId > 0
          ? app.databaseId
          : undefined;
      const workflowRun =
        suite !== undefined && isRecord(suite.workflowRun) ? suite.workflowRun : undefined;
      const workflow =
        workflowRun !== undefined && isRecord(workflowRun.workflow)
          ? workflowRun.workflow
          : undefined;
      const workflowId =
        typeof workflow?.id === "string" && workflow.id.length > 0 ? workflow.id : undefined;
      const isRequired = typeof node.isRequired === "boolean" ? node.isRequired : undefined;
      const timestampMs = parseTimestampMs(node.completedAt) ?? parseTimestampMs(node.startedAt);
      const jobId =
        typeof node.detailsUrl === "string"
          ? /\/actions\/runs\/\d+\/job\/(\d+)/.exec(node.detailsUrl)?.[1]
          : undefined;
      checks.push({
        ...(jobId === undefined ? {} : { jobId }),
        kind: "check-run",
        context: node.name,
        bucket,
        ...(databaseId === undefined ? {} : { databaseId }),
        ...(appId === undefined ? {} : { appId }),
        ...(checkSuiteId === undefined ? {} : { checkSuiteId }),
        ...(workflowId === undefined ? {} : { workflowId }),
        ...(isRequired === undefined ? {} : { isRequired }),
        ...(timestampMs === undefined ? {} : { timestampMs }),
      });
      continue;
    }
    if (node.__typename === "StatusContext") {
      if (typeof node.context !== "string" || node.context.length === 0) return "invalid";
      const bucket = classifyStatusContext(node.state);
      if (bucket === undefined) return "invalid";
      const isRequired = typeof node.isRequired === "boolean" ? node.isRequired : undefined;
      const timestampMs = parseTimestampMs(node.createdAt);
      checks.push({
        kind: "status-context",
        context: node.context,
        bucket,
        ...(isRequired === undefined ? {} : { isRequired }),
        ...(timestampMs === undefined ? {} : { timestampMs }),
      });
      continue;
    }
    return "invalid";
  }
  const endCursor =
    typeof pageInfo.endCursor === "string" && pageInfo.endCursor.length > 0
      ? pageInfo.endCursor
      : undefined;
  return endCursor === undefined
    ? { checks, hasNextPage: pageInfo.hasNextPage }
    : { checks, hasNextPage: pageInfo.hasNextPage, endCursor };
}

function classifyCheckRun(
  status: unknown,
  conclusion: unknown,
): "pass" | "pending" | "failing" | undefined {
  if (typeof status !== "string") return undefined;
  const normalizedStatus = status.toUpperCase();
  if (normalizedStatus !== "COMPLETED") {
    return normalizedStatus === "QUEUED" ||
      normalizedStatus === "IN_PROGRESS" ||
      normalizedStatus === "WAITING" ||
      normalizedStatus === "PENDING" ||
      normalizedStatus === "REQUESTED"
      ? "pending"
      : undefined;
  }
  if (typeof conclusion !== "string") return undefined;
  const normalizedConclusion = conclusion.toUpperCase();
  if (
    normalizedConclusion === "SUCCESS" ||
    normalizedConclusion === "SKIPPED" ||
    normalizedConclusion === "NEUTRAL"
  ) {
    return "pass";
  }
  if (
    normalizedConclusion === "FAILURE" ||
    normalizedConclusion === "TIMED_OUT" ||
    normalizedConclusion === "CANCELLED" ||
    normalizedConclusion === "ACTION_REQUIRED" ||
    normalizedConclusion === "STALE" ||
    normalizedConclusion === "STARTUP_FAILURE"
  ) {
    return "failing";
  }
  return undefined;
}

function classifyStatusContext(state: unknown): "pass" | "pending" | "failing" | undefined {
  if (typeof state !== "string") return undefined;
  const normalized = state.toUpperCase();
  if (normalized === "SUCCESS") return "pass";
  if (normalized === "PENDING" || normalized === "EXPECTED") return "pending";
  if (normalized === "FAILURE" || normalized === "ERROR") return "failing";
  return undefined;
}

function commitCheckRecencyKey(entry: ObservedCommitCheck): number {
  if (entry.timestampMs !== undefined) return entry.timestampMs;
  // Undated pending or failing runs fail-closed and outrank any dated run
  // regardless of input order; an undated pass cannot claim to supersede a
  // dated run.
  return entry.bucket === "pass" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
}

function commitCheckBucketRank(bucket: ObservedCommitCheck["bucket"]): number {
  if (bucket === "pending") return 2;
  if (bucket === "failing") return 1;
  return 0;
}

function compareNumberKey(left: number, right: number): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function pickNewerCommitCheckById(
  existing: ObservedCommitCheck,
  candidate: ObservedCommitCheck,
): ObservedCommitCheck {
  const compare =
    compareNumberKey(existing.databaseId ?? -1, candidate.databaseId ?? -1) ||
    compareNumberKey(commitCheckRecencyKey(existing), commitCheckRecencyKey(candidate)) ||
    compareNumberKey(
      commitCheckBucketRank(existing.bucket),
      commitCheckBucketRank(candidate.bucket),
    );
  return compare < 0 ? candidate : existing;
}

function pickNewerCommitCheckByRecency(
  existing: ObservedCommitCheck,
  candidate: ObservedCommitCheck,
): ObservedCommitCheck {
  const compare =
    compareNumberKey(commitCheckRecencyKey(existing), commitCheckRecencyKey(candidate)) ||
    compareNumberKey(
      commitCheckBucketRank(existing.bucket),
      commitCheckBucketRank(candidate.bucket),
    );
  return compare < 0 ? candidate : existing;
}

function selectLatestCommitChecks(
  observed: ReadonlyArray<ObservedCommitCheck>,
): ReadonlyArray<ObservedCommitCheck> {
  const groupsByIdentity = new Map<string, ObservedCommitCheck[]>();
  for (let index = 0; index < observed.length; index += 1) {
    const entry = observed[index];
    if (entry === undefined) continue;
    let key: string;
    if (entry.kind === "status-context") {
      key = `status-context\0${entry.context}`;
    } else if (entry.workflowId !== undefined) {
      key = `check-run-workflow\0${entry.context}\0${entry.appId === undefined ? "*" : String(entry.appId)}\0${entry.workflowId}`;
    } else if (entry.checkSuiteId !== undefined) {
      key = `check-run-suite\0${entry.context}\0${entry.appId === undefined ? "*" : String(entry.appId)}\0${entry.checkSuiteId}`;
    } else {
      // Without a workflow id or check-suite id, keep runs distinct so
      // unrelated failing checks cannot be collapsed by another run.
      key = `check-run-unkeyed\0${String(index)}`;
    }
    const group = groupsByIdentity.get(key);
    if (group === undefined) {
      groupsByIdentity.set(key, [entry]);
    } else {
      group.push(entry);
    }
  }
  const latest: ObservedCommitCheck[] = [];
  for (const group of groupsByIdentity.values()) {
    let bestWithId: ObservedCommitCheck | undefined;
    let bestWithoutId: ObservedCommitCheck | undefined;
    for (const entry of group) {
      if (entry.databaseId !== undefined) {
        bestWithId = bestWithId === undefined ? entry : pickNewerCommitCheckById(bestWithId, entry);
      } else {
        bestWithoutId =
          bestWithoutId === undefined ? entry : pickNewerCommitCheckByRecency(bestWithoutId, entry);
      }
    }
    if (bestWithId !== undefined && bestWithoutId !== undefined) {
      latest.push(pickNewerCommitCheckByRecency(bestWithId, bestWithoutId));
    } else if (bestWithId !== undefined) {
      latest.push(bestWithId);
    } else if (bestWithoutId !== undefined) {
      latest.push(bestWithoutId);
    }
  }
  return latest;
}

function evaluateCommitRequiredChecks(
  required: ReadonlyArray<RequiredStatusCheck>,
  observed: ReadonlyArray<ObservedCommitCheck>,
): "green" | "pending" | "failing" {
  const latest = selectLatestCommitChecks(observed);
  const ruleCountByContext = new Map<string, number>();
  for (const requirement of required) {
    ruleCountByContext.set(
      requirement.context,
      (ruleCountByContext.get(requirement.context) ?? 0) + 1,
    );
  }
  let pending = false;
  for (const requirement of required) {
    // Only allow StatusContext.isRequired to satisfy an app-pinned rule when
    // no other rule (any-source or another app pin) shares the same context
    // name, so isRequired unambiguously attributes to this pinned app.
    const allowsRequiredStatusContext =
      requirement.appId !== undefined && (ruleCountByContext.get(requirement.context) ?? 0) === 1;
    const matches = latest.filter((entry) => {
      if (entry.context !== requirement.context) return false;
      if (requirement.appId === undefined) return true;
      if (entry.kind === "check-run") return entry.appId === requirement.appId;
      return allowsRequiredStatusContext && entry.isRequired === true;
    });
    if (matches.length === 0) {
      pending = true;
      continue;
    }
    if (matches.some((entry) => entry.bucket === "failing")) return "failing";
    if (matches.some((entry) => entry.bucket === "pending")) pending = true;
  }
  return pending ? "pending" : "green";
}
