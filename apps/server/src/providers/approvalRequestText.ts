import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import type { ProviderApprovalCall } from "@octant/contracts";
import { printableText } from "@octant/domain";
import { redactCommandSecrets, unwrapShellInvocation } from "@octant/domain/live-turn-policy";
import { redactCallText } from "./providerApprovalCall";

/** What a pending call is about, as its approval names it. */
type ApprovalTarget =
  | { readonly kind: "command"; readonly text: string }
  /** `more` counts the files the call touches and could not hold. */
  | { readonly kind: "files"; readonly paths: ReadonlyArray<string>; readonly more: number }
  | { readonly kind: "address"; readonly text: string };

const COMMAND_FIELDS = ["command", "cmd"] as const;
const PATH_FIELDS = ["file_path", "filePath", "filepath", "notebook_path", "path"] as const;

/** An adapter's sentence that names no call: it has nothing a person can judge. */
const NAMES_NO_CALL =
  /(?:Approval is required for this action|\S+ requests permission to use [^\s.]+)\.$/;

/** A word for the act, which an agent's own title may put before the call it is for. */
const ACT =
  /^(?:run|execute|read|view|open|create|write|edit|update|modify|delete|remove|move|fetch)(?: files?)?:? /i;

/** Room for a list of files on a card, which holds about 2,000 characters in all. */
const MAX_LISTED_FILES_BYTES = 1_600;

/** How a folder outside the Project starts on this computer; `~` says the same and names nobody. */
const HOME_PREFIX = /^\/(?:Users|home)\/[^/]+(?=\/|$)/;

/**
 * What an approval asks, naming the whole call it gates once: the command as
 * it would run, line breaks included, or the files it would touch. An adapter's
 * own sentence is short or names nothing, since a normalized event carries no
 * raw input; a person who says yes has to see what they say yes to. Built from
 * the pending call an adapter already redacted, never from its output. An agent
 * may write its own title for a call, so the text is redacted as the call is,
 * no mark in it takes effect, and it never stands in for the call.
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
  const text = printableText(redactCommandSecrets(redactCallText(input.text)));
  const target = call === undefined ? undefined : approvalTarget(call);
  if (call === undefined || target === undefined) return text;
  const named = target.kind === "files" ? listedFiles(target, input) : target.text;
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
  const shortForm = new RegExp(
    `^(?:.*?\\.\\s)??${escapedForRegExp(call.tool)}(?: outside the sandbox)? · `,
    "s",
  );
  const before = shortForm.exec(text)?.[0];
  if (before !== undefined) return `${before}${named}`;
  // What is left is a sentence, or an agent's own title. One that is only the
  // call again gives way to it; beside any other the call stands as well.
  const prefix = `${call.tool}: `;
  const title = text.startsWith(prefix) ? text.slice(prefix.length) : text;
  const forms =
    target.kind === "files"
      ? [target.paths.map((path) => readablePath(path, input.root)), target.paths].map((paths) =>
          paths.join(", "),
        )
      : [target.text];
  if (saysOnlyTheCall(title, forms)) return `${toolLabel(call.tool)} · ${named}`;
  return target.kind === "files" && namesFile(text, named) ? text : `${text} · ${named}`;
}

/** Whether a sentence already names the one file, as a word of its own that can only be a file. */
function namesFile(text: string, file: string): boolean {
  return (
    /[./]/.test(file) &&
    text.split(/[\s"'`(),:;]+/).some((word) => word === file || word === `${file}.`)
  );
}

/** Whether a title is one of a call's forms, whole or cut short, after at most a word for the act. */
function saysOnlyTheCall(title: string, forms: ReadonlyArray<string>): boolean {
  return [title, title.replace(ACT, "")].some((said) => {
    const words = folded(said).replace(/^`([^`]*)`$/, "$1");
    return forms.some((form) =>
      words.length > 1 && words.endsWith("…")
        ? folded(form).startsWith(words.slice(0, -1).trimEnd())
        : words === folded(form),
    );
  });
}

/**
 * The files a call would touch, those outside the Project first since a yes
 * reaches furthest there: as many as the card has room for, then how many more.
 */
function listedFiles(
  target: Extract<ApprovalTarget, { readonly kind: "files" }>,
  input: { readonly root: string | undefined; readonly files: "paths" | "names" },
): string {
  const { root } = input;
  const inside = target.paths.filter((path) => projectPath(path, root) !== undefined);
  const outside = target.paths.filter((path) => projectPath(path, root) === undefined);
  const names = [
    ...new Set(
      [...outside, ...inside].map((path) =>
        input.files === "names" ? basename(path) : readablePath(path, root),
      ),
    ),
  ];
  let room = MAX_LISTED_FILES_BYTES;
  const over = names.findIndex((name) => (room -= Buffer.byteLength(`${name}, `)) < 0);
  const listed = names.slice(0, over === -1 ? names.length : Math.max(over, 1));
  const more = names.length - listed.length + target.more;
  return `${listed.join(", ")}${more === 0 ? "" : ` and ${String(more)} more`}`;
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
      return { kind: "files", paths: [printableText(value.trim())], more: 0 };
  }
  const paths = [input.paths, input.locations, input.patterns]
    .find((value): value is ReadonlyArray<unknown> => Array.isArray(value) && value.length > 0)
    ?.flatMap((entry) => {
      const path =
        typeof entry === "object" && entry !== null ? (entry as { path?: unknown }).path : entry;
      return typeof path === "string" && path.trim() !== "" ? [printableText(path.trim())] : [];
    });
  if (paths !== undefined && paths.length > 0) {
    const { morePaths } = input;
    return {
      kind: "files",
      paths: [...new Set(paths)],
      more: typeof morePaths === "number" ? morePaths : 0,
    };
  }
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
  return projectPath(path, root) ?? path.replace(HOME_PREFIX, "~");
}

/** A path from the Project's root; none for one that is not in the Project. */
function projectPath(path: string, root: string | undefined): string | undefined {
  if (root === undefined) return undefined;
  const inside = relative(resolve(root), resolve(root, path));
  if (inside === "") return ".";
  return inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)
    ? undefined
    : inside.split(sep).join("/");
}

/** `file change` heads its card as "File change"; a tool's own name keeps its own letters. */
function toolLabel(tool: string): string {
  return `${tool.charAt(0).toUpperCase()}${tool.slice(1)}`;
}

function escapedForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function folded(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
