// Opens the words of an alert a paired computer sealed to this phone.
//
// A computer that sends through a notification service seals them, because
// the service could otherwise read them. The message then carries only an
// encapsulated key and the sealed text, and names no computer: every key this
// phone holds is tried, and the one whose authentication tag verifies is the
// computer that sealed it. What comes out is a direct alert's own fields,
// which `DirectNotificationParser` then checks like any other. The rules match
// the iPhone's `SealedPushText`. No Android class is used, so a desktop JVM
// runs this in the test that seals as the computer does.

package sh.octant.push

import java.io.ByteArrayOutputStream

/** The key this phone made for one computer's notifications. */
class NotificationKey(val hostId: String, val deviceId: String, val privateKey: ByteArray)

object SealedPushText {
  private const val PAYLOAD_VERSION = "3"
  /** Every text is padded to this before it is sealed, so any other length was not sealed to the rules. */
  private const val PLAINTEXT_BYTES = 1_024
  private const val TAG_BYTES = 16
  private val textFields = listOf("kind", "hostId", "threadId", "mode", "title", "body")

  /**
   * A direct alert's data as it came, and a sealed one's once opened. Null
   * leaves the placeholder. The keys are read only for a sealed alert.
   */
  fun fields(data: Map<String, String>, keys: () -> List<NotificationKey>): Map<String, String>? {
    if (data["v"] != PAYLOAD_VERSION) return data
    val encapsulatedKey = data["key"]?.let(Base64Url::decode) ?: return null
    val sealed = data["text"]?.let(Base64Url::decode) ?: return null
    if (encapsulatedKey.size != X25519.KEY_BYTES || sealed.size != PLAINTEXT_BYTES + TAG_BYTES) return null
    for (key in keys()) {
      val info = "octant-push-text-v1\n${key.hostId}\n${key.deviceId}".toByteArray(Charsets.UTF_8)
      val plaintext =
        Hpke.open(key.privateKey, encapsulatedKey, info, ByteArray(0), sealed) ?: continue
      return directFields(String(plaintext, Charsets.UTF_8), key)
    }
    return null
  }

  /** Whether an alert is from a computer removed from this phone, so nothing is shown for it. */
  fun isFromRemoved(fields: Map<String, String>?, forgotten: Set<String>): Boolean =
    fields?.get("hostId")?.let(forgotten::contains) == true

  /** The opened JSON as the strings a direct message would have carried. */
  private fun directFields(json: String, key: NotificationKey): Map<String, String>? {
    val opened = MinimalJson.parse(json) as? Map<*, *> ?: return null
    // A computer speaks for itself only: its key opens no other's alert.
    if (opened["v"] != 2L || opened["hostId"] != key.hostId) return null
    if (opened["title"] == null || opened["body"] == null) return null
    val fields = mutableMapOf("v" to "2")
    for (name in textFields) {
      if (name in opened) fields[name] = opened[name] as? String ?: return null
    }
    return fields
  }
}

/** Unpadded base64url. The platform's own arrived with Android 8, after the oldest this app supports. */
object Base64Url {
  private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

  /** Null for any other character or an impossible length. */
  fun decode(text: String): ByteArray? {
    if (text.length % 4 == 1) return null
    val out = ByteArrayOutputStream()
    var buffer = 0
    var bits = 0
    for (character in text) {
      val value = ALPHABET.indexOf(character)
      if (value < 0) return null
      buffer = (buffer shl 6) or value
      bits += 6
      if (bits >= 8) {
        bits -= 8
        out.write((buffer shr bits) and 0xFF)
      }
    }
    return out.toByteArray()
  }

  fun encode(bytes: ByteArray): String {
    val out = StringBuilder()
    var buffer = 0
    var bits = 0
    for (byte in bytes) {
      buffer = (buffer shl 8) or (byte.toInt() and 0xFF)
      bits += 8
      while (bits >= 6) {
        bits -= 6
        out.append(ALPHABET[(buffer shr bits) and 0x3F])
      }
    }
    if (bits > 0) out.append(ALPHABET[(buffer shl (6 - bits)) and 0x3F])
    return out.toString()
  }
}
