import Foundation
import Security
import CryptoKit
import LocalAuthentication

private let protocolVersion = 1
private let maximumMessageBytes = 16 * 1_024
// Octant's services take no argument. Octant Nightly's own test host passes
// exactly one, so its items live under service names of their own: a sign-in
// made for test data never reads or replaces one of Octant's, and the legacy
// re-scoping below only ever sees Nightly's own services. Any other argument
// makes the request guard below refuse before any Keychain item is touched.
private let servicePrefix: String? = {
    let arguments = Array(CommandLine.arguments.dropFirst())
    if arguments.isEmpty { return "app.octant." }
    if arguments == ["--service-family=octant-nightly-test-data"] {
        return "app.octant.desktop.nightly.test-data."
    }
    return nil
}()
private let services = servicePrefix ?? "app.octant.refused."
private let providerService = services + "provider-credentials"
private let hostIdentityService = services + "host-identity.v1"
// Replica device signing keys live in their own service, so a provider
// credential request that names the same instance UUID can never read,
// replace, or delete one.
private let replicaDeviceKeyService = services + "replica-device-keys.v1"
private let replicaDeviceKeyNamespace = "replica-device-key"
// Sync buckets' access key pairs live in a service of their own as well, keyed
// by the settings' credential reference. Unlike a device key, one is replaced
// when a person enters a new key pair.
private let replicaStoreCredentialService = services + "replica-store-credentials.v1"
private let replicaStoreCredentialNamespace = "replica-store-credential"
// A public link's owner secret proves to the share service that this host may
// update or revoke that link. It lives apart from provider credentials, so a
// provider purge never strands a link its owner can no longer revoke.
private let canvasPublicShareSecretService = services + "canvas-public-share-secrets.v1"
private let canvasPublicShareSecretNamespace = "canvas-public-share-secret"
// The secret values a person gives an MCP server they added by hand (a header,
// an environment variable) live in a service of their own, keyed by the secret
// id the server's package references. A person may replace one.
private let mcpServerCredentialService = services + "mcp-server-credentials.v1"
private let mcpServerCredentialNamespace = "mcp-server-credential"
// A cloud desktop provider's API key lives in a service of its own, keyed by
// the desktop recipe's credential reference. A person may replace one.
private let desktopProviderCredentialService = services + "desktop-provider-credentials.v1"
private let desktopProviderCredentialNamespace = "desktop-provider-credential"
// The removed App Store Connect key feature left this service behind. It stays
// enumerable so a full data purge can still remove a leftover key; nothing
// reads or writes it.
private let appStoreConnectKeyService = services + "app-store-connect-keys.v1"
// The Apple and Google push credentials, and the sealing key, of a hub that
// sends notifications directly live in a service of their own. A person may
// replace one.
private let pushPlatformCredentialService = services + "push-platform-credentials.v1"
private let pushPlatformCredentialNamespace = "push-platform-credential"
// The API keys a person gives a web search backend live in a service of their
// own. A person may replace one.
private let webSearchCredentialService = services + "web-search-credentials.v1"
private let webSearchCredentialNamespace = "web-search-credential"
// A secret a person asked Octant to remember for a thread's agent lives in a
// service of its own, keyed by an opaque secret id, so no other credential can
// share its id. A person may replace one.
private let threadSecretCredentialService = services + "thread-secret-credentials.v1"
private let threadSecretCredentialNamespace = "thread-secret-credential"
// A cloud machine target plugin's API key lives in a service of its own, keyed
// by the cloud credential reference. A person may replace one.
private let cloudMachineCredentialService = services + "cloud-machine-credentials.v1"
private let cloudMachineCredentialNamespace = "cloud-machine-credential"
// The key this installation signs its Octant Connect requests with lives in a
// service of its own, keyed by the sign-in's key reference. Every sign-in makes
// a new key, so a set never replaces one.
private let connectKeyService = services + "connect-keys.v1"
private let connectKeyNamespace = "connect-key"
private let cloudDocumentService = services + "cloud-documents.v1"
private let cloudDocumentNamespace = "cloud-document"
private let storageVaultKeyService = services + "storage-vault-keys.v1"
private let storageVaultKeyNamespace = "storage-vault-key"
private let storageAccountService = services + "storage-account-credentials.v1"
private let storageAccountNamespace = "storage-account-credential"
// Managed 1Password service account tokens live in a service of their own,
// keyed by an opaque managed account id and opened only by the broker.
private let onePasswordServiceAccountService = services + "onepassword-service-accounts.v1"
private let onePasswordServiceAccountNamespace = "onepassword-service-account"
// The SSH sign-in keys Octant made for registered servers live in a service of
// their own. The broker makes each key and signs with it; no route reads one
// back, and a set never replaces a key: a server's key is deleted when the
// person removes the server or stops signing in with it.
private let sshKeyService = services + "ssh-keys.v1"
private let sshKeyNamespace = "ssh-key"
// An owner device's unlock key: a P-256 key made in the Secure Enclave that
// signs only after the person proves presence (Touch ID or the account
// password). The Keychain item holds the key's opaque blob, which only this
// Mac's enclave can use; the private half never leaves the enclave.
private let ownerUnlockService = services + "owner-unlock-keys.v1"
private let ownerUnlockNamespace = "app.octant.owner-unlock.v1"
private let ownerUnlockPrompt = "Unlock this action on your computer"
private let hostIdentityNamespace = "app.octant.host-identity.v1"
private let hostIdentityKeyId = "host-identity"
private let maximumPurgeProviderInstances = 128
private let uuidPattern = try! NSRegularExpression(
    pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
)
private let storeScopePattern = try! NSRegularExpression(
    pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
)
private let keyFingerprintPattern = try! NSRegularExpression(pattern: "^[0-9a-f]{64}$")

private let nonInteractiveAuthenticationContext: LAContext = {
    let context = LAContext()
    context.interactionNotAllowed = true
    return context
}()

private enum StableError: String, Error {
    case missing
    case unavailable
    case failed
    case locked
    case cancelled
}

