import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import type { ProviderApprovalCall } from "@octant/contracts";
import { printableText } from "@octant/domain";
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
 * What an approval asks, naming the whole call it gates once: the command as
 * it would run, line breaks included, or the files it would touch. An adapter's
 * own sentence is short or names nothing, since a normalized event carries no
 * raw input; a person who says yes has to see what they say yes to. Built from
 * the pending call an adapter already redacted, never from its output. No mark
 * in either takes effect, since an agent may write its own title for a call.
 *
 * `files: "names"` leaves out the folders, for a surface no path may reach.
 */
export function approvalRequestText(input: {
  readonly text: string;
  readonly call: ProviderApprovalCall | undefined;
  readonly root: string | undefined;
  readonly files: "paths" | "names";
}): string {
  const { call } = input;
  const text = printableText(input.text);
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
  // The adapter's own short form of the same call, after what else it says:
  // `Bash outside the sandbox · npm te…`. The whole call takes its place.
  const shortForm = new RegExp(`^(?:.*?\\.\\s)??${escapedForRegExp(call.tool)}[^·]* · `, "s");
  const before = shortForm.exec(text)?.[0];
  if (before !== undefined) return `${before}${named}`;
  // An agent's own title that is the call, cut where it grew too long.
  const prefix = text.startsWith(`${call.tool}: `) ? `${call.tool}: ` : "";
  const title = text.slice(prefix.length);
  if (title.endsWith("…") && startsAs(named, title.slice(0, -1))) return `${prefix}${named}`;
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
    const text = printableText(redactCommandSecrets(unwrapShellInvocation(command))).trim();
    if (text !== "") return { kind: "command", text };
  }
  for (const field of PATH_FIELDS) {
    const value = input[field];
    if (typeof value === "string" && value.trim() !== "")
      return { kind: "files", paths: [printableText(value.trim())] };
  }
  const paths = [input.paths, input.locations, input.patterns]
    .find((value): value is ReadonlyArray<unknown> => Array.isArray(value) && value.length > 0)
    ?.flatMap((entry) => {
      const path =
        typeof entry === "object" && entry !== null ? (entry as { path?: unknown }).path : entry;
      return typeof path === "string" && path.trim() !== "" ? [printableText(path.trim())] : [];
    });
  if (paths !== undefined && paths.length > 0) return { kind: "files", paths: [...new Set(paths)] };
  const address = input.url ?? input.uri;
  return typeof address === "string" && address.trim() !== ""
    ? { kind: "address", text: printableText(address.trim()) }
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

/** Whether a call starts as its cut title reads, on one line or several. */
function startsAs(call: string, start: string): boolean {
  const words = folded(start);
  return words !== "" && folded(call).startsWith(words);
}

function escapedForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function folded(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
