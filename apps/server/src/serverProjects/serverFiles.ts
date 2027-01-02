import { createHash } from "node:crypto";
import { posix } from "node:path";
import { classifyPathContainment } from "@octant/domain";
import type { NativeHarnessReplacement } from "@octant/contracts";
import {
  editedText,
  editFiles,
  globToRegExp,
  firstSegment,
  MAX_GLOB_RESULTS,
  MAX_GREP_LINE_LENGTH,
  MAX_GREP_PATTERN_LENGTH,
  MAX_GREP_RESULT_BYTES,
  countsAsTextRead,
  readFileContent,
  SKIPPED_DIRECTORY_NAMES,
  type NativeHarnessEditFilesResult,
  type NativeHarnessEditResult,
  type NativeHarnessEditTarget,
  type NativeHarnessFileRefused,
  type NativeHarnessFileSystemPort,
  type NativeHarnessGlobResult,
  type NativeHarnessGrepMatch,
  type NativeHarnessGrepResult,
  type NativeHarnessReadResult,
  type NativeHarnessWriteResult,
} from "../harness/nativeHarnessFileSystem";
import { currentServerProtectedPattern, isProtectedPathOnServer } from "../process/secretGuard";
import type { ServerAddress, ServerCall, ServerConnection } from "./serverConnection";

/**
 * The native harness's file tools on a server Project's folder. Canonical:
 * docs/design/server-projects.md § Threads.
 *
 * Every path is resolved on the server to its real path and judged here
 * against the folder, as the local file tools judge one against a checkout.
 * A script on the server also refuses a path outside the folder before it
 * sends anything back, so a link out of the folder never carries a file's
 * bytes to this host. An edit needs a read through this instance first and
 * refuses a file whose content changed since, compared by digest because
 * file times read differently on every server.
 */

const CALL_TIMEOUT_MS = 30_000;
const MAX_LISTING_BYTES = 8 * 1024 * 1024;

const ATTACHMENTS_REFUSAL =
  "This path is in the files people attached to Octant threads on this server. A thread's file tools read only its own attached files, and write none.";

const PROTECTED_ON_SERVER_MESSAGE =
  "This path is protected by the secret guard's list, here matched on the server, so Octant's file tools do not open it. Use the server's own credential setup instead. The list is in Settings › Permissions › Protected files.";

/**
 * Refused by the secret guard's own list in force on this host (the person's
 * changes included), as its tools refuse a path locally: below Full access
 * the whole list, and for a Full access caller's file tool only the provider
 * sign-ins.
 */
export function serverCredentialPathRefusal(path: string, fullAccess = false): string | undefined {
  return isProtectedPathOnServer(path, fullAccess) ? PROTECTED_ON_SERVER_MESSAGE : undefined;
}

/** Puts the list in force at the caller's level in `$protected` for a script that reads it. */
export function withProtectedPaths(script: string, fullAccess = false): string {
  return `protected='${currentServerProtectedPattern(fullAccess).replaceAll("'", `'\\''`)}'\n${script}`;
}

/**
 * Resolves `$1` and refuses one outside the folder `$2`, or one the list
 * protects, before printing anything: a link with an innocent name never
 * carries a key's bytes to this host. A `grep` that cannot answer refuses.
 */
export const RESOLVE_INSIDE = `exec 2>/dev/null
r=$(realpath -- "$1") || { printf 'm'; exit 0; }
case "$r" in "$2"|"$2"/*) ;; *) printf 'x'; exit 0;; esac
printf '%s\\n' "$r" | grep -Eiq -e "$protected"
[ "$?" -eq 1 ] || { printf 'k'; exit 0; }
printf '%s\\0' "$r"`;

const READ_SCRIPT = `${RESOLVE_INSIDE}
if [ -d "$r" ]; then
  printf 'd'
  for e in "$r"/* "$r"/.[!.]* "$r"/..?*; do
    [ -e "$e" ] || [ -L "$e" ] || continue
    if [ -L "$e" ]; then t=o; elif [ -d "$e" ]; then t=d; elif [ -f "$e" ]; then t=f; else t=o; fi
    printf '%s%s\\0' "$t" "\${e##*/}"
  done
