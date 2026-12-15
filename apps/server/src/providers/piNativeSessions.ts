/**
 * Starting an Octant thread from a Pi or Oh My Pi session.
 *
 * Pi keeps each session as a JSONL file whose first line is its header
 * (`{"type":"session","id":...,"cwd":...}`), under
 * `<sessions>/--<folder>--/<timestamp>_<id>.jsonl`, where `<sessions>` is
 * `PI_CODING_AGENT_SESSION_DIR`, else `<agent dir>/sessions`, and the folder
 * is the working directory with its leading separator removed and `/`, `\`
 * and `:` replaced by `-` (Pi's session file format reference). Octant's own
 * Pi sessions live in its managed home instead, one flat folder that Pi's
 * `--session-dir` points at.
 *
 * Oh My Pi writes an optional fixed-width title line before the header and
 * uses shorter folder names inside the home and temporary directories.
 *
 * Adopting copies the person's session into Octant's folder under the Octant
 * session's id, with `parentSession` naming the file it came from, as Pi's own
 * fork records its source. The person's file is never written, so their own
 * Pi keeps working on it, and the thread resumes the copy through the ordinary
 * resume checks. The copy's `parentSession` is also the record that an Octant
 * thread holds that session: it is left out of the list and a second adoption
 * is refused.
 */
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  type ProviderFailure,
  type ProviderInstanceId,
  type ProviderResumeCursor,
} from "@octant/contracts";
import type {
  ProviderDriver,
  ProviderNativeSession,
  ProviderNativeSessionMessage,
} from "@octant/provider-sdk/driver";
import { Effect } from "effect";
import { nativeSessionsPage } from "./nativeSessionPaging";

/** A session file larger than this is offered without its name rather than read whole. */
const MAX_NAMED_SESSION_BYTES = 8 * 1024 * 1024;
/** A session file larger than this is not copied: Octant refuses rather than truncates it. */
const MAX_ADOPTED_SESSION_BYTES = 64 * 1024 * 1024;
const HEADER_BYTES = 64 * 1024;
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

interface PiSessionHeader {
  readonly type: "session";
  readonly id: string;
  readonly cwd: string;
  readonly parentSession?: string;
  readonly [key: string]: unknown;
}

/** The person's own Pi session folder, as Pi itself resolves it. */
export function piPersonSessionDirectory(environment: NodeJS.ProcessEnv = process.env): string {
  const explicit = environment.PI_CODING_AGENT_SESSION_DIR;
  if (explicit !== undefined && explicit.length > 0) return explicit;
  const agentDirectory = environment.PI_CODING_AGENT_DIR;
  return join(
    agentDirectory !== undefined && agentDirectory.length > 0
      ? agentDirectory
      : join(homedir(), ".pi", "agent"),
    "sessions",
  );
}

/** Oh My Pi's profile and XDG session roots. An explicit session directory is flat. */
export function ohMyPiPersonSessionDirectory(environment: NodeJS.ProcessEnv = process.env): string {
  if (environment.PI_CODING_AGENT_SESSION_DIR)
    return resolve(environment.PI_CODING_AGENT_SESSION_DIR);
  return join(ohMyPiAgentDirectory(environment), "sessions");
}

export function ohMyPiAgentDirectory(environment: NodeJS.ProcessEnv = process.env): string {
  const requested = (environment.OMP_PROFILE ?? environment.PI_PROFILE)?.trim();
  const profile =
    requested &&
    requested !== "default" &&
    /^[a-z0-9][a-z0-9._-]{0,63}$/u.test(requested) &&
    !requested.endsWith(".")
      ? ["profiles", requested]
      : [];
  const base = join(
    environment.HOME || homedir(),
    environment.PI_CONFIG_DIR || ".omp",
    ...profile,
    "agent",
  );
  const agent =
    profile.length === 0 && environment.PI_CODING_AGENT_DIR
      ? resolve(environment.PI_CODING_AGENT_DIR)
      : base;
  if (process.platform !== "win32" && agent === base && environment.XDG_DATA_HOME) {
    const data = join(environment.XDG_DATA_HOME, "omp", ...profile);
    if (existsSync(data)) return data;
  }
  return agent;
}

