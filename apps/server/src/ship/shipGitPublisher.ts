import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { isValidShipBranchName, isValidShipRemoteName } from "@octant/contracts";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import {
  createGitCommandEnvironment,
  createHostGitEnvironment,
  runHostGit,
} from "../gitEnvironmentPort";
import { noteIssuedSecret, redactHostSecrets } from "../process/secretRedaction";
import type { ShipCredentialHandles } from "./shipCredentialHandles";

const PUSH_TIMEOUT_MS = 60_000;
const PROBE_TIMEOUT_MS = 5_000;
const MAX_DETAIL_LENGTH = 512;
const REVISION_PATTERN = /^[0-9a-f]{40}$/;

export interface ShipGitPublisherOptions {
  readonly credentialHandles: ShipCredentialHandles;
  readonly runGit?: typeof runHostGit;
  readonly env?: () => NodeJS.ProcessEnv;
  readonly pushTimeoutMs?: number;
}

export type ShipPublishResult =
  | { readonly outcome: "published" }
  | { readonly outcome: "failed"; readonly detail: string };

/**
 * Publishes one reviewed commit directly to a Git remote branch the person
 * already owns. Never invokes a shell, never force-pushes over diverged
 * history, verifies the remote and commit exist before pushing, consumes the
 * single-use credential handle at the moment of use, and redacts every secret
 * from failure details.
 */
export function createShipGitPublisher(options: ShipGitPublisherOptions) {
  const execGit = options.runGit ?? runHostGit;
  const readEnv = options.env ?? (() => process.env);
  const pushTimeoutMs = options.pushTimeoutMs ?? PUSH_TIMEOUT_MS;

  return async (input: {
    readonly checkoutRoot: string;
    readonly remoteName: string;
    readonly branch: string;
    readonly revision: string;
    readonly credentialHandleId: string;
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

    const probeEnv = createGitCommandEnvironment(readEnv());
    const remoteProbe = await runBounded(
      execGit,
      ["-C", canonicalRoot, "remote", "get-url", "--push", "--", input.remoteName],
      probeEnv,
      PROBE_TIMEOUT_MS,
    );
    const remoteUrl = remoteProbe.stdout.trim();
    if (remoteProbe.exitCode !== 0 || remoteUrl.length === 0) {
      return {
        outcome: "failed",
        detail: `Git remote "${input.remoteName}" is not configured on this checkout.`,
      };
    }

    const commitProbe = await runBounded(
      execGit,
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
    );
    if (commitProbe.exitCode !== 0) {
      return {
        outcome: "failed",
        detail: "The reviewed revision no longer exists in this checkout.",
      };
    }

    const pushEnv: NodeJS.ProcessEnv = { ...createHostGitEnvironment(readEnv()) };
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
    const refspec = `${input.revision}:refs/heads/${input.branch}`;
    const result = await runBounded(
      execGit,
      ["-C", canonicalRoot, "push", "--porcelain", "--", input.remoteName, refspec],
      pushEnv,
      pushTimeoutMs,
    );
    if (result.exitCode === 0) return { outcome: "published" };

    return {
      outcome: "failed",
      detail: sanitizeFailureDetail(result.stderr || result.stdout, result.timedOut),
    };
  };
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