elif [ -f "$r" ]; then
  s=$(wc -c < "$r" | tr -d ' ')
  if [ "$s" -gt "$3" ]; then printf 'b'; exit 0; fi
  printf 'f'
  cat -- "$r"
else
  printf 'o'
fi`;

/** The real path a write lands on: the file's own, or its nearest existing folder's with the rest appended. */
const RESOLVE_FOR_WRITE_SCRIPT = `exec 2>/dev/null
p=$1
rest=
while [ ! -e "$p" ] && [ ! -L "$p" ]; do
  rest="/\${p##*/}$rest"
  p=$(dirname -- "$p")
done
r=$(realpath -- "$p") || { printf 'x'; exit 0; }
if [ -n "$rest" ]; then printf 'n%s%s' "$r" "$rest"
elif [ -f "$r" ]; then printf 'f%s' "$r"
else printf 'o%s' "$r"
fi`;

/**
 * Where a thread's attached files are copied on a server, under the login's
 * home and outside every Project folder: `<home>/.octant/thread-attachments/
 * <thread>/<attachment>/<name>`. The file tools read there and write nowhere
 * there, as a local runtime reads the thread's attachments folder on this host.
 */
export const SERVER_THREAD_ATTACHMENTS = ".octant/thread-attachments";

/**
 * A read in a thread's attachments folder: the folder (`$2`) must be that
 * thread's under the login's home, real or as named, before the ordinary read
 * resolves the path inside it.
 */
const ATTACHMENT_READ_SCRIPT = `h=$(realpath -- "$HOME" 2>/dev/null) || h=$HOME
case "$2" in "$h"/${SERVER_THREAD_ATTACHMENTS}/*|"$HOME"/${SERVER_THREAD_ATTACHMENTS}/*) ;; *) printf 'x'; exit 0;; esac
${READ_SCRIPT}`;

const PUT_SCRIPT = `exec 2>/dev/null
mkdir -p -- "$(dirname -- "$1")" || exit 3
cat > "$1" || exit 3`;

const LIST_SCRIPT = `${RESOLVE_INSIDE}
if [ "$3" = 1 ]; then
  find "$r" -type f -print0
else
  find "$r" \\( -name .git -o -name node_modules \\) -prune -o -type f -print0
fi`;

/**
 * The pattern is tried on nothing first, so status 2 means the pattern is
 * wrong; the search itself also exits 2 when one file cannot be read, which
 * leaves the other matches standing.
 */
const GREP_SCRIPT = `${RESOLVE_INSIDE}
printf '\\0'
grep -E -e "$3" /dev/null
[ "$?" -le 1 ] || exit 2
nl=$(printf '\\n_')
nl=\${nl%_}
find "$r" \\( -name .git -o -name node_modules \\) -prune -o -type f ! -path "*$nl*" \\
  -name "\${4:-*}" -print |
  grep -Eiv -e "$protected" | tr '\\n' '\\0' |
  xargs -0 grep -HnIE --null -e "$3" -- /dev/null
exit 0`;

export interface ServerFileSystemOptions {
  readonly connection: Pick<ServerConnection, "run">;
  /** The server the folder is on, read each call so a server removed from the registry refuses. */
  readonly server: () => ServerAddress | undefined;
  /** The folder's real path on the server. */
  readonly root: string;
  readonly maxFileBytes?: number;
  /** How long one call to the server may take, where something waits for it. */
  readonly callTimeoutMs?: number;
  readonly signal?: AbortSignal;
  /**
   * Whether the thread is at Full access now, read on every call: there the
   * file tools refuse only provider sign-ins, as Octant's file tools do on
   * this host. Without it every protected path is refused.
   */
  readonly fullAccess?: () => boolean;
  /**
   * The thread whose attachments folder on the server the file tools may read
   * (see {@link SERVER_THREAD_ATTACHMENTS}). Absent reads only the folder.
   */
  readonly attachmentsOf?: string;
}

