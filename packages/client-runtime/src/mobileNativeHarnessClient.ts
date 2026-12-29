import {
  type HarnessQuestionFile,
  HARNESS_QUESTION_FILES_MEDIA_TYPE,
  NativeHarnessFollowUpActivationResult,
  NativeHarnessFollowUpPreview,
  NativeHarnessApprovalDecisionResult,
  NativeHarnessQuestionAnswerResult,
  NativeHarnessSessionReadView,
  decodeHostAnswer,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";

/**
 * The harness session as the phone reads it, over the paired device's own
 * authenticated transport. The host returns only the device's eligible child
 * requests; the phone needs no parent session records to answer them.
 */
export async function loadMobileNativeHarnessSession(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly signal?: AbortSignal;
}): Promise<NativeHarnessSessionReadView | null> {
  const response = await input.transport.authenticatedFetch({
    method: "GET",
    path: `/api/native-harness/sessions/${encodeURIComponent(input.threadId)}`,
    headers: { accept: HARNESS_QUESTION_FILES_MEDIA_TYPE },
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (!response.ok) throw new Error("The requests from agents could not be refreshed.");
  const body = (await response.json()) as { view?: unknown };
  return body.view === null || body.view === undefined
    ? null
    : decodeHostAnswer(NativeHarnessSessionReadView)(body.view);
}

export async function previewMobileNativeHarnessFollowUp(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly suggestionId: string;
}): Promise<NativeHarnessFollowUpPreview | undefined> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: `/api/native-harness/sessions/${encodeURIComponent(input.threadId)}/follow-ups/preview`,
    body: JSON.stringify({ suggestionId: input.suggestionId }),
    contentType: "application/json",
  });
  if (!response.ok) return undefined;
  const body = (await response.json()) as { preview?: unknown };
  return body.preview === undefined
    ? undefined
    : decodeHostAnswer(NativeHarnessFollowUpPreview)(body.preview);
}

export async function activateMobileNativeHarnessFollowUp(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly turnId: string;
  readonly suggestionId: string;
}): Promise<NativeHarnessFollowUpActivationResult | undefined> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: `/api/native-harness/sessions/${encodeURIComponent(input.threadId)}/follow-ups/activate`,
    body: JSON.stringify({
      turnId: input.turnId,
      suggestionId: input.suggestionId,
      confirmed: true,
    }),
    contentType: "application/json",
  });
  try {
    return decodeHostAnswer(NativeHarnessFollowUpActivationResult)(await response.json());
  } catch {
    return undefined;
  }
}

export async function answerMobileNativeHarnessQuestion(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly questionId: string;
  readonly answer: string;
  readonly attachments?: readonly HarnessQuestionFile[];
}): Promise<NativeHarnessQuestionAnswerResult | undefined> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: `/api/native-harness/sessions/${encodeURIComponent(input.threadId)}/questions`,
    headers: { accept: HARNESS_QUESTION_FILES_MEDIA_TYPE },
    body: JSON.stringify({
      questionId: input.questionId,
      answer: input.answer,
      ...(input.attachments === undefined ? {} : { attachments: input.attachments }),
    }),
    contentType: "application/json",
  });
  try {
    return decodeHostAnswer(NativeHarnessQuestionAnswerResult)(await response.json());
  } catch {
    return undefined;
  }
}

export async function commandMobileNativeHarnessSession(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly kind: "pause-native-harness-session" | "resume-native-harness-session";
  readonly sessionId: string;
  readonly expectedVersion: number;
  readonly continueInterrupted?: boolean;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly message?: string }> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: `/api/native-harness/sessions/${encodeURIComponent(input.threadId)}/commands`,
    body: JSON.stringify({
      kind: input.kind,
      sessionId: input.sessionId,
      expectedVersion: input.expectedVersion,
      ...(input.continueInterrupted === true ? { continueInterrupted: true } : {}),
    }),
    contentType: "application/json",
  });
  if (response.ok) return { ok: true };
  // A refused resume names what stands in the way; the phone says it too.
  const body = (await response.json().catch(() => undefined)) as
    | { readonly message?: unknown }
    | undefined;
  const message = body?.message;
  return typeof message === "string" && message.length > 0 ? { ok: false, message } : { ok: false };
}

export async function decideMobileNativeHarnessApproval(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly approvalId: string;
  readonly decision: "approve" | "approve-always" | "deny";
  /** The listed hosts the person lets this one command reach. */
  readonly commandHosts?: ReadonlyArray<{ readonly host: string; readonly port: number }>;
}): Promise<NativeHarnessApprovalDecisionResult | undefined> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: `/api/native-harness/sessions/${encodeURIComponent(input.threadId)}/approvals`,
    body: JSON.stringify({
      approvalId: input.approvalId,
      decision: input.decision,
      ...(input.commandHosts === undefined ? {} : { commandHosts: input.commandHosts }),
    }),
    contentType: "application/json",
  });
  try {
    return decodeHostAnswer(NativeHarnessApprovalDecisionResult)(await response.json());
  } catch {
    return undefined;
  }
}
