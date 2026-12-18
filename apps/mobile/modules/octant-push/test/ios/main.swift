// Runs DirectNotificationParser from the command line so a test on macOS can
// verify the exact Swift the keyless notification service extension runs. Reads
// one JSON object on stdin and writes one JSON line: parsed or placeholder.

import Foundation

let data = FileHandle.standardInput.readDataToEndOfFile()
guard
  let raw = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
  let octant = raw["octant"] as? [String: Any],
  let title = raw["title"] as? String,
  let body = raw["body"] as? String
else {
  FileHandle.standardError.write(Data("unreadable input\n".utf8))
  exit(2)
}
let forgotten = Set(raw["forgottenHosts"] as? [String] ?? [])
let parsed = DirectNotificationParser.parse(
  octant: octant, title: title, body: body, forgottenHosts: forgotten)
// An alert about the thread already on screen: the app lists it without a banner.
if let link = raw["isAbout"] as? [String: String],
  let deepLink = link["deepLink"], let hostId = link["hostId"], let threadId = link["threadId"]
{
  let about = DirectNotificationParser.isAbout(
    deepLink: deepLink, hostId: hostId, threadId: threadId)
  FileHandle.standardOutput.write(Data("{\"about\":\(about)}\n".utf8))
  exit(0)
}
if raw["defaultTap"] as? Bool == true, let alert = parsed {
  let link = DirectNotificationParser.responseLink(
    kind: alert.kind, hostId: alert.hostId, deepLink: alert.deepLink,
    categoryIdentifier: alert.category?.identifier ?? "", actionIdentifier: nil,
    forgottenHosts: forgotten)
  let result = ["tap": link ?? "", "category": alert.category?.rawValue ?? ""]
  FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: result))
  exit(0)
}
let output: [String: String] =
  parsed.map {
    [
      "status": "parsed",
      "category": $0.category?.rawValue ?? "",
      "hostId": $0.hostId,
      "kind": $0.kind,
      "title": $0.title,
      "body": $0.body,
      "deepLink": $0.deepLink,
    ]
  } ?? ["status": "placeholder"]
var line = try! JSONSerialization.data(withJSONObject: output, options: [.sortedKeys])
line.append(0x0A)
FileHandle.standardOutput.write(line)