type Resolved =
  | { readonly kind: "inside"; readonly path: string; readonly rest: Buffer }
  | NativeHarnessFileRefused;

export class ServerFileSystem implements NativeHarnessFileSystemPort {
  readonly #options: ServerFileSystemOptions;
  readonly #root: string;
  readonly #maxFileBytes: number;
  readonly #fullAccess: () => boolean;
  readonly #readMarks = new Map<string, string>();

  constructor(options: ServerFileSystemOptions) {
    if (!posix.isAbsolute(options.root)) throw new Error("A server folder must be absolute.");
    this.#options = options;
    this.#root = options.root.replace(/\/+$/, "");
    this.#maxFileBytes = options.maxFileBytes ?? 5 * 1024 * 1024;
    this.#fullAccess = options.fullAccess ?? (() => false);
  }

  get root(): string {
    return this.#root;
  }

  get extraRoots(): ReadonlyArray<string> {
    return [];
  }

  async read(input: {
    readonly path: string;
    readonly offset?: number | undefined;
    readonly limit?: number | undefined;
    /**
     * Whether this read lets a later edit of the file through. A read Octant
     * makes for itself, not one the model asked for, passes false.
     */
    readonly marksRead?: boolean;
  }): Promise<NativeHarnessReadResult> {
    const lexical = this.#lexical(input.path);
    const guarded = this.#guard(lexical);
    if (guarded !== undefined) return guarded;
    // A file the person attached was copied to the thread's own folder on the
    // server, which is read like the Project folder and written never.
    const attachments = this.#attachmentsFolderOf(lexical);
    const resolved = await this.#resolve(
      attachments === undefined ? READ_SCRIPT : ATTACHMENT_READ_SCRIPT,
      [lexical, attachments ?? this.#root, String(this.#maxFileBytes)],
      undefined,
      attachments,
    );
    if (resolved.kind === "refused") return resolved;
    const guardedReal = this.#guard(resolved.path);
    if (guardedReal !== undefined) return guardedReal;
    const kind = String.fromCharCode(resolved.rest[0] ?? 0);
    const payload = resolved.rest.subarray(1);
    const display = this.#display(resolved.path);
    if (kind === "d") {
      const entries = payload
        .toString("utf8")
        .split("\0")
        .filter(
          (entry) =>
            entry.length > 1 &&
            this.#guard(posix.join(resolved.path, entry.slice(1))) === undefined,
        )
        .map((entry) => ({
          name: entry.slice(1),
          kind:
            entry[0] === "d"
              ? ("directory" as const)
              : entry[0] === "f"
                ? ("file" as const)
                : ("other" as const),
        }))
        .sort((left, right) => left.name.localeCompare(right.name))
        .slice(0, MAX_GLOB_RESULTS);
      return { kind: "directory", path: display, entries };
    }
    if (kind === "b") return refusedWith("file-too-large");
    if (kind !== "f") return refusedWith("not-a-file");
    const result = readFileContent(display, payload, input);
    if (input.marksRead !== false && countsAsTextRead(result))
      this.#readMarks.set(resolved.path, digest(payload.toString("utf8")));
    return result;
  }