/** macOS may report the same project under /tmp and /private/tmp. */
export function samePiProject(recorded: string, project: string): boolean {
  return (
    recorded === project ||
    (isAbsolute(recorded) && canonicalDirectory(recorded) === canonicalDirectory(project))
  );
}

function canonicalDirectory(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

function ohMyPiSessionFolderName(projectRoot: string): string {
  const root = canonicalDirectory(projectRoot);
  for (const [directory, prefix] of [
    [tmpdir(), "-tmp"],
    [homedir(), "-"],
  ] as const) {
    const name = relative(canonicalDirectory(directory), root);
    if (isAbsolute(name) || name === ".." || name.startsWith(".." + sep)) continue;
    if (!name) return prefix;
    return (prefix === "-" ? "-" : "-tmp-") + name.replace(/[/\\:]/gu, "-");
  }
  return piSessionFolderName(root);
}

/** The folder Pi files a working directory's sessions under. */
export function piSessionFolderName(projectRoot: string): string {
  return `--${projectRoot.replace(/^[/\\]/u, "").replace(/[/\\:]/gu, "-")}--`;
}

function failure(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}

function headerOf(line: string | undefined): PiSessionHeader | undefined {
  if (line === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const header = value as Readonly<Record<string, unknown>>;
  if (header.type !== "session" || typeof header.id !== "string" || typeof header.cwd !== "string")
    return undefined;
  if (header.parentSession !== undefined && typeof header.parentSession !== "string")
    return undefined;
  return header as PiSessionHeader;
}

/** Keep the exact title line, including padding, whenever a session is copied. */
function sessionPrefix(contents: string) {
  const [first, second] = contents.split("\n", 2);
  if (first === undefined) return undefined;
  const header = headerOf(first);
  if (header !== undefined) return { header, titleLine: undefined, title: undefined };
  if (second === undefined) return undefined;
  try {
    const slot = record(JSON.parse(first));
    if (slot?.type !== "title" || slot.v !== 1 || typeof slot.title !== "string") return undefined;
    const next = headerOf(second);
    return next === undefined ? undefined : { header: next, titleLine: first, title: slot.title };
  } catch {
    return undefined;
  }
}

export function readPiSessionHeader(contents: string): PiSessionHeader | undefined {
  return sessionPrefix(contents)?.header;
}

function copySession(
  source: { readonly path: string; readonly header: PiSessionHeader },
  sessionId: string,
) {
  const contents = readFileSync(source.path, "utf8");
  const prefix = sessionPrefix(contents);
  if (!prefix || prefix.header.id !== source.header.id || prefix.header.cwd !== source.header.cwd)
    throw new Error("Session changed while copying.");
  // Extra roots in a saved runtime workspace cannot grant access to new folders in Octant.
  const { additionalDirectories: _workspace, ...original } = prefix.header;
  const header = JSON.stringify({ ...original, id: sessionId, parentSession: source.path });
  const lines = prefix.titleLine === undefined ? [header] : [prefix.titleLine, header];
  return { lines, entries: contents.split("\n").slice(lines.length) };
}

/** A regular file's header and size, never following a link. */
function readHeader(path: string):
  | {
      readonly header: PiSessionHeader;
      readonly title: string | undefined;
      readonly size: number;
      readonly mtimeMs: number;
    }
  | undefined {
  let descriptor: number;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return undefined;
  }
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile()) return undefined;
    const buffer = Buffer.alloc(Math.min(HEADER_BYTES, stat.size));
    const length = readSync(descriptor, buffer, 0, buffer.length, 0);
    const prefix = sessionPrefix(buffer.subarray(0, length).toString("utf8"));
    if (!prefix) return undefined;
    const title = prefix.title ?? prefix.header.title;
    return {
      header: prefix.header,
      title:
        typeof title === "string" && title.trim()
          ? Array.from(title.trim()).slice(0, 256).join("")
          : undefined,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    };
  } finally {
    closeSync(descriptor);
  }
}

