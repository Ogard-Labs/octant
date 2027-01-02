import { spawn } from "node:child_process";
import { stripVTControlCharacters } from "node:util";
import { randomUUID } from "node:crypto";
import { Effect, Exit, Scope } from "effect";
import {
  ACP_DEVICE_PAGES,
  decodeProviderAuthenticationAttempt,
  type ProviderFailure,
  type ProviderInstanceId,
} from "@octant/contracts";
import type { ProviderAuthenticationProgress, ProviderDriver } from "@octant/provider-sdk/driver";
import type { AcpAccountSignInKind, AcpLaunchSpec } from "./acpProcess";

/**
 * The CLI owns the login and keeps the credentials. Octant relays the page
 * and a short-lived code between the chosen computer and the person's browser.
 * A CLI can echo pasted codes or credentials on failure, so no other output
 * goes back to the caller.
 */

/** How long a sign-in may wait for the person before the CLI is stopped. */
export const ACCOUNT_SIGN_IN_LIFETIME_MS = 10 * 60_000;
/** How long the CLI has to print its sign-in page address. */
const SIGN_IN_PAGE_WAIT_MS = 20_000;
const OUTPUT_LIMIT = 16_384;
// The address counts only once something ends it: a CLI can write it in more
// than one chunk, and a prefix would lose its query.
const SIGN_IN_PAGE = /https:\/\/[^\s"'<>]+(?=[\s"'<>])/;

export interface AccountSignInProcess {
  readonly onOutput: (listener: (chunk: string) => void) => void;
  readonly onExit: (listener: (code: number | null) => void) => void;
  readonly writeLine: (line: string) => void;
  readonly stop: () => void;
}

export type AccountSignInSpawn = (
  binaryPath: string,
  args: ReadonlyArray<string>,
  environment: NodeJS.ProcessEnv,
  cwd?: string,
) => AccountSignInProcess;

export interface AccountSignInCommand {
  readonly instanceId: ProviderInstanceId;
  readonly binaryPath: string;
  readonly args: ReadonlyArray<string>;
  readonly environment: NodeJS.ProcessEnv;
  /** The provider's sign-in page can show a code for the person to paste back. */
  readonly codeEntry: boolean;
  readonly cwd?: string;
  readonly version?: number | undefined;
  readonly isolatedKind?: AcpAccountSignInKind;
  readonly loginScope?: Scope.Closeable;
  readonly deviceAuth?: true;
  /** A personal CLI login that belongs to the computer across provider rows. */
  readonly sharedLogin?: "antigravity" | "grok";
  readonly onAuthenticated?: () => Promise<void>;
}

type DirectCli = AccountSignInCommand & { readonly signOutArgs: readonly string[] };
interface SeparateAcpCli {
  readonly kind: AcpAccountSignInKind;
  readonly instanceId: ProviderInstanceId;
  readonly version: number;
  readonly prepare: Effect.Effect<AcpLaunchSpec, ProviderFailure, Scope.Scope>;
}

interface Attempt {
  readonly instanceId: string;
  readonly login: string;
  readonly version: number | undefined;
  readonly loginScope: Scope.Closeable | undefined;
  readonly process: AccountSignInProcess;
  readonly timer: ReturnType<typeof setTimeout>;
  acceptsCode: boolean;
  nextUserCode?: string;
  exitCode: number | null | undefined;
  notification?: "pending" | "reported" | "failed";
}

const attempts = new Map<string, Attempt>();

function failure(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}
let stopsOnHostExit = false;

function releaseLogin(scope: Scope.Closeable | undefined): void {
  if (scope) Effect.runFork(Scope.close(scope, Exit.void));
}

function forget(attemptId: string): void {
  const attempt = attempts.get(attemptId);
  if (attempt === undefined) return;
  clearTimeout(attempt.timer);
  attempts.delete(attemptId);
  if (attempt.exitCode === undefined) {
    attempt.process.stop();
    releaseLogin(attempt.loginScope);
  }
}

export function stopAccountSignIns(): void {
  for (const attemptId of attempts.keys()) forget(attemptId);
}

export function stopAccountSignInForInstance(instanceId: ProviderInstanceId): void {
  for (const [id, attempt] of attempts) {
    if (attempt.instanceId === instanceId) forget(id);
  }
}

function stopAccountSignIn(command: AccountSignInCommand): void {
  for (const [id, attempt] of attempts) {
    if (
      attempt.instanceId === command.instanceId ||
      attempt.login === (command.sharedLogin ?? command.instanceId)
    )
      forget(id);
  }
}

const CODEX_DEVICE_PAGE = "https://auth.openai.com/codex/device";

/** The device URL and code can arrive in either one or two writes. Only the
 * expected provider page is public. Ignore help links and diagnostic text. */
function acpDevicePrompt(kind: keyof typeof ACP_DEVICE_PAGES, text: string) {
  const lines = text
    .split(/\r?\n/)
    .slice(0, -1)
    .map((line) => line.trim());
  for (const [index, line] of lines.entries()) {
    const url = line.split(/\s+/).at(-1);
    if (!url) continue;
    const page = ACP_DEVICE_PAGES[kind].find(
      (candidate) => url === candidate || url.startsWith(candidate + "?user_code="),
    );
    if (!page) continue;
    // Some versions of Kimi only print the pre-filled verification URL.
    if (url !== page) {
      const userCode = url.slice(page.length + "?user_code=".length);
      if (/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(userCode)) return { signInUrl: url, userCode };
      continue;
    }
    const following = lines.slice(index + 1, index + 10);
    const userCode =
      kind === "grok"
        ? following.find((value) => /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(value))
        : following
            .map((value) => /\benter code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})$/i.exec(value)?.[1])
            .find((value) => value !== undefined && /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(value));
    if (userCode) return { signInUrl: page, userCode };
  }
  return undefined;
}

