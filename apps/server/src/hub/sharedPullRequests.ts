import { randomUUID } from "node:crypto";
import {
  decodeComputerPullRequestScope,
  decodeEventActor,
  decodeSharedPullRequestResult,
  decodeSignedPullRequest,
  type ComputerLinkCommand,
  type ComputerPullRequestScope,
  type ProjectId,
  type SharedPullRequestResult,
} from "@octant/contracts";
import {
  journalPullRequestAction,
  type CodeProjectPullRequestActionForge,
} from "../checkout/codeProjectPullRequestActionService";
import type { CodeProjectPullRequestService } from "../checkout/codeProjectPullRequestService";
import type { Journal } from "../persistence/journal";
import type { DirectComputerLinks } from "./directComputerLinks";
import { listenerPinFromDigest } from "./hubCrypto";
import { HUB_LINK_HEADER, HUB_PEER_KEY_HEADER, sendHubLinkRequest } from "./hubLink";
import { readBody, refused } from "./linkedRequestBody";
import type { HubHostIdentity } from "./hubLink";
import type { HubTransport } from "./pinnedHubTransport";

export type SharedPullRequestForge = Pick<
  CodeProjectPullRequestService,
  "resolveRepository" | "observeViewerLogin"
> &
  Pick<CodeProjectPullRequestActionForge, "summary" | "review">;
type RequestCommand = Extract<ComputerLinkCommand, { kind: "pull-request" }>;
const path = "/api/computers/pull-request";
const denied = { status: "refused" } as const;

function matches(left: ComputerPullRequestScope | undefined, right: ComputerPullRequestScope) {
  return (
    left?.projectId === right.projectId &&
    left.account === right.account &&
    left.repository.host === right.repository.host &&
    left.repository.owner === right.repository.owner &&
    left.repository.repository === right.repository.repository
  );
}

/** The only write is a review comment pinned to a specific commit. Approvals,
 * merges and other protected actions keep their existing local flows. */