/** The last name the person gave the session (`session_info` entries), when the file is small enough to read. */
function sessionName(path: string, size: number): string | undefined {
  if (size > MAX_NAMED_SESSION_BYTES) return undefined;
  let name: string | undefined;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.includes('"session_info"')) continue;
    try {
      const entry: unknown = JSON.parse(line);
      if (
        typeof entry === "object" &&
        entry !== null &&
        "type" in entry &&
        entry.type === "session_info" &&
        "name" in entry &&
        typeof entry.name === "string" &&
        entry.name.trim().length > 0
      )
        name = Array.from(entry.name.trim()).slice(0, 256).join("");
    } catch {
      // A torn last line is Pi's to repair; it names nothing.
    }
  }
  return name;
}

function sessionFiles(directory: string): ReadonlyArray<string> {
  try {
    return readdirSync(directory)
      .filter((name) => name.endsWith(".jsonl"))
      .map((name) => join(directory, name));
  } catch {
    return [];
  }
}

/** The person's session files an Octant thread already adopted, by the path each was copied from. */
function adoptedSources(octantDirectory: string): ReadonlyMap<string, string> {
  const held = new Map<string, string>();
  for (const path of sessionFiles(octantDirectory)) {
    const header = readHeader(path)?.header;
    if (header?.parentSession !== undefined) held.set(header.parentSession, header.id);
  }
  return held;
}

function personSessionFile(
  folder: string,
  projectRoot: string,
  nativeSessionId: string,
):
  | {
      readonly path: string;
      readonly name: string;
      readonly header: PiSessionHeader;
      readonly size: number;
    }
  | undefined {
  const matches = sessionFiles(folder).filter((path) => path.endsWith(`_${nativeSessionId}.jsonl`));
  if (matches.length !== 1) return undefined;
  const path = matches[0];
  if (path === undefined) return undefined;
  const read = readHeader(path);
  if (
    read === undefined ||
    read.header.id !== nativeSessionId ||
    !samePiProject(read.header.cwd, projectRoot)
  )
    return undefined;
  return { path, name: path.slice(folder.length + 1), header: read.header, size: read.size };
}

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

/**
 * One Pi `message` entry as an imported message: a user message's text, or an
 * assistant message's text with its `toolCall` parts named. Tool results,
 * thinking, images and every other entry type are left out.
 */
function piMessage(
  entry: Readonly<Record<string, unknown>>,
): ProviderNativeSessionMessage | undefined {
  if (entry.type !== "message") return undefined;
  const message = record(entry.message);
  const role = message?.role;
  if (role !== "user" && role !== "assistant") return undefined;
  const content = message?.content;
  const texts: string[] = [];
  const tools: string[] = [];
  if (typeof content === "string") texts.push(content);
  else if (Array.isArray(content))
    for (const candidate of content) {
      const part = record(candidate);
      if (part?.type === "text" && typeof part.text === "string") texts.push(part.text);
      else if (role === "assistant" && part?.type === "toolCall" && typeof part.name === "string")
        tools.push(part.name);
    }
  return {
    role: role === "user" ? "person" : "agent",
    text: texts.join("\n"),
    ...(tools.length === 0 ? {} : { tools }),
  };
}

/**
 * The messages on a Pi session's current branch, oldest first. Pi files each
 * entry with its `id` and `parentId`, and the branch the session resumes is
 * the chain from its last entry back to the root (Pi's session file format
 * reference); a file whose entries carry no parent ids is read in order.
 */
