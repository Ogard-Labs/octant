/**
 * Reads the person's `glab` login for one GitLab host, without a prompt.
 *
 * Octant asks `glab auth credential-helper --repo <project URL>`, glab's own
 * command for programs, once per adapter request. It answers with the login's
 * token and kind, renewing an OAuth login first, or with an error code. Octant
 * stores no GitLab token: a read's token is held for redaction until the
 * caller releases it and is never cached. What is cached, in memory only, is
 * whether a host has a login (30 seconds) and glab's version (5 minutes).
 *
 * Every run gets an allowlisted environment: glab reads about 40 variables,
 * among them an inherited `GITLAB_TOKEN` that would otherwise hide the stored
 * login, CI auto-login, and debug switches that print requests. stdin is
 * closed, the run has a deadline, and it runs in a folder Octant owns so no
 * checkout's local glab configuration is read. glab itself rewrites
 * `config.yml`, `aliases.yml` and `config.lock` in its own config folder, even
 * for this command.
 */
import { spawn } from "node:child_process";
import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { parse as parseYaml } from "yaml";
import { holdSecretValue } from "../process/secretRedaction";

/** The first glab that picks up an OAuth token another glab just renewed. */
export const GLAB_MIN_VERSION = [1, 130, 0] as const;
export const GLAB_MIN_VERSION_TEXT = GLAB_MIN_VERSION.join(".");

const DEADLINE_MS = 5_000;
const MAX_RUNNING = 4;
/** After a read times out, the host is not asked again for this long. */
const TIMEOUT_BACKOFF_MS = 10_000;
const LOGIN_CACHE_MS = 30_000;
const VERSION_CACHE_MS = 5 * 60_000;
const MAX_OUTPUT_BYTES = 64 * 1024;
const MAX_CONFIG_BYTES = 1024 * 1024;

const PASSED_THROUGH: ReadonlyArray<string> = [
  "PATH",
  "HOME",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "XDG_CONFIG_HOME",
  "XDG_CONFIG_DIRS",
  "GLAB_CONFIG_DIR",
];
const PASSED_THROUGH_LINUX: ReadonlyArray<string> = ["DBUS_SESSION_BUS_ADDRESS"];
const PASSED_THROUGH_WINDOWS: ReadonlyArray<string> = [
  "APPDATA",
  "LOCALAPPDATA",
  "USERPROFILE",
  "SystemRoot",
];

/** The environment of every glab run Octant starts itself. */
export function glabEnvironment(
  inherited: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): NodeJS.ProcessEnv {
  const names = [
    ...PASSED_THROUGH,
    ...(platform === "linux" ? PASSED_THROUGH_LINUX : []),
    ...(platform === "win32" ? PASSED_THROUGH_WINDOWS : []),
  ];
  const environment: NodeJS.ProcessEnv = {};
  for (const name of names) {
    const value = inherited[name];
    if (value !== undefined) environment[name] = value;
  }
  return {
    ...environment,
    GLAB_NO_PROMPT: "1",
    GLAB_SEND_TELEMETRY: "0",
    GLAB_CHECK_UPDATE: "false",
    NO_COLOR: "1",
  };
}

export type GlabTokenKind = "pat" | "oauth2";

/**
 * Why a host has no usable login: one of glab's error codes, or `refused`
 * when GitLab refused a login glab had just read again.
 */
export type GlabSignedOutCode =
  | "not_authenticated"
  | "refresh_failed"
  | "keyring_unavailable"
  | "unsupported_auth_source"
  | "unknown"
  | "refused";

export type GlabCredentialRead =
  | {
      readonly status: "read";
      readonly instanceUrl: string;
      readonly kind: GlabTokenKind;
      readonly token: string;
      /** Ends the token's redaction hold; call it when the request settles. */
      readonly release: () => void;
    }
  | { readonly status: "signed-out"; readonly code: GlabSignedOutCode }
  /** A CI job token cannot act for a person; the host stays unconnected. */
  | { readonly status: "job-token" }
  | { readonly status: "timeout" }
  | { readonly status: "failed" }
  | { readonly status: "glab-missing"; readonly version?: string };

/** A host's login without its token, as Settings and host recognition read it. */
export type GlabLoginState =
  | { readonly status: "signed-in"; readonly instanceUrl: string; readonly kind: GlabTokenKind }
  | Exclude<GlabCredentialRead, { readonly status: "read" }>;