const GROK_BROWSER_SIGN_IN_PAGE = "https://cursor.com/api/auth/login";

function singleQueryValue(params: URLSearchParams, name: string): string | undefined {
  const values = params.getAll(name);
  if (values.length !== 1) return undefined;
  const value = values[0];
  return value !== undefined && value.length > 0 ? value : undefined;
}

function grokBrowserSignInPrompt(text: string): { readonly signInUrl: string } | undefined {
  // Grok Build 2.0 `grok login --device-auth` prints a direct browser sign-in
  // URL with a one-time deep-control challenge and no 8-character device code.
  // Require a complete line and verify the exact auth host, path, canonical
  // structure (no credentials, fragment, or duplicate security-sensitive
  // parameters), and Grok Build CLI redirect parameters so arbitrary links are
  // never relayed.
  const lines = text
    .split(/\r?\n/)
    .slice(0, -1)
    .map((line) => line.trim());
  for (const line of lines) {
    const candidate = line.split(/\s+/).at(-1);
    if (candidate === undefined || !candidate.startsWith("https://")) continue;
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      continue;
    }
    if (parsed.username !== "" || parsed.password !== "" || parsed.hash !== "") continue;
    if (`${parsed.origin}${parsed.pathname}` !== GROK_BROWSER_SIGN_IN_PAGE) continue;
    const redirectUri = singleQueryValue(parsed.searchParams, "redirect_uri");
    if (redirectUri === undefined || !redirectUri.startsWith("/loginDeepControl?")) continue;
    let redirect: URL;
    try {
      redirect = new URL(redirectUri, parsed.origin);
    } catch {
      continue;
    }
    if (
      redirect.origin === parsed.origin &&
      redirect.username === "" &&
      redirect.password === "" &&
      redirect.hash === "" &&
      redirect.pathname === "/loginDeepControl" &&
      singleQueryValue(redirect.searchParams, "redirectTarget") === "cli" &&
      singleQueryValue(redirect.searchParams, "surface") === "grok-build" &&
      singleQueryValue(redirect.searchParams, "challenge") !== undefined &&
      singleQueryValue(redirect.searchParams, "uuid") !== undefined
    ) {
      return { signInUrl: parsed.toString() };
    }
  }
  return undefined;
}

