// Runs one LoopbackListener from the command line, so a test on a Mac can put
// the phone's real site forwarder behind the phone's own iOS port. Each line
// on stdin is one call, `accept <call>`, `read <call> <connection>`,
// `write <call> <connection> <base64>`, `end <connection>`,
// `close <connection>` or `stop`; an answer is `<call> <value>`, with `-` for
// none. The port is opened first, as call 0. It is built only by that test;
// the app's pod includes only `ios/`.

import Foundation

let output = DispatchQueue(label: "output")
func answer(_ call: Substring, _ value: String?) {
  output.sync { FileHandle.standardOutput.write(Data("\(call) \(value ?? "-")\n".utf8)) }
}

let listener = LoopbackListener()
listener.open { answer("0", $0.map(String.init)) }

Thread {
  while let line = readLine() {
    let words = line.split(separator: " ", omittingEmptySubsequences: false)
    let number = { (at: Int) in words.count > at ? Int(words[at]) ?? -1 : -1 }
    switch words.first {
    case "accept": listener.accept { [words] in answer(words[1], $0.map(String.init)) }
    case "read":
      listener.read(number(2)) { [words] in answer(words[1], $0?.base64EncodedString()) }
    case "write":
      listener.write(number(2), Data(base64Encoded: String(words[3])) ?? Data()) {
        [words] in answer(words[1], String($0))
      }
    case "end": listener.end(number(1))
    case "close": listener.close(number(1))
    case "stop": listener.stop()
    default: break
    }
  }
  exit(0)
}.start()

dispatchMain()
