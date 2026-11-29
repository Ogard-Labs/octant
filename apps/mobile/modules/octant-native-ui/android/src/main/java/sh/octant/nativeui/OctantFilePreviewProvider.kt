package sh.octant.nativeui

import androidx.core.content.FileProvider

/** Dedicated FileProvider subclass so Android manifest merging never collides with other libraries. */
class OctantFilePreviewProvider : FileProvider()