export function createSharedPullRequests(options: {
  readonly links: DirectComputerLinks;
  readonly transport: HubTransport;
  readonly identity: () => HubHostIdentity;
  readonly journal: Journal;
  readonly forge: SharedPullRequestForge | undefined;
}) {
  const { links, forge } = options;
  async function scope(projectId: ProjectId, signal: AbortSignal) {
    if (!forge || signal.aborted) return undefined;
    try {
      const repo = await forge.resolveRepository(projectId);
      if (!repo) return undefined;
      const account = await forge.observeViewerLogin(projectId, signal);
      if (!account || signal.aborted) return undefined;
      return decodeComputerPullRequestScope({
        projectId,
        account,
        repository: { host: repo.host, owner: repo.owner, repository: repo.name },
      });
    } catch {
      return undefined;
    }
  }

  async function execute(
    command: RequestCommand,
    signal: AbortSignal,
    current: () => boolean,
  ): Promise<SharedPullRequestResult> {
    const link = links.inventory().links.find((item) => item.peer.id === command.id);
    const grant = link?.access?.usePullRequests;
    const target = links.senders.target(command.id);
    if (
      !grant ||
      !link ||
      target.status !== "member" ||
      !target.current?.() ||
      !current() ||
      link.version !== command.expectedVersion ||
      (command.request.kind === "review-comment" && grant.level !== "act")
    )
      return denied;
    const signing = options.identity().signing;
    const sent = await sendHubLinkRequest({
      transport: options.transport,
      target: {
        origin: link.peer.origin,
        pin: listenerPinFromDigest(link.peer.pin),
        ...(target.routes ? { routes: target.routes } : {}),
        current: () => current() && target.current?.() === true,
      },
      signHostPayload: signing.signHostPayload,
      senderMemberId: target.self,
      recipientMemberId: command.id,
      headers: { [HUB_PEER_KEY_HEADER]: signing.hostPublicKey },
      now: Date.now(),
      method: "POST",
      path,
      body: JSON.stringify({ grant, request: command.request }),
      signal,
      timeoutMs: 30_000,
      maxResponseBytes: 8192,
    });
    if (sent.status !== "answered" || !sent.response.ok) return denied;
    try {
      const result = decodeSharedPullRequestResult(await sent.response.json());
      if (!current() || !target.current()) return denied;
      if (result.status === "read") {
        if (command.request.kind !== "read" || result.number !== command.request.number)
          return denied;
        target.used?.();
        return { ...result, canComment: result.canComment && grant.level === "act" };
      }
      if (command.request.kind !== "review-comment" || result.status !== "done") return denied;
      target.used?.();
      return result;
    } catch {
      return denied;
    }
  }

  async function receive(
    sender: string,
    body: string,
    signal: AbortSignal,
    current: () => boolean,
  ): Promise<SharedPullRequestResult> {
    const { grant, request } = decodeSignedPullRequest(JSON.parse(body));
    const link = links.inventory().links.find((item) => item.peer.id === sender);
    const offer = link?.access?.offerPullRequests;
    if (!forge || !offer || !link || !matches(offer, grant)) return denied;
    const canComment =
      grant.level === "act" && offer.level === "act" && link.access?.incoming === "full";
    if (
      request.kind === "review-comment" &&
      (!canComment || request.providerVersion !== link.version)
    )
      return denied;
    const allowed = async () =>
      matches(await scope(offer.projectId, signal), offer) && current() && !signal.aborted;
    if (!(await allowed())) return denied;
    const { host, owner, repository: name } = offer.repository;
    const target = { projectId: offer.projectId, host, owner, name, number: request.number };
    const summary = await forge.summary(target, signal);
    if (summary.status !== "read" || !(await allowed())) return denied;
    if (request.kind === "read")
      return decodeSharedPullRequestResult({
        status: "read",
        number: request.number,
        headSha: summary.headSha,
        title: summary.title?.slice(0, 512) ?? "",
        state: summary.state,
        canComment: canComment && summary.state === "open",
        providerVersion: link.version,
      });
    // Recheck the link after the last asynchronous account read, then submit
    // the reviewed SHA to the forge itself. Never retry an uncertain write.
    if (
      summary.state !== "open" ||
      summary.headSha !== request.headSha ||
      !current() ||
      signal.aborted
    )
      return denied;
    const posted = await forge
      .review({ ...target, event: "comment", headSha: request.headSha, body: request.body }, signal)
      .catch(() => ({ status: "refused", reason: "failed" }) as const);
    // A forge may accept a comment on a commit that stopped being the head
    // during the write. Do not present that comment as a review of the new head.
    let result = posted;
    if (posted.status === "done") {
      const after =
        current() && !signal.aborted && (await allowed())
          ? await forge.summary(target, signal).catch(() => undefined)
          : undefined;
      if (!current() || after?.status !== "read")
        result = { status: "unavailable", reason: "unavailable" };
      else if (after.headSha !== request.headSha) result = { status: "refused", reason: "stale" };
    }
    journalPullRequestAction(
      options.journal,
      {
        projectId: offer.projectId,
        repositoryHost: host,
        repositoryOwner: owner,
        repositoryName: name,
        number: request.number,
        action: "review-comment",
        bodyBytes: Buffer.byteLength(request.body),
        result,
      },
      {
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
        actor: decodeEventActor({ kind: "remote-device", actorId: sender, deviceId: sender }),
      },
    );
    return result.status === "done" ? result : denied;
  }

  async function route(request: Request) {
    const url = new URL(request.url);
    if (url.pathname !== path) return undefined;
    if (request.method !== "POST" || url.search) return refused(405, "invalid");
    const body = await readBody(request, 32_768);
    if (!body) return refused(400, "invalid");
    const sender = links.senders.authenticate({
      header: request.headers.get(HUB_LINK_HEADER),
      publicKey: request.headers.get(HUB_PEER_KEY_HEADER),
      method: "POST",
      path,
      body,
    });
    if (sender.status !== "member" || !sender.current?.()) return refused(403, "unauthorized");
    const result = await receive(
      sender.member.memberId,
      body,
      request.signal,
      sender.current,
    ).catch(() => denied);
    if (result.status !== "refused") sender.used?.();
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  }
  return { scope, execute, route };
}
export type SharedPullRequests = ReturnType<typeof createSharedPullRequests>;
