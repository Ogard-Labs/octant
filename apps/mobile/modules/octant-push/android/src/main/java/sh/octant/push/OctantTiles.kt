package sh.octant.push

import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/** Each tile has one fixed destination. No device data or actions on the lock screen. */
abstract class OctantTile(private val link: String) : TileService() {
  override fun onStartListening() {
    super.onStartListening()
    qsTile?.apply {
      state = Tile.STATE_INACTIVE
      updateTile()
    }
  }

  override fun onClick() {
    super.onClick()
    if (isLocked) unlockAndRun { open() } else open()
  }

  private fun open() {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    if (Build.VERSION.SDK_INT >= 34) {
      startActivityAndCollapse(PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE))
    } else {
      @Suppress("DEPRECATION") // The PendingIntent overload starts at API 34.
      startActivityAndCollapse(intent)
    }
  }
}

class OctantProjectsTile : OctantTile("octant://projects")
class OctantDraftTile : OctantTile("octant://new-thread")
class OctantDecisionsTile : OctantTile("octant://activity")