export function piSessionMessages(contents: string): ReadonlyArray<ProviderNativeSessionMessage> {
  const entries: Array<Readonly<Record<string, unknown>>> = [];
  for (const line of contents.split("\n").slice(1)) {
    if (line.trim().length === 0) continue;
    try {
      const entry = record(JSON.parse(line));
      if (entry !== undefined && entry.type !== "session") entries.push(entry);
    } catch {
      // A torn last line is Pi's to repair; it holds no message.
    }
  }
  let branch: ReadonlyArray<Readonly<Record<string, unknown>>> = entries;
  const last = entries.at(-1);
  if (last?.activeLeafId === null) return [];
  if (
    last !== undefined &&
    (typeof last.activeLeafId === "string" ||
      entries.some((entry) => typeof entry.parentId === "string"))
  ) {
    const byId = new Map<string, Readonly<Record<string, unknown>>>();
    for (const entry of entries) if (typeof entry.id === "string") byId.set(entry.id, entry);
    const chain: Array<Readonly<Record<string, unknown>>> = [];
    const seen = new Set<string>();
    let current: Readonly<Record<string, unknown>> | undefined =
      typeof last.activeLeafId === "string" ? byId.get(last.activeLeafId) : last;
    while (current !== undefined) {
      chain.unshift(current);
      const parent: unknown = current.parentId;
      if (typeof parent !== "string" || seen.has(parent)) break;
      seen.add(parent);
      current = byId.get(parent);
    }
    branch = chain;
  }
  return branch.flatMap((entry) => {
    const message = piMessage(entry);
    return message === undefined ? [] : [message];
  });
}

/**
 * Adoptions of one Pi session waiting their turn. The check that no Octant
 * thread holds the session and the copy that then claims it are one step, so
 * two threads adopting the same session at once cannot both pass the check.
 */
const adoptionsInFlight = new Map<string, Promise<unknown>>();

async function oneAtATime<A>(key: string, run: () => Promise<A>): Promise<A> {
  const before = adoptionsInFlight.get(key) ?? Promise.resolve();
  const mine = before.catch(() => undefined).then(run);
  adoptionsInFlight.set(key, mine);
  try {
    return await mine;
  } finally {
    if (adoptionsInFlight.get(key) === mine) adoptionsInFlight.delete(key);
  }
}

