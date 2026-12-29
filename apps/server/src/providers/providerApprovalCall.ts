import {
  decodeOwnerApprovalAction,
  MAX_PROVIDER_APPROVAL_CALL_INPUT_LENGTH,
  type ProviderApprovalCall,
} from "@octant/contracts";
import { redactSecretShaped } from "@octant/domain/secret-shaped-text-policy";
import { redactHostSecrets } from "../process/secretRedaction";

/** Complete native facts, never the redacted or truncated automatic-review summary. */
export function completeOwnerAction(input: {
  readonly tool: string;
  readonly arguments?: unknown;
  readonly workingDirectory?: string | undefined;
}) {
  try {
    const args = input.arguments;
    if (typeof args !== "object" || args === null || Array.isArray(args)) return undefined;
    const record = args as Readonly<Record<string, unknown>>;
    const allowed =
      input.tool === "Read"
        ? ["file_path", "offset", "limit", "pages"]
        : input.tool === "Write"
          ? ["file_path", "content"]
          : input.tool === "Edit"
            ? ["file_path", "old_string", "new_string", "replace_all"]
            : input.tool === "Bash"
              ? ["command", "timeout", "description", "run_in_background"]
              : undefined;
    if (allowed === undefined || Object.keys(record).some((key) => !allowed.includes(key)))
      return undefined;
    if (input.tool === "Bash") {
      if (
        typeof record.command !== "string" ||
        record.command.trim().length === 0 ||
        record.command.includes("\0") ||
        input.workingDirectory === undefined ||
        !input.workingDirectory.startsWith("/") ||
        input.workingDirectory.includes("\0") ||
        (record.timeout !== undefined &&
          (!Number.isSafeInteger(record.timeout) || Number(record.timeout) <= 0)) ||
        (record.description !== undefined && typeof record.description !== "string") ||
        (record.run_in_background !== undefined && record.run_in_background !== false)
      )
        return undefined;
    } else if (
      typeof record.file_path !== "string" ||
      record.file_path.length === 0 ||
      record.file_path.includes("\0")
    )
      return undefined;
    if (input.tool === "Write" && typeof record.content !== "string") return undefined;
    if (
      input.tool === "Edit" &&
      (typeof record.old_string !== "string" ||
        typeof record.new_string !== "string" ||
        (record.replace_all !== undefined && typeof record.replace_all !== "boolean"))
    )
      return undefined;
    if (
      input.tool === "Read" &&
      ((record.offset !== undefined &&
        (!Number.isSafeInteger(record.offset) || Number(record.offset) < 0)) ||
        (record.limit !== undefined &&
          (!Number.isSafeInteger(record.limit) || Number(record.limit) < 0)) ||
        (record.pages !== undefined && typeof record.pages !== "string"))
    )
      return undefined;
    const action = {
      kind:
        input.tool === "Read"
          ? "file-read"
          : input.tool === "Write"
            ? "file-write"
            : input.tool === "Edit"
              ? "file-edit"
              : "shell",
      tool: input.tool,
      input: JSON.stringify(args),
      ...(input.workingDirectory === undefined ? {} : { workingDirectory: input.workingDirectory }),
    };
    const text = JSON.stringify(action);
    if (
      redactSecretShaped(redactHostSecrets(text)) !== text ||
      (input.tool === "Bash" && /\[(?:redacted|truncated)\]/i.test(text))
    )
      return undefined;
    return decodeOwnerApprovalAction(action);
  } catch {
    return undefined;
  }
}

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
  readonly ownerShell?: boolean;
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
  const ownerAction =
    input.tool === "Bash" && input.ownerShell !== true ? undefined : completeOwnerAction(input);
  return {
    tool,
    ...(ownerAction === undefined ? {} : { ownerAction }),
    ...(text === undefined || text === "{}"
      ? {}
      : { input: text.slice(0, MAX_PROVIDER_APPROVAL_CALL_INPUT_LENGTH) }),
    ...(redactedWorkingDirectory === undefined
      ? {}
      : { workingDirectory: redactedWorkingDirectory }),
  };
}
