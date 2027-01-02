import {
  createCloudDocumentOAuth,
  handleDocumentGrantRoute,
  type CloudDocumentOAuth,
} from "./cloudDocumentOAuth";
import type { CloudDocumentStorage } from "./cloudDocumentOAuthStore";
import { nodeAwsProfilePorts, type AwsProfilePorts } from "./awsProfileCredentials";
import { Schema } from "effect";
import {
  CredentialRequestReference,
  ManagedCredentialReadRequest,
} from "@octant/contracts/credential-request";
import { decodeSecretStoreBrowseStep } from "@octant/contracts/secret-stores";
import { type ManagedOnePasswordStore } from "./managedOnePasswordStore";
import { decodeCommandCredentialHostRequest } from "@octant/contracts/command-credentials";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  decodeBrowserCredentialHostCommand,
  decodeBrowserCredentialHostResult,
  type BrowserCredentialHostCommand,
  type BrowserCredentialHostResult,
} from "@octant/contracts/browser-credential-use";
import { createServer, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { ensureSshKey, signSshLogin, sshPublicKey } from "./sshKeyBroker";
import { isExactHttpsOrigin } from "./onePasswordBrowserCandidates";
import {
  CredentialPurgeFailure,
  CredentialStoreFailure,
  type CredentialPurgeStore,
  type CredentialStore,
} from "./credentialStore";
import {
  createCloudIamRuntime,
  handleCloudIamBrokerRoute,
  isCloudIamGrantMaterial,
  type CloudIamRuntime,
} from "./cloudIam";
import {
  decodeLinkedSecretPointer,
  encodeLinkedSecretPointer,
  isLinkedSecretMaterial,
  isLinkedSecretStoreKind,
  type LinkedSecretStores,
} from "./linkedSecretStores";
import {
  createGoogleCliSessions,
  handleGoogleCliBrokerRoute,
  type GoogleCliSessions,
} from "./googleCliSessions";
import {
  createAwsCliSessions,
  handleAwsCliBrokerRoute,
  type AwsCliSessions,
} from "./awsCliSessions";
import {
  createHostOAuthRuntime,
  handleHostOAuthBrokerRoute,
  isHostOAuthGrantMaterial,
  type HostOAuthRuntime,
} from "./hostOAuth";

// A purge request may carry the bounded set of 128 canonical UUIDs accepted by
// the native helper. Keep the broker limit aligned with that helper protocol;
// the exact JSON shape and item bound below still prevent this loopback service
// from becoming a general large-body endpoint.
const BODY_LIMIT = 16 * 1_024;
const TOKEN_HEADER = "x-octant-credential-broker-token";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ROUTES = new Set([
  "/v1/secret-stores/command-use",
  "/v1/secret-stores/request-card-read",
  "/v1/secret-stores/browse",
  "/v1/credentials/has",
  "/v1/credentials/resolve",
  "/v1/credentials/set",
  "/v1/credentials/delete",
  "/v1/credentials/purge",
  "/v1/replica-device-keys/has",
  "/v1/replica-device-keys/resolve",
  "/v1/replica-device-keys/set",
  "/v1/replica-device-keys/delete",
  "/v1/replica-store-credentials/has",
  "/v1/replica-store-credentials/resolve",
  "/v1/replica-store-credentials/set",
  "/v1/replica-store-credentials/delete",
  "/v1/canvas-public-share-secrets/has",
  "/v1/canvas-public-share-secrets/resolve",
  "/v1/canvas-public-share-secrets/set",
  "/v1/canvas-public-share-secrets/delete",
  "/v1/mcp-server-credentials/has",
  "/v1/mcp-server-credentials/resolve",
  "/v1/mcp-server-credentials/set",
  "/v1/mcp-server-credentials/delete",
  "/v1/desktop-provider-credentials/has",
  "/v1/desktop-provider-credentials/resolve",
  "/v1/desktop-provider-credentials/set",
  "/v1/desktop-provider-credentials/delete",
  "/v1/push-platform-credentials/has",
  "/v1/push-platform-credentials/resolve",
  "/v1/push-platform-credentials/set",
  "/v1/push-platform-credentials/delete",
  "/v1/web-search-credentials/has",
  "/v1/web-search-credentials/resolve",
  "/v1/web-search-credentials/set",
  "/v1/web-search-credentials/delete",
  "/v1/thread-secret-credentials/has",
  "/v1/thread-secret-credentials/resolve",
  "/v1/thread-secret-credentials/set",
  "/v1/thread-secret-credentials/delete",
  "/v1/cloud-machine-credentials/has",
  "/v1/cloud-machine-credentials/resolve",
  "/v1/cloud-machine-credentials/set",
  "/v1/cloud-machine-credentials/delete",
  "/v1/connect-keys/has",
  "/v1/connect-keys/resolve",
  "/v1/connect-keys/set",
  "/v1/connect-keys/delete",
  "/v1/storage-vault/key",
  "/v1/storage-account-credentials/has",
  "/v1/storage-account-credentials/resolve",
  "/v1/storage-account-credentials/set",
  "/v1/storage-account-credentials/delete",
  "/v1/ssh-keys/ensure",
  "/v1/ssh-keys/public",
  "/v1/ssh-keys/sign",
  "/v1/ssh-keys/delete",
  "/v1/secret-stores/status",
  "/v1/secret-stores/link",
  "/v1/secret-stores/unlink",
  "/v1/secret-stores/check",
  "/v1/secret-stores/browser-metadata",
  "/v1/secret-stores/browser-candidates",
  "/v1/secret-stores/browser-fill",
  "/v1/secret-stores/point",
  "/v1/secret-stores/reference",
  "/v1/secret-stores/clear",
  "/v1/secret-stores/restore",
  "/v1/cloud-cli/google/reference",
  "/v1/cloud-cli/google/point",
  "/v1/cloud-cli/google/restore",
  "/v1/cloud-cli/google/clear",
  "/v1/cloud-cli/google/session",
  "/v1/cloud-cli/aws/reference",
  "/v1/cloud-cli/aws/point",
  "/v1/cloud-cli/aws/restore",
  "/v1/cloud-cli/aws/clear",
  "/v1/cloud-cli/aws/session",
  "/v1/cloud-documents/start",
  "/v1/cloud-documents/status",
  "/v1/cloud-documents/receipt",
  "/v1/cloud-documents/cancel",
  "/v1/cloud-documents/list",
  "/v1/cloud-documents/access",
  "/v1/cloud-documents/disconnect",
  "/v1/oauth/begin",
  "/v1/oauth/cancel",
  "/v1/oauth/relay",
  "/v1/oauth/status",
  "/v1/oauth/refresh",
  "/v1/oauth/access",
  "/v1/oauth/github-actions-source",
  "/v1/oauth/revoke",
  "/v1/cloud-iam/begin",
  "/v1/cloud-iam/connect",
  "/v1/cloud-iam/status",
  "/v1/cloud-iam/sign",
  "/v1/cloud-iam/revoke",
  "/v1/managed-onepassword/status",
  "/v1/managed-onepassword/configure",
  "/v1/managed-onepassword/remove",
  "/v1/managed-onepassword/list-items",
  "/v1/managed-onepassword/save-binding",
  "/v1/managed-onepassword/remove-binding",
  "/v1/managed-onepassword/bindings-for-operation",
  "/v1/managed-onepassword/verify-binding",
  "/v1/managed-onepassword/read-operation",
]);
const SECRET_STORE_PREFIX = "/v1/secret-stores/";
const MANAGED_ONEPASSWORD_PREFIX = "/v1/managed-onepassword/";
const GOOGLE_CLI_PREFIX = "/v1/cloud-cli/google/";
const AWS_CLI_PREFIX = "/v1/cloud-cli/aws/";
const REPLICA_DEVICE_KEY_PREFIX = "/v1/replica-device-keys/";
const REPLICA_STORE_CREDENTIAL_PREFIX = "/v1/replica-store-credentials/";
const CANVAS_PUBLIC_SHARE_SECRET_PREFIX = "/v1/canvas-public-share-secrets/";
const MCP_SERVER_CREDENTIAL_PREFIX = "/v1/mcp-server-credentials/";
const DESKTOP_PROVIDER_CREDENTIAL_PREFIX = "/v1/desktop-provider-credentials/";
const PUSH_PLATFORM_CREDENTIAL_PREFIX = "/v1/push-platform-credentials/";
const WEB_SEARCH_CREDENTIAL_PREFIX = "/v1/web-search-credentials/";
const THREAD_SECRET_CREDENTIAL_PREFIX = "/v1/thread-secret-credentials/";
const CLOUD_MACHINE_CREDENTIAL_PREFIX = "/v1/cloud-machine-credentials/";
const CONNECT_KEY_PREFIX = "/v1/connect-keys/";
const STORAGE_ACCOUNT_PREFIX = "/v1/storage-account-credentials/";
const SSH_KEY_PREFIX = "/v1/ssh-keys/";
/** A login request an SSH client asks to sign, base64: a few hundred bytes. */
const MAX_SSH_SIGN_DATA_BYTES = 8 * 1_024;
type NamespacedIdField = "instanceId" | "credentialRef" | "secretId";
const MAX_CREDENTIAL_BYTES = 12 * 1_024;
const PURGE_FAILURE_STATUS: Readonly<Record<CredentialPurgeFailure["category"], number>> = {
  locked: 423,
  unavailable: 503,
  indeterminate: 500,
  failed: 500,
};

interface LinkedBrokerStores {
  readonly stores: LinkedSecretStores;
  readonly awsCli: AwsCliSessions;
  readonly googleCli: GoogleCliSessions;
  readonly browserFill?: BrowserCredentialFillHostPort;
}

export interface BrowserCredentialFillHostPort {
  readonly execute: (command: BrowserCredentialHostCommand) => Promise<BrowserCredentialHostResult>;
  readonly close: () => void;
}

export interface CredentialBroker {
  readonly url: string;
  readonly token: string;
  readonly close: () => Promise<void>;
  readonly fetchForTest: (request: Request, peerAddress?: string) => Promise<Response>;
}

export async function startCredentialBroker(
  store: CredentialStore,
  purgeStore?: CredentialPurgeStore,
  oauth?: {
    readonly fetch?: typeof fetch;
    readonly now?: () => number;
    readonly timeoutMs?: number;
    readonly sleep?: (ms: number) => Promise<void>;
    readonly awsProfiles?: Omit<
      AwsProfilePorts,
      "mintSsoRoleCredentials" | "assumeRole" | "assumeRoleWithWebIdentity" | "now"
    >;
  },
  /**
   * Replica device signing keys, in their own credential namespace. They are
   * served only on `/v1/replica-device-keys/*`; the provider routes reach a
   * different store, so a provider instance with the same UUID can never
   * read, replace, or delete one.
   */
  replicaDeviceKeys?: CredentialStore,
  /**
   * The access key pairs of sync buckets, in a credential namespace of their
   * own. They are served only on `/v1/replica-store-credentials/*`, keyed by
   * the settings' credential reference, so neither a provider instance nor a
   * replica device key with the same UUID can reach one. Unlike a device key,
   * a key pair can be replaced when a person enters a new one.
   */
  replicaStoreCredentials?: CredentialStore,
  /**
   * Public links' owner secrets, served only on
   * `/v1/canvas-public-share-secrets/*` and keyed by the link's credential
   * reference, so no provider, device key, or sync key can reach one.
   */
  canvasPublicShareSecrets?: CredentialStore,
  /**
   * The secret values a person gives an MCP server they added by hand (a
   * header, an environment variable), in a credential namespace of their own.
   * They are served only on `/v1/mcp-server-credentials/*`, keyed by the secret id
   * the package references, so no provider instance, device key, or bucket
   * key pair with the same UUID can reach one.
   */
  mcpServerCredentials?: CredentialStore,
  /**
   * The API keys a person gives a cloud desktop provider for a Project's
   * desktop recipe, in a credential namespace of their own. They are served
   * only on `/v1/desktop-provider-credentials/*`, keyed by the recipe's
   * credential reference, so no model provider, device key, or other secret
   * with the same UUID can reach one, and a desktop driver can reach no other.
   */
  desktopProviderCredentials?: CredentialStore,
  /**
   * The Apple and Google push credentials and the sealing key a hub that sends
   * notifications directly holds, in a credential namespace of their own. They
   * are served only on `/v1/push-platform-credentials/*`, so no provider,
   * device key, or other secret with the same UUID can reach one.
   */
  pushPlatformCredentials?: CredentialStore,
  /**
   * The external secret stores a person linked. A provider key or connector
   * credential may then hold a pointer to an item in one, and the resolve
   * routes of those two namespaces follow it at use. No other namespace can
   * hold a pointer, and no route returns one.
   */
  linkedSecretStores?: LinkedSecretStores,
  /**
   * SSH sign-in keys Octant made for registered servers, keyed by server id,
   * in a credential namespace of their own. They are served only on
   * `/v1/ssh-keys/*`, and no route returns one: the broker gives out a key's
   * public line and signs a login request for that key, nothing else.
   */
  sshKeys?: CredentialStore,
  browserFill?: BrowserCredentialFillHostPort,
  /**
   * The API keys a person gives a web search backend, in a credential
   * namespace of their own. They are served only on
   * `/v1/web-search-credentials/*`, keyed by the backend entry's credential
   * reference, so no model provider or other secret with the same UUID can
   * reach one, and a search backend can reach no other.
   */
  webSearchCredentials?: CredentialStore,
  /**
   * The secrets a person chose to have Octant remember for a thread's agent,
   * in a credential namespace of their own. They are served only on
   * `/v1/thread-secret-credentials/*`, keyed by an opaque secret id, so no
   * provider, connector, search key or other secret with the same UUID can
   * read, replace or delete one.
   */
  threadSecretCredentials?: CredentialStore,
  /**
   * The API keys a person gives a cloud machine target plugin, in a credential
   * namespace of their own. They are served only on
   * `/v1/cloud-machine-credentials/*`, keyed by the cloud credential reference,
   * so no model provider, desktop provider, or other secret with the same UUID
   * can read, replace, or delete one.
   */
  cloudMachineCredentials?: CredentialStore,
  /**
   * The key this installation signs its Octant Connect requests with, in a
   * credential namespace of its own. It is served only on
   * `/v1/connect-keys/*`, keyed by the sign-in's key reference, so no other
   * secret with the same UUID can stand in for it.
   */
  connectKeys?: CredentialStore,
  /** Document refresh grants are never available on a generic credential route. */
  documentStorage?: CloudDocumentStorage,
  /** Separate native stores for the installation key and explicitly remembered accounts. */
  storageVault?: {
    readonly store: CredentialStore;
    readonly accounts: CredentialStore;
    readonly installationId: string;
  },
  /**
   * Separate managed 1Password Service Account store. Keeps its token in its
   * own broker-only OS namespace and never falls back to the interactive `op` CLI.
   */
  managedOnePassword?: ManagedOnePasswordStore,
): Promise<CredentialBroker> {
  const token = randomBytes(32).toString("base64url");
  const vault = storageVault && {
    key: createVaultKeyReader(storageVault.store, storageVault.installationId),
    accounts: storageAccounts(storageVault.accounts, storageVault.installationId),
  };
  const documents =
    documentStorage === undefined
      ? undefined
      : createCloudDocumentOAuth({
          ...documentStorage,
          ...(oauth?.fetch === undefined ? {} : { fetch: oauth.fetch }),
          ...(oauth?.now === undefined ? {} : { now: oauth.now }),
          ...(oauth?.timeoutMs === undefined ? {} : { timeoutMs: oauth.timeoutMs }),
        });
  const runtime = createHostOAuthRuntime({
    store,
    ...(mcpServerCredentials === undefined
      ? {}
      : {
          resolveClientSecret: async (secretRef: string) => {
            const material = await mcpServerCredentials.resolve(secretRef);
            if (!isLinkedSecretMaterial(material)) return material;
            const pointer = decodeLinkedSecretPointer(material);
            if (pointer === undefined || linkedSecretStores === undefined)
              throw new CredentialStoreFailure("unavailable");
            const result = await linkedSecretStores.read(pointer.store, pointer.reference);
            if (result.status !== "read") throw new CredentialStoreFailure("unavailable");
            return result.value;
          },
        }),
    ...(oauth?.fetch === undefined ? {} : { fetch: oauth.fetch }),
    ...(oauth?.now === undefined ? {} : { now: oauth.now }),
    ...(oauth?.timeoutMs === undefined ? {} : { timeoutMs: oauth.timeoutMs }),
    ...(oauth?.sleep === undefined ? {} : { sleep: oauth.sleep }),
  });
  // The cloud signer shares the store, the network, and the clock with the
  // OAuth runner: a cloud grant is one more entry the raw resolve refuses.
  const cloudIam = createCloudIamRuntime({
    store,
    profiles: oauth?.awsProfiles ?? nodeAwsProfilePorts(),
    ...(oauth?.fetch === undefined ? {} : { fetch: oauth.fetch }),
    ...(oauth?.now === undefined ? {} : { now: oauth.now }),
    ...(oauth?.sleep === undefined ? {} : { sleep: oauth.sleep }),
  });
  // The AWS command line's sessions read the linked stores' items, so they
  // exist only where a store can be linked.
  const linked =
    linkedSecretStores === undefined
      ? undefined
      : {
          stores: linkedSecretStores,
          googleCli: createGoogleCliSessions({
            linked: linkedSecretStores,
            ...(oauth?.fetch === undefined ? {} : { fetch: oauth.fetch }),
            ...(oauth?.now === undefined ? {} : { now: oauth.now }),
            ...(oauth?.timeoutMs === undefined ? {} : { timeoutMs: oauth.timeoutMs }),
          }),
          ...(browserFill === undefined ? {} : { browserFill }),
          awsCli: createAwsCliSessions({
            linked: linkedSecretStores,
            ...(oauth?.fetch === undefined ? {} : { fetch: oauth.fetch }),
            ...(oauth?.now === undefined ? {} : { now: oauth.now }),
          }),
        };
  let brokerUrl: string | undefined;
  const server = createServer((incoming, outgoing) => {
    const abortController = new AbortController();
    const onDisconnect = () => {
      if (!outgoing.writableEnded) abortController.abort();
    };
    incoming.once("aborted", onDisconnect);
    outgoing.once("close", onDisconnect);
    const cleanupDisconnect = () => {
      incoming.off("aborted", onDisconnect);
      outgoing.off("close", onDisconnect);
    };
    void handleIncoming(
      incoming,
      brokerUrl,
      token,
      store,
      purgeStore,
      runtime,
      cloudIam,
      documents,
      replicaDeviceKeys,
      replicaStoreCredentials,
      canvasPublicShareSecrets,
      mcpServerCredentials,
      desktopProviderCredentials,
      pushPlatformCredentials,
      linked,
      sshKeys,
      webSearchCredentials,
      threadSecretCredentials,
      cloudMachineCredentials,
      connectKeys,
      vault,
      managedOnePassword,
      abortController.signal,
    ).then(
      ({ destroyIncoming, response }) => {
        cleanupDisconnect();
        if (outgoing.destroyed || outgoing.writableEnded) return;
        const headers: Record<string, string> = {};
        response.headers.forEach((value, name) => {
          headers[name] = value;
        });
        outgoing.writeHead(response.status, headers);
        outgoing.end(Buffer.from(response.body), () => {
          if (destroyIncoming) incoming.destroy();
        });
      },
      () => {
        cleanupDisconnect();
        if (outgoing.destroyed || outgoing.writableEnded) return;
        outgoing.writeHead(500, { "content-type": "application/json" });
        outgoing.end(JSON.stringify({ error: "credential-broker-unavailable" }));
      },
    );
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(0, "127.0.0.1");
  });

  const address = server.address() as AddressInfo | null;
  if (address === null) {
    server.close();
    throw new Error("Octant credential broker is unavailable.");
  }
  brokerUrl = `http://127.0.0.1:${address.port}/`;
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    if (closing !== undefined) return closing;
    closing = (async () => {
      linked?.googleCli.forget();
      browserFill?.close();
      managedOnePassword?.close();
      try {
        await Promise.all([runtime.close(), documents?.close()]);
      } finally {
        try {
          await cloudIam.close();
        } finally {
          await new Promise<void>((resolve, reject) => {
            if (!server.listening) {
              resolve();
              return;
            }
            server.close((error) => (error === undefined ? resolve() : reject(error)));
            server.closeAllConnections();
          });
        }
      }
    })();
    return closing;
  };

  return Object.freeze({
    url: brokerUrl,
    token,
    close,
    fetchForTest: (request: Request, peerAddress = "127.0.0.1") =>
      handleBrokerRequest(
        request,
        peerAddress,
        token,
        store,
        purgeStore,
        runtime,
        cloudIam,
        documents,
        replicaDeviceKeys,
        replicaStoreCredentials,
        canvasPublicShareSecrets,
        mcpServerCredentials,
        desktopProviderCredentials,
        pushPlatformCredentials,
        linked,
        sshKeys,
        webSearchCredentials,
        threadSecretCredentials,
        cloudMachineCredentials,
        connectKeys,
        vault,
        managedOnePassword,
      ),
  });
}