export type GlabVersion =
  | { readonly status: "ok"; readonly version: string }
  | { readonly status: "glab-missing"; readonly version?: string };

type RunResult =
  | { readonly status: "exited"; readonly code: number; readonly stdout: string }
  | { readonly status: "timeout" }
  | { readonly status: "failed" };

const GLAB_ERROR_CODES: ReadonlyArray<GlabSignedOutCode> = [
  "not_authenticated",
  "refresh_failed",
  "keyring_unavailable",
  "unsupported_auth_source",
  "unknown",
];

function glabErrorCode(value: unknown): GlabSignedOutCode | undefined {
  return GLAB_ERROR_CODES.find((code) => code === value);
}

/** Per-host glab settings Octant does not follow, so the host stays unconnected. */
export interface GlabHostSettings {
  readonly customHeaders: boolean;
  readonly clientCertificate: boolean;
}

export class GlabLogin {
  readonly #resolveExecutable: () => string | undefined;
  #executable: { readonly atMs: number; readonly path: string | undefined } | undefined;
  readonly #workFolder: string;
  readonly #environment: NodeJS.ProcessEnv;
  readonly #deadlineMs: number;
  readonly #now: () => number;
  #running = 0;
  readonly #waiting: Array<() => void> = [];
  readonly #hostQueue = new Map<string, Promise<unknown>>();
  readonly #backoffUntil = new Map<string, number>();
  readonly #logins = new Map<string, { readonly atMs: number; readonly state: GlabLoginState }>();
  readonly #settings = new Map<
    string,
    { readonly atMs: number; readonly value: Promise<GlabHostSettings> }
  >();
  #version: { readonly atMs: number; readonly value: Promise<GlabVersion> } | undefined;

  constructor(options: {
    /** Finds glab's executable; asked again at most every 5 minutes. */
    readonly resolveExecutable: () => string | undefined;
    /** An empty folder Octant owns, the working folder of every run. */
    readonly workFolder: string;
    readonly inherited: NodeJS.ProcessEnv;
    readonly platform: NodeJS.Platform;
    readonly deadlineMs?: number;
    readonly now?: () => number;
  }) {
    this.#resolveExecutable = options.resolveExecutable;
    this.#workFolder = options.workFolder;
    this.#environment = glabEnvironment(options.inherited, options.platform);
    this.#deadlineMs = options.deadlineMs ?? DEADLINE_MS;
    this.#now = options.now ?? Date.now;
  }

