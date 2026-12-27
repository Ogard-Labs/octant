// What a closed page leaves behind. Android gives every web view in the app
// one cookie jar and one store, so a page of a paired computer is forgotten
// here when it closes; iOS gives such a page a store of its own.

package sh.octant.pinnedtls

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView

object WebPages {
  /** Drops every cookie, stored value and cached file of the app's web views. */
  fun forget(context: Context) {
    Handler(Looper.getMainLooper()).post {
      try {
        CookieManager.getInstance().removeAllCookies(null)
        CookieManager.getInstance().flush()
        WebStorage.getInstance().deleteAllData()
        // The cache is the app's, but only a view can clear it.
        WebView(context.applicationContext).apply {
          clearCache(true)
          destroy()
        }
      } catch (_: Exception) {
        // A phone whose web view is missing or being updated kept nothing either.
      }
    }
  }
}
