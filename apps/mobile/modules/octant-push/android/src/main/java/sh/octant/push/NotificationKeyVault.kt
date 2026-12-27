// The phone's notification keys on Android, one X25519 key pair per paired
// computer. Each private key is encrypted under an AES key that lives in the
// Android Keystore and cannot be read out of it, and only that ciphertext is
// kept in the app's private storage, which the app's disabled backup never
// copies. The receiver runs in the app's own process, so it reads the same
// store the module writes.

package sh.octant.push

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class NotificationKeyVault(context: Context) {
  private val preferences =
    context.applicationContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

  /**
   * The public half of the key for one computer and this device id, unpadded
   * base64url, made on first use. A key made for another device id is
   * replaced: the device id is bound into what the computer seals, so the old
   * one could never open it.
   */
  fun publicKey(hostId: String, deviceId: String): String? {
    val existing = decode(hostId, preferences.getString(entry(hostId), null))
    if (existing != null && existing.deviceId == deviceId) {
      // In use again, so it no longer goes with a removal from earlier.
      if (!preferences.edit().remove(removed(hostId)).commit()) return null
      return Base64Url.encode(X25519.publicKey(existing.privateKey))
    }
    val privateKey = ByteArray(X25519.KEY_BYTES).also { SecureRandom().nextBytes(it) }
    val sealed = encrypt("$deviceId\n${Base64Url.encode(privateKey)}") ?: return null
    // Committed before returning, so a key the computer is told about is never lost.
    val written = preferences.edit().putString(entry(hostId), sealed).remove(removed(hostId)).commit()
    if (!written) return null
    return Base64Url.encode(X25519.publicKey(privateKey))
  }

  /** Every held key, for the receiver: a sealed alert does not name its computer. */
  fun keys(): List<NotificationKey> {
    val stored = preferences.all
    val now = System.currentTimeMillis()
    val spent =
      stored.mapNotNull { (name, value) ->
        if (name.startsWith(REMOVED_PREFIX) && value is Long && (now < value || now - value > LATE_MS)) {
          name.removePrefix(REMOVED_PREFIX)
        } else {
          null
        }
      }
    if (spent.isNotEmpty()) {
      val edit = preferences.edit()
      for (hostId in spent) edit.remove(entry(hostId)).remove(removed(hostId))
      edit.apply()
    }
    return stored.mapNotNull { (name, value) ->
      val hostId = name.removePrefix(ENTRY_PREFIX)
      if (name.startsWith(ENTRY_PREFIX) && value is String && hostId !in spent) decode(hostId, value) else null
    }
  }

  /**
   * Notes that the computer was removed. A sealed alert does not say who it is
   * from, so without the key a late one could only show the placeholder. The
   * key is kept for as long as Google can hold such an alert, to recognise it
   * and drop it, and then goes.
   */
  fun forget(hostId: String): Boolean {
    if (!preferences.contains(entry(hostId))) return true
    return preferences.edit().putLong(removed(hostId), System.currentTimeMillis()).commit()
  }

  private fun entry(hostId: String) = ENTRY_PREFIX + hostId

  private fun removed(hostId: String) = REMOVED_PREFIX + hostId

  private fun decode(hostId: String, stored: String?): NotificationKey? {
    if (stored == null) return null
    val text = decrypt(stored) ?: return null
    val parts = text.split('\n')
    if (parts.size != 2) return null
    val privateKey = Base64Url.decode(parts[1]) ?: return null
    if (privateKey.size != X25519.KEY_BYTES) return null
    return NotificationKey(hostId, parts[0], privateKey)
  }

  private fun wrappingKey(): SecretKey? =
    try {
      val store = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
      (store.getKey(KEY_ALIAS, null) as? SecretKey)
        ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
          .apply {
            init(
              KeyGenParameterSpec.Builder(
                  KEY_ALIAS,
                  KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
            )
          }
          .generateKey()
    } catch (error: Exception) {
      null
    }

  private fun encrypt(text: String): String? {
    return try {
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.ENCRYPT_MODE, wrappingKey() ?: return null)
      val sealed = cipher.iv + cipher.doFinal(text.toByteArray(Charsets.UTF_8))
      Base64.encodeToString(sealed, Base64.NO_WRAP)
    } catch (error: Exception) {
      null
    }
  }

  private fun decrypt(stored: String): String? {
    return try {
      val bytes = Base64.decode(stored, Base64.NO_WRAP)
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(
        Cipher.DECRYPT_MODE,
        wrappingKey() ?: return null,
        GCMParameterSpec(128, bytes.copyOfRange(0, IV_BYTES)),
      )
      String(cipher.doFinal(bytes.copyOfRange(IV_BYTES, bytes.size)), Charsets.UTF_8)
    } catch (error: Exception) {
      null
    }
  }

  private companion object {
    const val PREFERENCES = "octant_push_keys"
    const val ENTRY_PREFIX = "host."
    const val REMOVED_PREFIX = "removed."
    /** Google holds an undelivered message for at most four weeks. */
    const val LATE_MS = 28L * 24 * 60 * 60 * 1000
    const val ANDROID_KEYSTORE = "AndroidKeyStore"
    const val KEY_ALIAS = "octant-push-key-wrap"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val IV_BYTES = 12
  }
}