  /**
   * glab's version, or that no supported glab is installed. The read is not
   * tied to one caller's signal: its answer is shared for 5 minutes, and a
   * caller that gave up must not leave every later caller with "missing".
   */
  version(): Promise<GlabVersion> {
    const cached = this.#version;
    if (cached !== undefined && this.#now() - cached.atMs < VERSION_CACHE_MS) return cached.value;
    const value = this.#readVersion();
    this.#version = { atMs: this.#now(), value };
    return value;
  }

  /**
   * The login's token for one request. `path` is the Project's repository
   * path; glab needs one to pick the host's login.
   */
  async readCredential(
    host: string,
    path: string,
    signal: AbortSignal,
  ): Promise<GlabCredentialRead> {
    const version = await this.version();
    if (version.status !== "ok") return version;
    const backingOff = () => (this.#backoffUntil.get(host) ?? 0) > this.#now();
    if (backingOff()) return { status: "timeout" };
    // Checked again in the queue, and the backoff set before the next queued
    // read starts: reads that queued behind a run that timed out must not each
    // start glab and wait out another deadline.
    const read = await this.#oneAtATime(host, async (): Promise<RunResult> => {
      if (backingOff()) return { status: "timeout" };
      const result = await this.#run(
        ["auth", "credential-helper", "--repo", `https://${host}/${path}`],
        signal,
      );
      if (result.status === "timeout") {
        this.#backoffUntil.set(host, this.#now() + TIMEOUT_BACKOFF_MS);
      }
      return result;
    });
    if (read.status === "timeout") return { status: "timeout" };
    if (read.status === "failed") return { status: "failed" };
    const answer = credentialAnswer(read.stdout);
    this.#logins.set(host, { atMs: this.#now(), state: loginStateOf(answer) });
    // An error answer exits 0; any other exit is a broken run.
    if (read.code !== 0) {
      if (answer.status === "read") answer.release();
      return { status: "failed" };
    }
    return answer;
  }

  /** Whether glab has a login on a host, read at most every 30 seconds. */
  async loginOn(host: string, path: string, signal: AbortSignal): Promise<GlabLoginState> {
    const cached = this.#logins.get(host);
    if (cached !== undefined && this.#now() - cached.atMs < LOGIN_CACHE_MS) return cached.state;
    const read = await this.readCredential(host, path, signal);
    if (read.status === "read") read.release();
    return loginStateOf(read);
  }

  /** Hosts where glab had a login when last read, within the cache window. */
  signedInHosts(): ReadonlySet<string> {
    const hosts = new Set<string>();
    for (const [host, entry] of this.#logins) {
      if (entry.state.status === "signed-in" && this.#now() - entry.atMs < LOGIN_CACHE_MS) {
        hosts.add(host);
      }
    }
    return hosts;
  }

  /** GitLab refused a login glab had just read again: the host is signed out. */
  markRefused(host: string): void {
    this.#logins.set(host, {
      atMs: this.#now(),
      state: { status: "signed-out", code: "refused" },
    });
  }

  /**
   * Whether glab sends custom headers or a client certificate to a host.
   * Octant sends neither, so such a host stays unconnected rather than
   * reaching GitLab without what its own glab sends. Read at most every 30
   * seconds from the file `glab config path` names: `glab config get` prints
   * nothing for `custom_headers`, a list, even when it is set (measured with
   * glab 1.140.0). An unreadable file reads as neither set.
   */
  hostSettings(host: string): Promise<GlabHostSettings> {
    const cached = this.#settings.get(host);
    if (cached !== undefined && this.#now() - cached.atMs < LOGIN_CACHE_MS) return cached.value;
    const value = (async (): Promise<GlabHostSettings> => {
      const located = await this.#oneAtATime(host, () =>
        this.#run(["config", "path"], AbortSignal.timeout(this.#deadlineMs)),
      );
      const path = located.status === "exited" && located.code === 0 ? located.stdout.trim() : "";
      return glabHostSettings(isAbsolute(path) ? await readConfig(path) : undefined, host);
    })();
    this.#settings.set(host, { atMs: this.#now(), value });
    return value;
  }

  /** Forgets every cached answer, so the next read asks glab again. */
  clear(): void {
    this.#logins.clear();
    this.#settings.clear();
    this.#backoffUntil.clear();
    this.#version = undefined;
    this.#executable = undefined;
  }

  #executablePath(): string | undefined {
    const cached = this.#executable;
    if (cached !== undefined && this.#now() - cached.atMs < VERSION_CACHE_MS) return cached.path;
    const path = this.#resolveExecutable();
    this.#executable = { atMs: this.#now(), path };
    return path;
  }

  async #readVersion(): Promise<GlabVersion> {
    const result = await this.#limited(() =>
      this.#run(["--version"], AbortSignal.timeout(this.#deadlineMs)),
    );
    if (result.status !== "exited" || result.code !== 0) return { status: "glab-missing" };
    const match = /^glab (?:version )?(\d+)\.(\d+)\.(\d+)/m.exec(result.stdout);
    if (match === null) return { status: "glab-missing" };
    const parts = [Number(match[1]), Number(match[2]), Number(match[3])] as const;
    const version = parts.join(".");
    return atLeast(parts, GLAB_MIN_VERSION)
      ? { status: "ok", version }
      : { status: "glab-missing", version };
  }

  /** One run per host at a time, inside the shared limit. */
  async #oneAtATime(host: string, run: () => Promise<RunResult>): Promise<RunResult> {
    const previous = this.#hostQueue.get(host) ?? Promise.resolve();
    const next = previous.then(
      () => this.#limited(run),
      () => this.#limited(run),
    );
    this.#hostQueue.set(host, next);
    try {
      return await next;
    } finally {
      if (this.#hostQueue.get(host) === next) this.#hostQueue.delete(host);
    }
  }

  async #limited<T>(run: () => Promise<T>): Promise<T> {
    while (this.#running >= MAX_RUNNING) {
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    }
    this.#running += 1;
    try {
      return await run();
    } finally {
      this.#running -= 1;
      this.#waiting.shift()?.();
    }
  }

  #run(args: ReadonlyArray<string>, signal: AbortSignal): Promise<RunResult> {
    const executable = this.#executablePath();
    if (executable === undefined || signal.aborted) return Promise.resolve({ status: "failed" });
    return new Promise((resolve) => {
      let settled = false;
      let stdout = "";
      let overflow = false;
      const finish = (result: RunResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        resolve(result);
      };
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(executable, [...args], {
          cwd: this.#workFolder,
          env: this.#environment,
          shell: false,
          stdio: ["ignore", "pipe", "ignore"],
          detached: process.platform !== "win32",
          windowsHide: true,
        });
      } catch {
        finish({ status: "failed" });
        return;
      }
      const stop = () => terminate(child);
      const timer = setTimeout(() => {
        stop();
        finish({ status: "timeout" });
      }, this.#deadlineMs);
      const onAbort = () => {
        stop();
        finish({ status: "failed" });
      };
      signal.addEventListener("abort", onAbort, { once: true });
      child.stdout?.on("data", (chunk: Buffer) => {
        if (overflow) return;
        stdout += chunk.toString("utf8");
        if (Buffer.byteLength(stdout, "utf8") > MAX_OUTPUT_BYTES) {
          overflow = true;
          stdout = "";
          stop();
        }
      });
      child.stdout?.on("error", () => undefined);
      child.once("error", () => finish({ status: "failed" }));
      child.once("close", (code) =>
        finish(
          overflow || code === null ? { status: "failed" } : { status: "exited", code, stdout },
        ),
      );
    });
  }
}