export function makePiNativeSessions(options: {
  readonly driverKind?: "pi" | "oh-my-pi";
  readonly instanceId: ProviderInstanceId;
  /** Octant's own Pi session folder (`<managed home>/sessions`). */
  readonly octantSessionDirectory: string;
  /** The person's own Pi session folder; defaults to Pi's own resolution. */
  readonly personSessionDirectory?: string;
}): NonNullable<ProviderDriver["nativeSessions"]> {
  const driverKind = options.driverKind ?? "pi";
  const isOhMyPi = driverKind === "oh-my-pi";
  const name = isOhMyPi ? "Oh My Pi" : "Pi";
  const personDirectory =
    options.personSessionDirectory ??
    (isOhMyPi ? ohMyPiPersonSessionDirectory() : piPersonSessionDirectory());
  const flat =
    isOhMyPi && !options.personSessionDirectory && process.env.PI_CODING_AGENT_SESSION_DIR;
  const folderFor = (projectRoot: string) =>
    flat
      ? personDirectory
      : join(
          personDirectory,
          isOhMyPi ? ohMyPiSessionFolderName(projectRoot) : piSessionFolderName(projectRoot),
        );
  // Only these sentences reach the person; anything else thrown on the way is
  // reduced to one generic sentence.
  const refusals = new WeakSet<ProviderFailure>();
  const refuse = (category: ProviderFailure["category"], message: string) => {
    const refusal = failure(category, message);
    refusals.add(refusal);
    return refusal;
  };
  const wrongInstance = (instanceId: ProviderInstanceId) =>
    String(instanceId) !== String(options.instanceId);
  return {
    list: ({ instanceId, projectRoot, before }) =>
      wrongInstance(instanceId)
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : Effect.try({
            try: () => {
              const held = adoptedSources(options.octantSessionDirectory);
              const folder = folderFor(projectRoot);
              const sessions: ProviderNativeSession[] = [];
              for (const path of sessionFiles(folder)) {
                if (held.has(path)) continue;
                const read = readHeader(path);
                if (
                  read === undefined ||
                  !samePiProject(read.header.cwd, projectRoot) ||
                  !SESSION_ID.test(read.header.id) ||
                  !path.endsWith(`_${read.header.id}.jsonl`)
                )
                  continue;
                const title = isOhMyPi ? read.title : sessionName(path, read.size);
                sessions.push({
                  nativeSessionId: read.header.id,
                  lastModified: Math.trunc(read.mtimeMs),
                  ...(title === undefined ? {} : { title }),
                });
              }
              return nativeSessionsPage(sessions, before);
            },
            catch: () => failure("unavailable", `${name}'s sessions could not be read.`),
          }),
    adopt: (input) =>
      Effect.tryPromise({
        try: () =>
          oneAtATime(`${String(options.instanceId)}\u0000${input.nativeSessionId}`, async () => {
            if (wrongInstance(input.instanceId))
              throw refuse("invalid-configuration", "Provider instance does not match driver.");
            if (
              !SESSION_ID.test(input.nativeSessionId) ||
              !SESSION_ID.test(String(input.sessionId))
            )
              throw refuse("stale-resume", `That ${name} session is not one of this folder's.`);
            const source = personSessionFile(
              folderFor(input.projectRoot),
              input.projectRoot,
              input.nativeSessionId,
            );
            if (source === undefined)
              throw refuse("stale-resume", `That ${name} session is not one of this folder's.`);
            if (adoptedSources(options.octantSessionDirectory).has(source.path))
              throw refuse(
                "unavailable",
                `That ${name} session already belongs to an Octant thread.`,
              );
            if (source.size > MAX_ADOPTED_SESSION_BYTES)
              throw refuse("unsupported", `That ${name} session is too large to take up.`);
            const { lines, entries } = copySession(source, String(input.sessionId));
            const prefix = source.name.slice(0, -`_${input.nativeSessionId}.jsonl`.length);
            const target = join(
              options.octantSessionDirectory,
              `${prefix}_${String(input.sessionId)}.jsonl`,
            );
            // An Octant session that already has a history keeps it.
            if (
              sessionFiles(options.octantSessionDirectory).some((path) =>
                path.endsWith(`_${String(input.sessionId)}.jsonl`),
              )
            )
              throw refuse("unavailable", `This thread already has a session with ${name}.`);
            const descriptor = openSync(
              target,
              constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
              0o600,
            );
            // `writeFileSync` on a descriptor writes until the whole copy is
            // down, where one `writeSync` may stop short. A copy that fails
            // part way is removed: its header would otherwise mark the
            // session as held and refuse every retry.
            let written = false;
            try {
              writeFileSync(descriptor, [...lines, ...entries].join("\n"));
              written = true;
            } finally {
              closeSync(descriptor);
              if (!written) rmSync(target, { force: true });
            }
            return {
              driverKind,
              value: String(input.sessionId),
              binding: {
                instanceId: options.instanceId,
                sessionId: input.sessionId,
                projectRoot: input.projectRoot,
                mode: input.mode,
                modelId: input.modelId,
              },
            } satisfies ProviderResumeCursor;
          }),
        catch: (error) =>
          typeof error === "object" && error !== null && refusals.has(error as ProviderFailure)
            ? (error as ProviderFailure)
            : failure("unavailable", `The ${name} session could not be taken up.`),
      }),
    // The person's own file, which adopting copied and never writes: read
    // only, under the same size bound as the copy.
    history: (input) =>
      wrongInstance(input.instanceId)
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : Effect.try({
            try: () => {
              if (!SESSION_ID.test(input.nativeSessionId))
                return { status: "read" as const, messages: [] };
              const source = personSessionFile(
                folderFor(input.projectRoot),
                input.projectRoot,
                input.nativeSessionId,
              );
              if (source === undefined || source.size > MAX_ADOPTED_SESSION_BYTES)
                throw new Error("unreadable");
              return {
                status: "read" as const,
                messages: piSessionMessages(readFileSync(source.path, "utf8")),
              };
            },
            catch: () =>
              failure("unavailable", `The ${name} session's messages could not be read.`),
          }),
    // Taken in turn with adoptions of the same session, so a release never
    // removes a copy a later adoption wrote.
    release: (input) =>
      wrongInstance(input.instanceId)
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : Effect.tryPromise({
            try: () =>
              oneAtATime(
                `${String(options.instanceId)}\u0000${input.nativeSessionId}`,
                async () => {
                  for (const path of sessionFiles(options.octantSessionDirectory)) {
                    if (!path.endsWith(`_${String(input.sessionId)}.jsonl`)) continue;
                    const header = readHeader(path)?.header;
                    if (
                      header === undefined ||
                      header.id !== String(input.sessionId) ||
                      header.parentSession === undefined ||
                      !header.parentSession.endsWith(`_${input.nativeSessionId}.jsonl`) ||
                      !lstatSync(path).isFile()
                    )
                      continue;
                    rmSync(path);
                  }
                },
              ),
            catch: () => failure("unavailable", `The ${name} session could not be released.`),
          }),
  };
}