async function handleIncoming(
  incoming: IncomingMessage,
  brokerUrl: string | undefined,
  token: string,
  store: CredentialStore,
  purgeStore: CredentialPurgeStore | undefined,
  runtime: HostOAuthRuntime,
  cloudIam: CloudIamRuntime,
  documents: CloudDocumentOAuth | undefined,
  replicaDeviceKeys: CredentialStore | undefined,
  replicaStoreCredentials: CredentialStore | undefined,
  canvasPublicShareSecrets: CredentialStore | undefined,
  mcpServerCredentials: CredentialStore | undefined,
  desktopProviderCredentials: CredentialStore | undefined,
  pushPlatformCredentials: CredentialStore | undefined,
  linked: LinkedBrokerStores | undefined,
  sshKeys: CredentialStore | undefined,
  webSearchCredentials: CredentialStore | undefined,
  threadSecretCredentials: CredentialStore | undefined,
  cloudMachineCredentials: CredentialStore | undefined,
  connectKeys: CredentialStore | undefined,
  vault: StorageVaultBroker | undefined,
  managedOnePassword: ManagedOnePasswordStore | undefined,
  signal: AbortSignal,
): Promise<{ destroyIncoming: boolean; response: ResponseData }> {
  if (brokerUrl === undefined) throw new Error("unavailable");
  const headers = requestHeaders(incoming.headers);
  if (!isAuthorized(incoming.socket.remoteAddress ?? "", headers, token)) {
    return {
      destroyIncoming: true,
      response: await responseData(failure("unauthorized", 401)),
    };
  }
  const body = await readIncomingBody(incoming);
  if (body.kind === "too-large") {
    return { destroyIncoming: true, response: await responseData(failure("too-large", 413)) };
  }
  const method = incoming.method ?? "GET";
  const request = new Request(new URL(incoming.url ?? "/", brokerUrl), {
    method,
    headers,
    signal,
    ...(method === "GET" || method === "HEAD" ? {} : { body: Uint8Array.from(body.value) }),
  });
  return {
    destroyIncoming: false,
    response: await responseData(
      await handleBrokerRequest(
        request,
        incoming.socket.remoteAddress ?? "",
        token,
        store,
        purgeStore,
        runtime,
        cloudIam,
        documents,
        replicaDeviceKeys,
        replicaStoreCredentials,
        canvasPublicShareSecrets,
        mcpServerCredentials,
        desktopProviderCredentials,
        pushPlatformCredentials,
        linked,
        sshKeys,
        webSearchCredentials,
        threadSecretCredentials,
        cloudMachineCredentials,
        connectKeys,
        vault,
        managedOnePassword,
      ),
    ),
  };
}