// Every Octant-owned Keychain service. Every item also carries an opaque
// host-derived store scope in `kSecAttrGeneric`; a purge matches that exact
// scope as well as these service strings, so a selected local store can never
// enumerate or delete credentials belonging to another store.
private let octantOwnedServices = [
    providerService,
    hostIdentityService,
    replicaDeviceKeyService,
    replicaStoreCredentialService,
    canvasPublicShareSecretService,
    mcpServerCredentialService,
    desktopProviderCredentialService,
    appStoreConnectKeyService,
    pushPlatformCredentialService,
    webSearchCredentialService,
    threadSecretCredentialService,
    cloudMachineCredentialService,
    connectKeyService,
    cloudDocumentService,
    storageVaultKeyService,
    storageAccountService,
    onePasswordServiceAccountService,
    sshKeyService,
    ownerUnlockService,
]

// A credential namespace of its own: the Keychain service it reaches, the
// request field that names an item, and whether a set may replace an item.
private struct SeparateNamespace {
    let service: String
    let idField: String
    let replaceable: Bool
}

private let separateNamespaces: [String: SeparateNamespace] = [
    replicaDeviceKeyNamespace: SeparateNamespace(
        service: replicaDeviceKeyService,
        idField: "instanceId",
        replaceable: false
    ),
    replicaStoreCredentialNamespace: SeparateNamespace(
        service: replicaStoreCredentialService,
        idField: "credentialRef",
        replaceable: true
    ),
    canvasPublicShareSecretNamespace: SeparateNamespace(
        service: canvasPublicShareSecretService,
        idField: "credentialRef",
        replaceable: false
    ),
    mcpServerCredentialNamespace: SeparateNamespace(
        service: mcpServerCredentialService,
        idField: "secretId",
        replaceable: true
    ),
    desktopProviderCredentialNamespace: SeparateNamespace(
        service: desktopProviderCredentialService,
        idField: "credentialRef",
        replaceable: true
    ),
    pushPlatformCredentialNamespace: SeparateNamespace(
        service: pushPlatformCredentialService,
        idField: "credentialRef",
        replaceable: true
    ),
    webSearchCredentialNamespace: SeparateNamespace(
        service: webSearchCredentialService,
        idField: "credentialRef",
        replaceable: true
    ),
    threadSecretCredentialNamespace: SeparateNamespace(
        service: threadSecretCredentialService,
        idField: "secretId",
        replaceable: true
    ),
    cloudMachineCredentialNamespace: SeparateNamespace(
        service: cloudMachineCredentialService,
        idField: "credentialRef",
        replaceable: true
    ),
    cloudDocumentNamespace: SeparateNamespace(
        service: cloudDocumentService,
        idField: "credentialRef",
        replaceable: true
    ),
    storageVaultKeyNamespace: SeparateNamespace(
        service: storageVaultKeyService,
        idField: "credentialRef",
        replaceable: false
    ),
    storageAccountNamespace: SeparateNamespace(
        service: storageAccountService,
        idField: "credentialRef",
        replaceable: true
    ),
    onePasswordServiceAccountNamespace: SeparateNamespace(
        service: onePasswordServiceAccountService,
        idField: "credentialRef",
        replaceable: true
    ),
    connectKeyNamespace: SeparateNamespace(
        service: connectKeyService,
        idField: "credentialRef",
        replaceable: false
    ),
    sshKeyNamespace: SeparateNamespace(
        service: sshKeyService,
        idField: "credentialRef",
        replaceable: false
    ),
]

private struct OwnedCredential {
    let service: String
    let account: String
}

// Before store scoping was introduced, Octant wrote provider credentials
// without kSecAttrGeneric.  Retain the persistent reference for those legacy
// items so the migration can update exactly the unscoped record; a query that
// merely omits kSecAttrGeneric would also match newly scoped records.
private struct LegacyOwnedCredential {
    let service: String
    let account: String
    let persistentReference: Data
}

// File-based Keychain items trust the cdhash of the binary that created them,
// and an ad-hoc helper's cdhash changes with every source change. A foreign
// item would otherwise block on a SecurityAgent prompt until the desktop kills
// the helper; LAContext does not suppress that legacy prompt.
_ = SecKeychainSetUserInteractionAllowed(false)

private var input = FileHandle.standardInput.readData(ofLength: maximumMessageBytes + 1)

private func emit(_ response: [String: Any]) -> Never {
    input.resetBytes(in: 0..<input.count)
    var data = (try? JSONSerialization.data(withJSONObject: response)) ?? Data()
    if data.count <= maximumMessageBytes {
        FileHandle.standardOutput.write(data)
        FileHandle.standardOutput.write(Data([0x0A]))
    }
    data.resetBytes(in: 0..<data.count)
    exit(response["ok"] as? Bool == true ? EXIT_SUCCESS : EXIT_FAILURE)
}

private func fail(_ error: StableError) -> Never {
    emit(["version": protocolVersion, "ok": false, "error": error.rawValue])
}

private func mapStatus(_ status: OSStatus) -> StableError {
    switch status {
    case errSecItemNotFound:
        return .missing
    case errSecNotAvailable, errSecInteractionNotAllowed, errSecAuthFailed:
        return .unavailable
    default:
        return .failed
    }
}

// Distinguishes a locked/needs-interaction Keychain from a Keychain that is
// simply not available at all, so the purge boundary can hand back a typed
// recovery hint instead of one generic "unavailable" bucket.
private func mapPurgeStatus(_ status: OSStatus) -> StableError {
    switch status {
    case errSecInteractionNotAllowed, errSecAuthFailed:
        return .locked
    case errSecNotAvailable:
        return .unavailable
    default:
        return .failed
    }
}

/// Security.framework can report a successful metadata query for a locked
/// keychain while deferring the protected data access until an interactive
/// prompt. Purge is never allowed to prompt or treat that state as an empty
/// inventory, so preflight every keychain in the current search list.
private func requireUnlockedKeychainSearchList() throws {
    var keychain: SecKeychain?
    let copyStatus = SecKeychainCopyDefault(&keychain)
    guard copyStatus == errSecSuccess, let keychain else { throw mapPurgeStatus(copyStatus) }
    var status: UInt32 = 0
    let statusResult = SecKeychainGetStatus(keychain, &status)
    guard statusResult == errSecSuccess else { throw mapPurgeStatus(statusResult) }
    guard (status & UInt32(kSecUnlockStateStatus)) != 0 else { throw StableError.locked }
}

