// Opens the words of an alert a paired computer sealed to this phone.
//
// A computer that sends through a notification service seals them, because
// the service could otherwise read them. The payload then carries only a
// placeholder, an encapsulated key and the sealed text, and names no
// computer: every key this phone holds is tried, and the one whose
// authentication tag verifies is the computer that sealed it.
//
// The construction is HPKE (RFC 9180) base mode with DHKEM(X25519,
// HKDF-SHA256), HKDF-SHA256 and AES-256-GCM, one message, with the computer
// and the device bound into the info. What comes out is a direct alert's own
// fields, which `DirectNotificationParser` then checks like any other.
//
// Shared by the notification service extension and the app's module. It
// imports only Foundation and CryptoKit: no network and no Keychain.

import CryptoKit
import Foundation

/// The key this phone made for one computer's notifications.
struct NotificationKey {
  let hostId: String
  let deviceId: String
  let privateKey: Curve25519.KeyAgreement.PrivateKey
}

/// The fields `DirectNotificationParser` reads, from the payload or from a sealed text.
struct PushAlertFields {
  let octant: [String: Any]
  let title: String
  let body: String
}

enum SealedPushText {
  static let payloadVersion = 3
  /// Every text is padded to this before it is sealed, so any other length was not sealed to the rules.
  private static let plaintextBytes = 1_024
  private static let tagBytes = 16

  /// Whether this system can open a sealed text: CryptoKit's HPKE arrived with iOS 17.
  static var canOpen: Bool {
    if #available(iOS 17.0, macOS 14.0, *) { return true }
    return false
  }

  /// A direct alert's fields as they came, and a sealed one's once opened.
  /// Nil leaves the placeholder. The keys are read only for a sealed alert.
  static func fields(
    octant: [String: Any], title: String, body: String, keys: () -> [NotificationKey]
  ) -> PushAlertFields? {
    guard octant["v"] as? Int == payloadVersion else {
      return PushAlertFields(octant: octant, title: title, body: body)
    }
    guard #available(iOS 17.0, macOS 14.0, *),
      let encapsulatedKey = (octant["key"] as? String).flatMap(base64URLDecode),
      encapsulatedKey.count == 32,
      let sealed = (octant["text"] as? String).flatMap(base64URLDecode),
      sealed.count == plaintextBytes + tagBytes
    else { return nil }
    for key in keys() {
      let info = Data("octant-push-text-v1\n\(key.hostId)\n\(key.deviceId)".utf8)
      guard
        let plaintext = open(
          sealed, encapsulatedKey: encapsulatedKey, privateKey: key.privateKey, info: info)
      else { continue }
      // A computer speaks for itself only: its key opens no other's alert.
      guard let opened = try? JSONSerialization.jsonObject(with: plaintext) as? [String: Any],
        opened["hostId"] as? String == key.hostId,
        let title = opened["title"] as? String,
        let body = opened["body"] as? String
      else { return nil }
      return PushAlertFields(octant: opened, title: title, body: body)
    }
    return nil
  }

  @available(iOS 17.0, macOS 14.0, *)
  static func open(
    _ ciphertext: Data, encapsulatedKey: Data, privateKey: Curve25519.KeyAgreement.PrivateKey,
    info: Data, associatedData: Data = Data()
  ) -> Data? {
    let suite = HPKE.Ciphersuite(
      kem: .Curve25519_HKDF_SHA256, kdf: .HKDF_SHA256, aead: .AES_GCM_256)
    guard
      var recipient = try? HPKE.Recipient(
        privateKey: privateKey, ciphersuite: suite, info: info, encapsulatedKey: encapsulatedKey)
    else { return nil }
    return try? recipient.open(ciphertext, authenticating: associatedData)
  }

  /// Unpadded base64url; nil for any other character.
  static func base64URLDecode(_ value: String) -> Data? {
    let valid = value.utf8.allSatisfy {
      (0x30...0x39).contains($0) || (0x41...0x5A).contains($0) || (0x61...0x7A).contains($0)
        || $0 == 0x2D || $0 == 0x5F
    }
    guard valid else { return nil }
    let text = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    return Data(base64Encoded: text + String(repeating: "=", count: (4 - text.count % 4) % 4))
  }

  static func base64URLEncode(_ data: Data) -> String {
    data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }
}
