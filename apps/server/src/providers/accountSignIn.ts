import { spawn } from "node:child_process";
import { stripVTControlCharacters } from "node:util";
import { randomUUID } from "node:crypto";
import { Effect, Exit, Scope } from "effect";
import {
  decodeProviderAuthenticationAttempt,
  type ProviderFailure,
  type ProviderInstanceId,
} from "@octant/contracts";
import type { ProviderAuthenticationProgress, ProviderDriver } from "@octant/provider-sdk/driver";
import type { AcpLaunchSpec } from "./acpProcess";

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
  readonly googleLoginScope?: Scope.Closeable;
  readonly deviceAuth?: true;
  /** The personal Google login belongs to the computer, across provider rows. */
  readonly sharedLogin?: "antigravity";
  readonly onAuthenticated?: () => Promise<void>;
}

type DirectCli = AccountSignInCommand & { readonly signOutArgs: readonly string[] };
interface SeparateGoogleCli {
  readonly instanceId: ProviderInstanceId;
  readonly version: number;
  readonly prepare: Effect.Effect<AcpLaunchSpec, ProviderFailure, Scope.Scope>;
}

interface Attempt {
  readonly instanceId: string;
  readonly login: string;
  readonly version: number | undefined;
  readonly googleLoginScope: Scope.Closeable | undefined;
  readonly process: AccountSignInProcess;
  readonly timer: ReturnType<typeof setTimeout>;
  acceptsCode: boolean;
  exitCode: number | null | undefined;
  notification?: "pending" | "reported" | "failed";
}

const attempts = new Map<string, Attempt>();

function failure(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}
let stopsOnHostExit = false;

function releaseGoogleLogin(scope: Scope.Closeable | undefined): void {
  if (scope) Effect.runFork(Scope.close(scope, Exit.void));
}

function forget(attemptId: string): void {
  const attempt = attempts.get(attemptId);
  if (attempt === undefined) return;
  clearTimeout(attempt.timer);
  attempts.delete(attemptId);
  if (attempt.exitCode === undefined) {
    attempt.process.stop();
    releaseGoogleLogin(attempt.googleLoginScope);
  }
}

function stopAll(): void {
  for (const attemptId of attempts.keys()) forget(attemptId);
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

function signInPrompt(output: string, command: AccountSignInCommand) {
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
  const signInUrl =
    command.googleLoginScope !== undefined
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
    process.once("exit", stopAll);
  }
  stopAccountSignIn(command);
  const failureMessage = command.deviceAuth
    ? "Codex could not start device sign-in. Check whether your account allows device codes and update the CLI if needed."
    : command.googleLoginScope !== undefined
      ? "Antigravity did not offer a Google sign-in page. Update the CLI or use this account’s sign-in command under Configure."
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
      releaseGoogleLogin(command.googleLoginScope);
      resolve({ status: "failed", message: "The sign-in command could not be started." });
      return;
    }
    const attempt: Attempt = {
      instanceId: String(command.instanceId),
      login: command.sharedLogin ?? command.instanceId,
      version: command.version,
      googleLoginScope: command.googleLoginScope,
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
    child.onOutput((chunk) => {
      if (settled || output.length >= OUTPUT_LIMIT) return;
      output += chunk.slice(0, OUTPUT_LIMIT - output.length);
      const prompt = signInPrompt(output, command);
      if (prompt !== undefined) settle({ status: "started", attemptId, ...prompt, expiresAt });
    });
    child.onExit((code) => {
      if (attempt.exitCode !== undefined) return;
      attempt.exitCode = code;
      releaseGoogleLogin(attempt.googleLoginScope);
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
  readonly sharedLogin?: "antigravity";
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
    return { status: "pending" };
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
function prepareSeparateGoogle(
  source: SeparateGoogleCli,
): Effect.Effect<AccountSignInCommand, ProviderFailure> {
  return Effect.gen(function* () {
    const googleLoginScope = yield* Scope.make();
    const launch = yield* Scope.provide(source.prepare, googleLoginScope).pipe(
      Effect.onExit((exit) =>
        Exit.isFailure(exit) ? Scope.close(googleLoginScope, exit) : Effect.void,
      ),
    );
    return {
      instanceId: source.instanceId,
      version: source.version,
      binaryPath: launch.command,
      args: launch.args,
      cwd: launch.cwd,
      environment: launch.environment,
      codeEntry: true,
      googleLoginScope,
    };
  });
}

/** The driver with Settings sign-in through the account's own CLI command. */
export function withAccountSignIn(
  driver: ProviderDriver,
  source: DirectCli | SeparateGoogleCli,
  spawnProcess?: AccountSignInSpawn,
): ProviderDriver {
  const matches = (instanceId: ProviderInstanceId) => instanceId === source.instanceId;
  const sharedLogin = "prepare" in source ? undefined : source.sharedLogin;
  const prepare = "prepare" in source ? prepareSeparateGoogle(source) : Effect.succeed(source);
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
                spawnProcess,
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
