import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import { redactHostSecrets } from "../process/secretRedaction";
import type { OwnedOutputRedaction } from "../structuredOutput/structuredOutputService";

/** One string through both passes: the host's own secrets, then secret-shaped text. */
export function redactScriptedWorkflowText(text: string): string {
  return redactSecretsAndPrivateKeys(redactHostSecrets(text));
}

/**
 * Redacts every string of a data value in place. Keys are never rewritten:
 * a key that redaction would change, or two keys that would redact to one,
 * refuses the whole value as `secret-in-key`, because a rewritten key could
 * change what the value means.
 */
export function redactScriptedWorkflowValue(value: unknown): OwnedOutputRedaction {
  let withheld = false;
  let refused = false;
  const walk = (current: unknown): unknown => {
    if (refused) return undefined;
    if (typeof current === "string") {
      const redacted = redactScriptedWorkflowText(current);
      if (redacted !== current) withheld = true;
      return redacted;
    }
    if (Array.isArray(current)) return current.map(walk);
    if (current !== null && typeof current === "object") {
      const out: Record<string, unknown> = {};
      const seen = new Set<string>();
      for (const [key, inner] of Object.entries(current)) {
        const redactedKey = redactScriptedWorkflowText(key);
        if (redactedKey !== key || seen.has(redactedKey)) {
          refused = true;
          return undefined;
        }
        seen.add(redactedKey);
        // Defined, not assigned: assigning a parsed `__proto__` key would set
        // the copy's prototype, and validation would then see fields the
        // stored value does not have.
        Object.defineProperty(out, key, {
          value: walk(inner),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return out;
    }
    return current;
  };
  const redacted = walk(value);
  if (refused) {
    return {
      status: "refused",
      code: "secret-in-key",
      message: "A key in the output holds a secret. Name the field without it and submit again.",
    };
  }
  return { status: "redacted", value: redacted, withheld };
}
