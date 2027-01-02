import {
  makeSecretServiceCredentialStore,
  makeWindowsCredentialStore,
  type CredentialPurgeStore,
  type CredentialStore,
  type SecretServiceNamespace,
  type WindowsCredentialNamespace,
} from "@octant/host-runtime";
import {
  makeKeychainCredentialPurgeStore,
  makeKeychainCredentialStore,
  type KeychainServiceFamily,
} from "./keychainCredentialStore";

export type DesktopCredentialBackend =
  | {
      readonly kind: "keychain";
      readonly store: CredentialStore;
      readonly purgeStore: CredentialPurgeStore;
      /** Replica device signing keys, in their own Keychain service. */
      readonly replicaDeviceKeys: CredentialStore;
      /** Sync buckets' key pairs, in their own Keychain service. */
      readonly replicaStoreCredentials: CredentialStore;
      /** Public links' owner secrets, in their own Keychain service. */
      readonly canvasPublicShareSecrets: CredentialStore;
      /** Secrets given to MCP servers a person added by hand, in their own Keychain service. */
      readonly mcpServerCredentials: CredentialStore;
      /** Cloud desktop providers' API keys, in their own Keychain service. */
      readonly desktopProviderCredentials: CredentialStore;
      /** Push credentials of a hub that sends notifications directly, in their own Keychain service. */
      readonly pushPlatformCredentials: CredentialStore;
      /** SSH sign-in keys Octant made for registered servers, in their own Keychain service. */
      readonly sshKeys: CredentialStore;
      /** Web search backends' API keys, in their own Keychain service. */
      readonly webSearchCredentials: CredentialStore;
      /** Secrets a person asked Octant to remember for threads, in their own Keychain service. */
      readonly threadSecretCredentials: CredentialStore;
      /** Cloud machine target API keys, in their own Keychain service. */
      readonly cloudMachineCredentials: CredentialStore;
      /** The keys Octant Connect requests are signed with, in their own Keychain service. */
      readonly connectKeys: CredentialStore;
      readonly cloudDocuments: CredentialStore;
      readonly storageVaultKeys: CredentialStore;
      readonly storageAccounts: CredentialStore;
      /** Service account tokens for managed 1Password vaults, in their own Keychain service. */
      readonly onePasswordServiceAccounts: CredentialStore;
    }
  | {
      readonly kind: "secret-service";
      readonly store: CredentialStore;
      readonly purgeStore?: undefined;
      /** Replica device signing keys, under their own Secret Service attribute. */
      readonly replicaDeviceKeys: CredentialStore;
      /** Sync buckets' key pairs, under their own Secret Service attribute. */
      readonly replicaStoreCredentials: CredentialStore;
      /** Public links' owner secrets, under their own Secret Service attribute. */
      readonly canvasPublicShareSecrets: CredentialStore;
      /** Secrets given to MCP servers a person added by hand, under their own attribute. */
      readonly mcpServerCredentials: CredentialStore;
      /** Cloud desktop providers' API keys, under their own attribute. */
      readonly desktopProviderCredentials: CredentialStore;
      /** Push credentials of a hub that sends notifications directly, under their own attribute. */
      readonly pushPlatformCredentials: CredentialStore;
      /** SSH sign-in keys Octant made for registered servers, under their own attribute. */
      readonly sshKeys: CredentialStore;
      /** Web search backends' API keys, under their own attribute. */
      readonly webSearchCredentials: CredentialStore;
      /** Secrets a person asked Octant to remember for threads, under their own attribute. */
      readonly threadSecretCredentials: CredentialStore;
      /** Cloud machine target API keys, under their own attribute. */
      readonly cloudMachineCredentials: CredentialStore;
      /** The keys Octant Connect requests are signed with, under their own attribute. */
      readonly connectKeys: CredentialStore;
      readonly cloudDocuments: CredentialStore;
      readonly storageVaultKeys: CredentialStore;
      readonly storageAccounts: CredentialStore;
      /** Service account tokens for managed 1Password vaults, under their own attribute. */
      readonly onePasswordServiceAccounts: CredentialStore;
    }
  | {
      readonly kind: "credential-manager";
      readonly store: CredentialStore;
      readonly purgeStore?: undefined;
      readonly replicaDeviceKeys: CredentialStore;
      readonly replicaStoreCredentials: CredentialStore;
      readonly canvasPublicShareSecrets: CredentialStore;
      readonly mcpServerCredentials: CredentialStore;
      readonly desktopProviderCredentials: CredentialStore;
      readonly pushPlatformCredentials: CredentialStore;
      readonly sshKeys: CredentialStore;
      readonly webSearchCredentials: CredentialStore;
      readonly threadSecretCredentials: CredentialStore;
      readonly cloudMachineCredentials: CredentialStore;
      readonly connectKeys: CredentialStore;
      readonly cloudDocuments: CredentialStore;
      readonly storageVaultKeys: CredentialStore;
      readonly storageAccounts: CredentialStore;
      readonly onePasswordServiceAccounts: CredentialStore;
    }
  | {
      readonly kind: "unavailable";
      readonly store?: undefined;
      readonly purgeStore?: undefined;
      readonly replicaDeviceKeys?: undefined;
      readonly replicaStoreCredentials?: undefined;
      readonly canvasPublicShareSecrets?: undefined;
      readonly mcpServerCredentials?: undefined;
      readonly desktopProviderCredentials?: undefined;
      readonly pushPlatformCredentials?: undefined;
      readonly sshKeys?: undefined;
      readonly webSearchCredentials?: undefined;
      readonly threadSecretCredentials?: undefined;
      readonly cloudMachineCredentials?: undefined;
      readonly connectKeys?: undefined;
      readonly cloudDocuments?: undefined;
      readonly storageVaultKeys?: undefined;
      readonly storageAccounts?: undefined;
      readonly onePasswordServiceAccounts?: undefined;
    };