  async write(input: {
    readonly path: string;
    readonly content: string;
  }): Promise<NativeHarnessWriteResult> {
    const lexical = this.#lexical(input.path);
    const guarded = this.#guard(lexical, true);
    if (guarded !== undefined) return guarded;
    const target = await this.#call(RESOLVE_FOR_WRITE_SCRIPT, [lexical], undefined, 4_096);
    if (target.status !== "ran") return unreachable(target);
    const answer = target.output.toString("utf8");
    const kind = answer[0];
    const path = answer.slice(1);
    if (kind === "x" || !this.#inside(path)) return refusedWith("path-escapes-root");
    const guardedReal = this.#guard(path, true);
    if (guardedReal !== undefined) return guardedReal;
    if (kind === "o") return refusedWith("not-a-file");
    const put = await this.#call(PUT_SCRIPT, [path], Buffer.from(input.content, "utf8"), 1_024);
    if (put.status !== "ran") return unreachable(put);
    if (put.exitCode !== 0) return refusedWith("not-a-file");
    this.#readMarks.set(path, digest(input.content));
    return {
      kind: "written",
      path: this.#display(path),
      bytes: Buffer.byteLength(input.content, "utf8"),
      created: kind === "n",
    };
  }

  async edit(input: {
    readonly path: string;
    readonly oldText: string;
    readonly newText: string;
    readonly replaceAll?: boolean | undefined;
  }): Promise<NativeHarnessEditResult> {
    const target = await this.#loadForEdit(input.path);
    if (target.kind === "refused") return target;
    const edited = editedText(target.content, input);
    if (edited.kind === "refused") return edited;
    const put = await this.#put(target.key, edited.text);
    if (put !== undefined) return put;
    return {
      kind: "edited",
      path: target.path,
      replacements: edited.count,
      fuzzy: edited.fuzzy,
    };
  }

  editFiles(edits: ReadonlyArray<NativeHarnessReplacement>): Promise<NativeHarnessEditFilesResult> {
    return editFiles(edits, {
      load: (path) => this.#loadForEdit(path),
      put: (key, text) => this.#put(key, text),
    });
  }

  async #loadForEdit(path: string): Promise<NativeHarnessEditTarget | NativeHarnessFileRefused> {
    const lexical = this.#lexical(path);
    const guarded = this.#guard(lexical, true);
    if (guarded !== undefined) return guarded;
    const resolved = await this.#resolve(READ_SCRIPT, [
      lexical,
      this.#root,
      String(this.#maxFileBytes),
    ]);
    if (resolved.kind === "refused") return resolved;
    const guardedReal = this.#guard(resolved.path, true);
    if (guardedReal !== undefined) return guardedReal;
    const mark = this.#readMarks.get(resolved.path);
    if (mark === undefined) return refusedWith("not-read-first");
    const kind = String.fromCharCode(resolved.rest[0] ?? 0);
    if (kind === "b") return refusedWith("file-too-large");
    if (kind !== "f") return refusedWith("not-a-file");
    const content = resolved.rest.subarray(1).toString("utf8");
    if (digest(content) !== mark) return refusedWith("file-changed-since-read");
    return { kind: "loaded", key: resolved.path, path: this.#display(resolved.path), content };
  }