async function handleBrokerRequest(
  request: Request,
  peerAddress: string,
  token: string,
  store: CredentialStore,
  purgeStore: CredentialPurgeStore | undefined,
  runtime: HostOAuthRuntime,
  cloudIam: CloudIamRuntime,
  documents: CloudDocumentOAuth | undefined,
  replicaDeviceKeys: CredentialStore | undefined,
  replicaStoreCredentials: CredentialStore | undefined,
  canvasPublicShareSecrets: CredentialStore | undefined,
  mcpServerCredentials: CredentialStore | undefined,
  desktopProviderCredentials: CredentialStore | undefined,
  pushPlatformCredentials: CredentialStore | undefined,
  linked: LinkedBrokerStores | undefined,
  sshKeys: CredentialStore | undefined,
  webSearchCredentials: CredentialStore | undefined,
  threadSecretCredentials: CredentialStore | undefined,
  cloudMachineCredentials: CredentialStore | undefined,
  connectKeys: CredentialStore | undefined,
  vault: StorageVaultBroker | undefined,
  managedOnePassword: ManagedOnePasswordStore | undefined,
): Promise<Response> {
  const url = new URL(request.url);
  if (!isAuthorized(peerAddress, request.headers, token)) {
    return failure("unauthorized", 401);
  }
  if (!ROUTES.has(url.pathname)) return failure("not-found", 404);
  if (request.method !== "POST") return failure("method-not-allowed", 405);
  if (url.search !== "") return failure("invalid-request", 400);
  if (
    request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    return failure("unsupported-media-type", 415);
  }

  if (url.pathname === "/v1/storage-vault/key") {
    if (!vault) return failure("not-found", 404);
    const body = await readJsonRecord(request);
    if (
      body.kind !== "ok" ||
      Object.keys(body.value).length !== 1 ||
      typeof body.value.create !== "boolean"
    )
      return failure("invalid-request", 400);
    try {
      return Response.json(
        { key: await vault.key(body.value.create) },
        { headers: { "cache-control": "no-store" } },
      );
    } catch (error) {
      return credentialStoreFailure(error);
    }
  }

  if (url.pathname.startsWith(STORAGE_ACCOUNT_PREFIX)) {
    if (!vault) return failure("not-found", 404);
    return handleNamespacedRoute(
      url.pathname.slice(STORAGE_ACCOUNT_PREFIX.length),
      "credentialRef",
      request,
      vault.accounts,
    );
  }

  if (url.pathname.startsWith("/v1/cloud-documents/")) {
    if (!documents) return failure("not-found", 404);
    const body = await readJsonRecord(request);
    if (body.kind !== "ok") return failure("invalid-request", 400);
    return handleDocumentGrantRoute(
      url.pathname.slice("/v1/cloud-documents/".length),
      body.value,
      documents,
    );
  }

  if (url.pathname.startsWith(MANAGED_ONEPASSWORD_PREFIX)) {
    if (managedOnePassword === undefined) return failure("not-found", 404);
    const body = await readJsonRecord(request);
    if (body.kind === "too-large") return failure("too-large", 413);
    if (body.kind === "invalid") return failure("invalid-request", 400);
    return handleManagedOnePasswordRoute(
      url.pathname.slice(MANAGED_ONEPASSWORD_PREFIX.length),
      body.value,
      managedOnePassword,
      request.signal,
    );
  }

  if (url.pathname.startsWith("/v1/oauth/")) {
    return handleHostOAuthBrokerRoute(url.pathname, request, runtime);
  }

  if (url.pathname.startsWith("/v1/cloud-iam/")) {
    return handleCloudIamBrokerRoute(url.pathname, request, cloudIam);
  }

  if (url.pathname.startsWith(GOOGLE_CLI_PREFIX)) {
    if (linked === undefined) return failure("not-found", 404);
    const body = await readJsonRecord(request);
    if (body.kind === "too-large") return failure("too-large", 413);
    if (body.kind === "invalid") return failure("invalid-request", 400);
    return handleGoogleCliBrokerRoute(
      url.pathname.slice(GOOGLE_CLI_PREFIX.length),
      body.value,
      linked.stores,
      linked.googleCli,
    );
  }

  if (url.pathname.startsWith(AWS_CLI_PREFIX)) {
    if (linked === undefined) return failure("not-found", 404);
    const body = await readJsonRecord(request);
    if (body.kind === "too-large") return failure("too-large", 413);
    if (body.kind === "invalid") return failure("invalid-request", 400);
    return handleAwsCliBrokerRoute(
      url.pathname.slice(AWS_CLI_PREFIX.length),
      body.value,
      linked.stores,
      linked.awsCli,
    );
  }

  if (url.pathname === "/v1/secret-stores/request-card-read") {
    if (linked?.stores.commandLinkRevision === undefined)
      return Response.json({ status: "unavailable" });
    const body = await readJsonRecord(request);
    if (body.kind !== "ok") return failure("invalid-request", 400);
    try {
      const reference = Schema.decodeUnknownSync(CredentialRequestReference, {
        onExcessProperty: "error",
      })(body.value);
      const revision = await linked.stores.commandLinkRevision();
      if (revision === undefined) return Response.json({ status: "not-linked" });
      const result = await linked.stores.read(reference.store, reference.reference);
      // An unlink/relink during lookup must not revive the earlier consent.
      if ((await linked.stores.commandLinkRevision()) !== revision)
        return Response.json({ status: "changed" });
      if (result.status === "read" && Buffer.byteLength(result.value) > 4096)
        return Response.json({ status: "invalid-reference" });
      return Response.json(result, { headers: { "cache-control": "no-store" } });
    } catch {
      return Response.json({ status: "unavailable" });
    }
  }
  if (url.pathname === "/v1/secret-stores/command-use") {
    if (linked?.stores.commandLinkRevision === undefined)
      return Response.json({ status: "unavailable" });
    const body = await readJsonRecord(request);
    if (body.kind !== "ok") return failure("invalid-request", 400);
    let command;
    try {
      command = decodeCommandCredentialHostRequest(body.value);
    } catch {
      return failure("invalid-request", 400);
    }
    const revision = await linked.stores.commandLinkRevision();
    if (revision === undefined) return Response.json({ status: "not-linked" });
    if (command.expectedRevision !== undefined && command.expectedRevision !== revision)
      return Response.json({ status: "changed" });
    for (const field of command.environment) {
      const reference = `op://${field.vaultId}/${field.itemId}/${field.sectionId === undefined ? "" : `${field.sectionId}/`}${field.fieldId}`;
      if (!linked.stores.isValidReference("onepassword", reference))
        return Response.json({ status: "invalid" });
    }
    const final = await linked.stores.commandLinkRevision();
    return Response.json(
      final === revision ? { status: "authorized", revision } : { status: "changed" },
    );
  }
  if (url.pathname.startsWith(SECRET_STORE_PREFIX)) {
    if (url.pathname === `${SECRET_STORE_PREFIX}unlink`) linked?.googleCli.forget();
    if (linked === undefined) return failure("not-found", 404);
    if (url.pathname === "/v1/secret-stores/browser-fill") {
      const body = await readJsonRecord(request);
      if (body.kind === "too-large") return failure("too-large", 413);
      if (body.kind === "invalid") return failure("invalid-request", 400);
      let command: BrowserCredentialHostCommand;
      try {
        command = decodeBrowserCredentialHostCommand(body.value);
      } catch {
        return failure("invalid-request", 400);
      }
      if (linked.browserFill === undefined)
        return Response.json({ status: "refused", reason: "unavailable" });
      try {
        return Response.json(
          decodeBrowserCredentialHostResult(await linked.browserFill.execute(command)),
        );
      } catch {
        return Response.json({ status: "refused", reason: "unavailable" });
      }
    }
    return handleSecretStoreRoute(
      url.pathname.slice(SECRET_STORE_PREFIX.length),
      request,
      linked.stores,
      { provider: store, "mcp-server": mcpServerCredentials },
    );
  }

  if (url.pathname.startsWith(REPLICA_DEVICE_KEY_PREFIX)) {
    if (replicaDeviceKeys === undefined) return failure("not-found", 404);
    return handleNamespacedRoute(
      url.pathname.slice(REPLICA_DEVICE_KEY_PREFIX.length),
      "instanceId",
      request,
      replicaDeviceKeys,
    );
  }

  if (url.pathname.startsWith(REPLICA_STORE_CREDENTIAL_PREFIX)) {
    if (replicaStoreCredentials === undefined) return failure("not-found", 404);
    return handleNamespacedRoute(
      url.pathname.slice(REPLICA_STORE_CREDENTIAL_PREFIX.length),
      "credentialRef",
      request,
      replicaStoreCredentials,
    );
  }

  if (url.pathname.startsWith(CANVAS_PUBLIC_SHARE_SECRET_PREFIX)) {
    if (canvasPublicShareSecrets === undefined) return failure("not-found", 404);
    return handleNamespacedRoute(
      url.pathname.slice(CANVAS_PUBLIC_SHARE_SECRET_PREFIX.length),
      "credentialRef",
      request,
      canvasPublicShareSecrets,
    );
  }

  if (url.pathname.startsWith(MCP_SERVER_CREDENTIAL_PREFIX)) {
    if (mcpServerCredentials === undefined) return failure("not-found", 404);
    return handleNamespacedRoute(
      url.pathname.slice(MCP_SERVER_CREDENTIAL_PREFIX.length),
      "secretId",
      request,
      mcpServerCredentials,
      linked?.stores,
    );
  }

  if (url.pathname.startsWith(DESKTOP_PROVIDER_CREDENTIAL_PREFIX)) {
    if (desktopProviderCredentials === undefined) return failure("not-found", 404);
    return handleNamespacedRoute(
      url.pathname.slice(DESKTOP_PROVIDER_CREDENTIAL_PREFIX.length),
      "credentialRef",
      request,
      desktopProviderCredentials,
    );
  }

  if (url.pathname.startsWith(PUSH_PLATFORM_CREDENTIAL_PREFIX)) {
    if (pushPlatformCredentials === undefined) return failure("not-found", 404);
    return handleNamespacedRoute(
      url.pathname.slice(PUSH_PLATFORM_CREDENTIAL_PREFIX.length),
      "credentialRef",
      request,
      pushPlatformCredentials,
    );
  }

  if (url.pathname.startsWith(WEB_SEARCH_CREDENTIAL_PREFIX)) {
    if (webSearchCredentials === undefined) return failure("not-found", 404);
    return handleNamespacedRoute(
      url.pathname.slice(WEB_SEARCH_CREDENTIAL_PREFIX.length),
      "credentialRef",
      request,
      webSearchCredentials,
    );
  }

  if (url.pathname.startsWith(THREAD_SECRET_CREDENTIAL_PREFIX)) {
    if (threadSecretCredentials === undefined) return failure("not-found", 404);
    return handleNamespacedRoute(
      url.pathname.slice(THREAD_SECRET_CREDENTIAL_PREFIX.length),
      "secretId",
      request,
      threadSecretCredentials,
    );
  }

  if (url.pathname.startsWith(CLOUD_MACHINE_CREDENTIAL_PREFIX)) {
    if (cloudMachineCredentials === undefined) return failure("not-found", 404);
    return handleNamespacedRoute(
      url.pathname.slice(CLOUD_MACHINE_CREDENTIAL_PREFIX.length),
      "credentialRef",
      request,
      cloudMachineCredentials,
    );
  }

  if (url.pathname.startsWith(CONNECT_KEY_PREFIX)) {
    if (connectKeys === undefined) return failure("not-found", 404);
    return handleNamespacedRoute(
      url.pathname.slice(CONNECT_KEY_PREFIX.length),
      "credentialRef",
      request,
      connectKeys,
    );
  }

  if (url.pathname.startsWith(SSH_KEY_PREFIX)) {
    if (sshKeys === undefined) return failure("not-found", 404);
    return handleSshKeyRoute(url.pathname.slice(SSH_KEY_PREFIX.length), request, sshKeys);
  }

  if (url.pathname === "/v1/credentials/purge") {
    if (purgeStore === undefined) return failure("not-found", 404);
    const decoded = await readPurgeJson(request);
    if (decoded.kind === "too-large") return failure("too-large", 413);
    if (decoded.kind === "invalid") return failure("invalid-request", 400);
    try {
      const result = await purgeStore.purge({
        dryRun: decoded.dryRun,
        providerInstanceIds: decoded.providerInstanceIds,
        ...(decoded.hostIdentityFingerprint === undefined
          ? {}
          : { hostIdentityFingerprint: decoded.hostIdentityFingerprint }),
      });
      return Response.json(result);
    } catch (error) {
      if (error instanceof CredentialPurgeFailure) {
        return failure(error.category, PURGE_FAILURE_STATUS[error.category]);
      }
      return failure("failed", 500);
    }
  }

  if (url.pathname === "/v1/credentials/set") {
    const decoded = await readSetJson(request);
    if (decoded.kind === "too-large") return failure("too-large", 413);
    if (decoded.kind === "invalid") return failure("invalid-request", 400);
    // A pointer is written only by the secret-store routes, which check the
    // store is linked; a pasted value that looks like one is refused.
    if (isLinkedSecretMaterial(decoded.credential)) return failure("invalid-request", 400);
    try {
      await store.set(decoded.id, decoded.credential);
      return Response.json({ stored: true });
    } catch (error) {
      return credentialStoreFailure(error);
    }
  }

  const decoded = await readJson(request);
  if (decoded.kind === "too-large") return failure("too-large", 413);
  if (decoded.kind === "invalid") return failure("invalid-request", 400);

  try {
    if (url.pathname === "/v1/credentials/has") {
      return Response.json({ present: await store.has(decoded.id) });
    }
    if (url.pathname === "/v1/credentials/delete") {
      await store.delete(decoded.id);
      return Response.json({ deleted: true });
    }
    const credential = await store.resolve(decoded.id);
    if (isHostOAuthGrantMaterial(credential)) return failure("oauth-material", 403);
    // A cloud grant holds the portal session and the role's secret key; only
    // the signer may read it.
    if (isCloudIamGrantMaterial(credential)) return failure("cloud-iam-material", 403);
    if (isLinkedSecretMaterial(credential)) {
      return followLinkedSecret(credential, linked?.stores);
    }
    return Response.json({ credential });
  } catch (error) {
    return credentialStoreFailure(error);
  }
}

