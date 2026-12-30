import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  ThreadRoute,
  ProjectMemoryProposal,
  RoutineAgentRequest,
  ServiceOffer,
} from "@octant/contracts";
import type { BrowserToolApproval } from "@octant/contracts/browser-automation-rpc";
import type { ConnectorOfferProposal, ExtensionApproval } from "@octant/contracts/extension-rpc";
import {
  decodeWaitingAsk,
  MAX_WAITING_ASK_DETAIL_LENGTH,
  MAX_WAITING_ASK_TEXT_LENGTH,
  type WaitingAsk,
  type WaitingAskKind,
} from "@octant/contracts/pending-requests";

import type { WaitingThreadSecret } from "./threadSecrets/threadSecretService";

/** What a row names an ask's thread by, as the reader's own lists hold it. */
export interface WaitingAskThread {
  readonly mode: ThreadRoute;
  readonly title: string;
  readonly projectId?: string;
}

/**
 * The asks each holding service would let one reader answer. Every list is
 * that service's own `list` for the reader, so its rule on who may answer (the
 * raising window, a window that can reach a host-run turn's thread, a paired
 * device for its own turns) decides what is here; nothing below widens it.
 */
export interface WaitingAskViews {
  readonly toolApprovals: ReadonlyArray<ExtensionApproval>;
  readonly browserApprovals: ReadonlyArray<BrowserToolApproval>;
  readonly memoryProposals: ReadonlyArray<ProjectMemoryProposal>;
  readonly routineProposals: ReadonlyArray<RoutineAgentRequest>;
  readonly serviceOffers: ReadonlyArray<ServiceOffer>;
  readonly threadSecrets: ReadonlyArray<WaitingThreadSecret>;
  readonly connectorProposals?: ReadonlyArray<ConnectorOfferProposal>;
}

interface AskWords {
  readonly kind: WaitingAskKind;
  readonly askId: string;
  readonly threadId: string;
  readonly requestedAt: string;
  readonly text: string;
  readonly detail?: string;
}

/**
 * Every waiting ask as a Needs you row, oldest first. No row is answerable
 * from the list (`inPlace` is never set): each ask's card in its thread shows
 * more than a row holds. An MCP tool card names the installed plugin that owns
 * the tool, which only the client's package list resolves, and two plugins may
 * expose the same server and tool names while running different code; a
 * memory card names the kind of entry and that every later thread in the
 * Project starts with it; a Browser card words the account and authority the
 * answer covers. So every row opens its thread, whose card decides. An ask whose thread the
 * reader's lists do not hold (hidden, deleted, or in a mode that is off) is
 * left out: a row that opens nothing helps nobody, and the ask still waits in
 * its service.
 */
export function waitingAsksFrom(
  views: WaitingAskViews,
  readThread: (threadId: string) => WaitingAskThread | undefined,
): ReadonlyArray<WaitingAsk> {
  const words: ReadonlyArray<AskWords> = [
    ...views.toolApprovals.map(toolApprovalWords),
    ...views.browserApprovals.map(browserApprovalWords),
    ...views.memoryProposals.map(memoryProposalWords),
    ...views.routineProposals.map(routineProposalWords),
    ...views.serviceOffers.map(serviceOfferWords),
    ...views.threadSecrets.map(threadSecretWords),
    ...(views.connectorProposals ?? []).map(connectorProposalWords),
  ];
  const asks: WaitingAsk[] = [];
  for (const ask of words) {
    const thread = readThread(ask.threadId);
    if (thread === undefined) continue;
    const text = ask.text.trim();
    const detail = ask.detail?.trim() ?? "";
    asks.push(
      decodeWaitingAsk({
        kind: ask.kind,
        askId: ask.askId,
        mode: thread.mode,
        ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
        threadId: ask.threadId,
        threadTitle: thread.title,
        requestedAt: ask.requestedAt,
        text: text.slice(0, MAX_WAITING_ASK_TEXT_LENGTH).trim(),
        ...(detail.length > 0 && detail.length <= MAX_WAITING_ASK_DETAIL_LENGTH ? { detail } : {}),
      }),
    );
  }
  return asks.sort(
    (left, right) =>
      left.requestedAt.localeCompare(right.requestedAt) || left.askId.localeCompare(right.askId),
  );
}

