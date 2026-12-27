// Runs the opening of sealed alerts from the command line, so a test on macOS
// can check the exact Swift the notification service extension runs against
// text sealed with the computer's own code. Reads one JSON object on stdin and
// writes one JSON line. It also checks the names a Live Activity is drawn under.

import CryptoKit
import Foundation

func bytes(_ value: Any?) -> Data {
  guard let text = value as? String, let data = SealedPushText.base64URLDecode(text) else {
    fatalError("expected base64url")
  }
  return data
}

func privateKey(_ value: Any?) -> Curve25519.KeyAgreement.PrivateKey {
  try! Curve25519.KeyAgreement.PrivateKey(rawRepresentation: bytes(value))
}

func checkComputerNames() throws {
  let container = FileManager.default.temporaryDirectory
    .appendingPathComponent(UUID().uuidString, isDirectory: true)
  defer { try? FileManager.default.removeItem(at: container) }
  func shown(_ sent: String, _ hostId: String) -> String {
    ComputerNames.shown(sent, hostId: hostId, fromContainer: container)
  }
  precondition(shown("Your computer", "one") == "Your computer")
  precondition(ComputerNames.write(["one": "Studio", "two": "Laptop"], toContainer: container))
  precondition(shown("Your computer", "one") == "Studio")
  precondition(shown("Your computer", "two") == "Laptop")
  precondition(shown("Your computer", "three") == "Your computer")
  precondition(shown("Your computer 2", "one") == "Your computer 2")
  // A computer that was removed is gone from the list.
  precondition(ComputerNames.write(["two": "Laptop"], toContainer: container))
  precondition(shown("Your computer", "one") == "Your computer")
  // In the app's language, once the app has written its words.
  OutsideWords.container = container
  defer { OutsideWords.container = nil }
  let words = Data(#"{"v":1,"words":{"Your computer":"Datamaskinen din"},"alerts":{}}"#.utf8)
  precondition(OutsideWords.save(words, toContainer: container) == true)
  precondition(shown("Your computer", "one") == "Datamaskinen din")
  precondition(shown("Your computer", "two") == "Laptop")
}

@main
struct SealedTextMain {
  static func main() throws {
    guard #available(macOS 14.0, *) else { fatalError("CryptoKit's HPKE needs macOS 14") }
    try checkComputerNames()

    let input =
      try JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile())
      as! [String: Any]

    let vector = input["vector"] as! [String: Any]
    let opened = SealedPushText.open(
      bytes(vector["ciphertext"]), encapsulatedKey: bytes(vector["encapsulatedKey"]),
      privateKey: privateKey(vector["privateKey"]), info: bytes(vector["info"]),
      associatedData: bytes(vector["associatedData"]))

    let results = (input["cases"] as! [[String: Any]]).map { entry -> [String: Any] in
      var keysRead = false
      let keys = {
        keysRead = true
        return (entry["keys"] as! [[String: Any]]).map {
          NotificationKey(
            hostId: $0["hostId"] as! String, deviceId: $0["deviceId"] as! String,
            privateKey: privateKey($0["privateKey"]))
        }
      }
      // What the extension does with an alert, up to the notification it builds.
      let fields = SealedPushText.fields(
        octant: entry["octant"] as! [String: Any], title: entry["title"] as! String,
        body: entry["body"] as! String, keys: keys)
      let parsed = fields.flatMap {
        DirectNotificationParser.parse(
          octant: $0.octant, title: $0.title, body: $0.body,
          forgottenHosts: Set(entry["forgottenHosts"] as! [String]))
      }
      guard let parsed else { return ["status": "placeholder", "keysRead": keysRead] }
      return [
        "status": "parsed", "keysRead": keysRead, "hostId": parsed.hostId, "kind": parsed.kind,
        "title": parsed.title, "body": parsed.body, "deepLink": parsed.deepLink,
      ]
    }

    let output: [String: Any] = [
      "vector": opened.map(SealedPushText.base64URLEncode) ?? "",
      "publicKeys": (input["privateKeys"] as! [String]).map {
        SealedPushText.base64URLEncode(privateKey($0).publicKey.rawRepresentation)
      },
      "results": results,
    ]
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: output))
  }
}