/**
 * A namespaced route reaches only its own store and names its own id field —
 * the replica instance for a device key, the settings' credential reference
 * for a sync bucket's key pair — never a provider instance.
 */
async function handleNamespacedRoute(
  operation: string,
  field: NamespacedIdField,
  request: Request,
  store: CredentialStore,
  linkedSecretStores?: LinkedSecretStores,
): Promise<Response> {
  if (operation === "set") {
    const decoded = await readSetJson(request, field);
    if (decoded.kind === "too-large") return failure("too-large", 413);
    if (decoded.kind === "invalid") return failure("invalid-request", 400);
    if (isLinkedSecretMaterial(decoded.credential)) return failure("invalid-request", 400);
    try {
      await store.set(decoded.id, decoded.credential);
      return Response.json({ stored: true });
    } catch (error) {
      return credentialStoreFailure(error);
    }
  }
  const decoded = await readJson(request, field);
  if (decoded.kind === "too-large") return failure("too-large", 413);
  if (decoded.kind === "invalid") return failure("invalid-request", 400);
  try {
    if (operation === "has") {
      return Response.json({ present: await store.has(decoded.id) });
    }
    if (operation === "delete") {
      await store.delete(decoded.id);
      return Response.json({ deleted: true });
    }
    const credential = await store.resolve(decoded.id);
    // Only the connector namespace passes its linked-store handle; in any other
    // namespace a pointer is just an opaque string that never resolves further.
    if (isLinkedSecretMaterial(credential)) {
      return followLinkedSecret(credential, linkedSecretStores);
    }
    return Response.json({ credential });
  } catch (error) {
    return credentialStoreFailure(error);
  }
}