// Enumerates every Octant-owned Keychain item across both owned services.
// Throws (rather than partially returning) on the first enumeration failure
// so a locked/unavailable Keychain never yields a truncated candidate list
// that a caller could mistake for "nothing to delete".
private func enumerateOwnedCredentials(storeScope: String) throws -> [OwnedCredential] {
    var candidates: [OwnedCredential] = []
    for service in octantOwnedServices {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrGeneric as String: Data(storeScope.utf8),
            kSecUseAuthenticationContext as String: nonInteractiveAuthenticationContext,
            kSecMatchLimit as String: kSecMatchLimitAll,
            kSecReturnAttributes as String: true,
        ]
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { continue }
        guard status == errSecSuccess else { throw mapPurgeStatus(status) }
        guard let items = result as? [[String: Any]] else { continue }
        for item in items {
            guard let account = item[kSecAttrAccount as String] as? String else { continue }
            candidates.append(OwnedCredential(service: service, account: account))
        }
    }
    return candidates
}

// Enumerates only legacy records which have no store scope.  The helper fails
// closed if Keychain returns an item that cannot be identified by a persistent
// reference, rather than risking a broad service/account update or delete.
private func enumerateLegacyOwnedCredentials(
    services: [String],
    account: String? = nil
) throws -> [LegacyOwnedCredential] {
    var candidates: [LegacyOwnedCredential] = []
    for service in services {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecMatchLimit as String: kSecMatchLimitAll,
            kSecReturnAttributes as String: true,
            kSecReturnPersistentRef as String: true,
            kSecUseAuthenticationContext as String: nonInteractiveAuthenticationContext,
        ]
        if let account {
            query[kSecAttrAccount as String] = account
        }
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { continue }
        guard status == errSecSuccess else { throw mapPurgeStatus(status) }
        guard let items = result as? [[String: Any]] else { throw StableError.failed }
        for item in items {
            // Scoped items are deliberately excluded. An unexpected non-Data
            // generic attribute is left untouched rather than guessing which
            // store owns it.
            guard item[kSecAttrGeneric as String] == nil else { continue }
            guard let itemAccount = item[kSecAttrAccount as String] as? String,
                  let persistentReference = item[kSecValuePersistentRef as String] as? Data
            else {
                throw StableError.failed
            }
            candidates.append(
                LegacyOwnedCredential(
                    service: service,
                    account: itemAccount,
                    persistentReference: persistentReference
                )
            )
        }
    }
    return candidates
}

// Re-scopes an exact legacy item. The persistent reference keeps the migration
// confined to the old unscoped record even if a scoped record for the same
// service/account exists by the time the request runs.
private func migrateLegacyCredential(
    _ candidate: LegacyOwnedCredential,
    storeScope: String,
    targetAccount: String
) throws {
    let attributes: [String: Any] = [
        kSecAttrAccount as String: targetAccount,
        kSecAttrGeneric as String: Data(storeScope.utf8),
    ]
    let status = SecItemUpdate(
        [kSecValuePersistentRef as String: candidate.persistentReference] as CFDictionary,
        attributes as CFDictionary
    )
    if status == errSecDuplicateItem {
        // The scoped item won a race (or was written by a newer client). It is
        // now authoritative for this exact account, so discard only the
        // persistent legacy record instead of touching any other store.
        let existingStatus = SecItemCopyMatching(
            baseQuery(service: candidate.service, account: targetAccount, storeScope: storeScope)
                as CFDictionary,
            nil
        )
        guard existingStatus == errSecSuccess else { throw mapStatus(existingStatus) }
        let deleteStatus = SecItemDelete(
            [kSecValuePersistentRef as String: candidate.persistentReference] as CFDictionary
        )
        guard deleteStatus == errSecSuccess || deleteStatus == errSecItemNotFound else {
            throw mapStatus(deleteStatus)
        }
        return
    }
    guard status == errSecSuccess || status == errSecItemNotFound else {
        throw mapStatus(status)
    }
}

private func migrateLegacyCredentialIfPresent(
    service: String,
    account: String,
    storeScope: String,
    targetAccount: String
) throws -> Bool {
    let candidates = try enumerateLegacyOwnedCredentials(services: [service], account: account)
    guard candidates.count <= 1 else { throw StableError.failed }
    guard let candidate = candidates.first else { return false }
    try migrateLegacyCredential(candidate, storeScope: storeScope, targetAccount: targetAccount)
    return true
}

private func legacyProviderCredentials(providerInstanceIds: [String]) throws -> [LegacyOwnedCredential] {
    var candidates: [LegacyOwnedCredential] = []
    for providerInstanceId in providerInstanceIds {
        let matching = try enumerateLegacyOwnedCredentials(
            services: [providerService],
            account: providerInstanceId
        )
        guard matching.count <= 1 else { throw StableError.failed }
        candidates.append(contentsOf: matching)
    }
    return candidates
}

private func migrateLegacyProviderCredentials(
    providerInstanceIds: [String],
    storeScope: String
) throws {
    for providerInstanceId in providerInstanceIds {
        _ = try migrateLegacyCredentialIfPresent(
            service: providerService,
            account: providerInstanceId,
            storeScope: storeScope,
            targetAccount: providerCredentialAccount(
                providerInstanceId: providerInstanceId,
                storeScope: storeScope
            )
        )
    }
}

// Generic-password uniqueness is service/account based; kSecAttrGeneric is a
// query attribute only. Provider account names therefore include the opaque
// store scope, just as host identities do, so copied stores may safely retain
// a provider-instance UUID without colliding in the shared Keychain.
private func providerCredentialAccount(providerInstanceId: String, storeScope: String) -> String {
    "\(providerInstanceId):\(storeScope)"
}

