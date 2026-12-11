import { spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { isValidShipBranchName, isValidShipRemoteName } from "@octant/contracts";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import {
  createGitCommandEnvironment,
  createHostGitEnvironment,
  runHostGit,
} from "../gitEnvironmentPort";
import {
  createGitSeatbeltConfinement,
  prepareGitSeatbeltLaunch,
  type GitSeatbeltPortOptions,
} from "../process/gitSeatbeltLaunch";
import { noteIssuedSecret, redactHostSecrets } from "../process/secretRedaction";
import type { ShipCredentialHandles } from "./shipCredentialHandles";

const PUSH_TIMEOUT_MS = 60_000;
const PROBE_TIMEOUT_MS = 5_000;
const MAX_DETAIL_LENGTH = 512;
const REVISION_PATTERN = /^[0-9a-f]{40}$/;

type GitExecResult = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

export interface ShipGitPublisherOptions {
  readonly credentialHandles: ShipCredentialHandles;
  readonly runGit?: typeof runHostGit;
  readonly execFile?: (
    command: string,
    args: readonly string[],
    environment: NodeJS.ProcessEnv,
    signal: AbortSignal,
  ) => Promise<GitExecResult>;
  readonly confinement?: GitSeatbeltPortOptions;
  readonly env?: () => NodeJS.ProcessEnv;
  readonly pushTimeoutMs?: number;
}

export type ShipPublishResult =
  | { readonly outcome: "published" }
  | { readonly outcome: "failed"; readonly detail: string };

/**
 * Publishes one reviewed commit directly to a Git remote branch the person
 * already owns. Never invokes a shell, never force-pushes over diverged
 * history, never follows annotated tags (`--no-follow-tags`), honors Strict
 * confinement when requested, verifies the remote and commit exist before
 * pushing, consumes the single-use credential handle at the moment of use, and
 * redacts every secret from failure details.
 */
export function createShipGitPublisher(options: ShipGitPublisherOptions) {
  const execGit = options.runGit ?? runHostGit;
  const execFile = options.execFile ?? spawnConfinedProcess;
  const confinement = createGitSeatbeltConfinement(options.confinement);
  const readEnv = options.env ?? (() => process.env);
  const pushTimeoutMs = options.pushTimeoutMs ?? PUSH_TIMEOUT_MS;

  return async (input: {
    readonly checkoutRoot: string;
    readonly remoteName: string;
    readonly branch: string;
    readonly revision: string;
    readonly credentialHandleId: string;
    readonly strict?: boolean;
  }): Promise<ShipPublishResult> => {
    if (
      !isAbsolute(input.checkoutRoot) ||
      !isValidShipRemoteName(input.remoteName) ||
      !isValidShipBranchName(input.branch) ||
      !REVISION_PATTERN.test(input.revision)
    ) {
      return { outcome: "failed", detail: "Delivery destination arguments are invalid." };
    }

    const handle = options.credentialHandles.take(input.credentialHandleId);
    if (handle === undefined) {
      return {
        outcome: "failed",
        detail: "No valid credential handle was available for this delivery.",
      };
    }

    let canonicalRoot: string;
    try {
      canonicalRoot = await realpath(input.checkoutRoot);
    } catch {
      return { outcome: "failed", detail: "The checkout folder is no longer available." };
    }

    const strict = input.strict === true;
    const runGitForRequest = (
      args: readonly string[],
      environment: NodeJS.ProcessEnv,
      timeoutMs: number,
      writable: boolean,
    ): Promise<
      | ({ readonly confinementUnavailable?: false } & GitExecResult & {
            readonly timedOut: boolean;
          })
      | { readonly confinementUnavailable: true }
    > => {
      if (!strict) {
        return runBounded(execGit, args, environment, timeoutMs);
      }
      let launch;
      try {
        launch = prepareGitSeatbeltLaunch({
          confinement: confinement.confinement,
          platform: confinement.platform,
          gitExecutable: confinement.gitExecutable,
          checkoutRoot: canonicalRoot,
          args,
          temporaryDirectory: confinement.temporaryDirectory,
          networkEgress: writable ? confinement.networkEgress : "none",
          writable,
        });
      } catch {
        return Promise.resolve({ confinementUnavailable: true as const });
      }
      const confinedEnv: NodeJS.ProcessEnv = { ...environment, ...launch.environment };
      return runBounded(
        (commandArgs, env, signal) => execFile(launch.command, commandArgs, env, signal),
        launch.args,
        confinedEnv,
        timeoutMs,
      );
    };

    const probeEnv = createGitCommandEnvironment(readEnv());
    const remoteProbe = await runGitForRequest(
      ["-C", canonicalRoot, "remote", "get-url", "--push", "--", input.remoteName],
      probeEnv,
      PROBE_TIMEOUT_MS,
      false,
    );
    if (remoteProbe.confinementUnavailable) {
      return {
        outcome: "failed",
        detail: "Strict confinement is unavailable for Git publication on this computer.",
      };
    }
    const remoteUrl = remoteProbe.stdout.trim();
    if (remoteProbe.exitCode !== 0 || remoteUrl.length === 0) {
      return {
        outcome: "failed",
        detail: `Git remote "${input.remoteName}" is not configured on this checkout.`,
      };
    }

    const commitProbe = await runGitForRequest(
      [
        "-C",
        canonicalRoot,
        "rev-parse",
        "--verify",
        "--quiet",
        "--end-of-options",
        `${input.revision}^{commit}`,
      ],
      probeEnv,
      PROBE_TIMEOUT_MS,
      false,
    );
    if (commitProbe.confinementUnavailable) {
      return {
        outcome: "failed",
        detail: "Strict confinement is unavailable for Git publication on this computer.",
      };
    }
    if (commitProbe.exitCode !== 0) {
      return {
        outcome: "failed",
        detail: "The reviewed revision no longer exists in this checkout.",
      };
    }

    // Under Strict, keep the narrow allowlisted Git environment instead of
    // inheriting the person's full host environment.
    const pushEnv: NodeJS.ProcessEnv = strict
      ? { ...createGitCommandEnvironment(readEnv()) }
      : { ...createHostGitEnvironment(readEnv()) };
    if (handle.kind === "broker-secret") {
      if (!remoteUrl.startsWith("https://")) {
        return {
          outcome: "failed",
          detail: "Brokered token credentials can only be used with HTTPS Git remotes.",
        };
      }
      const secret = await options.credentialHandles.resolveSecret(handle.secretId);
      if (secret === undefined || secret.length === 0) {
        return {
          outcome: "failed",
          detail: "The bound credential could not be resolved from this computer's store.",
        };
      }
      noteIssuedSecret(secret);
      const encoded = Buffer.from(`x-access-token:${secret}`, "utf8").toString("base64");
      noteIssuedSecret(encoded);
      const existingCount = Number.parseInt(pushEnv.GIT_CONFIG_COUNT ?? "0", 10);
      const count = Number.isSafeInteger(existingCount) && existingCount >= 0 ? existingCount : 0;
      pushEnv.GIT_CONFIG_COUNT = String(count + 1);
      pushEnv[`GIT_CONFIG_KEY_${String(count)}`] = "http.extraheader";
      pushEnv[`GIT_CONFIG_VALUE_${String(count)}`] = `AUTHORIZATION: Basic ${encoded}`;
    }

    // No `--force` and no `+` refspec prefix: Git only creates or fast-forwards
    // `refs/heads/<branch>` and refuses diverged remote history honestly.
    // Explicitly disable follow-tags so branch-only delivery never publishes
    // reachable annotated tags under `push.followTags=true`. Under Strict,
    // also disable repository hooks and fsmonitor and pass `--no-verify`.
    const refspec = `${input.revision}:refs/heads/${input.branch}`;
    const pushArgs = [
      "-C",
      canonicalRoot,
      "-c",
      "push.followTags=false",
      ...(strict
        ? ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.askPass="]
        : []),
      "push",
      "--no-follow-tags",
      ...(strict ? ["--no-verify"] : []),
      "--porcelain",
      "--",
      input.remoteName,
      refspec,
    ];
    const result = await runGitForRequest(pushArgs, pushEnv, pushTimeoutMs, true);
    if (result.confinementUnavailable) {
      return {
        outcome: "failed",
        detail: "Strict confinement is unavailable for Git publication on this computer.",
      };
    }
    if (result.exitCode === 0) return { outcome: "published" };

    return {
      outcome: "failed",
      detail: sanitizeFailureDetail(result.stderr || result.stdout, result.timedOut),
    };
  };
}

function spawnConfinedProcess(
  command: string,
  args: readonly string[],
  environment: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<GitExecResult> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve({ exitCode: 1, stdout: "", stderr: "" });
      return;
    }
    const child = spawn(command, [...args], {
      env: environment,
      shell: false,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stopGroup = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    signal.addEventListener("abort", stopGroup, { once: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    const collect = (into: Buffer[]) => (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > 1024 * 1024) {
        stopGroup();
        return;
      }
      into.push(chunk);
    };
    child.stdout.on("data", collect(out));
    child.stderr.on("data", collect(err));
    const finish = (exitCode: number) => {
      signal.removeEventListener("abort", stopGroup);
      resolve({
        exitCode,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    };
    child.on("error", () => finish(1));
    child.on("close", (code) => finish(typeof code === "number" ? code : 1));
  });
}

async function runBounded(
  execGit: typeof runHostGit,
  args: readonly string[],
  environment: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<{
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const result = await execGit(args, environment, controller.signal);
    return { ...result, timedOut };
  } finally {
    clearTimeout(timer);
  }
}

function sanitizeFailureDetail(raw: string, timedOut: boolean): string {
  if (timedOut) return "The Git push timed out before the remote answered.";
  const cleaned = redactSecretsAndPrivateKeys(redactHostSecrets(raw)).replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) return "The Git remote rejected the delivery.";
  return cleaned.slice(0, MAX_DETAIL_LENGTH);
}
