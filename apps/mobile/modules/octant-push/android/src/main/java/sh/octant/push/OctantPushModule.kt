// The phone's side of push notifications on Android, as the Expo module the
// push port calls: whether this build can receive push at all, the
// notification setting, the Firebase token, the keys computers seal alerts to,
// and tracking forgotten computers.
//
// Push is reported unsupported when the build carries no Firebase project
// (`google-services.json`), which is how a build made without push credentials
// behaves: it offers no notifications rather than failing later.

package sh.octant.push

import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class OctantPushModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "The React context is gone." }

  override fun definition() = ModuleDefinition {
    Name("OctantPush")

    Function("isSupported") { FirebaseApp.getApps(context).isNotEmpty() }

    // Why `isSupported` is false: an Android build with no Firebase project.
    Function("unavailableReason") {
      if (FirebaseApp.getApps(context).isEmpty()) "no-firebase" else "unknown"
    }

    // The thread on screen, so a completion about it posts no heads-up.
    // Empty strings clear it.
    AsyncFunction("setForegroundThread") { hostId: String, threadId: String ->
      OctantMessagingService.setForegroundThread(hostId, threadId)
      true
    }

    // Ongoing notifications work on Android even when push credentials are absent.
    Function("isLiveStatusSupported") { true }

    // Answers `granted` or `denied`. Android 13 and later also ask at run time,
    // which the app does through its own permission request before this.
    AsyncFunction("permissionStatus") {
      if (NotificationManagerCompat.from(context).areNotificationsEnabled()) "granted" else "denied"
    }

    AsyncFunction("requestPermission") {
      if (NotificationManagerCompat.from(context).areNotificationsEnabled()) "granted" else "denied"
    }

    // The Firebase token, or null when Firebase gave none.
    AsyncFunction("devicePushToken") { promise: Promise ->
      if (!NotificationManagerCompat.from(context).areNotificationsEnabled() ||
        FirebaseApp.getApps(context).isEmpty()) {
        promise.resolve(null)
        return@AsyncFunction
      }
      FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
        promise.resolve(if (task.isSuccessful) task.result else null)
      }
    }

    // The public half of the key one computer seals this phone's alerts to,
    // made on first use, or null when the phone cannot keep one.
    AsyncFunction("textKey") { hostId: String, deviceId: String ->
      NotificationKeyVault(context).publicKey(hostId, deviceId)
    }

    // The names this phone knows its paired computers by, for a live status
    // whose computer left its own out.
    AsyncFunction("setComputerNames") { names: Map<String, String> ->
      OctantComputerNames.write(context, names)
    }

    AsyncFunction("setLiveStatusHosts") { hostIds: List<String> ->
      OctantMessagingService.setLiveStatusHosts(context, hostIds)
    }

    AsyncFunction("updateLiveStatus") { hostId: String, payloadJson: String ->
      val parsed = LiveStatusNotificationParser.parseJson(payloadJson, OctantForgottenHosts.read(context))
        ?: return@AsyncFunction false
      if (parsed.hostId != hostId) return@AsyncFunction false
      if (parsed.event == "end") {
        OctantMessagingService.cancelLiveStatus(context, hostId)
        return@AsyncFunction true
      }
      // Answers whether a notification shows the state it was given.
      val showing = OctantMessagingService.showsLiveStatus(context, hostId)
      if (!LiveStatusNotificationParser.appMayPost(parsed, showing)) {
        return@AsyncFunction false
      }
      OctantMessagingService.postLiveStatus(context, parsed, rawPayloadJson = payloadJson)
    }

    AsyncFunction("endLiveStatus") { hostId: String ->
      OctantMessagingService.cancelLiveStatus(context, hostId)
      true
    }

    AsyncFunction("writeWidgetSnapshot") { snapshotJson: String ->
      OctantStatusWidget.update(context, snapshotJson = snapshotJson)
    }
    AsyncFunction("removeWidgetHost") { hostId: String ->
      OctantStatusWidget.update(context, removeHost = hostId)
    }

    // Local widgets work even in builds without push credentials.
    Function("isUsageWidgetSupported") {
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_APP_WIDGETS)
    }
    AsyncFunction("writeUsageWidgetSnapshot") { snapshotJson: String ->
      OctantUsageWidget.update(context, snapshotJson = snapshotJson)
    }
    AsyncFunction("clearUsageWidgetSnapshot") {
      OctantUsageWidget.update(context, clear = true)
    }

    // The app's words for what Android draws, written at each start. Only a
    // change of language redraws the widget.
    AsyncFunction("setOutsideWords") { json: String ->
      val changed = OctantOutsideWords.save(context, json)
      if (changed == true) {
        OctantStatusWidget.update(context)
        OctantUsageWidget.update(context)
      }
      changed != null
    }

    AsyncFunction("allowHost") { hostId: String ->
      OctantForgottenHosts.allow(context, hostId)
      true
    }

    // Removes delivered alerts and ongoing live-status notifications for one
    // computer and marks it forgotten, so late messages from it are dropped.
    // The key it sealed alerts to stays until none can be on its way.
    AsyncFunction("forgetHost") { hostId: String ->
      val forgotten = OctantForgottenHosts.forget(context, hostId)
      val keyForgotten = NotificationKeyVault(context).forget(hostId)
      val cleared = OctantStatusWidget.update(context, removeHost = hostId)
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val liveTag = OctantMessagingService.liveStatusTag(hostId)
      for (active in manager.activeNotifications) {
        if (active.tag == hostId || active.tag == liveTag) manager.cancel(active.tag, active.id)
      }
      OctantMessagingService.cancelLiveStatus(context, hostId)
      forgotten && keyForgotten && cleared
    }
  }
}
