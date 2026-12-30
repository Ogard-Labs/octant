import {
  MAX_PROVIDER_APPROVAL_CALL_INPUT_LENGTH,
  type ProviderApprovalCall,
} from "@octant/contracts";
import { redactSecretShaped } from "@octant/domain/secret-shaped-text-policy";
import { redactHostSecrets } from "../process/secretRedaction";

/**
 * The argument fields a reviewer judges a call by: what runs, where, and what
 * it touches or reaches. Everything else a runtime attaches to a request (an
 * output, an account, a key, a transcript path, an SDK object, the contents of
 * a write) stays out.
 */
const JUDGED_FIELDS: ReadonlySet<string> = new Set([
  "command",
  "cmd",
  "cwd",
  "workdir",
  "file_path",
  "filePath",
  "filepath",
  "path",
  "paths",
  // How many files a call touches beyond those its list had room for.
  "morePaths",
  "notebook_path",
  "url",
  "uri",
  "pattern",
  "patterns",
  "glob",
  "include",
  "locations",
  "grantRoot",
  "permissions",
  "networkApprovalContext",
  // A command that leaves its runtime's sandbox: the reviewer must see it.
  "dangerouslyDisableSandbox",
]);

/** How many entries of one list a pending call keeps; the rest are left out. */
export const MAX_JUDGED_ENTRIES = 64;

/** Text about a call, with what looks like a credential taken out. */
export function redactCallText(text: string): string {
  return redactSecretShaped(redactHostSecrets(text));
}

function judged(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return redactCallText(value);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (depth > 4) return undefined;
  if (Array.isArray(value))
    return value.slice(0, MAX_JUDGED_ENTRIES).map((entry) => judged(entry, depth + 1));
  if (typeof value !== "object") return undefined;
  const picked: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    // Inside a judged field every structure is kept (a location's path, a
    // permission's entries); at the top only the judged fields are.
    if (depth === 0 && !JUDGED_FIELDS.has(key)) continue;
    const kept = judged(child, depth + 1);
    if (kept !== undefined) picked[key] = kept;
  }
  return picked;
}

/**
 * The pending call an approval request names, for an automatic reviewer: the
 * runtime's tool name, the judged argument fields as JSON with credentials
 * redacted and cut to the bound, and where it runs. Never the call's output.
 */
export function providerApprovalCall(input: {
  readonly tool: string;
  /** Only an adapter with a validated live command/directory correlation may opt in. */
  readonly arguments?: unknown;
  readonly workingDirectory?: string | undefined;
}): ProviderApprovalCall | undefined {
  const tool = input.tool.trim().slice(0, 255);
  if (tool.length === 0) return undefined;
  let text: string | undefined;
  try {
    const picked =
      typeof input.arguments === "object" && input.arguments !== null
        ? judged(input.arguments)
        : undefined;
    text = picked === undefined ? undefined : JSON.stringify(picked);
  } catch {
    text = undefined;
  }
  const workingDirectory = input.workingDirectory?.trim();
  const redactedWorkingDirectory =
    workingDirectory === undefined || workingDirectory.length === 0
      ? undefined
      : (() => {
          const trimmed = redactSecretShaped(redactHostSecrets(workingDirectory)).trim();
          const bounded = (trimmed.length <= 4_096 ? trimmed : trimmed.slice(0, 4_096)).trim();
          return bounded.length > 0 ? bounded : "[redacted secret]";
        })();
  return {
    tool,
    ...(text === undefined || text === "{}"
      ? {}
      : { input: text.slice(0, MAX_PROVIDER_APPROVAL_CALL_INPUT_LENGTH) }),
    ...(redactedWorkingDirectory === undefined
      ? {}
      : { workingDirectory: redactedWorkingDirectory }),
  };
}
