/**
 * The cloud machine target contribution.
 *
 * A target creates, describes, suspends, resumes and destroys a machine in the
 * person's own cloud account, and reports the SSH endpoint the host's existing
 * server Project connection uses, with the machine's SSH host keys as the
 * provider reports them, which the host pins for that server. It may report
 * the provider's own hourly cost; it never estimates one. Canonical:
 * docs/design/server-projects.md § Machines in the person's cloud account.
 *
 * A target never receives a secret. The host resolves the person's credential
 * reference through its credential broker at each act and hands the target a
 * purpose-scoped handle; the target names that handle to the broker and never
 * sees the value. Whether a target is offered at all, and whether an act may
 * run, are host decisions: the target is only the port that talks to one
 * provider.
 */
import type {
  CloudMachineDescription,
  CloudMachineRecipe,
  CloudMachineSshEndpoint,
} from "@octant/contracts/cloud-machines";

export {
  CloudCredentialReference,
  CloudMachineDescription,
  CloudMachineHourlyCost,
  CloudMachineRecipe,
  CloudMachineSshEndpoint,
  CloudMachineTargetId,
  decodeCloudMachineRecipe,
  SshHostPublicKey,
} from "@octant/contracts/cloud-machines";
export { CloudMachineState } from "@octant/contracts/server-projects";

export const CLOUD_MACHINE_TARGET_CONTRIBUTION_KIND = "cloud-machine-target" as const;
export type CloudMachineTargetContributionKind = typeof CLOUD_MACHINE_TARGET_CONTRIBUTION_KIND;

/** A handle the credential broker issued for one act on one target; opaque to the target. */
export interface CloudCredentialHandle {
  readonly handleId: string;
}

/**
 * Why the provider declined. A refusal asserts nothing was created or
 * changed; a target that cannot tell must throw instead, and the host records
 * the act as uncertain.
 */
export type CloudMachineTargetRefusal =
  | "credential-refused"
  | "recipe-refused"
  | "quota-exceeded"
  | "wrong-state";

export type CloudMachineCreateResult =
  | {
      readonly status: "created";
      /**
       * Resolved once the machine answers on its endpoint. The endpoint's
       * `hostKeys` should be the keys the provider read from the machine
       * itself (its console or metadata), never keys gathered by connecting
       * to it, which would pin whatever answered.
       */
      readonly machine: CloudMachineDescription & { readonly endpoint: CloudMachineSshEndpoint };
    }
  | {
      readonly status: "refused";
      readonly reason: CloudMachineTargetRefusal;
      readonly detail: string;
    };

export type CloudMachineActResult =
  | { readonly status: "accepted"; readonly machine: CloudMachineDescription }
  | { readonly status: "missing" }
  | {
      readonly status: "refused";
      readonly reason: CloudMachineTargetRefusal;
      readonly detail: string;
    };

export interface CloudMachineActInput {
  readonly providerMachineId: string;
  readonly credential: CloudCredentialHandle;
  /**
   * The machine's Octant-kept OpenSSH public key line, when the host made one
   * for this machine. Passed on `resume` and `describe` so a provider that
   * boots a fresh instance on resume (including one that finishes booting
   * asynchronously after `resume` returns) can install this key again before
   * reporting the machine running.
   */
  readonly sshPublicKey?: string;
}

export interface CloudMachineFindInput {
  readonly requestId: string;
  readonly name: string;
  readonly credential: CloudCredentialHandle;
  readonly sshPublicKey?: string;
}

