/*
 * The workflow engine's one canonicalizer, for review, load, comparison and
 * replay. It imports nothing, so the workflow worker bundles it without the
 * contracts' schemas: the worker digests a call's arguments with the same
 * function the host digests them with again.
 */

export type ScriptedWorkflowCanonicalJson =
  | { readonly status: "canonical"; readonly text: string }
  | { readonly status: "refused"; readonly path: string; readonly reason: string };

/**
 * Keys sorted by UTF-16 code unit, no whitespace, JSON's own number and
 * string forms. Only JSON data is accepted: a function, symbol, bigint,
 * non-finite number, class instance, cycle or array hole is refused with its
 * path, so a callback can never reach a digest. An object member whose value
 * is `undefined` is left out, as JSON transport leaves it out.
 */
export function canonicalizeScriptedWorkflowJson(value: unknown): ScriptedWorkflowCanonicalJson {
  const out: string[] = [];
  const refusal = writeCanonical(value, "$", out, new Set());
  if (refusal !== undefined) return { status: "refused", ...refusal };
  return { status: "canonical", text: out.join("") };
}

/**
 * Plain data has no prototype, or a prototype that itself has none: some
 * realm's `Object.prototype`. The worker reads values made in the script's
 * own context, whose `Object.prototype` is not the worker's, so an identity
 * check against this realm would refuse every object a script builds.
 */
function isPlainPrototype(prototype: unknown): boolean {
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

function writeCanonical(
  value: unknown,
  path: string,
  out: string[],
  open: Set<object>,
): { readonly path: string; readonly reason: string } | undefined {
  if (value === null) {
    out.push("null");
    return undefined;
  }
  switch (typeof value) {
    case "boolean":
      out.push(value ? "true" : "false");
      return undefined;
    case "number":
      if (!Number.isFinite(value)) return { path, reason: "a number that is not finite" };
      out.push(JSON.stringify(value));
      return undefined;
    case "string":
      out.push(JSON.stringify(value));
      return undefined;
    case "object":
      break;
    default:
      return { path, reason: `a ${typeof value}` };
  }
  if (open.has(value)) return { path, reason: "a cycle" };
  if (Array.isArray(value)) {
    open.add(value);
    out.push("[");
    for (let index = 0; index < value.length; index += 1) {
      if (index > 0) out.push(",");
      if (!(index in value) || value[index] === undefined) {
        return { path: `${path}[${index}]`, reason: "an empty array entry" };
      }
      const refusal = writeCanonical(value[index], `${path}[${index}]`, out, open);
      if (refusal !== undefined) return refusal;
    }
    out.push("]");
    open.delete(value);
    return undefined;
  }
  if (!isPlainPrototype(Object.getPrototypeOf(value))) {
    return { path, reason: "an object that is not plain data" };
  }
  open.add(value);
  const record = value as Readonly<Record<string, unknown>>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  out.push("{");
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    if (key === undefined) continue;
    if (index > 0) out.push(",");
    out.push(JSON.stringify(key), ":");
    const refusal = writeCanonical(record[key], `${path}.${key}`, out, open);
    if (refusal !== undefined) return refusal;
  }
  out.push("}");
  open.delete(value);
  return undefined;
}
