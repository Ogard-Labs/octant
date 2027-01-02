import { execFile, spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { promisify } from "node:util";
import {
  CredentialStoreFailure,
  type CredentialStore,
  type CredentialStoreFailureCause,
} from "./credentialStore";
import type { KeychainServiceFamily } from "./desktopIdentity";
import { isExecutable } from "./executableCheck";

const execFileAsync = promisify(execFile);
export const SECRET_TOOL_PATH = "/usr/bin/secret-tool";
export const SECRET_SERVICE_BUSCTL_PATH = "/usr/bin/busctl";
export const SECRET_SERVICE_ATTRIBUTE = "octant";
/**
 * Replica device signing keys carry their own `service` attribute, so a
 * provider credential lookup naming the same instance UUID never matches one.
 */
export const SECRET_SERVICE_REPLICA_DEVICE_KEY_ATTRIBUTE = "octant.replica-device-keys.v1";
/**
 * Sync buckets' access key pairs carry their own `service` attribute too, so
 * neither a provider credential nor a device key naming the same UUID matches
 * one. `secret-tool store` replaces an item with the same attributes, which is
 * how a person's new key pair replaces the old one.
 */
export const SECRET_SERVICE_REPLICA_STORE_CREDENTIAL_ATTRIBUTE =
  "octant.replica-store-credentials.v1";
/** Public links' owner secrets, apart from provider credentials and sync keys. */
export const SECRET_SERVICE_CANVAS_PUBLIC_SHARE_SECRET_ATTRIBUTE =
  "octant.canvas-public-share-secrets.v1";
/**
 * The secret values a person gives an MCP server they added by hand, keyed by
 * the secret id the server's package references. A person may replace one.
 */
export const SECRET_SERVICE_MCP_SERVER_CREDENTIAL_ATTRIBUTE = "octant.mcp-server-credentials.v1";
/**
 * The API keys a person gives a cloud desktop provider, keyed by the desktop
 * recipe's credential reference. A person may replace one.
 */
export const SECRET_SERVICE_DESKTOP_PROVIDER_CREDENTIAL_ATTRIBUTE =
  "octant.desktop-provider-credentials.v1";
/**
 * The Apple and Google push credentials, and the sealing key, of a hub that
 * sends notifications directly. A person may replace one.
 */
export const SECRET_SERVICE_PUSH_PLATFORM_CREDENTIAL_ATTRIBUTE =
  "octant.push-platform-credentials.v1";
/**
 * The SSH sign-in keys Octant made for registered servers, keyed by server id.
 * The broker signs with one and never returns it.
 */
export const SECRET_SERVICE_SSH_KEY_ATTRIBUTE = "octant.ssh-keys.v1";
/** The API keys a person gives a web search backend. A person may replace one. */
export const SECRET_SERVICE_WEB_SEARCH_CREDENTIAL_ATTRIBUTE = "octant.web-search-credentials.v1";
/**
 * The secrets a person asked Octant to remember for a thread's agent, keyed by
 * an opaque secret id. A person may replace one.
 */
export const SECRET_SERVICE_THREAD_SECRET_CREDENTIAL_ATTRIBUTE =
  "octant.thread-secret-credentials.v1";
/**
 * The API keys a person gives a cloud machine target plugin, keyed by the cloud
 * credential reference. A person may replace one.
 */
export const SECRET_SERVICE_CLOUD_MACHINE_CREDENTIAL_ATTRIBUTE =
  "octant.cloud-machine-credentials.v1";
/**
 * The keys this installation signs its Octant Connect requests with, keyed by
 * the sign-in's key reference.
 */
export const SECRET_SERVICE_CONNECT_KEY_ATTRIBUTE = "octant.connect-keys.v1";
/**
 * Service account tokens for managed 1Password read-only vaults, keyed by an
 * opaque managed account id. Served only inside the broker; no generic
 * credential route reads, lists or exports one.
 */
export const SECRET_SERVICE_ONEPASSWORD_SERVICE_ACCOUNT_ATTRIBUTE =
  "octant.onepassword-service-accounts.v1";
const NAMESPACES = {
  provider: { attribute: SECRET_SERVICE_ATTRIBUTE, label: "Octant provider credential" },
  "replica-device-key": {
    attribute: SECRET_SERVICE_REPLICA_DEVICE_KEY_ATTRIBUTE,
    label: "Octant replica device key",
  },
  "replica-store-credential": {
    attribute: SECRET_SERVICE_REPLICA_STORE_CREDENTIAL_ATTRIBUTE,
    label: "Octant sync bucket key",
  },
  "canvas-public-share-secret": {
    attribute: SECRET_SERVICE_CANVAS_PUBLIC_SHARE_SECRET_ATTRIBUTE,
    label: "Octant public link owner secret",
  },
  "mcp-server-credential": {
    attribute: SECRET_SERVICE_MCP_SERVER_CREDENTIAL_ATTRIBUTE,
    label: "Octant MCP server secret",
  },
  "desktop-provider-credential": {
    attribute: SECRET_SERVICE_DESKTOP_PROVIDER_CREDENTIAL_ATTRIBUTE,
    label: "Octant desktop provider key",
  },
  "push-platform-credential": {
    attribute: SECRET_SERVICE_PUSH_PLATFORM_CREDENTIAL_ATTRIBUTE,
    label: "Octant push credential",
  },
  "ssh-key": {
    attribute: SECRET_SERVICE_SSH_KEY_ATTRIBUTE,
    label: "Octant SSH key",
  },
  "web-search-credential": {
    attribute: SECRET_SERVICE_WEB_SEARCH_CREDENTIAL_ATTRIBUTE,
    label: "Octant web search key",
  },
  "thread-secret-credential": {
    attribute: SECRET_SERVICE_THREAD_SECRET_CREDENTIAL_ATTRIBUTE,
    label: "Octant thread secret",
  },
  "cloud-machine-credential": {
    attribute: SECRET_SERVICE_CLOUD_MACHINE_CREDENTIAL_ATTRIBUTE,
    label: "Octant cloud machine key",
  },
  "cloud-document": {
    attribute: "octant.cloud-documents.v1",
    label: "Octant cloud document grant",
  },
  "storage-vault-key": {
    attribute: "octant.storage-vault-keys.v1",
    label: "Octant private storage key",
  },
  "storage-account-credential": {
    attribute: "octant.storage-account-credentials.v1",
    label: "Octant storage account",
  },
  "connect-key": {
    attribute: SECRET_SERVICE_CONNECT_KEY_ATTRIBUTE,
    label: "Octant Connect key",
  },
  "onepassword-service-account": {
    attribute: SECRET_SERVICE_ONEPASSWORD_SERVICE_ACCOUNT_ATTRIBUTE,
    label: "Octant managed 1Password service account",
  },
} as const;
export type SecretServiceNamespace = keyof typeof NAMESPACES;
export const SECRET_SERVICE_NAMESPACES = Object.keys(
  NAMESPACES,
) as ReadonlyArray<SecretServiceNamespace>;
/**
 * Octant Nightly's own test host names every item `service` with this prefix
 * and its namespace. Secret Service items carry no store scope, so this
 * attribute is what keeps test-data items from ever matching Octant's.
 */
export const SECRET_SERVICE_TEST_DATA_PREFIX = "octant-nightly-test-data.";

/** The `service` value of one namespace's items for one family. */
export function secretServiceAttribute(
  family: KeychainServiceFamily,
  namespace: SecretServiceNamespace,
): string {
  return family === "octant"
    ? NAMESPACES[namespace].attribute
    : `${SECRET_SERVICE_TEST_DATA_PREFIX}${namespace}`;
}
const DEFAULT_TIMEOUT_MS = 2_000;
const MAX_OUTPUT_BYTES = 16 * 1_024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface SecretToolCommandSpec {
  readonly command: string;
  readonly args: readonly string[];
  readonly stdin?: string;
}

export interface SecretToolCommandResult {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface SecretToolCommandLimits {
  readonly maxBytes: number;
  readonly timeoutMs: number;
}

export type SecretToolCommandExecutor = (
  spec: SecretToolCommandSpec,
  limits: SecretToolCommandLimits,
) => Promise<SecretToolCommandResult>;

export interface SecretServiceProbeRunner {
  run(
    command: string,
    args: readonly string[],
  ): Promise<{ readonly stdout: string; readonly stderr: string }>;
}

export interface SecretServiceAvailability {
  readonly available: boolean;
  readonly service: "available" | "unavailable";
  readonly tool: "available" | "unavailable";
}

export async function probeSecretService(
  runner: SecretServiceProbeRunner = defaultProbeRunner,
  executable: (path: string) => Promise<boolean> = isExecutable,
): Promise<SecretServiceAvailability> {
  const service = await probeCommand(runner, SECRET_SERVICE_BUSCTL_PATH, [
    "--user",
    "--no-pager",
    "status",
    "org.freedesktop.secrets",
  ]);
  const tool = await executable(SECRET_TOOL_PATH);
  return {
    available: service && tool,
    service: service ? "available" : "unavailable",
    tool: tool ? "available" : "unavailable",
  };
}

export interface MakeSecretServiceCredentialStoreOptions {
  readonly execute?: SecretToolCommandExecutor;
  readonly timeoutMs?: number;
  readonly namespace?: SecretServiceNamespace;
  /** Octant's items, or Octant Nightly's separate test-data items. */
  readonly family?: KeychainServiceFamily;
}

export function makeSecretServiceCredentialStore(
  options: MakeSecretServiceCredentialStoreOptions = {},
): CredentialStore {
  const execute = options.execute ?? executeSecretTool;
  const limits = {
    maxBytes: MAX_OUTPUT_BYTES,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };
  if (!isAbsolute(SECRET_TOOL_PATH) || limits.timeoutMs <= 0) {
    throw new CredentialStoreFailure("invalid");
  }
  const namespace = options.namespace ?? "provider";
  const family = options.family ?? "octant";
  const serviceAttribute = secretServiceAttribute(family, namespace);
  const label =
    family === "octant"
      ? NAMESPACES[namespace].label
      : `Octant Nightly test data: ${NAMESPACES[namespace].label}`;

  const invoke = async (
    operation: "set" | "has" | "resolve" | "delete",
    providerInstanceId: string,
    credential?: string,
  ): Promise<SecretToolCommandResult> => {
    const normalizedId = normalizeProviderInstanceId(providerInstanceId);
    let spec: SecretToolCommandSpec;
    if (operation === "set") {
      if (credential === undefined || credential.length === 0) {
        throw new CredentialStoreFailure("invalid");
      }
      spec = {
        command: SECRET_TOOL_PATH,
        args: ["store", `--label=${label}`, "service", serviceAttribute, "account", normalizedId],
        // secret-tool store reads until EOF; a trailing newline would be stored.
        stdin: credential,
      };
    } else {
      spec = {
        command: SECRET_TOOL_PATH,
        args: [
          operation === "delete" ? "clear" : "lookup",
          "service",
          serviceAttribute,
          "account",
          normalizedId,
        ],
      };
    }
    try {
      return await execute(spec, limits);
    } catch (error) {
      throw new CredentialStoreFailure("unavailable", executionCause(error));
    }
  };

  return {
    set: async (providerInstanceId, credential) => {
      const result = await invoke("set", providerInstanceId, credential);
      if (result.exitCode !== 0 || result.stdout !== "" || result.stderr !== "") {
        throw commandFailure(result);
      }
    },
    has: async (providerInstanceId) => {
      const result = await invoke("has", providerInstanceId);
      if (result.exitCode !== 0) {
        if (secretStoreCause(result.stderr) === undefined) {
          if (result.stderr === "" || isMissingSecret(result.stderr)) return false;
        }
        throw commandFailure(result);
      }
      // secret-tool lookup prints the secret plus a newline; stored bytes do not include it.
      const credential = result.stdout.endsWith("\n") ? result.stdout.slice(0, -1) : result.stdout;
      if (result.stderr !== "" || credential.length === 0) {
        throw new CredentialStoreFailure("failed");
      }
      return true;
    },
    resolve: async (providerInstanceId) => {
      const result = await invoke("resolve", providerInstanceId);
      if (result.exitCode !== 0) {
        if (
          secretStoreCause(result.stderr) === undefined &&
          (result.stderr === "" || isMissingSecret(result.stderr))
        ) {
          throw new CredentialStoreFailure("missing");
        }
        throw commandFailure(result);
      }
      if (result.stderr !== "") throw new CredentialStoreFailure("failed");
      // secret-tool lookup prints the secret plus a newline; stored bytes do not include it.
      const credential = result.stdout.endsWith("\n") ? result.stdout.slice(0, -1) : result.stdout;
      if (credential.length === 0) throw new CredentialStoreFailure("failed");
      return credential;
    },
    delete: async (providerInstanceId) => {
      const result = await invoke("delete", providerInstanceId);
      if (result.exitCode !== 0 && !isMissingSecret(result.stderr)) {
        throw commandFailure(result);
      }
      if (result.stdout !== "" || (result.stderr !== "" && !isMissingSecret(result.stderr))) {
        throw new CredentialStoreFailure("failed");
      }
    },
  };
}

/**
 * Removes every Octant Nightly test-data item, one namespace at a time. Each
 * `clear` names only a test-data `service` value, so it can never match one
 * of Octant's items. A missing item is not a failure.
 */
export async function clearSecretServiceTestData(
  options: { readonly execute?: SecretToolCommandExecutor; readonly timeoutMs?: number } = {},
): Promise<void> {
  const execute = options.execute ?? executeSecretTool;
  const limits = { maxBytes: MAX_OUTPUT_BYTES, timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS };
  for (const namespace of SECRET_SERVICE_NAMESPACES) {
    let result: SecretToolCommandResult;
    try {
      result = await execute(
        {
          command: SECRET_TOOL_PATH,
          args: ["clear", "service", secretServiceAttribute("octant-nightly-test-data", namespace)],
        },
        limits,
      );
    } catch (error) {
      throw new CredentialStoreFailure("unavailable", executionCause(error));
    }
    if (result.exitCode !== 0 && !isMissingSecret(result.stderr)) throw commandFailure(result);
    if (result.stdout !== "" || (result.stderr !== "" && !isMissingSecret(result.stderr)))
      throw new CredentialStoreFailure("failed");
  }
}

function normalizeProviderInstanceId(providerInstanceId: string): string {
  const normalized = providerInstanceId.toLowerCase();
  if (!UUID_PATTERN.test(normalized)) throw new CredentialStoreFailure("invalid");
  return normalized;
}

async function probeCommand(
  runner: SecretServiceProbeRunner,
  command: string,
  args: readonly string[],
): Promise<boolean> {
  try {
    const result = await runner.run(command, args);
    return result.stdout.trim() !== "" && result.stderr.trim() === "";
  } catch {
    return false;
  }
}

function commandFailure(result: SecretToolCommandResult): CredentialStoreFailure {
  if (isSecretStoreUnavailable(result.stderr)) {
    return new CredentialStoreFailure("unavailable", secretStoreCause(result.stderr));
  }
  return new CredentialStoreFailure("failed");
}

function isMissingSecret(stderr: string): boolean {
  return /no (?:such|matching) secret|not found/i.test(stderr);
}

/**
 * What the keyring said about why it refused. A locked collection, a session
 * whose login keyring was never created, a service nobody started, a denied
 * caller and a missing tool each read as the same generic refusal unless the
 * cause is kept; the person's remedy differs for each.
 *
 * The order matters: a locked or missing collection names the service's own
 * object path, so it is read before the words that mean no service answers.
 */
function secretStoreCause(stderr: string): CredentialStoreFailureCause | undefined {
  if (/locked|unlock/i.test(stderr)) return "locked";
  if (/does not exist|no such (?:object|collection)|nosuchobject/i.test(stderr)) {
    return "no-login-collection";
  }
  if (
    /permission denied|access ?denied|not permitted|not allowed|org\.freedesktop\.dbus\.error\.accessdenied/i.test(
      stderr,
    )
  ) {
    return "denied";
  }
  if (
    /serviceunknown|not provided by any \.service|namehasnoowner|name has no owner|not activatable|cannot autolaunch|d-bus|dbus|session bus|could not connect|failed to connect|connection refused|no such file or directory|org\.freedesktop\.secrets/i.test(
      stderr,
    )
  ) {
    return "no-service";
  }
  return undefined;
}

/**
 * A failed launch, not a refusal: the program is not installed, or it started
 * and never answered inside the limit (a keyring waiting on a prompt nobody
 * can see, or a session bus nothing serves).
 */
function executionCause(error: unknown): CredentialStoreFailureCause | undefined {
  const code =
    typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  const message = error instanceof Error ? error.message : "";
  if (code === "ENOENT" || code === "EACCES" || /ENOENT/.test(message)) return "no-tool";
  if (/timed out/i.test(message)) return "timed-out";
  return undefined;
}

function isSecretStoreUnavailable(stderr: string): boolean {
  return secretStoreCause(stderr) !== undefined || /service|collection|keyring/i.test(stderr);
}

const defaultProbeRunner: SecretServiceProbeRunner = {
  run: async (command, args) =>
    execFileAsync(command, [...args], {
      shell: false,
      timeout: DEFAULT_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
      env: { ...process.env, LC_ALL: "C" },
    }),
};

const executeSecretTool: SecretToolCommandExecutor = (spec, limits) =>
  new Promise((resolve, reject) => {
    const child = spawn(spec.command, [...spec.args], {
      shell: false,
      env: { ...process.env, LC_ALL: "C" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (result: SecretToolCommandResult): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      fail(new Error("secret-tool timed out"));
    }, limits.timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
      if (Buffer.byteLength(stdout) > limits.maxBytes) {
        child.kill("SIGKILL");
        fail(new Error("secret-tool output exceeded the bound"));
      }
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
      if (Buffer.byteLength(stderr) > limits.maxBytes) {
        child.kill("SIGKILL");
        fail(new Error("secret-tool diagnostics exceeded the bound"));
      }
    });
    child.once("error", (error) => fail(error));
    child.once("close", (exitCode) => {
      clearTimeout(timer);
      finish({ exitCode, stdout, stderr });
    });
    child.stdin?.on("error", fail);
    if (spec.stdin === undefined) {
      child.stdin?.end();
    } else {
      child.stdin?.end(spec.stdin);
    }
  });
