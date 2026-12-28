import Foundation

/// One key to press: a USB HID keyboard usage, held under Shift, Option, both or neither.
struct KeyStroke: Equatable {
    let usage: UInt64
    var shifted = false
    var option = false

    /// The keys held down while this one is pressed.
    var modifiers: [UInt64] {
        (option ? [KeyUsages.leftOption] : []) + (shifted ? [KeyUsages.leftShift] : [])
    }
}

enum HardwareButton: String {
    case home
    case lock
    case volumeUp = "volume-up"
    case volumeDown = "volume-down"

    /// Consumer-page usages the guest maps to its hardware buttons.
    var usage: (page: UInt64, code: UInt64) {
        switch self {
        case .home: return (0x0C, 0x40)
        case .lock: return (0x0C, 0x30)
        case .volumeUp: return (0x0C, 0xE9)
        case .volumeDown: return (0x0C, 0xEA)
        }
    }
}

enum KeyUsages {
    static let leftShift: UInt64 = 225
    static let leftOption: UInt64 = 226

    /// Named keys a request may carry. Home, Lock and Volume are buttons, not keys.
    static let named: [String: UInt64] = [
        "return": 40, "enter": 40, "escape": 41, "delete": 42, "backspace": 42,
        "tab": 43, "space": 44, "right": 79, "left": 80, "down": 81, "up": 82,
    ]

    /// Languages whose Apple hardware layout keeps A–Z and the unshifted digit
    /// row where a US keyboard has them. Deliberately short: French is AZERTY
    /// with symbols on the unshifted digit row, German swaps Y and Z, Turkish
    /// moves I, and a wrong guess types the wrong text without any error.
    private static let qwertyLanguages: Set<String> = [
        "en", "nb", "nn", "no", "da", "sv", "fi", "nl", "es", "pt",
    ]

    /// Whether key positions mean the same letters and digits on this
    /// Simulator as on a US keyboard. `identifier` is the guest's keyboard
    /// record (`nb_NO@sw=QWERTY-Norwegian;hw=Automatic`) or a bare language
    /// (`nb-NO`). An explicit hardware layout other than Automatic, a software
    /// layout that is not QWERTY, or a language outside the list is not known
    /// to be safe, and unknown is treated as unsafe.
    static func typesAsUSPositions(keyboardIdentifier identifier: String) -> Bool {
        // Empty pieces are kept, so a record that starts with "@" has an empty
        // language rather than no first piece at all to index.
        let parts = identifier.split(separator: "@", maxSplits: 1, omittingEmptySubsequences: false)
            .map(String.init)
        guard let first = parts.first else { return false }
        let language = first.prefix { $0 != "_" && $0 != "-" }.lowercased()
        guard qwertyLanguages.contains(language) else { return false }
        guard parts.count == 2 else { return true }
        var software: String?
        var hardware: String?
        for setting in parts[1].split(separator: ";") {
            if setting.hasPrefix("sw=") { software = String(setting.dropFirst(3)) }
            if setting.hasPrefix("hw=") { hardware = String(setting.dropFirst(3)) }
        }
        if let hardware, hardware != "Automatic" { return false }
        if let software, !software.hasPrefix("QWERTY") { return false }
        return true
    }

    /// Whether this Simulator's keys are laid out as on a US keyboard, symbols
    /// included. Only US English is known to be: English elsewhere can have a
    /// British or a Norwegian layout behind the same letters.
    static func typesAsUSKeyboard(keyboardIdentifier identifier: String) -> Bool {
        let region = identifier.prefix { $0 != "@" }.replacingOccurrences(of: "-", with: "_")
        return region == "en_US" && typesAsUSPositions(keyboardIdentifier: identifier)
    }