function toolApprovalWords(approval: ExtensionApproval): AskWords {
  return {
    kind: "tool-approval",
    askId: approval.approvalId,
    threadId: approval.threadId,
    requestedAt: approval.requestedAt,
    ...("kind" in approval
      ? { text: `Share earlier connector data with ${approval.providerLabel}?` }
      : {
          text: `Run ${approval.mcpToolName} from ${approval.serverName}?`,
          detail: approval.inputJson,
        }),
  };
}

/**
 * A connector offer suggestion opens the thread where the person reviews its
 * locked proposal card. Reusing `"tool-approval"` keeps the waiting-ask wire
 * contract compatible with older clients while never marking it `inPlace`.
 */
function connectorProposalWords(proposal: ConnectorOfferProposal): AskWords {
  return {
    kind: "tool-approval",
    askId: proposal.proposalId,
    threadId: proposal.threadId,
    requestedAt: proposal.requestedAt,
    text: proposal.summary,
    detail: proposal.reason,
  };
}

/**
 * A Browser ask is never answered from a row. Its card in the thread words
 * what the answer authorizes (which account a profile page acts as, that
 * uploaded files leave the computer, what a script may reach, who is asking),
 * and a row that restated that in words of its own could say less than the
 * card. The row names the site, the profile and the asker, and opens the
 * thread.
 */
function browserApprovalWords(approval: BrowserToolApproval): AskWords {
  const base = {
    askId: String(approval.approvalId),
    threadId: String(approval.threadId),
    requestedAt: approval.requestedAt,
  };
  // A page in a profile acts as the person's account there, so the row always
  // says which profile. Only an account profile carries a label of its own.
  const profile =
    approval.profile === undefined
      ? undefined
      : approval.profile.kind === "personal"
        ? "Personal"
        : approval.profile.kind === "project"
          ? "Project"
          : (approval.profileLabel ?? "Account");
  const where =
    profile === undefined
      ? approval.origin
      : `${approval.origin} in the ${profile} profile, signed in as you`;
  const extensions =
    approval.extensionCount === undefined
      ? undefined
      : `${String(approval.extensionCount)} ${approval.extensionCount === 1 ? "extension is" : "extensions are"} on in this profile.`;
  if (approval.signIn !== undefined) {
    return {
      ...base,
      kind: "browser-sign-in",
      text: `Sign in at ${where}`,
      ...(approval.signIn.reason === undefined ? {} : { detail: approval.signIn.reason }),
    };
  }
  if (approval.upload !== undefined) {
    const files = approval.upload.files;
    return {
      ...base,
      kind: "browser-approval",
      text: `Upload ${String(files.length)} ${files.length === 1 ? "file" : "files"} to ${where}?`,
      detail: lines(...files.map((file) => `${file.name} (${bytes(file.sizeBytes)})`), extensions),
    };
  }
  if (approval.download !== undefined) {
    const { name, sizeBytes, mediaType, source } = approval.download;
    return {
      ...base,
      kind: "browser-approval",
      text: `Save ${name} from ${where}?`,
      detail: lines(
        `${bytes(sizeBytes)}, ${mediaType}`,
        source === undefined ? undefined : `Came through ${source.origins.join(", then ")}`,
        extensions,
      ),
    };
  }
  if (approval.script !== undefined) {
    return {
      ...base,
      kind: "browser-approval",
      text: `Run a script on ${where}?`,
      detail: lines(approval.script.source, extensions),
    };
  }
  // In Code the thread's own agent asks for a site through its turn's
  // approval, so a site ask held here came from a program in one of the
  // thread's terminals. Who is asking is part of what the person approves.
  if (approval.mode === THREAD_ROUTE.checkout) {
    return {
      ...base,
      kind: "browser-approval",
      text: `A program in a terminal, not this thread's agent, asks to open ${where} in the Browser`,
      ...(extensions === undefined ? {} : { detail: extensions }),
    };
  }
  return {
    ...base,
    kind: "browser-approval",
    text:
      profile === undefined
        ? `Let the agent use ${where} in the Browser?`
        : `Let the agent use ${where}?`,
    ...(extensions === undefined ? {} : { detail: extensions }),
  };
}