/** Octant's own session file for one Octant session id, when exactly one header names it. */
function octantSessionFile(
  octantDirectory: string,
  sessionId: string,
):
  | {
      readonly path: string;
      readonly name: string;
      readonly header: PiSessionHeader;
      readonly size: number;
    }
  | undefined {
  if (!SESSION_ID.test(sessionId)) return undefined;
  const matches = sessionFiles(octantDirectory).filter((path) =>
    path.endsWith(`_${sessionId}.jsonl`),
  );
  if (matches.length !== 1) return undefined;
  const path = matches[0];
  if (path === undefined) return undefined;
  const read = readHeader(path);
  if (read === undefined || read.header.id !== sessionId) return undefined;
  return {
    path,
    name: path.slice(octantDirectory.length + 1),
    header: read.header,
    size: read.size,
  };
}

function entryId(line: string): string | undefined {
  try {
    const entry: unknown = JSON.parse(line);
    if (typeof entry !== "object" || entry === null || !("id" in entry)) return undefined;
    if ("type" in entry && entry.type === "session") return undefined;
    return typeof entry.id === "string" && SESSION_ID.test(entry.id) ? entry.id : undefined;
  } catch {
    return undefined;
  }
}

/** How much of a session's tail is read for the compaction Pi wrote last. */
const COMPACTION_TAIL_BYTES = 8 * 1024 * 1024;

/**
 * The first entry kept by the compaction Pi wrote last to an Octant session.
 * Undefined unless the session's last entry is a compaction.
 */
export function piSessionLastCompaction(
  octantSessionDirectory: string,
  sessionId: string,
): { readonly firstKeptEntryId: string } | undefined {
  try {
    const file = octantSessionFile(octantSessionDirectory, sessionId);
    if (file === undefined) return undefined;
    const descriptor = openSync(file.path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const size = fstatSync(descriptor).size;
      const length = Math.min(COMPACTION_TAIL_BYTES, size);
      const buffer = Buffer.alloc(length);
      readSync(descriptor, buffer, 0, length, size - length);
      const last = buffer
        .toString("utf8")
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .at(-1);
      if (last === undefined) return undefined;
      const entry: unknown = JSON.parse(last);
      if (typeof entry !== "object" || entry === null) return undefined;
      if (!("type" in entry) || entry.type !== "compaction") return undefined;
      const firstKeptEntryId = "firstKeptEntryId" in entry ? entry.firstKeptEntryId : undefined;
      if (typeof firstKeptEntryId !== "string" || !SESSION_ID.test(firstKeptEntryId))
        return undefined;
      return { firstKeptEntryId };
    } finally {
      closeSync(descriptor);
    }
  } catch {
    return undefined;
  }
}