  async #put(key: string, text: string): Promise<NativeHarnessFileRefused | undefined> {
    const put = await this.#call(PUT_SCRIPT, [key], Buffer.from(text, "utf8"), 1_024);
    if (put.status !== "ran") return unreachable(put);
    if (put.exitCode !== 0) return refusedWith("not-a-file");
    this.#readMarks.set(key, digest(text));
    return undefined;
  }

  async glob(input: {
    readonly pattern: string;
    readonly path?: string | undefined;
  }): Promise<NativeHarnessGlobResult> {
    let matcher: RegExp;
    try {
      matcher = globToRegExp(input.pattern);
    } catch {
      return refusedWith("pattern-invalid");
    }
    const descend = SKIPPED_DIRECTORY_NAMES.has(firstSegment(input.pattern)) ? "1" : "0";
    const resolved = await this.#resolve(
      LIST_SCRIPT,
      [this.#lexical(input.path ?? "."), this.#root, descend],
      MAX_LISTING_BYTES,
    );
    if (resolved.kind === "refused") return resolved;
    const base = resolved.path;
    const paths: string[] = [];
    let truncated = resolved.truncated;
    for (const path of resolved.rest.toString("utf8").split("\0")) {
      if (path === "" || !this.#inside(path) || this.#guard(path) !== undefined) continue;
      if (!matcher.test(posix.relative(base, path))) continue;
      if (paths.length >= MAX_GLOB_RESULTS) {
        truncated = true;
        break;
      }
      paths.push(this.#display(path));
    }
    paths.sort();
    return { kind: "paths", paths, truncated };
  }

  async grep(input: {
    readonly pattern: string;
    readonly path?: string | undefined;
    readonly include?: string | undefined;
    readonly maxMatches?: number | undefined;
  }): Promise<NativeHarnessGrepResult> {
    if (input.pattern.length > MAX_GREP_PATTERN_LENGTH) return refusedWith("pattern-invalid");
    const lexical = this.#lexical(input.path ?? ".");
    const guarded = this.#guard(lexical);
    if (guarded !== undefined) return guarded;
    const resolved = await this.#resolve(
      GREP_SCRIPT,
      [lexical, this.#root, input.pattern, input.include ?? ""],
      MAX_LISTING_BYTES,
    );
    if (resolved.kind === "refused") return resolved;
    if (resolved.exitCode === 2) return refusedWith("pattern-invalid");
    const maxMatches = input.maxMatches ?? 200;
    const matches: NativeHarnessGrepMatch[] = [];
    const files = new Set<string>();
    let returnedBytes = 0;
    let truncated = resolved.truncated;
    // Each match is `path\0line:text\n`; the leading `\0` ends the resolved folder.
    const text = resolved.rest.subarray(1).toString("utf8");
    let at = 0;
    while (at < text.length) {
      const nul = text.indexOf("\0", at);
      if (nul === -1) break;
      const newline = text.indexOf("\n", nul);
      const end = newline === -1 ? text.length : newline;
      const path = text.slice(at, nul);
      const rest = text.slice(nul + 1, end);
      at = end + 1;
      const colon = rest.indexOf(":");
      const line = Number(rest.slice(0, colon));
      if (colon === -1 || !Number.isInteger(line) || !this.#inside(path)) continue;
      // A search across a folder passes over a credential file without
      // returning it, as a local search does.
      if (this.#guard(path) !== undefined) continue;
      files.add(path);
      const found = rest.slice(colon + 1);
      const shown =
        found.length > MAX_GREP_LINE_LENGTH ? `${found.slice(0, MAX_GREP_LINE_LENGTH)}…` : found;
      const bytes = Buffer.byteLength(shown, "utf8") + 32;
      if (matches.length >= maxMatches || returnedBytes + bytes > MAX_GREP_RESULT_BYTES) {
        truncated = true;
        break;
      }
      matches.push({ path: this.#display(path), line, text: shown });
      returnedBytes += bytes;
    }
    return {
      kind: "matches",
      matches,
      filesScanned: files.size,
      bounds: truncated
        ? { truncated, returnedBytes, omittedBytes: 1, nextOffset: matches.length }
        : { truncated, returnedBytes },
    };
  }

  async #resolve(
    script: string,
    args: ReadonlyArray<string>,
    maxOutputBytes = this.#maxFileBytes + 4_096,
    /** The folder the real path must be inside; the Project folder unless named. */
    within: string = this.#root,
  ): Promise<
    | (Extract<Resolved, { readonly kind: "inside" }> & {
        readonly truncated: boolean;
        readonly exitCode: number;
      })
    | NativeHarnessFileRefused
  > {
    const call = await this.#call(script, args, undefined, maxOutputBytes);
    if (call.status !== "ran") return unreachable(call);
    const first = call.output[0];
    if (first === undefined || first === 0x6d /* m */) return refusedWith("path-not-found");
    if (first === 0x78 /* x */) return refusedWith("path-escapes-root");
    if (first === 0x6b /* k */) {
      return { kind: "refused", reason: "protected-file", message: PROTECTED_ON_SERVER_MESSAGE };
    }
    const nul = call.output.indexOf(0);
    if (nul === -1) return refusedWith("path-not-found");
    const path = call.output.subarray(0, nul).toString("utf8");
    if (classifyPathContainment(within, path) !== "contained") {
      return refusedWith("path-escapes-root");
    }
    return {
      kind: "inside",
      path,
      rest: call.output.subarray(nul + 1),
      truncated: call.truncated,
      exitCode: call.exitCode,
    };
  }

  #call(
    script: string,
    args: ReadonlyArray<string>,
    stdin: Buffer | undefined,
    maxOutputBytes: number,
  ): Promise<ServerCall> {
    const server = this.#options.server();
    if (server === undefined) {
      return Promise.resolve({
        status: "unreachable",
        message: "The server is no longer registered.",
      });
    }
    return this.#options.connection.run(server, {
      script: withProtectedPaths(script, this.#fullAccess()),
      args,
      ...(stdin === undefined ? {} : { stdin }),
      timeoutMs: this.#options.callTimeoutMs ?? CALL_TIMEOUT_MS,
      maxOutputBytes,
      ...(this.#options.signal === undefined ? {} : { signal: this.#options.signal }),
    });
  }

  /**
   * Refuses a protected path, and any path in the attached files' folders but
   * this thread's own (and that one too for a write). A Project folder that
   * holds the login's home holds every thread's attachments folder, so the
   * Project's own reads, listings and searches would otherwise reach another
   * thread's files, and its writes this thread's.
   */
  #guard(path: string, writes = false): NativeHarnessFileRefused | undefined {
    const message = serverCredentialPathRefusal(path, this.#fullAccess());
    if (message !== undefined) return { kind: "refused", reason: "protected-file", message };
    const marker = `/${SERVER_THREAD_ATTACHMENTS}`;
    const at = path.indexOf(`${marker}/`);
    if (at === -1 && !path.endsWith(marker)) return undefined;
    const own = writes ? undefined : this.#attachmentsFolderOf(path);
    return own !== undefined && at !== -1
      ? undefined
      : { kind: "refused", reason: "protected-file", message: ATTACHMENTS_REFUSAL };
  }

  #lexical(candidate: string): string {
    return posix.isAbsolute(candidate)
      ? posix.normalize(candidate)
      : posix.resolve(this.#root, candidate);
  }

  #inside(path: string): boolean {
    return classifyPathContainment(this.#root, path) === "contained";
  }

  #display(path: string): string {
    // An attached file outside the folder is shown by the path it was named by.
    if (!this.#inside(path)) return path;
    const relative = posix.relative(this.#root, path);
    return relative === "" ? "." : relative;
  }

  /** The thread's attachments folder a path names, judged on the path as written. */
  #attachmentsFolderOf(lexical: string): string | undefined {
    if (this.#options.attachmentsOf === undefined) return undefined;
    const marker = `/${SERVER_THREAD_ATTACHMENTS}/${this.#options.attachmentsOf}`;
    const at = lexical.indexOf(marker);
    if (at <= 0) return undefined;
    const folder = lexical.slice(0, at + marker.length);
    return lexical === folder || lexical.startsWith(`${folder}/`) ? folder : undefined;
  }
}

function digest(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function refusedWith(reason: NativeHarnessFileRefused["reason"]): NativeHarnessFileRefused {
  return { kind: "refused", reason };
}

/** The call failed. Nothing ran on this host instead; only a call that never started left the files there alone. */
function unreachable(
  call: Exclude<ServerCall, { readonly status: "ran" }>,
): NativeHarnessFileRefused {
  return {
    kind: "refused",
    reason: "target-unavailable",
    message:
      call.status === "unreachable" && call.notStarted === true
        ? `The server could not be reached (${call.message}). Nothing was read or changed.`
        : call.status === "unreachable"
          ? `The connection to the server failed (${call.message}). The call may have reached the files there.`
          : "The call to the server did not finish. It may have reached the files there.",
  };
}