    /// The keystrokes that type `text`, or nil when a character has none.
    ///
    /// A usage names a key position, and the guest turns it into a character
    /// with its own hardware layout — which follows the Simulator's keyboard
    /// language, not the Mac's. Observed on a Norwegian Simulator: usage 45
    /// typed "+", not "-". Letters, digits, space and Return sit on the same
    /// positions across the QWERTY family, so `usKeyboard` false types those
    /// alone; true adds what a US keyboard types with its symbol keys and
    /// Option. Anything else is refused rather than typed wrong.
    static func strokes(for text: String, usKeyboard: Bool) -> [KeyStroke]? {
        var strokes: [KeyStroke] = []
        for character in text.precomposedStringWithCanonicalMapping {
            if let stroke = stroke(for: character) {
                strokes.append(stroke)
            } else if usKeyboard, let typed = usStrokes[character] {
                strokes.append(contentsOf: typed)
            } else {
                return nil
            }
        }
        return strokes
    }

    private static func stroke(for character: Character) -> KeyStroke? {
        guard let ascii = character.asciiValue else { return nil }
        switch ascii {
        case UInt8(ascii: "a")...UInt8(ascii: "z"):
            return KeyStroke(usage: UInt64(ascii - UInt8(ascii: "a")) + 4)
        case UInt8(ascii: "A")...UInt8(ascii: "Z"):
            return KeyStroke(usage: UInt64(ascii - UInt8(ascii: "A")) + 4, shifted: true)
        case UInt8(ascii: "1")...UInt8(ascii: "9"):
            return KeyStroke(usage: UInt64(ascii - UInt8(ascii: "1")) + 30)
        case UInt8(ascii: "0"): return KeyStroke(usage: 39)
        case UInt8(ascii: " "): return KeyStroke(usage: 44)
        case UInt8(ascii: "\n"): return KeyStroke(usage: 40)
        default: return nil
        }
    }

    /// What the rest of a US keyboard types, key by key: the character alone,
    /// under Shift, under Option, and under both ("" where Octant sends none).
    private static let usKeys: [(usage: UInt64, plain: String, shift: String, option: String, both: String)] = [
        (30, "", "!", "¡", ""), (31, "", "@", "", "€"), (32, "", "#", "£", ""),
        (33, "", "$", "¢", ""), (34, "", "%", "", ""), (35, "", "^", "§", ""),
        (36, "", "&", "", ""), (37, "", "*", "•", "°"), (38, "", "(", "", ""),
        (39, "", ")", "", ""), (45, "-", "_", "–", "—"), (46, "=", "+", "", "±"),
        (47, "[", "{", "“", "”"), (48, "]", "}", "‘", "’"), (49, "\\", "|", "«", "»"),
        (51, ";", ":", "…", ""), (52, "'", "\"", "æ", "Æ"), (53, "`", "~", "", ""),
        (54, ",", "<", "", ""), (55, ".", ">", "", ""), (56, "/", "?", "", "¿"),
        (4, "", "", "å", "Å"), (18, "", "", "ø", "Ø"), (6, "", "", "ç", "Ç"),
        (22, "", "", "ß", ""),
    ]

    /// Accents a US keyboard types in two steps: Option with this key, then the letter.
    private static let usAccents: [(usage: UInt64, mark: Character, letters: String)] = [
        (8, "\u{0301}", "aeiou"), (53, "\u{0300}", "aeiou"), (12, "\u{0302}", "aeiou"),
        (24, "\u{0308}", "aeiou"), (17, "\u{0303}", "ano"),
    ]

    private static let usStrokes: [Character: [KeyStroke]] = {
        var strokes: [Character: [KeyStroke]] = [:]
        for key in usKeys {
            for (typed, shifted, option) in [
                (key.plain, false, false), (key.shift, true, false),
                (key.option, false, true), (key.both, true, true),
            ] {
                guard let character = typed.first else { continue }
                strokes[character] = [KeyStroke(usage: key.usage, shifted: shifted, option: option)]
            }
        }
        for accent in usAccents {
            for letter in accent.letters + accent.letters.uppercased() {
                guard let base = stroke(for: letter) else { continue }
                let accented = "\(letter)\(accent.mark)".precomposedStringWithCanonicalMapping
                strokes[Character(accented)] = [KeyStroke(usage: accent.usage, option: true), base]
            }
        }
        return strokes
    }()
}
