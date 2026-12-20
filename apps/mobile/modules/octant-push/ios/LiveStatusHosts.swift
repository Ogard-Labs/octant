// The paired computers whose live status this phone follows, kept where the
// app can read it at launch, before any screen and before the vault opens.
//
// A computer starts its Live Activity by push while Octant is closed. Whether
// the phone still follows that computer is decided in the app, so the app
// writes the followed computers here each time they change, and a card for
// any other computer is ended as soon as the app next runs.
//
// Until the list has been written once, nothing is ended: an app that has not
// yet said what it follows has not said that it follows nothing. Host ids are
// not secret; the forgotten-host list keeps them the same way.

import Foundation

enum LiveStatusHosts {
  static let key = "octant.live-status.followed-hosts"
  private static let maxEntries = 256

  static func write(_ hostIds: [String], to defaults: UserDefaults = .standard) {
    var seen = Set<String>()
    let list = hostIds.filter { !$0.isEmpty && seen.insert($0).inserted }
    defaults.set(Array(list.prefix(maxEntries)), forKey: key)
  }

  /// Nil until the app has written the list once.
  static func read(from defaults: UserDefaults = .standard) -> Set<String>? {
    guard let list = defaults.stringArray(forKey: key) else { return nil }
    return Set(list)
  }

  static func follows(_ hostId: String, in defaults: UserDefaults = .standard) -> Bool {
    guard let followed = read(from: defaults) else { return true }
    return followed.contains(hostId)
  }
}