/**
 * The SSH key routes. Every one names a server by its id; `sign` also carries
 * the login request, base64. A key's private half never leaves this process.
 */
async function handleSshKeyRoute(
  operation: string,
  request: Request,
  store: CredentialStore,
): Promise<Response> {
  const decoded = await readJsonRecord(request);
  if (decoded.kind === "too-large") return failure("too-large", 413);
  if (decoded.kind === "invalid") return failure("invalid-request", 400);
  const { serverId, data, ...rest } = decoded.value;
  if (typeof serverId !== "string" || !UUID_PATTERN.test(serverId) || Object.keys(rest).length > 0)
    return failure("invalid-request", 400);
  if ((operation === "sign") !== (data !== undefined)) return failure("invalid-request", 400);
  try {
    if (operation === "ensure") {
      return Response.json({ publicKey: await ensureSshKey(store, serverId) });
    }
    if (operation === "public") {
      const publicKey = await sshPublicKey(store, serverId);
      return publicKey === undefined ? failure("missing", 404) : Response.json({ publicKey });
    }
    if (operation === "delete") {
      await store.delete(serverId);
      return Response.json({ deleted: true });
    }
    if (
      typeof data !== "string" ||
      data.length > MAX_SSH_SIGN_DATA_BYTES ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(data)
    )
      return failure("invalid-request", 400);
    const signed = await signSshLogin(store, serverId, Buffer.from(data, "base64"));
    switch (signed.status) {
      case "signed":
        return Response.json({ signature: signed.signature.toString("base64") });
      case "missing":
        return failure("missing", 404);
      case "refused":
        return failure("refused", 403);
    }
  } catch (error) {
    return credentialStoreFailure(error);
  }
}