export interface CloudMachineTarget {
  readonly kind: CloudMachineTargetContributionKind;
  /**
   * HTTPS host names the target's provider API lives on (exact host or
   * `*.domain`). The host's HTTPS port refuses every call to any other host
   * before resolving a credential handle.
   */
  readonly hosts?: ReadonlyArray<string>;
  readonly create: (input: {
    /**
     * The host's own id for this creation, journaled before the call. The
     * target must put it on the machine in the same request that creates it,
     * so `find` can recover a machine whose answer was lost.
     */
    readonly requestId: string;
    readonly name: string;
    /**
     * Without `recipe.environment` the target must keep the account's secrets
     * and sign-ins off the machine, whatever the provider does by default.
     */
    readonly recipe: CloudMachineRecipe;
    readonly credential: CloudCredentialHandle;
    /**
     * An OpenSSH public key line (`ssh-ed25519 ...`) the host made for this
     * machine when the credential broker's SSH key namespace is available.
     * Targets that install SSH keys via their provider API should authorize
     * this key so the machine connects with `octant-key` sign-in without
     * requiring the person's local SSH agent.
     */
    readonly sshPublicKey?: string;
  }) => Promise<CloudMachineCreateResult>;
  /**
   * Looks for the machine `create` made for `requestId`, and changes nothing
   * but the machine's own SSH sign-in. `accepted` carries the endpoint only
   * when the machine is ready to connect. `missing` asserts that the provider
   * lists no machine that could be this one; a target that cannot tell refuses
   * or throws.
   */
  readonly find: (input: CloudMachineFindInput) => Promise<CloudMachineActResult>;
  readonly describe: (input: CloudMachineActInput) => Promise<CloudMachineActResult>;
  readonly suspend: (input: CloudMachineActInput) => Promise<CloudMachineActResult>;
  readonly resume: (input: CloudMachineActInput) => Promise<CloudMachineActResult>;
  /** Irreversible, and ends what the person's account pays for. */
  readonly destroy: (input: CloudMachineActInput) => Promise<CloudMachineActResult>;
}

/**
 * How the host attaches a cloud account's credential to one HTTPS call. The
 * target names only the purpose-scoped handle it received for the current act
 * and the header its provider reads; the host resolves the value from the
 * broker and sets it, so the target never sees the secret.
 */
export interface CloudMachineHttpsCredential {
  readonly handle: CloudCredentialHandle;
  readonly header: string;
  readonly scheme?: "Bearer";
}

export interface CloudMachineHttpsRequest {
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
  readonly credential?: CloudMachineHttpsCredential;
  /** The most response bytes this call needs. The host's own bound still applies. */
  readonly maxResponseBytes: number;
  readonly signal?: AbortSignal;
}

/**
 * `answered` is any HTTP status, error statuses included; the body is read
 * whole and bounded. `refused` is the host declining before anything left:
 * a host the target did not declare, a handle not active for this target, a
 * missing credential, a body over the bound, or a header or method the host
 * will not send.
 */
export type CloudMachineHttpsResult =
  | {
      readonly status: "answered";
      readonly httpStatus: number;
      /** Response headers, names lower-cased. */
      readonly headers: Readonly<Record<string, string>>;
      readonly body: Uint8Array;
    }
  | {
      readonly status: "refused";
      readonly reason:
        | "host-not-declared"
        | "credential-not-permitted"
        | "credential-missing"
        | "request-too-large"
        | "request-invalid";
    }
  | {
      readonly status: "failed";
      readonly reason: "unreachable" | "timed-out" | "redirected" | "response-too-large";
    }
  | { readonly status: "cancelled" };

/**
 * The capability-scoped port a cloud machine target receives in place of
 * network access. It reaches only HTTPS on the default port of a host the
 * target declares, never follows a redirect, bounds every call in time and
 * bytes, and attaches a credential only for an active handle issued to this
 * target. A target imports no network module of its own.
 */
export interface CloudMachineHttpsPort {
  readonly request: (request: CloudMachineHttpsRequest) => Promise<CloudMachineHttpsResult>;
}

/**
 * Whether a call may go to `url`: HTTPS, on the default port, with no
 * credentials in the URL, to one of `hosts`. `*.example.com` matches every
 * subdomain of `example.com`, never `example.com` itself.
 */
export function cloudMachineHostDeclared(url: string, hosts: ReadonlyArray<string>): boolean {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  if (target.protocol !== "https:" || target.port !== "") return false;
  if (target.username !== "" || target.password !== "") return false;
  const hostname = target.hostname.toLowerCase();
  return hosts.some((entry) => {
    const host = entry.toLowerCase();
    if (host.startsWith("*.")) {
      const domain = host.slice(2);
      return hostname.endsWith(`.${domain}`);
    }
    return hostname === host;
  });
}