function devinSignInPrompt(text: string) {
  // Only the authorization code flow. Older manual token prompts must
  // never ask the person to paste a durable credential into Settings.
  const address = /https:\/\/windsurf\.com\/devin\/account\/login\?[^\s"'<>]+(?=\s)/.exec(
    text,
  )?.[0];
  if (!address || !text.includes("copy the code and paste it below")) return undefined;
  const params = new URL(address).searchParams;
  return params.get("response_type") === "code" &&
    params.get("code_challenge_method") === "S256" &&
    params.get("code_challenge") &&
    params.get("state")
    ? { signInUrl: address }
    : undefined;
}

function signInPrompt(
  output: string,
  command: AccountSignInCommand,
): { readonly signInUrl: string; readonly userCode?: string } | undefined {
  const text = stripVTControlCharacters(output);
  if (command.deviceAuth) {
    // A device code is meaningful only alongside the actual verification
    // page. Require a complete line so a split code cannot be cut short.
    const lines = text
      .split(/\r?\n/)
      .slice(0, -1)
      .map((line) => line.trim());
    const page = lines.indexOf(CODEX_DEVICE_PAGE);
    if (page < 0) return undefined;
    const userCode = lines.slice(page + 1).find((line) => /^[A-Z0-9]{4}-[A-Z0-9]{4,5}$/.test(line));
    return userCode === undefined ? undefined : { signInUrl: CODEX_DEVICE_PAGE, userCode };
  }
  if (command.isolatedKind === "devin") return devinSignInPrompt(text);
  if (command.isolatedKind === "grok" || command.sharedLogin === "grok") {
    return acpDevicePrompt("grok", text) ?? grokBrowserSignInPrompt(text);
  }
  if (command.isolatedKind && command.isolatedKind !== "antigravity")
    return acpDevicePrompt(command.isolatedKind, text);
  const signInUrl =
    command.isolatedKind === "antigravity"
      ? /https:\/\/accounts\.google\.com\/[^\s"'<>]+(?=[\s"'<>])/.exec(text)?.[0]
      : SIGN_IN_PAGE.exec(text)?.[0];
  return signInUrl !== undefined && URL.canParse(signInUrl) ? { signInUrl } : undefined;
}

const spawnSignIn: AccountSignInSpawn = (binaryPath, args, environment, cwd) => {
  const child = spawn(binaryPath, [...args], {
    env: environment,
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  // A code pasted just as the CLI exits meets a closed input; that is the
  // CLI's answer, not a host failure, so the write error is dropped here.
  child.stdin?.on("error", () => undefined);
  // A waiting sign-in must not keep a stopping host alive: the host ends by
  // letting its work finish, not by calling exit, so the child and its pipes
  // are unreferenced and the exit hook stops the child.
  child.unref();
  for (const stream of [child.stdin, child.stdout, child.stderr]) {
    if (stream !== null && "unref" in stream && typeof stream.unref === "function") {
      stream.unref();
    }
  }
  return {
    onOutput: (listener) => {
      child.stdout?.on("data", (chunk: Buffer) => listener(chunk.toString("utf8")));
      child.stderr?.on("data", (chunk: Buffer) => listener(chunk.toString("utf8")));
    },
    onExit: (listener) => {
      child.on("error", () => listener(null));
      child.on("exit", (code) => listener(code));
    },
    writeLine: (line) => {
      try {
        child.stdin?.write(`${line}\n`);
      } catch {
        // The CLI already closed its input; the next check reads its exit.
      }
    },
    stop: () => {
      child.kill("SIGTERM");
    },
  };
};

/** Devin reads its one-time code from a TTY. Run only the confined CLI
 * command. No shell, raw output or interactive terminal is exposed. */
async function devinSignInSpawn(): Promise<AccountSignInSpawn> {
  const { spawnHostPty } = await import("../checkout/terminalProcessPort");
  return (binaryPath, args, environment, cwd) => {
    if (!cwd) throw new Error("A separate account requires its own folder.");
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(environment))
      if (value !== undefined) env[key] = value;
    const child = spawnHostPty(binaryPath, args, { name: "dumb", cols: 500, rows: 24, cwd, env });
    return {
      onOutput: (listener) => {
        child.onData(listener);
      },
      onExit: (listener) => {
        child.onExit(({ exitCode, signal }) => listener(signal ? null : exitCode));
      },
      writeLine: (line) => {
        try {
          child.write(line + "\r");
        } catch {
          // An exit racing the write is reported on the next status check.
        }
      },
      stop: () => {
        try {
          process.kill(child.pid, "SIGKILL");
        } catch {
          // The process may already have exited.
        }
      },
    };
  };
}

export type AccountSignInStart =
  | {
      readonly status: "started";
      readonly attemptId: string;
      readonly signInUrl: string;
      readonly userCode?: string;
      readonly expiresAt: string;
    }
  | { readonly status: "failed"; readonly message: string };

/**
 * Starts the account's sign-in and resolves once the CLI printed its sign-in
 * page. A sign-in already running for the same account is stopped first.
 */
export function startAccountSignIn(
  command: AccountSignInCommand,
  spawnProcess: AccountSignInSpawn = spawnSignIn,
  now: () => number = Date.now,
): Promise<AccountSignInStart> {
  if (!stopsOnHostExit) {
    stopsOnHostExit = true;
    process.once("exit", stopAccountSignIns);
  }
  stopAccountSignIn(command);
  const failureMessage = command.deviceAuth
    ? "Codex could not start device sign-in. Check whether your account allows device codes and update the CLI if needed."
    : command.isolatedKind !== undefined
      ? "The CLI did not offer a supported sign-in page. Update it or use this account’s sign-in command under Configure."
      : "The CLI did not offer a sign-in page. Check its version or sign in from a terminal on the computer running it.";
  const attemptId = randomUUID();
  const expiresAt = new Date(now() + ACCOUNT_SIGN_IN_LIFETIME_MS).toISOString();
  return new Promise((resolve) => {
    let output = "";
    let settled = false;
    const settle = (result: AccountSignInStart) => {
      if (settled) return;
      settled = true;
      output = "";
      clearTimeout(pageWait);
      if (result.status === "failed") forget(attemptId);
      resolve(result);
    };
    let child: AccountSignInProcess;
    try {
      child = spawnProcess(command.binaryPath, command.args, command.environment, command.cwd);
    } catch {
      releaseLogin(command.loginScope);
      resolve({ status: "failed", message: "The sign-in command could not be started." });
      return;
    }
    const attempt: Attempt = {
      instanceId: String(command.instanceId),
      login: command.sharedLogin ?? command.instanceId,
      version: command.version,
      loginScope: command.loginScope,
      process: child,
      // Unreferenced: a sign-in nobody checks again never keeps the host running.
      timer: setTimeout(() => forget(attemptId), ACCOUNT_SIGN_IN_LIFETIME_MS).unref(),
      acceptsCode: command.codeEntry,
      exitCode: undefined,
    };
    attempts.set(attemptId, attempt);
    const pageWait = setTimeout(
      () => settle({ status: "failed", message: failureMessage }),
      SIGN_IN_PAGE_WAIT_MS,
    ).unref();
    let waitingForOrganization = false;
    child.onOutput((chunk) => {
      if (
        (settled && !waitingForOrganization) ||
        output.length >= OUTPUT_LIMIT ||
        !attempts.has(attemptId)
      )
        return;
      output += chunk.slice(0, OUTPUT_LIMIT - output.length);
      const prompt = signInPrompt(output, command);
      if (!prompt) return;
      if (waitingForOrganization) {
        if (prompt.userCode !== undefined && prompt.signInUrl === ACP_DEVICE_PAGES.kilo[0]) {
          attempt.nextUserCode = prompt.userCode;
          // Kilo has saved the personal login before asking for organization
          // approval. Invalidate it even if the person cancels this second step.
          void command.onAuthenticated?.().catch(() => undefined);
          waitingForOrganization = false;
          output = "";
        }
        return;
      }
      waitingForOrganization =
        command.isolatedKind === "kilo" && prompt.signInUrl === ACP_DEVICE_PAGES.kilo[0];
      settle({ status: "started", attemptId, ...prompt, expiresAt });
    });
    child.onExit((code) => {
      if (attempt.exitCode !== undefined) return;
      attempt.exitCode = code;
      releaseLogin(attempt.loginScope);
      // The CLI can save its login even when the client closes Settings or
      // disconnects before the next poll. Cancellation only stops a live CLI.
      if (code === 0 && command.onAuthenticated !== undefined) {
        attempt.notification = "pending";
        void command.onAuthenticated().then(
          () => {
            attempt.notification = "reported";
          },
          () => {
            attempt.notification = "failed";
          },
        );
      }
      settle({
        status: "failed",
        message: failureMessage,
      });
    });
  });
}

export type AccountSignInCheck =
  | { readonly status: ProviderAuthenticationProgress }
  | { readonly status: "failed"; readonly message: string };

/**
 * Where a sign-in stands. A pasted code goes to the CLI's input once; the
 * result shows on a later check, after the CLI has finished with it.
 */
export function checkAccountSignIn(input: {
  readonly instanceId: ProviderInstanceId;
  readonly attemptId: string;
  readonly code?: string;
  readonly version?: number | undefined;
  readonly sharedLogin?: "antigravity" | "grok";
}): AccountSignInCheck {
  const attempt = attempts.get(input.attemptId);
  if (
    attempt === undefined ||
    attempt.instanceId !== input.instanceId ||
    attempt.login !== (input.sharedLogin ?? input.instanceId)
  ) {
    return { status: "failed", message: "This sign-in has ended. Start it again." };
  }
  if (attempt.version !== input.version) {
    forget(input.attemptId);
    return { status: "failed", message: "The account changed. Start sign-in again." };
  }
  if (attempt.exitCode === undefined) {
    if (input.code !== undefined) {
      if (!attempt.acceptsCode) {
        return { status: "failed", message: "This sign-in does not accept a code." };
      }
      attempt.acceptsCode = false;
      attempt.process.writeLine(input.code);
    }
    return {
      status:
        attempt.nextUserCode === undefined ? "pending" : { nextUserCode: attempt.nextUserCode },
    };
  }
  if (attempt.notification === "pending") return { status: "pending" };
  const { exitCode } = attempt;
  forget(input.attemptId);
  return exitCode === 0
    ? { status: attempt.notification === "reported" ? "reported" : "completed" }
    : { status: "failed", message: "Sign-in did not finish. Start it again." };
}

function signOutCli(command: DirectCli, spawnProcess: AccountSignInSpawn): Promise<boolean> {
  stopAccountSignIn(command);
  return new Promise((resolve) => {
    let process: AccountSignInProcess;
    try {
      process = spawnProcess(command.binaryPath, command.signOutArgs, command.environment);
    } catch {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      process.stop();
      resolve(false);
    }, SIGN_IN_PAGE_WAIT_MS).unref();
    process.onOutput(() => undefined);
    process.onExit((code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

/** The request scope closes when the link is returned. The CLI still needs
 * its network guard while the person chooses an account and supplies a code. */
function prepareSeparateAcp(
  source: SeparateAcpCli,
): Effect.Effect<AccountSignInCommand, ProviderFailure> {
  return Effect.gen(function* () {
    const loginScope = yield* Scope.make();
    const launch = yield* Scope.provide(source.prepare, loginScope).pipe(
      Effect.onExit((exit) => (Exit.isFailure(exit) ? Scope.close(loginScope, exit) : Effect.void)),
    );
    return {
      instanceId: source.instanceId,
      version: source.version,
      binaryPath: launch.command,
      args: launch.args,
      cwd: launch.cwd,
      environment: launch.environment,
      codeEntry: source.kind === "devin" || source.kind === "antigravity",
      isolatedKind: source.kind,
      loginScope,
    };
  });
}

/** The driver with Settings sign-in through the account's own CLI command. */
export function withAccountSignIn(
  driver: ProviderDriver,
  source: DirectCli | SeparateAcpCli,
  spawnProcess?: AccountSignInSpawn,
): ProviderDriver {
  const matches = (instanceId: ProviderInstanceId) => instanceId === source.instanceId;
  const sharedLogin = "prepare" in source ? undefined : source.sharedLogin;
  const prepare = "prepare" in source ? prepareSeparateAcp(source) : Effect.succeed(source);
  return {
    ...driver,
    cancelAuthentication: ({ instanceId, attemptId }) => {
      const attempt = attempts.get(attemptId);
      if (
        !matches(instanceId) ||
        attempt?.instanceId !== instanceId ||
        attempt.login !== (sharedLogin ?? instanceId)
      ) {
        return Effect.fail(failure("unauthenticated", "This sign-in has ended."));
      }
      return Effect.sync((): "reported" | "completed" | undefined => {
        forget(attemptId);
        if (attempt.exitCode !== 0) return undefined;
        // A queued notification outlives the attempt. Let the host retry
        // here if that notification already failed.
        return attempt.notification === "failed" || attempt.notification === undefined
          ? "completed"
          : "reported";
      });
    },
    ...("signOutArgs" in source
      ? {
          signOutCli: ({ instanceId }) =>
            !matches(instanceId)
              ? Effect.fail(
                  failure("invalid-configuration", "Provider instance does not match driver."),
                )
              : Effect.flatMap(
                  Effect.promise(() => signOutCli(source, spawnProcess ?? spawnSignIn)),
                  (ok) =>
                    ok
                      ? Effect.void
                      : Effect.fail(
                          failure(
                            "unavailable",
                            "The CLI could not sign out. Check the account on the computer running it.",
                          ),
                        ),
                ),
        }
      : {}),
    beginAuthentication: ({ instanceId, remote, onAuthenticated }) =>
      !matches(instanceId)
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : Effect.gen(function* () {
            const spawnLogin =
              !spawnProcess && "prepare" in source && source.kind === "devin"
                ? yield* Effect.tryPromise({
                    try: devinSignInSpawn,
                    catch: () =>
                      failure("unavailable", "Devin sign-in is unavailable on this computer."),
                  })
                : spawnProcess;
            const command = yield* prepare;
            const started = yield* Effect.promise(() =>
              startAccountSignIn(
                {
                  ...command,
                  ...(onAuthenticated === undefined ? {} : { onAuthenticated }),
                  ...(driver.kind === "codex" && remote
                    ? { args: [...command.args, "--device-auth"], deviceAuth: true }
                    : {}),
                },
                spawnLogin,
              ),
            );
            if (started.status === "failed")
              return yield* Effect.fail(failure("unauthenticated", started.message));
            return decodeProviderAuthenticationAttempt({
              attemptId: started.attemptId,
              signInUrl: started.signInUrl,
              expiresAt: started.expiresAt,
              ...(started.userCode === undefined ? {} : { userCode: started.userCode }),
              ...(command.codeEntry ? { codeEntry: true } : {}),
            });
          }),
    completeAuthentication: ({ instanceId, attemptId, code }) => {
      if (!matches(instanceId)) {
        return Effect.fail(
          failure("invalid-configuration", "Provider instance does not match driver."),
        );
      }
      const check = checkAccountSignIn({
        instanceId,
        version: source.version,
        attemptId,
        ...(sharedLogin === undefined ? {} : { sharedLogin }),
        ...(code === undefined ? {} : { code }),
      });
      return check.status === "failed"
        ? Effect.fail(failure("unauthenticated", check.message))
        : Effect.succeed(check.status);
    },
  };
}
