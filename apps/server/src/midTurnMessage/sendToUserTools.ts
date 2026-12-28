import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decideProfileToolConstraint, isToolAllowedByAllowlist } from "@octant/domain";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import type {
  PlatformMidTurnMessageHostPort,
  PlatformToolHostPort,
} from "@octant/plugin-host/ports/platform-tools";
import {
  SEND_TO_USER_TOOL_DEFINITION,
  SEND_TO_USER_TOOL_NAME,
  builtinSendToUserToolPlugin,
  composeBuiltinPlatformToolSet,
} from "@octant/plugin-host/platform-tools";
import { redactHostSecrets } from "../process/secretRedaction";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";

export { SEND_TO_USER_TOOL_DEFINITION, SEND_TO_USER_TOOL_NAME };

const MAX_SEND_TO_USER_BYTES = 32 * 1024;

export type MidTurnMessageDeliveryResult =
  | void
  | { readonly delivered: true }
  | { readonly delivered: false; readonly reason: string };

export interface SendToUserToolsOptions {
  readonly deliver: (
    message: string,
  ) => Promise<MidTurnMessageDeliveryResult> | MidTurnMessageDeliveryResult;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
}

/**
 * Host-side capability adapter for `PlatformMidTurnMessageHostPort`.
 * Sanitizes secrets/private keys before writing to the active turn's journal,
 * and refuses if the turn sink cannot record the message.
 */
export function createMidTurnMessageHostPort(
  deliver: SendToUserToolsOptions["deliver"],
): PlatformMidTurnMessageHostPort {
  return {
    deliver: async (raw) => {
      const sanitized = redactSecretsAndPrivateKeys(redactHostSecrets(raw)).trim();
      const bytes = Buffer.byteLength(sanitized, "utf8");
      if (bytes === 0 || bytes > MAX_SEND_TO_USER_BYTES) {
        return {
          status: "refused",
          error: "invalid-input",
          message: `message must be 1 to ${MAX_SEND_TO_USER_BYTES} UTF-8 bytes.`,
        };
      }
      const outcome = await deliver(sanitized);
      if (outcome !== undefined && outcome.delivered === false) {
        return {
          status: "refused",
          error: "delivery-failed",
          message: outcome.reason,
        };
      }
      return { status: "sent", bytes };
    },
  };
}

/**
 * Mid-turn verbatim user messaging tool composed through
 * `@octant/plugin-host/platform-tools`. Plan-safe because it only communicates
 * text to the person and makes no filesystem, repository, or network change.
 */
export function createSendToUserTools(options: SendToUserToolsOptions): AppManagedToolSet {
  const allowlist = options.toolConstraints ?? [];
  const port: PlatformToolHostPort = {
    turn: {
      mode: THREAD_ROUTE.checkout,
      inPlan: () => false,
      fullAccess: () => true,
      allowed: () => true,
    },
    midTurnMessage: createMidTurnMessageHostPort(options.deliver),
  };
  const set = composeBuiltinPlatformToolSet({
    plugins: [builtinSendToUserToolPlugin],
    port,
    allowTool: (name) => isToolAllowedByAllowlist(allowlist, name),
  });
  return {
    definitions: set.definitions,
    execute: async ({ name, inputJson, signal }) => {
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
      const outcome = await set.execute({
        name,
        inputJson,
        ...(signal === undefined ? {} : { signal }),
      });
      return {
        result: outcome.result,
        isError: outcome.isError === true,
      };
    },
  };
}