/** Removes the file of an Octant session only the host used, such as a fork it summarized. */
export function removePiSessionFile(octantSessionDirectory: string, sessionId: string): void {
  if (!SESSION_ID.test(sessionId)) return;
  try {
    for (const path of sessionFiles(octantSessionDirectory)) {
      if (path.endsWith(`_${sessionId}.jsonl`)) rmSync(path, { force: true });
    }
  } catch {
    // A file left behind is a stray copy in Octant's own folder, never the thread's session.
  }
}

/**
 * The id of the last entry Pi wrote to an Octant session: where its newest
 * turn ends, the anchor a later fork or rewind cuts at. Pi appends each entry
 * as one JSON line with its own `id` (Pi's session file format reference), so
 * only the file's tail is read. Undefined when the file or a whole last entry
 * cannot be read.
 */
export function piSessionLastEntryId(
  octantSessionDirectory: string,
  sessionId: string,
): string | undefined {
  try {
    const file = octantSessionFile(octantSessionDirectory, sessionId);
    if (file === undefined) return undefined;
    const descriptor = openSync(file.path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const size = fstatSync(descriptor).size;
      const length = Math.min(HEADER_BYTES, size);
      const buffer = Buffer.alloc(length);
      readSync(descriptor, buffer, 0, length, size - length);
      // Skip the first line, which is a header, a title slot or a torn tail.
      const last = buffer
        .toString("utf8")
        .split("\n")
        .slice(1)
        .filter((line) => line.trim().length > 0)
        .at(-1);
      return last === undefined ? undefined : entryId(last);
    } finally {
      closeSync(descriptor);
    }
  } catch {
    return undefined;
  }
}

/**
 * Copies an Octant Pi session through one of its entries into a new session
 * under `sessionId`, as Pi's own fork does: a new file whose header names the
 * new id and records the file it came from in `parentSession`, holding the
 * source's entries up to and including the anchor, so Pi resumes the copy
 * with the anchor as its leaf. The source is never written. Undefined when
 * the copy cannot be exact (no such session or entry, another folder, a file
 * too large), so the host hands the conversation over as text instead.
 */
export function forkPiSession(input: {
  readonly octantSessionDirectory: string;
  readonly sourceSessionId: string;
  readonly sessionId: string;
  readonly anchor: string;
  readonly projectRoot: string;
}): "forked" | undefined {
  if (!SESSION_ID.test(input.sessionId) || !SESSION_ID.test(input.anchor)) return undefined;
  const source = octantSessionFile(input.octantSessionDirectory, input.sourceSessionId);
  if (
    source === undefined ||
    !samePiProject(source.header.cwd, input.projectRoot) ||
    source.size > MAX_ADOPTED_SESSION_BYTES ||
    // An Octant session that already has a history keeps it.
    sessionFiles(input.octantSessionDirectory).some((path) =>
      path.endsWith(`_${input.sessionId}.jsonl`),
    )
  )
    return undefined;
  const { lines, entries } = copySession(source, input.sessionId);
  const through = entries.findIndex((line) => entryId(line) === input.anchor);
  if (through < 0) return undefined;
  const prefix = source.name.slice(0, -`_${input.sourceSessionId}.jsonl`.length);
  const target = join(input.octantSessionDirectory, `${prefix}_${input.sessionId}.jsonl`);
  const descriptor = openSync(
    target,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    0o600,
  );
  let written = false;
  try {
    writeFileSync(descriptor, `${[...lines, ...entries.slice(0, through + 1)].join("\n")}\n`);
    written = true;
  } finally {
    closeSync(descriptor);
    if (!written) rmSync(target, { force: true });
  }
  return "forked";
}