/**
 * Fetches a linked item now and returns it to the caller that asked. Nothing
 * is kept: the value is not stored, cached, or logged here. A store that is
 * locked, gone, or unlinked answers with a typed cause and no value.
 */
async function followLinkedSecret(
  material: string,
  linkedSecretStores: LinkedSecretStores | undefined,
): Promise<Response> {
  const pointer = decodeLinkedSecretPointer(material);
  if (pointer === undefined || linkedSecretStores === undefined) {
    return Response.json(
      { error: "unavailable", cause: "linked-store-unavailable" },
      { status: 503 },
    );
  }
  const result = await linkedSecretStores.read(pointer.store, pointer.reference);
  switch (result.status) {
    case "read":
      return Response.json(
        { credential: result.value },
        { headers: { "cache-control": "no-store" } },
      );
    case "missing":
    case "invalid-reference":
      return Response.json({ error: "missing", cause: "linked-item-missing" }, { status: 404 });
    case "locked":
      return Response.json({ error: "unavailable", cause: "linked-store-locked" }, { status: 503 });
    case "not-linked":
      return Response.json(
        { error: "unavailable", cause: "linked-store-not-linked" },
        { status: 503 },
      );
    case "unavailable":
      return Response.json(
        { error: "unavailable", cause: "linked-store-unavailable" },
        { status: 503 },
      );
  }
}

type SecretStoreNamespace = "provider" | "mcp-server";

/**
 * The linked-store routes. They answer expected outcomes as `{ status }` with
 * HTTP 200 so a locked store is a value the caller handles; a malformed
 * request is a 400. Nothing here returns a fetched value: `check` only proves
 * an item resolves, and `reference` returns the pointer (a store name and an
 * item reference), never what it points at.
 */
async function handleSecretStoreRoute(
  operation: string,
  request: Request,
  linked: LinkedSecretStores,
  namespaces: Readonly<Record<SecretStoreNamespace, CredentialStore | undefined>>,
): Promise<Response> {
  const body = await readJsonRecord(request);
  if (body.kind === "too-large") return failure("too-large", 413);
  if (body.kind === "invalid") return failure("invalid-request", 400);
  const value = body.value;
  const keys = Object.keys(value).sort().join(",");
  const store = value.store;

  if (operation === "browser-metadata") {
    if (
      keys !== "accountId,itemId,store,vaultId" ||
      store !== "onepassword" ||
      typeof value.accountId !== "string" ||
      typeof value.vaultId !== "string" ||
      typeof value.itemId !== "string" ||
      ![value.accountId, value.vaultId, value.itemId].every((id) => /^[a-z0-9]{26}$/i.test(id))
    )
      return failure("invalid-request", 400);
    const result = await linked.browserMetadata?.({
      store,
      accountId: value.accountId,
      vaultId: value.vaultId,
      itemId: value.itemId,
    });
    if (result?.status !== "described")
      return Response.json({ status: result?.status ?? "unavailable" });
    return Response.json({
      status: "described",
      item: result.item,
      title: result.title,
      version: result.version,
      websiteOrigins: result.websiteOrigins,
      storeRevision: result.storeRevision,
    });
  }

  if (operation === "browser-candidates") {
    if (
      keys !== "origin,store" ||
      store !== "onepassword" ||
      typeof value.origin !== "string" ||
      !isExactHttpsOrigin(value.origin)
    )
      return failure("invalid-request", 400);
    const result = (await linked.browserCandidates?.(store, value.origin)) ?? {
      status: "unavailable",
    };
    if (result.status !== "listed") return Response.json({ status: result.status });
    // Named fields only: whatever else an adapter carried stays here.
    return Response.json(
      {
        status: "listed",
        candidates: result.candidates.map((candidate) => ({
          item: {
            store: candidate.item.store,
            accountId: candidate.item.accountId,
            vaultId: candidate.item.vaultId,
            itemId: candidate.item.itemId,
          },
          accountName: candidate.accountName,
          vaultName: candidate.vaultName,
          title: candidate.title,
        })),
        truncated: result.truncated,
      },
      { headers: { "cache-control": "no-store" } },
    );
  }

  if (operation === "browse") {
    if (keys !== "step,store" || !isLinkedSecretStoreKind(store))
      return failure("invalid-request", 400);
    let step;
    try {
      step = decodeSecretStoreBrowseStep(value.step);
    } catch {
      return failure("invalid-request", 400);
    }
    return Response.json((await linked.browse?.(store, step)) ?? { status: "unavailable" }, {
      headers: { "cache-control": "no-store" },
    });
  }

  if (operation === "status") {
    if (keys !== "") return failure("invalid-request", 400);
    return Response.json({ stores: await linked.status() });
  }
  if (operation === "link" || operation === "unlink") {
    if (keys !== "store" || !isLinkedSecretStoreKind(store)) return failure("invalid-request", 400);
    if (operation === "unlink") {
      await linked.unlink(store);
      return Response.json({ status: "unlinked" });
    }
    return Response.json(await linked.link(store));
  }
  if (operation === "check") {
    if (keys !== "reference,store" || !isLinkedSecretStoreKind(store)) {
      return failure("invalid-request", 400);
    }
    if (typeof value.reference !== "string") return failure("invalid-request", 400);
    return Response.json(await linked.check(store, value.reference));
  }

  const namespace = value.namespace;
  const id = value.id;
  if (
    (namespace !== "provider" && namespace !== "mcp-server") ||
    typeof id !== "string" ||
    !UUID_PATTERN.test(id)
  ) {
    return failure("invalid-request", 400);
  }
  const target = namespaces[namespace];
  if (target === undefined) return failure("not-found", 404);

  try {
    if (operation === "point") {
      if (keys !== "id,namespace,reference,store" || !isLinkedSecretStoreKind(store)) {
        return failure("invalid-request", 400);
      }
      if (typeof value.reference !== "string") return failure("invalid-request", 400);
      const checked = await linked.check(store, value.reference);
      if (checked.status !== "found") return Response.json({ status: checked.status });
      // Pointing replaces a pointer, never a value the person stored: that
      // would destroy a key they cannot get back from here.
      if (await target.has(id)) {
        const current = await target.resolve(id);
        if (!isLinkedSecretMaterial(current)) {
          return Response.json({ status: "key-already-stored" });
        }
      }
      await target.set(id, encodeLinkedSecretPointer({ store, reference: value.reference }));
      return Response.json({ status: "pointed" });
    }
    if (operation === "restore") {
      // Puts back a pointer that was just replaced. Unlike `point` it does not
      // read the item: the earlier item may be gone or its store locked by now,
      // and the pointer is data, not a value. It still needs a linked store, a
      // valid reference, and a slot that holds a pointer or nothing, so it can
      // never overwrite a stored key.
      if (keys !== "id,namespace,reference,store" || !isLinkedSecretStoreKind(store)) {
        return failure("invalid-request", 400);
      }
      if (typeof value.reference !== "string") return failure("invalid-request", 400);
      if (!linked.isValidReference(store, value.reference)) {
        return Response.json({ status: "invalid-reference" });
      }
      if (!(await linked.isLinked(store))) return Response.json({ status: "not-linked" });
      if (await target.has(id)) {
        const current = await target.resolve(id);
        if (!isLinkedSecretMaterial(current)) {
          return Response.json({ status: "key-already-stored" });
        }
      }
      await target.set(id, encodeLinkedSecretPointer({ store, reference: value.reference }));
      return Response.json({ status: "pointed" });
    }
    if (operation === "reference" || operation === "clear") {
      if (keys !== "id,namespace") return failure("invalid-request", 400);
      if (!(await target.has(id))) return Response.json({ status: "none" });
      const pointer = decodeLinkedSecretPointer(await target.resolve(id));
      if (pointer === undefined) return Response.json({ status: "none" });
      if (operation === "clear") await target.delete(id);
      return Response.json({
        status: operation === "clear" ? "cleared" : "linked",
        store: pointer.store,
        reference: pointer.reference,
      });
    }
  } catch (error) {
    return credentialStoreFailure(error);
  }
  return failure("not-found", 404);
}

