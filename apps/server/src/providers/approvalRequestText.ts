import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import type { ProviderApprovalCall } from "@octant/contracts";
import { redactCommandSecrets, unwrapShellInvocation } from "@octant/domain/live-turn-policy";

/** What a pending call is about, as its approval names it. */
type ApprovalTarget =
  | { readonly kind: "command"; readonly text: string }
  | { readonly kind: "files"; readonly paths: ReadonlyArray<string> }
  | { readonly kind: "address"; readonly text: string };

const COMMAND_FIELDS = ["command", "cmd"] as const;
const PATH_FIELDS = ["file_path", "filePath", "filepath", "notebook_path", "path"] as const;

/** An adapter's sentence that names no call: it has nothing a person can judge. */
const NAMES_NO_CALL =
  /(?:Approval is required for this action|\S+ requests permission to use [^\s.]+)\.$/;

/** How a folder outside the Project starts on this computer; `~` says the same and names nobody. */
const HOME_PREFIX = /^\/(?:Users|home)\/[^/]+(?=\/|$)/;

/**
 * What an approval asks, naming the whole call it gates: the command as it
 * would run, line breaks included, or the files it would touch. An adapter's
 * own sentence is short or names nothing, since a normalized event carries no
 * raw input; a person who says yes has to see what they say yes to. Built from
 * the pending call an adapter already redacted, never from its output.
 *
 * `files: "names"` leaves out the folders, for a surface no path may reach.
 */
export function approvalRequestText(input: {
  readonly text: string;
  readonly call: ProviderApprovalCall | undefined;
  readonly root: string | undefined;
  readonly files: "paths" | "names";
}): string {
  const { call, text } = input;
  const target = call === undefined ? undefined : approvalTarget(call);
  if (call === undefined || target === undefined) return text;
  const named =
    target.kind === "files"
      ? target.paths
          .map((path) =>
            input.files === "names" ? basename(path) : readablePath(path, input.root),
          )
          .join(", ")
      : target.text;
  if (named === "") return text;
  const unnamed = NAMES_NO_CALL.exec(text);
  if (unnamed !== null) {
    // The named call takes that sentence's place. What the adapter says before
    // it, such as where the call runs and how long a yes lasts, stays.
    const before = /^.*\.\s/s.exec(text.slice(0, unnamed.index))?.[0] ?? "";
    return `${before}${toolLabel(call.tool)} · ${named}`;
  }
  // The adapter's own short form of the same call: `Bash outside the sandbox · npm te…`.
  const separator = text.indexOf(" · ");
  if (separator > 0 && text.startsWith(call.tool)) return `${text.slice(0, separator)} · ${named}`;
  return folded(text).includes(folded(named)) ? text : `${text} · ${named}`;
}

function approvalTarget(call: ProviderApprovalCall): ApprovalTarget | undefined {
  const input = callInput(call.input);
  for (const field of COMMAND_FIELDS) {
    const value = input[field];
    const command = Array.isArray(value)
      ? value.filter((part) => typeof part === "string").join(" ")
      : value;
    if (typeof command !== "string") continue;
    const text = printable(redactCommandSecrets(unwrapShellInvocation(command))).trim();
    if (text !== "") return { kind: "command", text };
  }
  for (const field of PATH_FIELDS) {
    const value = input[field];
    if (typeof value === "string" && value.trim() !== "")
      return { kind: "files", paths: [printable(value.trim())] };
  }
  const paths = [input.paths, input.locations, input.patterns]
    .find((value): value is ReadonlyArray<unknown> => Array.isArray(value) && value.length > 0)
    ?.flatMap((entry) => {
      const path =
        typeof entry === "object" && entry !== null ? (entry as { path?: unknown }).path : entry;
      return typeof path === "string" && path.trim() !== "" ? [printable(path.trim())] : [];
    });
  if (paths !== undefined && paths.length > 0) return { kind: "files", paths: [...new Set(paths)] };
  const address = input.url ?? input.uri;
  return typeof address === "string" && address.trim() !== ""
    ? { kind: "address", text: printable(address.trim()) }
    : undefined;
}

/**
 * The judged input, which is JSON text cut at its bound. A cut one still holds
 * the start of its command, and the start of a long command is what a person
 * reads, so its first command or path is read up to the cut.
 */
function callInput(text: string | undefined): Readonly<Record<string, unknown>> {
  if (text === undefined) return {};
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null
      ? (value as Readonly<Record<string, unknown>>)
      : {};
  } catch {
    const [, field, start] =
      /"(command|cmd|file_path|filePath|filepath|path)":"((?:[^"\\]|\\.)*)/s.exec(text) ?? [];
    if (field === undefined || start === undefined) return {};
    try {
      const value: unknown = JSON.parse(`"${start.replace(/\\u[0-9a-f]{0,3}$/i, "")}"`);
      return { [field]: `${String(value)}…` };
    } catch {
      return {};
    }
  }
}

/** A path as its reader knows it: from the Project's root, or from the home folder. */
function readablePath(path: string, root: string | undefined): string {
  if (!isAbsolute(path)) return path;
  if (root !== undefined) {
    const inside = relative(resolve(root), resolve(path));
    if (inside === "") return ".";
    if (inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside))
      return inside.split(sep).join("/");
  }
  return path.replace(HOME_PREFIX, "~");
}

/** `file change` heads its card as "File change"; a tool's own name keeps its own letters. */
function toolLabel(tool: string): string {
  return `${tool.charAt(0).toUpperCase()}${tool.slice(1)}`;
}

/**
 * Text that draws as it reads. A control or direction mark could draw one
 * command and run another, so it is written out instead of taking effect.
 */
export function printable(text: string): string {
  return text.replaceAll("\r\n", "\n").replace(
    // oxlint-disable-next-line no-control-regex -- the marks this function exists to show
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
    (mark) => `\\u${(mark.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`,
  );
}

function folded(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