function terminate(child: ReturnType<typeof spawn>): void {
  if (child.pid === undefined) return;
  if (process.platform === "win32") {
    child.kill("SIGKILL");
    return;
  }
  try {
    // The run is its own process group, so a helper glab started ends with it.
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

function atLeast(
  version: readonly [number, number, number],
  floor: readonly [number, number, number],
): boolean {
  for (let index = 0; index < 3; index += 1) {
    const left = version[index] ?? 0;
    const right = floor[index] ?? 0;
    if (left !== right) return left > right;
  }
  return true;
}

/**
 * One host's `custom_headers` and `client_cert` in glab's `config.yml`. The
 * file may hold the login's token; only these two answers leave this function.
 */
export function glabHostSettings(config: string | undefined, host: string): GlabHostSettings {
  const unset = { customHeaders: false, clientCertificate: false };
  if (config === undefined) return unset;
  let parsed: unknown;
  try {
    parsed = parseYaml(config, { maxAliasCount: 0 });
  } catch {
    return unset;
  }
  const hosts = isRecord(parsed) ? parsed.hosts : undefined;
  const entry = isRecord(hosts) ? hosts[host] : undefined;
  if (!isRecord(entry)) return unset;
  const headers = entry.custom_headers;
  const certificate = entry.client_cert;
  return {
    customHeaders:
      (Array.isArray(headers) && headers.length > 0) ||
      (isRecord(headers) && Object.keys(headers).length > 0),
    clientCertificate: typeof certificate === "string" && certificate.trim() !== "",
  };
}

/** glab's config file, or undefined when it is missing, unreadable or too large. */
async function readConfig(path: string): Promise<string | undefined> {
  try {
    const file = await open(path, "r");
    try {
      if ((await file.stat()).size > MAX_CONFIG_BYTES) return undefined;
      return await file.readFile("utf8");
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * glab's answer. Only the error `code` is kept, never its message, which may
 * quote configuration.
 */
function credentialAnswer(stdout: string): GlabCredentialRead {
  let answer: unknown;
  try {
    answer = JSON.parse(stdout);
  } catch {
    return { status: "failed" };
  }
  if (!isRecord(answer)) return { status: "failed" };
  if (answer.type === "error") {
    const code = glabErrorCode(answer.code);
    return code === undefined ? { status: "failed" } : { status: "signed-out", code };
  }
  if (answer.type !== "success" || !isRecord(answer.token)) return { status: "failed" };
  const { type, token } = answer.token;
  const instanceUrl = answer.instance_url;
  if (type === "job-token") return { status: "job-token" };
  if (
    (type !== "pat" && type !== "oauth2") ||
    typeof token !== "string" ||
    token.length === 0 ||
    typeof instanceUrl !== "string"
  ) {
    return { status: "failed" };
  }
  const release = holdSecretValue(token);
  return { status: "read", instanceUrl, kind: type, token, release };
}

function loginStateOf(read: GlabCredentialRead): GlabLoginState {
  return read.status === "read"
    ? { status: "signed-in", instanceUrl: read.instanceUrl, kind: read.kind }
    : read;
}