async function handleManagedOnePasswordRoute(
  operation: string,
  value: Record<string, unknown>,
  managed: ManagedOnePasswordStore,
  signal?: AbortSignal,
): Promise<Response> {
  const keys = Object.keys(value).sort().join(",");
  if (operation === "status") {
    if (keys !== "") return failure("invalid-request", 400);
    return Response.json(await managed.status(), { headers: { "cache-control": "no-store" } });
  }
  if (operation === "configure") {
    if (
      keys !== "displayName,ownerConfirmedReadOnlyScope,token" ||
      typeof value.displayName !== "string" ||
      typeof value.token !== "string" ||
      typeof value.ownerConfirmedReadOnlyScope !== "boolean"
    ) {
      return failure("invalid-request", 400);
    }
    return Response.json(
      await managed.configure(
        {
          displayName: value.displayName,
          token: value.token,
          ownerConfirmedReadOnlyScope: value.ownerConfirmedReadOnlyScope,
        },
        signal,
      ),
      { headers: { "cache-control": "no-store" } },
    );
  }
  if (operation === "remove") {
    if (
      keys !== "" &&
      (keys !== "cleanupOnly" || typeof value.cleanupOnly !== "boolean")
    ) {
      return failure("invalid-request", 400);
    }
    return Response.json(
      await managed.remove(value.cleanupOnly === true ? { cleanupOnly: true } : undefined),
      { headers: { "cache-control": "no-store" } },
    );
  }
  if (operation === "list-items") {
    if (keys !== "") return failure("invalid-request", 400);
    return Response.json(await managed.listItems(signal), {
      headers: { "cache-control": "no-store" },
    });
  }
  if (operation === "save-binding") {
    const allowedKeys = new Set([
      "bindingId",
      "displayName",
      "itemId",
      "fieldId",
      "otp",
      "allowedOperationIds",
    ]);
    if (
      Object.keys(value).some((key) => !allowedKeys.has(key)) ||
      typeof value.displayName !== "string" ||
      typeof value.itemId !== "string" ||
      typeof value.fieldId !== "string" ||
      (value.bindingId !== undefined && typeof value.bindingId !== "string") ||
      (value.otp !== undefined && typeof value.otp !== "boolean") ||
      !Array.isArray(value.allowedOperationIds) ||
      !value.allowedOperationIds.every((entry): entry is string => typeof entry === "string")
    ) {
      return failure("invalid-request", 400);
    }
    return Response.json(
      await managed.saveBinding(
        {
          ...(value.bindingId === undefined ? {} : { bindingId: value.bindingId }),
          displayName: value.displayName,
          itemId: value.itemId,
          fieldId: value.fieldId,
          ...(value.otp === undefined ? {} : { otp: value.otp }),
          allowedOperationIds: value.allowedOperationIds,
        },
        signal,
      ),
      { headers: { "cache-control": "no-store" } },
    );
  }
  if (operation === "remove-binding") {
    if (keys !== "bindingId" || typeof value.bindingId !== "string") {
      return failure("invalid-request", 400);
    }
    return Response.json(await managed.removeBinding(value.bindingId), {
      headers: { "cache-control": "no-store" },
    });
  }
  if (operation === "bindings-for-operation") {
    if (keys !== "operationId" || typeof value.operationId !== "string") {
      return failure("invalid-request", 400);
    }
    return Response.json(
      { bindings: await managed.bindingsForOperation(value.operationId) },
      { headers: { "cache-control": "no-store" } },
    );
  }
  if (operation === "verify-binding") {
    let request: typeof ManagedCredentialReadRequest.Type;
    try {
      request = Schema.decodeUnknownSync(ManagedCredentialReadRequest, {
        onExcessProperty: "error",
      })(value);
    } catch {
      return failure("invalid-request", 400);
    }
    return Response.json(
      { current: await managed.verifyBindingCurrent(request) },
      { headers: { "cache-control": "no-store" } },
    );
  }
  if (operation === "read-operation") {
    let request: typeof ManagedCredentialReadRequest.Type;
    try {
      request = Schema.decodeUnknownSync(ManagedCredentialReadRequest, {
        onExcessProperty: "error",
      })(value);
    } catch {
      return failure("invalid-request", 400);
    }
    return Response.json(await managed.readForOperation(request, signal), {
      headers: { "cache-control": "no-store" },
    });
  }
  return failure("not-found", 404);
}

interface StorageVaultBroker {
  readonly key: (create: boolean) => Promise<string>;
  readonly accounts: CredentialStore;
}

