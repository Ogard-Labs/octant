// Runs one LoopbackListener from the command line on a desktop JVM, so a test
// can put the phone's real site forwarder behind the phone's own Android
// port. It takes the calls the iOS harness takes, one a line on stdin, and
// answers as it does. It is built only by that test; the app's module
// includes only `android/`.

package sh.octant.pinnedtls

import java.util.Base64
import kotlin.system.exitProcess

@Synchronized
private fun answer(call: String, value: String?) {
  println("$call ${value ?: "-"}")
  System.out.flush()
}

fun main() {
  val listener = LoopbackListener()
  listener.open { answer("0", it?.toString()) }
  while (true) {
    val words = (readlnOrNull() ?: break).split(' ')
    when (words[0]) {
      "accept" -> listener.accept { answer(words[1], it?.toString()) }
      "read" ->
        listener.read(words[2].toInt()) { bytes ->
          answer(words[1], bytes?.let { Base64.getEncoder().encodeToString(it) })
        }
      "write" ->
        listener.write(words[2].toInt(), Base64.getDecoder().decode(words[3])) {
          answer(words[1], it.toString())
        }
      "end" -> listener.end(words[1].toInt())
      "close" -> listener.close(words[1].toInt())
      "stop" -> listener.stop()
    }
  }
  exitProcess(0)
}
