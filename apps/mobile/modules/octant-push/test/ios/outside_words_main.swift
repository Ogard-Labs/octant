// Exercises OutsideWords on macOS with a folder in place of the App Group: the
// app's words replace the English ones, a name keeps its own wording, and
// words that cannot be read leave everything in English.

import Foundation

@main
enum OutsideWordsTest {
  static func main() throws {
    let folder = URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
      .appendingPathComponent("octant-outside-words-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    OutsideWords.container = folder

    // Before the app has run once.
    precondition(OutsideWords.text("{0} waiting", 2) == "2 waiting")
    precondition(OutsideWords.alertTitle("Thread completed: Ship release") == "Thread completed: Ship release")
    precondition(OutsideWords.alertBody("Website · On Studio Mac") == "Website · On Studio Mac")
    precondition(OutsideWords.locale == Locale.current)

    let norwegian = Data(
      """
      {"v":1,"locale":"nb","words":{"{0} waiting":"{0} venter","{0}/{1} tasks":"{0}/{1} oppgaver","Reply":"Svar"},
      "alerts":{"Thread completed":"Tråden er ferdig","Test notification":"Testvarsling","On {0}":"På {0}",
      "{0} more":"{0} til","your paired computer":"den tilkoblede datamaskinen"}}
      """.utf8)
    precondition(OutsideWords.save(norwegian, toContainer: folder) == true, "new words")
    precondition(OutsideWords.save(norwegian, toContainer: folder) == false, "the same words")
    precondition(OutsideWords.text("{0} waiting", 2) == "2 venter")
    precondition(OutsideWords.text("{0}/{1} tasks", 2, 4) == "2/4 oppgaver")
    precondition(OutsideWords.text("Not listed") == "Not listed")
    precondition(OutsideWords.locale.identifier == "nb")
    precondition(DirectNotificationCategory.reply.actions.first?.title == "Svar")

    precondition(OutsideWords.alertTitle("Test notification") == "Testvarsling")
    precondition(
      OutsideWords.alertTitle("Thread completed: On call: phase 2")
        == "Tråden er ferdig: On call: phase 2")
    precondition(OutsideWords.alertTitle("Something else") == "Something else")
    precondition(OutsideWords.alertBody("Website · On Studio Mac") == "Website · På Studio Mac")
    precondition(OutsideWords.alertBody("3 more · On Studio Mac") == "3 til · På Studio Mac")
    precondition(OutsideWords.alertBody("Read more · On Studio Mac") == "Read more · På Studio Mac")
    precondition(OutsideWords.alertBody("On call · On Studio Mac") == "On call · På Studio Mac")
    precondition(
      OutsideWords.alertBody("Test notification · On Read more") == "Test notification · På Read more")
    precondition(
      OutsideWords.alertBody("On your paired computer") == "På den tilkoblede datamaskinen")

    // Another language, read by an extension that is still running.
    let danish = Data(#"{"v":1,"words":{"Reply":"Svar igen"},"alerts":{}}"#.utf8)
    precondition(OutsideWords.save(danish, toContainer: folder) == true)
    precondition(OutsideWords.text("Reply") == "Svar igen")
    precondition(OutsideWords.locale == Locale.current)

    precondition(OutsideWords.save(Data(#"{"v":2}"#.utf8), toContainer: folder) == nil)
    precondition(OutsideWords.text("Reply") == "Svar igen", "unreadable words replace nothing")
    try Data("{".utf8).write(to: OutsideWords.fileURL(inContainer: folder))
    precondition(OutsideWords.text("Reply") == "Reply", "a broken file says it in English")
    print("Outside words passed")
  }
}