// Secret Service has no native store scope. A copied reference must not
// resolve another installation's sign-in on the same login keyring.
function storageAccounts(store: CredentialStore, installationId: string): CredentialStore {
  function scoped(ref: string) {
    const digest = createHash("sha256")
      .update(JSON.stringify([installationId, ref]))
      .digest("hex");
    return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  }
  return {
    has: (ref) => store.has(scoped(ref)),
    resolve: (ref) => store.resolve(scoped(ref)),
    set: (ref, value) => store.set(scoped(ref), value),
    delete: (ref) => store.delete(scoped(ref)),
  };
}

// Only initial provisioning can write. Share it across concurrent callers:
// Secret Service and Credential Manager replace items with the same identity.
// Every later use goes back to the protected store, including after a lock.
function createVaultKeyReader(
  store: CredentialStore,
  installationId: string,
): StorageVaultBroker["key"] {
  let provisioning: Promise<string> | undefined;
  async function read() {
    const key = await store.resolve(installationId);
    if (!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(key))
      throw new CredentialStoreFailure("invalid");
    return key;
  }
  async function ensure() {
    try {
      return await read();
    } catch (error) {
      if (!(error instanceof CredentialStoreFailure && error.category === "missing")) throw error;
    }
    const key = randomBytes(32).toString("base64url");
    await store.set(installationId, key);
    if ((await read()) !== key) throw new CredentialStoreFailure("failed");
    return key;
  }
  return (create) => {
    if (!create) return read();
    provisioning ??= ensure().finally(() => {
      provisioning = undefined;
    });
    return provisioning;
  };
}

async function readJsonRecord(
  request: Request,
): Promise<
  { kind: "ok"; value: Record<string, unknown> } | { kind: "invalid" } | { kind: "too-large" }
> {
  const declared = request.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && BigInt(declared) > BigInt(BODY_LIMIT)) {
    return { kind: "too-large" };
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > BODY_LIMIT) return { kind: "too-large" };
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return isRecord(value) ? { kind: "ok", value } : { kind: "invalid" };
  } catch {
    return { kind: "invalid" };
  }
}

function credentialStoreFailure(error: unknown): Response {
  if (error instanceof CredentialStoreFailure) {
    const status =
      error.category === "missing" ? 404 : error.category === "unavailable" ? 503 : 500;
    return error.cause === undefined
      ? failure(error.category, status)
      : Response.json({ error: error.category, cause: error.cause }, { status });
  }
  return failure("failed", 503);
}

function isAuthorized(peerAddress: string, headers: Headers, token: string): boolean {
  return (
    isLoopbackPeer(peerAddress) &&
    !headers.has("origin") &&
    tokensEqual(token, headers.get(TOKEN_HEADER) ?? "")
  );
}

function tokensEqual(expected: string, actual: string): boolean {
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  const actualDigest = createHash("sha256").update(actual, "utf8").digest();
  return timingSafeEqual(expectedDigest, actualDigest);
}

function isLoopbackPeer(address: string): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

async function readSetJson(
  request: Request,
  field: "providerInstanceId" | NamespacedIdField = "providerInstanceId",
): Promise<
  { kind: "ok"; id: string; credential: string } | { kind: "invalid" } | { kind: "too-large" }
> {
  const declared = request.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && BigInt(declared) > BigInt(BODY_LIMIT)) {
    return { kind: "too-large" };
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > BODY_LIMIT) return { kind: "too-large" };
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!isRecord(value) || Object.keys(value).length !== 2) return { kind: "invalid" };
    const id = value[field];
    if (
      typeof id !== "string" ||
      !UUID_PATTERN.test(id) ||
      typeof value.credential !== "string" ||
      value.credential.length === 0 ||
      Buffer.byteLength(value.credential, "utf8") > MAX_CREDENTIAL_BYTES
    ) {
      return { kind: "invalid" };
    }
    return { kind: "ok", id, credential: value.credential };
  } catch {
    return { kind: "invalid" };
  }
}

async function readJson(
  request: Request,
  field: "providerInstanceId" | NamespacedIdField = "providerInstanceId",
): Promise<{ kind: "ok"; id: string } | { kind: "invalid" } | { kind: "too-large" }> {
  const declared = request.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && BigInt(declared) > BigInt(BODY_LIMIT)) {
    return { kind: "too-large" };
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > BODY_LIMIT) return { kind: "too-large" };
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!isRecord(value) || Object.keys(value).length !== 1) return { kind: "invalid" };
    const id = value[field];
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
      return { kind: "invalid" };
    }
    return { kind: "ok", id };
  } catch {
    return { kind: "invalid" };
  }
}

async function readPurgeJson(request: Request): Promise<
  | {
      kind: "ok";
      dryRun: boolean;
      providerInstanceIds: readonly string[];
      hostIdentityFingerprint?: string;
    }
  | { kind: "invalid" }
  | { kind: "too-large" }
> {
  const declared = request.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && BigInt(declared) > BigInt(BODY_LIMIT)) {
    return { kind: "too-large" };
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > BODY_LIMIT) return { kind: "too-large" };
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (
      !isRecord(value) ||
      Object.keys(value).some(
        (key) =>
          key !== "dryRun" && key !== "providerInstanceIds" && key !== "hostIdentityFingerprint",
      ) ||
      !Object.hasOwn(value, "dryRun") ||
      !Object.hasOwn(value, "providerInstanceIds")
    ) {
      return { kind: "invalid" };
    }
    if (typeof value.dryRun !== "boolean") return { kind: "invalid" };
    const providerInstanceIds = value.providerInstanceIds;
    if (
      !Array.isArray(providerInstanceIds) ||
      providerInstanceIds.length > 128 ||
      !providerInstanceIds.every(
        (providerInstanceId): providerInstanceId is string =>
          typeof providerInstanceId === "string" && UUID_PATTERN.test(providerInstanceId),
      ) ||
      new Set(providerInstanceIds).size !== providerInstanceIds.length
    ) {
      return { kind: "invalid" };
    }
    const hostIdentityFingerprint = value.hostIdentityFingerprint;
    if (
      hostIdentityFingerprint !== undefined &&
      hostIdentityFingerprint !== null &&
      (typeof hostIdentityFingerprint !== "string" ||
        !/^[0-9a-f]{64}$/.test(hostIdentityFingerprint))
    ) {
      return { kind: "invalid" };
    }
    return {
      kind: "ok",
      dryRun: value.dryRun,
      providerInstanceIds,
      ...(typeof hostIdentityFingerprint === "string" ? { hostIdentityFingerprint } : {}),
    };
  } catch {
    return { kind: "invalid" };
  }
}

function readIncomingBody(
  incoming: IncomingMessage,
): Promise<{ kind: "ok"; value: Buffer } | { kind: "too-large" }> {
  const declared = incoming.headers["content-length"];
  if (
    typeof declared === "string" &&
    /^\d+$/.test(declared) &&
    BigInt(declared) > BigInt(BODY_LIMIT)
  ) {
    incoming.pause();
    return Promise.resolve({ kind: "too-large" });
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    const cleanup = () => {
      incoming.off("data", onData);
      incoming.off("end", onEnd);
      incoming.off("error", onError);
    };
    const onData = (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buffer.byteLength;
      if (bytes > BODY_LIMIT) {
        cleanup();
        incoming.pause();
        resolve({ kind: "too-large" });
        return;
      }
      chunks.push(buffer);
    };
    const onEnd = () => {
      cleanup();
      resolve({ kind: "ok", value: Buffer.concat(chunks) });
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    incoming.on("data", onData);
    incoming.once("end", onEnd);
    incoming.once("error", onError);
  });
}

function requestHeaders(incoming: IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    } else if (value !== undefined) {
      headers.set(name, value);
    }
  }
  return headers;
}

function failure(error: string, status: number): Response {
  return Response.json({ error }, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface ResponseData {
  readonly status: number;
  readonly headers: Headers;
  readonly body: ArrayBuffer;
}

async function responseData(response: Response): Promise<ResponseData> {
  return { status: response.status, headers: response.headers, body: await response.arrayBuffer() };
}
