// The keys paired computers seal this phone's notifications to: one X25519
// key pair for each computer, kept in the Keychain where the app and its
// notification service extension both read them.
//
// The extension runs in its own process, often while the phone is locked, so
// an item is readable from the first unlock on, and it is never restored onto
// another device. The shared access group is the status App Group both
// targets are signed with already: iOS takes an App Group as a Keychain access
// group, so the build needs no entitlement of its own for this.

import CryptoKit
import Foundation
import Security

struct NotificationKeyVault {
  private static let service = "sh.octant.push-text-keys"
  private static let accessGroupInfoKey = "OctantStatusAppGroup"

  private let accessGroup: String

  /// Nil in a build without the App Group: the extension could not read a key kept there.
  init?(bundle: Bundle = .main) {
    guard
      let group = bundle.object(forInfoDictionaryKey: Self.accessGroupInfoKey) as? String,
      !group.isEmpty
    else { return nil }
    accessGroup = group
  }

  private struct Stored: Codable {
    let deviceId: String
    /// The raw private key.
    let key: Data
  }

  private func query(hostId: String?) -> [String: Any] {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.service,
      kSecAttrAccessGroup as String: accessGroup,
    ]
    if let hostId { query[kSecAttrAccount as String] = hostId }
    return query
  }

  /// The public half of the key for one computer and this device id, unpadded
  /// base64url, made on first use. A key made for another device id is
  /// replaced: the device id is bound into what the computer seals, so the old
  /// one could never open it. Nil when the Keychain cannot say what it holds,
  /// as before the first unlock, so a key it does hold is not replaced.
  func publicKey(hostId: String, deviceId: String) -> String? {
    var lookup = query(hostId: hostId)
    lookup[kSecReturnData as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(lookup as CFDictionary, &result)
    guard status == errSecSuccess || status == errSecItemNotFound else { return nil }
    if let held = (result as? Data).flatMap({ decode(hostId: hostId, data: $0) }),
      held.deviceId == deviceId
    {
      return SealedPushText.base64URLEncode(held.privateKey.publicKey.rawRepresentation)
    }
    let key = Curve25519.KeyAgreement.PrivateKey()
    guard forget(hostId: hostId),
      let data = try? JSONEncoder().encode(Stored(deviceId: deviceId, key: key.rawRepresentation))
    else { return nil }
    var item = query(hostId: hostId)
    item[kSecValueData as String] = data
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { return nil }
    return SealedPushText.base64URLEncode(key.publicKey.rawRepresentation)
  }

  /// Every held key, for the extension: a sealed alert does not name its computer.
  func keys() -> [NotificationKey] {
    var lookup = query(hostId: nil)
    lookup[kSecReturnAttributes as String] = true
    lookup[kSecReturnData as String] = true
    lookup[kSecMatchLimit as String] = kSecMatchLimitAll
    var result: CFTypeRef?
    guard SecItemCopyMatching(lookup as CFDictionary, &result) == errSecSuccess,
      let items = result as? [[String: Any]]
    else { return [] }
    return items.compactMap { item in
      guard let hostId = item[kSecAttrAccount as String] as? String,
        let data = item[kSecValueData as String] as? Data
      else { return nil }
      return decode(hostId: hostId, data: data)
    }
  }

  /// Whether no key for the computer is left.
  func forget(hostId: String) -> Bool {
    let status = SecItemDelete(query(hostId: hostId) as CFDictionary)
    return status == errSecSuccess || status == errSecItemNotFound
  }

  private func decode(hostId: String, data: Data) -> NotificationKey? {
    guard let stored = try? JSONDecoder().decode(Stored.self, from: data),
      let key = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: stored.key)
    else { return nil }
    return NotificationKey(hostId: hostId, deviceId: stored.deviceId, privateKey: key)
  }
}