/**
 * Select the host credential store for this desktop OS.
 *
 * Darwin keeps the Keychain helper. Linux uses the host-runtime Secret Service
 * store (same broker contract as headless). The Linux stores are chosen without
 * asking whether a keyring answers: each call reaches the keyring itself, so one
 * that starts after Octant, or is unlocked later, works on the next key without
 * a restart, and one that is missing fails that call with its cause. There is
 * no fallback file store.
 */
export async function resolveDesktopCredentialBackend(options: {
  readonly platform: NodeJS.Platform;
  readonly keychainHelperPath: string;
  readonly windowsCredentialHelperPath?: string;
  readonly storeScope: string;
  readonly serviceFamily?: KeychainServiceFamily;
}): Promise<DesktopCredentialBackend> {
  if (options.platform === "darwin") {
    const keychain = {
      storeScope: options.storeScope,
      serviceFamily: options.serviceFamily ?? "octant",
    } as const;
    return {
      kind: "keychain",
      store: makeKeychainCredentialStore(options.keychainHelperPath, keychain),
      purgeStore: makeKeychainCredentialPurgeStore(options.keychainHelperPath, keychain),
      replicaDeviceKeys: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "replica-device-key",
      }),
      replicaStoreCredentials: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "replica-store-credential",
      }),
      canvasPublicShareSecrets: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "canvas-public-share-secret",
      }),
      mcpServerCredentials: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "mcp-server-credential",
      }),
      desktopProviderCredentials: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "desktop-provider-credential",
      }),
      pushPlatformCredentials: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "push-platform-credential",
      }),
      sshKeys: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "ssh-key",
      }),
      webSearchCredentials: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "web-search-credential",
      }),
      threadSecretCredentials: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "thread-secret-credential",
      }),
      cloudMachineCredentials: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "cloud-machine-credential",
      }),
      cloudDocuments: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "cloud-document",
      }),
      storageVaultKeys: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "storage-vault-key",
      }),
      storageAccounts: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "storage-account-credential",
      }),
      onePasswordServiceAccounts: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "onepassword-service-account",
      }),
      connectKeys: makeKeychainCredentialStore(options.keychainHelperPath, {
        ...keychain,
        namespace: "connect-key",
      }),
    };
  }
  if (options.platform === "linux") {
    // Nightly's test host names its own `service` values; Octant's are unchanged.
    const family = options.serviceFamily ?? "octant";
    const store = (namespace: SecretServiceNamespace) =>
      makeSecretServiceCredentialStore({ namespace, family });
    return {
      kind: "secret-service",
      store: store("provider"),
      replicaDeviceKeys: store("replica-device-key"),
      replicaStoreCredentials: store("replica-store-credential"),
      canvasPublicShareSecrets: store("canvas-public-share-secret"),
      mcpServerCredentials: store("mcp-server-credential"),
      desktopProviderCredentials: store("desktop-provider-credential"),
      pushPlatformCredentials: store("push-platform-credential"),
      sshKeys: store("ssh-key"),
      webSearchCredentials: store("web-search-credential"),
      threadSecretCredentials: store("thread-secret-credential"),
      cloudMachineCredentials: store("cloud-machine-credential"),
      connectKeys: store("connect-key"),
      cloudDocuments: store("cloud-document"),
      storageVaultKeys: store("storage-vault-key"),
      storageAccounts: store("storage-account-credential"),
      onePasswordServiceAccounts: store("onepassword-service-account"),
    };
  }
  if (options.platform === "win32" && options.windowsCredentialHelperPath !== undefined) {
    const helperPath = options.windowsCredentialHelperPath;
    const store = (namespace: WindowsCredentialNamespace) =>
      makeWindowsCredentialStore({
        helperPath,
        storeScope: options.storeScope,
        serviceFamily: options.serviceFamily ?? "octant",
        namespace,
      });
    return {
      kind: "credential-manager",
      store: store("provider"),
      replicaDeviceKeys: store("replica-device-key"),
      replicaStoreCredentials: store("replica-store-credential"),
      canvasPublicShareSecrets: store("canvas-public-share-secret"),
      mcpServerCredentials: store("mcp-server-credential"),
      desktopProviderCredentials: store("desktop-provider-credential"),
      pushPlatformCredentials: store("push-platform-credential"),
      sshKeys: store("ssh-key"),
      webSearchCredentials: store("web-search-credential"),
      threadSecretCredentials: store("thread-secret-credential"),
      cloudMachineCredentials: store("cloud-machine-credential"),
      connectKeys: store("connect-key"),
      cloudDocuments: store("cloud-document"),
      storageVaultKeys: store("storage-vault-key"),
      storageAccounts: store("storage-account-credential"),
      onePasswordServiceAccounts: store("onepassword-service-account"),
    };
  }
  return { kind: "unavailable" };
}