function memoryProposalWords(proposal: ProjectMemoryProposal): AskWords {
  const { change } = proposal;
  const base = {
    kind: "memory-proposal" as const,
    askId: String(proposal.proposalId),
    threadId: proposal.threadId,
    requestedAt: proposal.requestedAt,
  };
  switch (change.kind) {
    case "create":
      return { ...base, text: "Add to Project memory?", detail: change.content };
    case "supersede":
      return {
        ...base,
        text: "Replace a Project memory entry?",
        detail: lines(`Now: ${change.previousContent}`, `Would become: ${change.content}`),
      };
    case "retract":
      return {
        ...base,
        text: "Remove a Project memory entry?",
        detail: lines(change.content, `Why: ${change.reason}`),
      };
  }
}

function routineProposalWords(request: RoutineAgentRequest): AskWords {
  const base = {
    kind: "routine-proposal" as const,
    askId: String(request.proposalId),
    threadId: String(request.threadId),
    requestedAt: request.requestedAt,
    // The card shows the schedule and the task; a row names the routine only.
  };
  if ("kind" in request) {
    if (request.kind === "routine-finish-wait-proposal") {
      return { ...base, text: `Wait on thread and run ${request.displayName}?` };
    }
    const verb = request.change === "pause" ? "Pause" : "Archive";
    return { ...base, text: `${verb} the routine ${request.displayName}?` };
  }
  return { ...base, text: `Create the routine ${request.displayName}?` };
}

/**
 * A secret's card is a tool's ask like any other, so it takes that kind: a
 * client built before it would refuse a list that held a kind of its own.
 */
function threadSecretWords(waiting: WaitingThreadSecret): AskWords {
  return {
    kind: "tool-approval",
    askId: waiting.askId,
    threadId: waiting.threadId,
    requestedAt: waiting.requestedAt,
    text: `Enter ${waiting.kind === "account-password" ? "an account password" : "a secret"}: ${waiting.label}`,
    detail: waiting.reason,
  };
}

function serviceOfferWords(offer: ServiceOffer): AskWords {
  return {
    kind: "service-offer",
    askId: String(offer.offerId),
    threadId: String(offer.scopeId),
    requestedAt: offer.requestedAt,
    text: serviceOfferText(offer),
  };
}

function serviceOfferText(offer: ServiceOffer): string {
  switch (offer.kind) {
    case "transcribe":
      return "Transcribe an audio file?";
    case "narrate":
      return "Narrate text to an audio file?";
    case "save":
      return "Save a generated image?";
    case "generate":
      return offer.variantCount === 1
        ? "Generate an image?"
        : `Generate ${String(offer.variantCount)} images?`;
    case "video-generate":
      return `Make a ${String(offer.options.durationSeconds)}-second video clip?`;
    case "video-save":
      return "Save a video clip?";
    case "repo-lesson":
      return `Add a repository lesson to ${offer.path}?`;
  }
}

function lines(...parts: ReadonlyArray<string | undefined>): string {
  return parts.filter((part): part is string => part !== undefined).join("\n");
}

function bytes(count: number): string {
  return `${String(count)} ${count === 1 ? "byte" : "bytes"}`;
}
