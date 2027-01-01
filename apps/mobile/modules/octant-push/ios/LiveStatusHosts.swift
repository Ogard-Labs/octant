// The paired computers whose live status this phone follows, kept where the
// app can read it at launch, before any screen and before the vault opens.
//
// A computer starts its Live Activity by push while Octant is closed. Whether
// the phone still follows that computer is decided in the app, so the app
// writes the followed computers here each time they change, and a card for
// any other computer is ended as soon as the app next runs.
//
// The old list included computers the person never chose. Ignore it at launch
// until the app can write a new list from explicit choices in the vault.

import Foundation

enum LiveStatusHosts {
  static let key = "octant.live-status.followed-hosts.v2"
  private static let maxEntries = 256

  static func write(_ hostIds: [String], to defaults: UserDefaults = .standard) {
    var seen = Set<String>()
    let list = hostIds.filter { !$0.isEmpty && seen.insert($0).inserted }
    defaults.set(Array(list.prefix(maxEntries)), forKey: key)
  }

  static func read(from defaults: UserDefaults = .standard) -> Set<String> {
    Set(defaults.stringArray(forKey: key) ?? [])
  }

  static func follows(_ hostId: String, in defaults: UserDefaults = .standard) -> Bool {
    read(from: defaults).contains(hostId)
  }
}