// A short-lived version of the scoped protocol used the raw provider UUID as
// the account and placed scope only in kSecAttrGeneric. Migrate that exact
// scoped record before creating the namespaced account, never scanning another
// store's account or scope.
private func migrateScopedCredentialIfPresent(
    service: String,
    account: String,
    storeScope: String,
    targetAccount: String
) throws -> Bool {
    guard account != targetAccount else { return false }
    var query = baseQuery(service: service, account: account, storeScope: storeScope)
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    query[kSecReturnAttributes as String] = true
    query[kSecReturnPersistentRef as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { return false }
    guard status == errSecSuccess,
          let item = result as? [String: Any],
          let persistentReference = item[kSecValuePersistentRef as String] as? Data
    else {
        throw mapStatus(status)
    }
    try migrateLegacyCredential(
        LegacyOwnedCredential(
            service: service,
            account: account,
            persistentReference: persistentReference
        ),
        storeScope: storeScope,
        targetAccount: targetAccount
    )
    return true
}

private func migrateScopedProviderCredentialIfPresent(
    providerInstanceId: String,
    storeScope: String
) throws {
    let targetAccount = providerCredentialAccount(
        providerInstanceId: providerInstanceId,
        storeScope: storeScope
    )
    _ = try migrateScopedCredentialIfPresent(
        service: providerService,
        account: providerInstanceId,
        storeScope: storeScope,
        targetAccount: targetAccount
    )
}

// Legacy provider credentials do not encode a data-directory owner. Keep the
// exact unscoped record in place for read fallback so copied pre-scope stores
// sharing a provider UUID retain access. A selected-store purge has explicit
// inventory authority and may migrate that record separately.
private func legacyProviderCredentialIfPresent(
    providerInstanceId: String
) throws -> LegacyOwnedCredential? {
    let candidates = try enumerateLegacyOwnedCredentials(
        services: [providerService],
        account: providerInstanceId
    )
    guard candidates.count <= 1 else { throw StableError.failed }
    return candidates.first
}

private func readLegacyCredentialData(_ candidate: LegacyOwnedCredential) throws -> Data {
    let query: [String: Any] = [
        kSecValuePersistentRef as String: candidate.persistentReference,
        kSecMatchLimit as String: kSecMatchLimitOne,
        kSecReturnData as String: true,
    ]
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    guard status == errSecSuccess, let credentialData = result as? Data else {
        throw mapStatus(status)
    }
    return credentialData
}

private func validKeyFingerprint(_ value: String) -> Bool {
    let range = NSRange(value.startIndex..<value.endIndex, in: value)
    return keyFingerprintPattern.firstMatch(in: value, range: range)?.range == range
}

private func fingerprintForLegacyCredential(_ candidate: LegacyOwnedCredential) throws -> String {
    var query: [String: Any] = [
        kSecValuePersistentRef as String: candidate.persistentReference,
        kSecReturnData as String: true,
    ]
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    guard status == errSecSuccess, var privateKey = result as? Data, privateKey.count == 32 else {
        throw mapPurgeStatus(status)
    }
    result = nil
    let resultFingerprint = fingerprint(forPublicKey: privateKey)
    privateKey.resetBytes(in: 0..<privateKey.count)
    return resultFingerprint
}

private func legacyHostIdentityCredentials(
    expectedFingerprint: String?
) throws -> [LegacyOwnedCredential] {
    let candidates = try enumerateLegacyOwnedCredentials(
        services: [hostIdentityService],
        account: hostIdentityKeyId
    )
    guard candidates.count <= 1 else { throw StableError.failed }
    guard let candidate = candidates.first else { return [] }
    // A legacy host private key has no store scope. Its public fingerprint from
    // the selected staged SQLite store is the only ownership evidence that can
    // safely authorize moving it into this purge scope.
    guard let expectedFingerprint,
          try fingerprintForLegacyCredential(candidate) == expectedFingerprint
    else {
        throw StableError.failed
    }
    return [candidate]
}

// The former host identity was a singleton service/account record. A complete
// local-data purge must not report success while that selected store's legacy
// private identity remains. Move the exact record to this removal scope first;
// if the scoped successor exists, the persistent-reference migration deletes
// only this legacy item. Ambiguous/invalid legacy records fail closed.
private func migrateLegacyHostIdentityCredential(
    storeScope: String,
    expectedFingerprint: String?
) throws {
    let candidates = try legacyHostIdentityCredentials(expectedFingerprint: expectedFingerprint)
    guard let candidate = candidates.first else { return }
    try migrateLegacyCredential(
        candidate,
        storeScope: storeScope,
        targetAccount: hostIdentityAccount(storeScope: storeScope)
    )
}

// SecItemUpdate replaces the data of an item another code identity owns while
// leaving that owner's ACL, so this helper still cannot read it back.
private func providerItemReadable(account: String, storeScope: String) -> Bool {
    itemReadable(service: providerService, account: account, storeScope: storeScope)
}

private func itemReadable(service: String, account: String, storeScope: String) -> Bool {
    var query = baseQuery(service: service, account: account, storeScope: storeScope)
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    query[kSecReturnData as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if var data = result as? Data { data.resetBytes(in: 0..<data.count) }
    result = nil
    return status == errSecSuccess
}

// SecItemDelete refuses an item owned by another code identity
// (errSecInvalidOwnerEdit); deleting the exact item reference does not.
private func deleteProviderItem(account: String, storeScope: String) -> OSStatus {
    deleteItem(service: providerService, account: account, storeScope: storeScope)
}

private func deleteItem(service: String, account: String, storeScope: String) -> OSStatus {
    var query = baseQuery(service: service, account: account, storeScope: storeScope)
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    query[kSecReturnRef as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    guard status == errSecSuccess else { return status }
    guard let result, CFGetTypeID(result) == SecKeychainItemGetTypeID() else { return errSecInternalError }
    return SecKeychainItemDelete(result as! SecKeychainItem)
}

private func baseQuery(service: String, account: String, storeScope: String) -> [String: Any] {
    [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrAccount as String: account,
        kSecAttrGeneric as String: Data(storeScope.utf8),
    ]
}

private func validProviderInstanceId(_ value: String) -> Bool {
    let range = NSRange(value.startIndex..<value.endIndex, in: value)
    return uuidPattern.firstMatch(in: value, range: range)?.range == range
}

private func validStoreScope(_ value: String) -> Bool {
    let range = NSRange(value.startIndex..<value.endIndex, in: value)
    return storeScopePattern.firstMatch(in: value, range: range)?.range == range
}

private func validProviderInstanceIds(_ values: [String]) -> Bool {
    guard values.count <= maximumPurgeProviderInstances else { return false }
    let normalized = values.map { $0.lowercased() }
    return normalized.allSatisfy(validProviderInstanceId) && Set(normalized).count == normalized.count
}

// kSecAttrGeneric is queryable but is not part of a generic-password item's
// uniqueness key. The fixed legacy account would therefore collide when two
// data directories create host identities. New records namespace the account
// itself, while legacy `host-identity` records are migrated on the first
// authenticated use of the exact store identity.
private func hostIdentityAccount(storeScope: String) -> String {
    "\(hostIdentityKeyId):\(storeScope)"
}
private func fingerprint(forPublicKey data: Data) -> String {
    let digest = SHA256.hash(data: data)
    return digest.map { String(format: "%02x", $0) }.joined()
}

private func randomPrivateKeyMaterial() -> Data {
    var bytes = [UInt8](repeating: 0, count: 32)
    let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
    guard status == errSecSuccess else { fail(.unavailable) }
    return Data(bytes)
}

private func ensureHostIdentityKey(
    storeScope: String,
    expectedLegacyFingerprint: String? = nil
) -> (fingerprint: String, privateKey: Data) {
    let account = hostIdentityAccount(storeScope: storeScope)
    var query = baseQuery(service: hostIdentityService, account: account, storeScope: storeScope)
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    query[kSecReturnData as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecSuccess, let privateKey = result as? Data, privateKey.count == 32 {
        // Public material fingerprint is derived from private material hash for stable identity
        // without exporting a private key. Private key never leaves this process response path.
        let fp = fingerprint(forPublicKey: privateKey)
        result = nil
        return (fp, privateKey)
    }
    if status != errSecItemNotFound {
        fail(mapStatus(status))
    }

    // A legacy host identity was a singleton. The persisted fingerprint from
    // this selected store is the only ownership evidence that authorizes
    // moving it into this scope; a second data directory must never claim it
    // simply because it happens to initialize first.
    do {
        try migrateLegacyHostIdentityCredential(
            storeScope: storeScope,
            expectedFingerprint: expectedLegacyFingerprint
        )
    } catch let error as StableError {
        fail(error)
    } catch {
        fail(.failed)
    }

    query = baseQuery(service: hostIdentityService, account: account, storeScope: storeScope)
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    query[kSecReturnData as String] = true
    result = nil
    let migratedStatus = SecItemCopyMatching(query as CFDictionary, &result)
    if migratedStatus == errSecSuccess, let privateKey = result as? Data, privateKey.count == 32 {
        let fp = fingerprint(forPublicKey: privateKey)
        result = nil
        return (fp, privateKey)
    }
    if migratedStatus != errSecItemNotFound {
        fail(mapStatus(migratedStatus))
    }

    let privateKey = randomPrivateKeyMaterial()
    var addQuery = baseQuery(service: hostIdentityService, account: account, storeScope: storeScope)
    addQuery[kSecValueData as String] = privateKey
    addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
    addQuery.removeValue(forKey: kSecValueData as String)
    guard addStatus == errSecSuccess else { fail(mapStatus(addStatus)) }
    let fp = fingerprint(forPublicKey: privateKey)
    return (fp, privateKey)
}

private func rotateHostIdentityKey(storeScope: String) -> String {
    _ = SecItemDelete(
        baseQuery(
            service: hostIdentityService,
            account: hostIdentityAccount(storeScope: storeScope),
            storeScope: storeScope
        ) as CFDictionary
    )
    return ensureHostIdentityKey(storeScope: storeScope).fingerprint
}

private func signHostPayload(_ payloadBase64: String, storeScope: String) -> (fingerprint: String, signature: String) {
    let ensured = ensureHostIdentityKey(storeScope: storeScope)
    guard let payload = Data(base64Encoded: payloadBase64), !payload.isEmpty else { fail(.failed) }
    // HMAC-SHA256 with host private material; response only returns signature + fingerprint.
    let key = SymmetricKey(data: ensured.privateKey)
    let signature = HMAC<SHA256>.authenticationCode(for: payload, using: key)
    let signatureData = Data(signature)
    return (ensured.fingerprint, signatureData.base64EncodedString())
}

guard servicePrefix != nil,
      input.count <= maximumMessageBytes,
      input.last == 0x0A,
      input.dropLast().firstIndex(of: 0x0A) == nil,
      let object = try? JSONSerialization.jsonObject(with: input),
      let request = object as? [String: Any],
      request["version"] as? Int == protocolVersion,
      let operation = request["operation"] as? String
else {
    fail(.failed)
}

// Owner unlock key path: make, sign one text, forget. No operation returns or
// imports private material, and a Mac without a Secure Enclave or without a
// password set refuses instead of making a software key.
private func ownerUnlockAccount(storeScope: String) -> String {
    "owner-unlock:\(storeScope)"
}

private func base64URL(_ data: Data) -> String {
    data.base64EncodedString()
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "")
}

private func requireOwnerUnlockHardware() {
    guard SecureEnclave.isAvailable else { fail(.unavailable) }
    var error: NSError?
    guard LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
        fail(.unavailable)
    }
}

private func loadOwnerUnlockBlob(storeScope: String) -> Data {
    var query = baseQuery(
        service: ownerUnlockService,
        account: ownerUnlockAccount(storeScope: storeScope),
        storeScope: storeScope
    )
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    query[kSecReturnData as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    guard status == errSecSuccess else { fail(mapStatus(status)) }
    guard let blob = result as? Data, !blob.isEmpty else { fail(.missing) }
    return blob
}

if request["namespace"] as? String == ownerUnlockNamespace {
    guard let storeScope = request["storeScope"] as? String, validStoreScope(storeScope) else {
        fail(.failed)
    }
    let account = ownerUnlockAccount(storeScope: storeScope)
    let commonOwnerKeys: Set<String> = ["version", "namespace", "operation", "storeScope"]
    switch operation {
    case "make":
        guard Set(request.keys) == commonOwnerKeys else { fail(.failed) }
        requireOwnerUnlockHardware()
        var accessError: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(
            nil,
            kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
            [.privateKeyUsage, .userPresence],
            &accessError
        ) else {
            fail(.unavailable)
        }
        guard let key = try? SecureEnclave.P256.Signing.PrivateKey(accessControl: access) else {
            fail(.unavailable)
        }
        _ = SecItemDelete(
            baseQuery(service: ownerUnlockService, account: account, storeScope: storeScope)
                as CFDictionary
        )
        var addQuery = baseQuery(service: ownerUnlockService, account: account, storeScope: storeScope)
        addQuery[kSecValueData as String] = key.dataRepresentation
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
        let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
        addQuery.removeValue(forKey: kSecValueData as String)
        guard addStatus == errSecSuccess else { fail(mapStatus(addStatus)) }
        emit([
            "version": protocolVersion,
            "ok": true,
            "operation": "make",
            "publicKey": base64URL(key.publicKey.derRepresentation),
        ])
    case "sign":
        guard Set(request.keys) == commonOwnerKeys.union(["payload"]),
              let payloadBase64 = request["payload"] as? String,
              let payload = Data(base64Encoded: payloadBase64),
              !payload.isEmpty
        else {
            fail(.failed)
        }
        requireOwnerUnlockHardware()
        let blob = loadOwnerUnlockBlob(storeScope: storeScope)
        let context = LAContext()
        context.localizedReason = ownerUnlockPrompt
        do {
            let key = try SecureEnclave.P256.Signing.PrivateKey(
                dataRepresentation: blob,
                authenticationContext: context
            )
            let signature = try key.signature(for: payload)
            emit([
                "version": protocolVersion,
                "ok": true,
                "operation": "sign",
                "signature": base64URL(signature.rawRepresentation),
            ])
        } catch let error as LAError {
            switch error.code {
            case .userCancel, .appCancel, .systemCancel:
                fail(.cancelled)
            default:
                fail(.unavailable)
            }
        } catch {
            fail(.unavailable)
        }
    case "forget":
        guard Set(request.keys) == commonOwnerKeys else { fail(.failed) }
        let status = SecItemDelete(
            baseQuery(service: ownerUnlockService, account: account, storeScope: storeScope)
                as CFDictionary
        )
        guard status == errSecSuccess || status == errSecItemNotFound else {
            fail(mapStatus(status))
        }
        emit(["version": protocolVersion, "ok": true, "operation": "forget"])
    default:
        fail(.failed)
    }
}

// Host-identity namespace path
if let namespace = request["namespace"] as? String, separateNamespaces[namespace] == nil {
    guard namespace == hostIdentityNamespace,
          let keyId = request["keyId"] as? String,
          keyId == hostIdentityKeyId,
          let storeScope = request["storeScope"] as? String,
          validStoreScope(storeScope)
    else {
        fail(.failed)
    }

    switch operation {
    case "ensure":
        let ensureKeys: Set<String> = ["version", "namespace", "operation", "keyId", "storeScope"]
        guard Set(request.keys) == ensureKeys || Set(request.keys) == ensureKeys.union(["expectedFingerprint"])
        else { fail(.failed) }
        let expectedFingerprint: String?
        if request["expectedFingerprint"] == nil {
            expectedFingerprint = nil
        } else if let value = request["expectedFingerprint"] as? String, validKeyFingerprint(value) {
            expectedFingerprint = value
        } else {
            fail(.failed)
        }
        let ensured = ensureHostIdentityKey(
            storeScope: storeScope,
            expectedLegacyFingerprint: expectedFingerprint
        )
        emit([
            "version": protocolVersion,
            "ok": true,
            "operation": "ensure",
            "keyId": hostIdentityKeyId,
            "fingerprint": ensured.fingerprint,
        ])
    case "rotate":
        guard Set(request.keys) == Set(["version", "namespace", "operation", "keyId", "storeScope"]) else { fail(.failed) }
        let fp = rotateHostIdentityKey(storeScope: storeScope)
        emit([
            "version": protocolVersion,
            "ok": true,
            "operation": "rotate",
            "keyId": hostIdentityKeyId,
            "fingerprint": fp,
        ])
    case "sign":
        guard Set(request.keys) == Set(["version", "namespace", "operation", "keyId", "storeScope", "payload"]),
              let payload = request["payload"] as? String,
              !payload.isEmpty
        else {
            fail(.failed)
        }
        let signed = signHostPayload(payload, storeScope: storeScope)
        emit([
            "version": protocolVersion,
            "ok": true,
            "operation": "sign",
            "keyId": hostIdentityKeyId,
            "fingerprint": signed.fingerprint,
            "signature": signed.signature,
        ])
    default:
        fail(.failed)
    }
}

// Data-lifecycle purge path: enumerates and, unless dryRun, deletes only
// Keychain items attached to the selected opaque store scope. It never reports
// plaintext credential material or inspects another store's credentials.
if operation == "purge" {
    let purgeKeys: Set<String> = ["version", "operation", "dryRun", "storeScope", "providerInstanceIds"]
    guard (Set(request.keys) == purgeKeys || Set(request.keys) == purgeKeys.union(["hostIdentityFingerprint"])),
          let dryRun = request["dryRun"] as? Bool,
          let storeScope = request["storeScope"] as? String,
          validStoreScope(storeScope),
          let providerInstanceIds = request["providerInstanceIds"] as? [String],
          validProviderInstanceIds(providerInstanceIds)
    else {
        fail(.failed)
    }
    let hostIdentityFingerprint: String?
    if request["hostIdentityFingerprint"] is NSNull || request["hostIdentityFingerprint"] == nil {
        hostIdentityFingerprint = nil
    } else if let value = request["hostIdentityFingerprint"] as? String, validKeyFingerprint(value) {
        hostIdentityFingerprint = value
    } else {
        fail(.failed)
    }

    do {
        try requireUnlockedKeychainSearchList()
    } catch let error as StableError {
        fail(error)
    } catch {
        fail(.failed)
    }

    let candidates: [OwnedCredential]
    do {
        candidates = try enumerateOwnedCredentials(storeScope: storeScope)
    } catch let error as StableError {
        fail(error)
    } catch {
        fail(.failed)
    }

    if dryRun {
        // A preview must not claim or re-scope any legacy item. The server
        // supplies only provider identities referenced by the selected store,
        // so this count remains ownership-preserving even on a Mac that has
        // several pre-upgrade data directories.
        let legacyCandidates: [LegacyOwnedCredential]
        let legacyHostCandidates: [LegacyOwnedCredential]
        do {
            legacyCandidates = try legacyProviderCredentials(providerInstanceIds: providerInstanceIds)
            legacyHostCandidates = try legacyHostIdentityCredentials(
                expectedFingerprint: hostIdentityFingerprint
            )
        } catch let error as StableError {
            fail(error)
        } catch {
            fail(.failed)
        }
        emit([
            "version": protocolVersion,
            "ok": true,
            "operation": "purge",
            "dryRun": true,
            "matchedCount": candidates.count + legacyCandidates.count + legacyHostCandidates.count,
        ])
    }

    do {
        // A destructive purge may migrate only the provider identities that
        // the selected SQLite store supplied. Never enumerate or claim every
        // unscoped Keychain credential: another pre-upgrade store may own it.
        try migrateLegacyProviderCredentials(
            providerInstanceIds: providerInstanceIds,
            storeScope: storeScope
        )
        try migrateLegacyHostIdentityCredential(
            storeScope: storeScope,
            expectedFingerprint: hostIdentityFingerprint
        )
    } catch let error as StableError {
        fail(error)
    } catch {
        fail(.failed)
    }

    let migratedCandidates: [OwnedCredential]
    do {
        migratedCandidates = try enumerateOwnedCredentials(storeScope: storeScope)
    } catch let error as StableError {
        fail(error)
    } catch {
        fail(.failed)
    }

    var deletedCount = 0
    var failedCount = 0
    for candidate in migratedCandidates {
        let status = SecItemDelete(
            baseQuery(service: candidate.service, account: candidate.account, storeScope: storeScope) as CFDictionary
        )
        if status == errSecSuccess || status == errSecItemNotFound {
            deletedCount += 1
        } else {
            failedCount += 1
        }
    }
    emit([
        "version": protocolVersion,
        "ok": true,
        "operation": "purge",
        "dryRun": false,
        "deletedCount": deletedCount,
        "failedCount": failedCount,
    ])
}

// Replica device-key and sync bucket key paths. Neither has legacy records to
// migrate, and a request that names a namespace never falls through to the
// provider service.
if request["namespace"] != nil {
    guard let namespaceName = request["namespace"] as? String,
          let namespace = separateNamespaces[namespaceName],
          let itemId = request[namespace.idField] as? String,
          validProviderInstanceId(itemId),
          let storeScope = request["storeScope"] as? String,
          validStoreScope(storeScope)
    else {
        fail(.failed)
    }
    let commonKeys: Set<String> = ["version", "operation", "namespace", namespace.idField, "storeScope"]
    let allowedKeys = operation == "set" ? commonKeys.union(["credential"]) : commonKeys
    guard Set(request.keys) == allowedKeys else {
        fail(.failed)
    }
    let itemAccount = providerCredentialAccount(providerInstanceId: itemId, storeScope: storeScope)
    switch operation {
    case "set":
        guard let credential = request["credential"] as? String,
              !credential.isEmpty,
              var credentialData = credential.data(using: .utf8)
        else {
            fail(.failed)
        }
        var addQuery = baseQuery(service: namespace.service, account: itemAccount, storeScope: storeScope)
        addQuery[kSecValueData as String] = credentialData
        var addStatus = SecItemAdd(addQuery as CFDictionary, nil)
        // A device key is written once: replacing one would strand every
        // signature its public half already vouches for. A bucket key pair is
        // replaced the way a provider credential is, including an item an
        // earlier helper build wrote and this one cannot read back.
        if namespace.replaceable, addStatus == errSecDuplicateItem {
            if !itemReadable(service: namespace.service, account: itemAccount, storeScope: storeScope) {
                let deleteStatus = deleteItem(service: namespace.service, account: itemAccount, storeScope: storeScope)
                guard deleteStatus == errSecSuccess || deleteStatus == errSecItemNotFound else {
                    addQuery.removeValue(forKey: kSecValueData as String)
                    credentialData.resetBytes(in: 0..<credentialData.count)
                    fail(mapStatus(deleteStatus))
                }
                addStatus = SecItemAdd(addQuery as CFDictionary, nil)
            }
            if addStatus == errSecDuplicateItem {
                addStatus = SecItemUpdate(
                    baseQuery(service: namespace.service, account: itemAccount, storeScope: storeScope) as CFDictionary,
                    [kSecValueData as String: credentialData] as CFDictionary
                )
            }
        }
        addQuery.removeValue(forKey: kSecValueData as String)
        credentialData.resetBytes(in: 0..<credentialData.count)
        guard addStatus == errSecSuccess else { fail(mapStatus(addStatus)) }
        guard itemReadable(service: namespace.service, account: itemAccount, storeScope: storeScope) else {
            fail(.unavailable)
        }
        emit(["version": protocolVersion, "ok": true])
    case "has":
        var query = baseQuery(service: namespace.service, account: itemAccount, storeScope: storeScope)
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        let status = SecItemCopyMatching(query as CFDictionary, nil)
        if status == errSecItemNotFound {
            emit(["version": protocolVersion, "ok": true, "present": false])
        }
        guard status == errSecSuccess else { fail(mapStatus(status)) }
        emit(["version": protocolVersion, "ok": true, "present": true])
    case "resolve":
        var query = baseQuery(service: namespace.service, account: itemAccount, storeScope: storeScope)
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess else { fail(mapStatus(status)) }
        guard var credentialData = result as? Data,
              let credential = String(data: credentialData, encoding: .utf8)
        else {
            fail(.failed)
        }
        result = nil
        credentialData.resetBytes(in: 0..<credentialData.count)
        emit(["version": protocolVersion, "ok": true, "credential": credential])
    case "delete":
        let status = deleteItem(service: namespace.service, account: itemAccount, storeScope: storeScope)
        guard status == errSecSuccess || status == errSecItemNotFound else { fail(mapStatus(status)) }
        emit(["version": protocolVersion, "ok": true])
    default:
        fail(.failed)
    }
}

// Provider-credentials path (existing)
guard let account = request["providerInstanceId"] as? String,
      validProviderInstanceId(account),
      let storeScope = request["storeScope"] as? String,
      validStoreScope(storeScope)
else {
    fail(.failed)
}
let providerAccount = providerCredentialAccount(providerInstanceId: account, storeScope: storeScope)

let commonKeys: Set<String> = ["version", "operation", "providerInstanceId", "storeScope"]
// `readOnly` asks has/resolve to read this exact scoped item and nothing more:
// no re-scoping of an earlier record and no fallback to an unscoped legacy item,
// so reading another app's store never writes to it.
var readOnly = false
if request.keys.contains("readOnly") {
    guard operation == "has" || operation == "resolve", request["readOnly"] as? Bool == true else {
        fail(.failed)
    }
    readOnly = true
}
let allowedKeys = operation == "set"
    ? commonKeys.union(["credential"])
    : (readOnly ? commonKeys.union(["readOnly"]) : commonKeys)
guard Set(request.keys) == allowedKeys else {
    fail(.failed)
}

switch operation {
case "set":
    guard let credential = request["credential"] as? String,
          !credential.isEmpty,
          var credentialData = credential.data(using: .utf8)
    else {
        fail(.failed)
    }
    // A previous scoped/raw-account record belongs to this exact store and can
    // migrate. An unscoped record may belong to a copied store, so leave it as
    // a fallback while this selected store writes its independent credential.
    do {
        try migrateScopedProviderCredentialIfPresent(providerInstanceId: account, storeScope: storeScope)
    } catch let error as StableError {
        credentialData.resetBytes(in: 0..<credentialData.count)
        fail(error)
    } catch {
        credentialData.resetBytes(in: 0..<credentialData.count)
        fail(.failed)
    }

    var addQuery = baseQuery(service: providerService, account: providerAccount, storeScope: storeScope)
    addQuery[kSecValueData as String] = credentialData
    var addStatus = SecItemAdd(addQuery as CFDictionary, nil)
    if addStatus == errSecDuplicateItem,
       !providerItemReadable(account: providerAccount, storeScope: storeScope)
    {
        let deleteStatus = deleteProviderItem(account: providerAccount, storeScope: storeScope)
        guard deleteStatus == errSecSuccess || deleteStatus == errSecItemNotFound else {
            addQuery.removeValue(forKey: kSecValueData as String)
            credentialData.resetBytes(in: 0..<credentialData.count)
            fail(mapStatus(deleteStatus))
        }
        addStatus = SecItemAdd(addQuery as CFDictionary, nil)
    }
    let finalStatus: OSStatus
    if addStatus == errSecDuplicateItem {
        finalStatus = SecItemUpdate(
            baseQuery(service: providerService, account: providerAccount, storeScope: storeScope) as CFDictionary,
            [kSecValueData as String: credentialData] as CFDictionary
        )
    } else {
        finalStatus = addStatus
    }
    addQuery.removeValue(forKey: kSecValueData as String)
    credentialData.resetBytes(in: 0..<credentialData.count)
    guard finalStatus == errSecSuccess else { fail(mapStatus(finalStatus)) }
    guard providerItemReadable(account: providerAccount, storeScope: storeScope) else { fail(.unavailable) }
    emit(["version": protocolVersion, "ok": true])

case "has":
    var query = baseQuery(service: providerService, account: providerAccount, storeScope: storeScope)
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var status = SecItemCopyMatching(query as CFDictionary, nil)
    if status == errSecItemNotFound && !readOnly {
        do {
            try migrateScopedProviderCredentialIfPresent(providerInstanceId: account, storeScope: storeScope)
        } catch let error as StableError {
            fail(error)
        } catch {
            fail(.failed)
        }
        status = SecItemCopyMatching(query as CFDictionary, nil)
    }
    if status == errSecItemNotFound {
        if !readOnly {
            do {
                if try legacyProviderCredentialIfPresent(providerInstanceId: account) != nil {
                    emit(["version": protocolVersion, "ok": true, "present": true])
                }
            } catch let error as StableError {
                fail(error)
            } catch {
                fail(.failed)
            }
        }
        emit(["version": protocolVersion, "ok": true, "present": false])
    }
    guard status == errSecSuccess else { fail(mapStatus(status)) }
    emit(["version": protocolVersion, "ok": true, "present": true])

case "resolve":
    var query = baseQuery(service: providerService, account: providerAccount, storeScope: storeScope)
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    query[kSecReturnData as String] = true
    var result: CFTypeRef?
    var status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound && !readOnly {
        do {
            try migrateScopedProviderCredentialIfPresent(providerInstanceId: account, storeScope: storeScope)
        } catch let error as StableError {
            fail(error)
        } catch {
            fail(.failed)
        }
        result = nil
        status = SecItemCopyMatching(query as CFDictionary, &result)
    }
    if status == errSecItemNotFound && !readOnly {
        do {
            guard let legacy = try legacyProviderCredentialIfPresent(providerInstanceId: account) else {
                fail(.missing)
            }
            var credentialData = try readLegacyCredentialData(legacy)
            guard let credential = String(data: credentialData, encoding: .utf8) else {
                fail(.failed)
            }
            credentialData.resetBytes(in: 0..<credentialData.count)
            emit(["version": protocolVersion, "ok": true, "credential": credential])
        } catch let error as StableError {
            fail(error)
        } catch {
            fail(.failed)
        }
    }
    guard status == errSecSuccess else { fail(mapStatus(status)) }
    guard var credentialData = result as? Data,
          let credential = String(data: credentialData, encoding: .utf8)
    else {
        fail(.failed)
    }
    result = nil
    credentialData.resetBytes(in: 0..<credentialData.count)
    emit(["version": protocolVersion, "ok": true, "credential": credential])

case "delete":
    do {
        try migrateScopedProviderCredentialIfPresent(providerInstanceId: account, storeScope: storeScope)
    } catch let error as StableError {
        fail(error)
    } catch {
        fail(.failed)
    }
    let status = deleteProviderItem(account: providerAccount, storeScope: storeScope)
    guard status == errSecSuccess || status == errSecItemNotFound else { fail(mapStatus(status)) }
    emit(["version": protocolVersion, "ok": true])

default:
    fail(.failed)
}
