import { scriptedWorkflowJsonBytes } from "@octant/contracts/scripted-workflows";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import { sourceSecretFindings } from "@octant/domain/scripted-workflow-source-policy";
import { readInMemoryHostSecrets, redactHostSecrets } from "../process/secretRedaction";
import type { OwnedOutputRedaction } from "../structuredOutput/structuredOutputService";

/** One string through both passes: the host's own secrets, then secret-shaped text. */
export function redactScriptedWorkflowText(text: string): string {
  return redactSecretsAndPrivateKeys(redactHostSecrets(text));
}

/**
 * Whether a control string holds a secret. A control value (a step name, a
 * model key, a schema string, a link, an id a receipt is derived from) is
 * refused then, never rewritten, because a rewritten one would name or ask
 * for something else.
 */
export function scriptedWorkflowTextHoldsSecret(text: string): boolean {
  return redactScriptedWorkflowText(text) !== text;
}

/** The same for every string, keys included, inside a JSON control value such as a schema. */
export function scriptedWorkflowJsonHoldsSecret(value: unknown): boolean {
  if (typeof value === "string") return scriptedWorkflowTextHoldsSecret(value);
  if (Array.isArray(value)) return value.some(scriptedWorkflowJsonHoldsSecret);
  if (value === null || typeof value !== "object") return false;
  return Object.entries(value).some(
    ([key, inner]) =>
      scriptedWorkflowTextHoldsSecret(key) || scriptedWorkflowJsonHoldsSecret(inner),
  );
}

/**
 * Cuts text so its JSON encoding fits `maxBytes`: every journaled limit
 * counts the encoded value, escapes included.
 */
function fitJsonText(text: string, maxBytes: number): string {
  if (scriptedWorkflowJsonBytes(text) <= maxBytes) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (scriptedWorkflowJsonBytes(text.slice(0, middle)) <= maxBytes) low = middle;
    else high = middle - 1;
  }
  const cut = text.slice(0, low);
  const last = cut.charCodeAt(cut.length - 1);
  // Never end on the first half of a surrogate pair.
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * Redacts, then fits. The other order would leave the first part of a secret
 * that a cut runs through, too short for any rule to recognise.
 */
export function fitRedactedText(text: string, maxBytes: number): string {
  return fitJsonText(redactScriptedWorkflowText(text), maxBytes);
}

/**
 * Redacts every string of a journal payload. Every ingress refuses a key or a
 * control value that holds a secret before it gets here, so a key that would
 * change is a broken invariant and throws.
 */
export function redactScriptedWorkflowPayload(payload: unknown): unknown {
  const redacted = redactScriptedWorkflowValue(payload);
  if (redacted.status === "refused") {
    throw new Error("A workflow event holds a secret in a key.");
  }
  return redacted.value;
}

/**
 * A definition's payload is all control values (its source, declaration and
 * approval): rewriting one would enable something other than what was
 * reviewed, so one that holds a secret is not appended at all. Its source is
 * checked by the narrow rule, every other field by the full one.
 */
export function requireScriptedWorkflowPayloadWithoutSecrets(payload: unknown): unknown {
  const refuse = (): never => {
    throw new Error("A workflow definition holds a secret.");
  };
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    return scriptedWorkflowJsonHoldsSecret(payload) ? refuse() : payload;
  }
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (key === "source" && typeof value === "string") {
      if (scriptedWorkflowSourceHoldsSecret(value)) refuse();
    } else rest[key] = value;
  }
  if (scriptedWorkflowJsonHoldsSecret(rest)) refuse();
  return payload;
}

/**
 * Whether a workflow's source holds a secret by the narrow rule: a script
 * names `token` and `apiKey` as ordinary code, so the full rule used for run
 * data would refuse working scripts. The host's own secret values are read
 * from memory, as every other redaction here does.
 */
export function scriptedWorkflowSourceHoldsSecret(
  source: string,
  hostSecretValues: ReadonlyArray<string> = readInMemoryHostSecrets(),
): boolean {
  return sourceSecretFindings(source, hostSecretValues).length > 0;
}

/**
 * The source with every finding's span replaced by the redaction marker, and
 * whether anything changed. The review sheet shows the redacted text, and
 * Enable is refused when it changed.
 */
export function redactScriptedWorkflowSource(
  source: string,
  hostSecretValues: ReadonlyArray<string> = readInMemoryHostSecrets(),
): { readonly source: string; readonly changed: boolean } {
  let redacted = "";
  let cursor = 0;
  // Findings are sorted by start; overlapping ones are one span.
  for (const finding of sourceSecretFindings(source, hostSecretValues)) {
    if (finding.end <= cursor) continue;
    redacted += source.slice(cursor, Math.max(cursor, finding.start));
    redacted += "[redacted]";
    cursor = finding.end;
  }
  redacted += source.slice(cursor);
  return { source: redacted, changed: redacted !== source };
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
