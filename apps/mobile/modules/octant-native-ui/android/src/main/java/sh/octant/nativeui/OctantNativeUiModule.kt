// Native Android system file viewer (via FileProvider + Intent.ACTION_VIEW) and
// hardware keyboard shortcut interception for tablets, Chromebooks, and
// foldables with attached keyboards.

package sh.octant.nativeui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.InputDevice
import android.view.KeyEvent
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File

class OctantNativeUiModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("OctantNativeUi")

    AsyncFunction("previewFile") { fileUri: String, mimeType: String?, title: String? ->
      openWithSystemViewer(fileUri, mimeType, title)
    }.runOnQueue(Queues.MAIN)

    View(OctantKeyboardView::class) {
      Events("onShortcut")

      Prop("shortcutsEnabled") { view: OctantKeyboardView, enabled: Boolean ->
        view.shortcutsEnabled = enabled
      }

      Prop("returnToSend") { view: OctantKeyboardView, enabled: Boolean ->
        view.returnToSend = enabled
      }
    }
  }

  private fun openWithSystemViewer(
    fileUri: String,
    mimeType: String?,
    title: String?,
  ): String {
    val activity = appContext.currentActivity ?: return "unavailable"
    val file = verifyCachedPreviewFile(activity, fileUri) ?: return "invalid"
    val authority = "${activity.packageName}.octant.filepreview"
    val contentUri =
      try {
        FileProvider.getUriForFile(activity, authority, file)
      } catch (_: Exception) {
        return "unavailable"
      }
    val resolvedMime = resolveMimeType(file, mimeType)
    val intent =
      Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(contentUri, resolvedMime)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
    val chooser =
      if (title != null && title.isNotBlank()) Intent.createChooser(intent, title) else intent
    return try {
      activity.startActivity(chooser)
      "presented"
    } catch (_: ActivityNotFoundException) {
      "unsupported"
    } catch (_: Exception) {
      "unavailable"
    }
  }

  private fun verifyCachedPreviewFile(context: Context, fileUri: String): File? {
    val parsed =
      try {
        Uri.parse(fileUri)
      } catch (_: Exception) {
        return null
      }
    if (parsed.scheme != "file") return null
    val path = parsed.path ?: return null
    val candidate = File(path).canonicalFile
    val cacheDir = context.cacheDir.canonicalFile
    if (candidate.parentFile != cacheDir) return null
    if (!candidate.name.startsWith("octant-preview-")) return null
    if (!candidate.isFile) return null
    return candidate
  }

  private fun resolveMimeType(file: File, requested: String?): String {
    if (!requested.isNullOrBlank()) return requested
    val extension = file.extension.lowercase()
    if (extension.isNotEmpty()) {
      val guessed = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
      if (!guessed.isNullOrBlank()) return guessed
    }
    return "text/plain"
  }
}

class OctantKeyboardView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  val onShortcut by EventDispatcher()
  var shortcutsEnabled: Boolean = false
  var returnToSend: Boolean = false

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.action == KeyEvent.ACTION_DOWN) {
      val shortcutId = matchShortcut(event)
      if (shortcutId != null) {
        onShortcut(mapOf("id" to shortcutId))
        return true
      }
    }
    return super.dispatchKeyEvent(event)
  }

  private fun matchShortcut(event: KeyEvent): String? {
    val isEnter =
      event.keyCode == KeyEvent.KEYCODE_ENTER || event.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
    val modifier = event.isCtrlPressed || event.isMetaPressed
    if (returnToSend && isEnter && !event.isShiftPressed && !event.isAltPressed && !modifier) {
      if (isHardwareKeyboard(event)) return "return"
    }
    if (!shortcutsEnabled || !modifier || event.isAltPressed) return null
    return when (event.keyCode) {
      KeyEvent.KEYCODE_N -> "new-thread"
      KeyEvent.KEYCODE_F -> "search"
      KeyEvent.KEYCODE_K -> "quick-open"
      KeyEvent.KEYCODE_1 -> "tab-home"
      KeyEvent.KEYCODE_2 -> "tab-threads"
      KeyEvent.KEYCODE_3 -> "tab-prs"
      KeyEvent.KEYCODE_4 -> "tab-inbox"
      KeyEvent.KEYCODE_PERIOD -> "stop-turn"
      KeyEvent.KEYCODE_I -> "toggle-inspector"
      KeyEvent.KEYCODE_J -> if (event.isShiftPressed) "next-waiting-thread" else null
      KeyEvent.KEYCODE_ENTER,
      KeyEvent.KEYCODE_NUMPAD_ENTER -> "send"
      else -> null
    }
  }

  private fun isHardwareKeyboard(event: KeyEvent): Boolean {
    val device = event.device ?: return false
    return !device.isVirtual && device.keyboardType == InputDevice.KEYBOARD_TYPE_ALPHABETIC
  }
}
