import { encodeThreadApproval } from "@octant/contracts/thread-protocol";
import {
  decodeCodeOperationApprovalChallenge,
  decodeCodeOperationApprovalReceipt,
  type CodeApprovalId,
  type CodeOperationApprovalChallenge,
  type CodeOperationApprovalRequest,
} from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";

export interface CodeOperationApprovalClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

/** What the host said when a paired device asked to confirm one of its own actions. */
export type CodeOperationApprovalAsk =
  | { readonly status: "asking"; readonly challenge: CodeOperationApprovalChallenge }
  | { readonly status: "refused"; readonly message: string };

/**
 * A paired browser's or phone's confirmation of an action it asked for: the
 * host prepares the same challenge a window's native prompt shows, the person
 * answers it on this device, and the host mints a one-use approval bound to
 * this device and to that exact action.
 */
export interface CodeOperationApprovalClient {
  ask(request: CodeOperationApprovalRequest): Promise<CodeOperationApprovalAsk>;
  /** The approval the host minted, or undefined when it refused the confirmation. */
  confirm(challenge: CodeOperationApprovalChallenge): Promise<CodeApprovalId | undefined>;
  cancel(challenge: CodeOperationApprovalChallenge): Promise<void>;
}

const REFUSED = "The host did not let this device confirm that action.";

export function createCodeOperationApprovalClient(
  options: CodeOperationApprovalClientOptions,
): CodeOperationApprovalClient {
  const fetch = bindFetchPort(options.fetch);
  const post = async (path: string, body: unknown) =>
    await fetch(new URL(path, options.baseUrl).toString(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": options.windowCapability,
      },
      body: JSON.stringify(body),
    });
  return {
    ask: async (request) => {
      const response = await post(
        "/api/code/operation-approvals/challenges",
        encodeThreadApproval(request),
      );
      if (!response.ok) return { status: "refused", message: await refusal(response) };
      return {
        status: "asking",
        challenge: decodeCodeOperationApprovalChallenge(await response.json()),
      };
    },
    confirm: async (challenge) => {
      const response = await post("/api/code/operation-approvals/confirmations", {
        challengeId: challenge.challengeId,
      });
      if (!response.ok) return undefined;
      return decodeCodeOperationApprovalReceipt(await response.json()).approvalId;
    },
    cancel: async (challenge) => {
      await post("/api/code/operation-approvals/cancellations", {
        challengeId: challenge.challengeId,
      });
    },
  };
}

async function refusal(response: Response): Promise<string> {
  // The host's own words when it gives them, which say why (host time
  // recovery, an action no longer current), and a plain refusal otherwise.
  try {
    const body: unknown = await response.json();
    if (
      typeof body === "object" &&
      body !== null &&
      "message" in body &&
      typeof body.message === "string" &&
      body.message.length > 0
    ) {
      return response.status === 403 ? REFUSED : body.message;
    }
  } catch {
    // Not JSON: the plain refusal below.
  }
  return REFUSED;
}
