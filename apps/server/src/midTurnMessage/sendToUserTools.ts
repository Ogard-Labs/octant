import type { ProviderToolDefinition } from "@octant/contracts";
import { decideProfileToolConstraint, isToolAllowedByAllowlist } from "@octant/domain";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import { redactHostSecrets } from "../process/secretRedaction";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";

export const SEND_TO_USER_TOOL_NAME = "octant_send_to_user";
const MAX_SEND_TO_USER_BYTES = 32 * 1024;

export const SEND_TO_USER_TOOL_DEFINITION: ProviderToolDefinition = {
  name: SEND_TO_USER_TOOL_NAME,
  description:
    "Show the person a Markdown message verbatim in this thread before your turn ends. Use for drafts, tables, code blocks, or context a question refers to. Do not repeat the same text in your final reply.",
  inputSchema: {
    type: "object",
    properties: {
      message: {
        type: "string",
        minLength: 1,
        maxLength: MAX_SEND_TO_USER_BYTES,
        description: "Markdown message shown verbatim to the person.",
      },
    },
    required: ["message"],
    additionalProperties: false,
  },
};

export interface SendToUserToolsOptions {
  readonly deliver: (message: string) => Promise<void> | void;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
}

/**
 * Mid-turn verbatim user messaging tool. Plan-safe because it only communicates
 * text to the person and makes no filesystem, repository, or network change.
 */
export function createSendToUserTools(options: SendToUserToolsOptions): AppManagedToolSet {
  const allowlist = options.toolConstraints ?? [];
  return {
    definitions: isToolAllowedByAllowlist(allowlist, SEND_TO_USER_TOOL_NAME)
      ? [SEND_TO_USER_TOOL_DEFINITION]
      : [],
    execute: async ({ name, inputJson, signal }) => {
      if (signal?.aborted === true) {
        return { result: { error: "tool-interrupted" }, isError: true };
      }
      if (name !== SEND_TO_USER_TOOL_NAME) {
        return { result: { error: "tool-unavailable" }, isError: true };
      }
      const profile = decideProfileToolConstraint({
        toolId: SEND_TO_USER_TOOL_NAME,
        toolConstraints: allowlist,
        profileDisplayName: options.profileDisplayName ?? "the bound profile",
      });
      if (profile.status === "refused") {
        return {
          result: { error: "profile-tool-refused", message: profile.reason },
          isError: true,
        };
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(inputJson);
      } catch {
        return {
          result: { error: "invalid-input", message: "Expected JSON object with message string." },
          isError: true,
        };
      }
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed) ||
        typeof (parsed as Record<string, unknown>).message !== "string"
      ) {
        return {
          result: { error: "invalid-input", message: "message string is required." },
          isError: true,
        };
      }
      const raw = (parsed as Record<string, unknown>).message as string;
      const sanitized = redactSecretsAndPrivateKeys(redactHostSecrets(raw)).trim();
      const bytes = Buffer.byteLength(sanitized, "utf8");
      if (bytes === 0 || bytes > MAX_SEND_TO_USER_BYTES) {
        return {
          result: {
            error: "invalid-input",
            message: `message must be 1 to ${MAX_SEND_TO_USER_BYTES} UTF-8 bytes.`,
          },
          isError: true,
        };
      }
      await options.deliver(sanitized);
      return {
        result: {
          status: "sent",
          bytes,
          note: "Shown verbatim to the user; do not repeat it in your final reply.",
        },
        isError: false,
      };
    },
  };
}
