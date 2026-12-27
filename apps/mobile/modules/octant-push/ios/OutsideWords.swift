// The words Octant shows outside its own screens: the widgets, the Live
// Activity, notifications and the share sheet. Those run without the app and
// hold no catalogue, so the app writes its words here each time it starts, in
// the language it speaks. That language can be one the person chose for Octant
// alone, which the system knows nothing of. A word that is not here is said in
// English, as before the app has run once.

import Foundation

public enum OutsideWords {
  struct Held: Decodable {
    let v: Int
    /// What dates are written in, where the app's language is not the phone's.
    let locale: String?
    let words: [String: String]
    /// The closed wording a computer sends in an alert.
    let alerts: [String: String]
  }

  public static let fileName = "octant-words.json"

  /// The phrase in the app's language, with `{0}` where a value goes in.
  public static func text(_ english: String, _ values: CustomStringConvertible...) -> String {
    fill(held()?.words[english] ?? english, values.map(\.description))
  }

  public static var locale: Locale {
    held()?.locale.map(Locale.init(identifier:)) ?? .current
  }

  /// "Approval needed: Ship release", of which only the first part is Octant's.
  static func alertTitle(_ title: String) -> String {
    guard let alerts = held()?.alerts else { return title }
    if let whole = alerts[title] { return whole }
    guard let mark = title.range(of: ": "), let kind = alerts[String(title[..<mark.lowerBound])]
    else { return title }
    return kind + title[mark.lowerBound...]
  }

  /// "Website · On Studio Mac". A Project's or a computer's name stays as it is.
  static func alertBody(_ body: String) -> String {
    guard let alerts = held()?.alerts else { return body }
    let parts = body.components(separatedBy: " · ")
    return parts.enumerated().map { index, part in
      // A Project's name can come first and read like Octant's own words, so
      // only a count is taken for ours there: "3 more".
      let last = index == parts.count - 1
      if last, let whole = alerts[part] { return whole }
      for (english, translated) in alerts {
        guard let slot = english.range(of: "{0}") else { continue }
        let before = english[..<slot.lowerBound]
        let after = english[slot.upperBound...]
        guard before.isEmpty != last, part.hasPrefix(before), part.hasSuffix(after),
          part.count > before.count + after.count
        else { continue }
        let value = String(part.dropFirst(before.count).dropLast(after.count))
        guard last || value.allSatisfy(\.isNumber) else { continue }
        return fill(translated, [alerts[value] ?? value])
      }
      return part
    }.joined(separator: " · ")
  }

  // MARK: - The file

  /// The App Group this target shares with the app: the status one, or the
  /// share sheet's own.
  static func containerURL() -> URL? {
    for key in ["OctantStatusAppGroup", "OctantShareAppGroup"] {
      guard let group = Bundle.main.object(forInfoDictionaryKey: key) as? String, !group.isEmpty
      else { continue }
      return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    }
    return nil
  }

  static func fileURL(inContainer container: URL) -> URL {
    container
      .appendingPathComponent("Library", isDirectory: true)
      .appendingPathComponent("Application Support", isDirectory: true)
      .appendingPathComponent(fileName, isDirectory: false)
  }

  /// Nil when they could not be written; otherwise whether they are new.
  static func save(_ data: Data, toContainer container: URL? = containerURL()) -> Bool? {
    guard let container, (try? decode(data)) != nil else { return nil }
    let url = fileURL(inContainer: container)
    if (try? Data(contentsOf: url)) == data { return false }
    do {
      try FileManager.default.createDirectory(
        at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
      #if os(iOS)
        // An alert can arrive on a locked phone.
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      #else
        try data.write(to: url, options: .atomic)
      #endif
      return true
    } catch {
      return nil
    }
  }

  private static let lock = NSLock()
  private static var cached: (data: Data, words: Held)?
  /// A test names its own folder; a target reads the one it shares with the app.
  static var container: URL? = containerURL()

  // An extension can outlive a change of language, so the small file is read
  // each time. Asking for its date instead would need a declared reason in
  // every extension's privacy manifest.
  private static func held() -> Held? {
    guard let container, let data = try? Data(contentsOf: fileURL(inContainer: container))
    else { return nil }
    lock.lock()
    defer { lock.unlock() }
    if let cached, cached.data == data { return cached.words }
    guard let words = try? decode(data) else { return nil }
    cached = (data, words)
    return words
  }

  private static func decode(_ data: Data) throws -> Held {
    let held = try JSONDecoder().decode(Held.self, from: data)
    guard held.v == 1 else { throw CocoaError(.coderReadCorrupt) }
    return held
  }

  private static func fill(_ words: String, _ values: [String]) -> String {
    values.enumerated().reduce(words) { filled, value in
      filled.replacingOccurrences(of: "{\(value.offset)}", with: value.element)
    }
  }
}
