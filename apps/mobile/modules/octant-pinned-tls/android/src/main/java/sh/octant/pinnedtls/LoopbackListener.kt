// A port open on this phone's own 127.0.0.1 while one page of a paired
// computer is shown in the app's web view. It passes bytes and parses none:
// who may be answered, and what is sent on, is the client runtime's to decide.
//
// It listens on the loopback address alone, on a port the system picks, so
// nothing off the device reaches it. Other apps on the device can, so what it
// holds is bounded here too: a set number of connections, and one read each,
// taken only when the runtime asks for it.
// Nothing here is Android's own, so it can be built and run on a desktop JVM.

package sh.octant.pinnedtls

import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit

class LoopbackListener {
  companion object {
    /** Connections held at once; one more is dropped unread. */
    const val MAX_CONNECTIONS = 40

    /** Connections still sending their last bytes; past this the oldest is dropped. */
    const val MAX_ENDING = 16

    /** How long a connection that was ended has to take what is left. */
    const val ENDING_MS = 5_000L

    /** The most one read hands back. */
    const val MAX_READ_BYTES = 64 * 1024

    private const val BACKLOG = 16
  }

  private val lock = Any()
  private val connections = HashMap<Int, Socket>()
  private val ending = LinkedHashMap<Int, Socket>()
  private var server: ServerSocket? = null
  private var nextId = 0
  private var stopped = false

  /** Every call that waits has a thread of its own, let go once it is idle. */
  private val waiting =
    Executors.newCachedThreadPool { work ->
      Thread(work, "octant-loopback").apply { isDaemon = true }
    }
  private val timer =
    Executors.newSingleThreadScheduledExecutor { work ->
      Thread(work, "octant-loopback-timer").apply { isDaemon = true }
    }

  /** Opens the port and says which one it got; null when the system gave none. */
  fun open(completion: (Int?) -> Unit) =
    run({ completion(null) }) {
      val opened =
        try {
          ServerSocket(0, BACKLOG, InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1)))
        } catch (error: Exception) {
          null
        }
      val kept =
        synchronized(lock) {
          if (opened == null || stopped || server != null) false
          else {
            server = opened
            true
          }
        }
      if (!kept) quietly { opened?.close() }
      completion(if (kept) opened?.localPort else null)
    }

  /** The next connection, waiting for one; null once the port is closed. */
  fun accept(completion: (Int?) -> Unit) =
    run({ completion(null) }) {
      var taken: Int? = null
      while (taken == null) {
        val socket =
          try {
            synchronized(lock) { server }?.accept()
          } catch (error: Exception) {
            // The system closes a port the app no longer runs behind.
            stop()
            null
          } ?: break
        quietly { socket.tcpNoDelay = true }
        taken =
          synchronized(lock) {
            if (stopped || connections.size >= MAX_CONNECTIONS) null
            else {
              nextId += 1
              connections[nextId] = socket
              nextId
            }
          }
        if (taken == null) drop(socket)
      }
      completion(taken)
    }

  /** The next bytes, waiting for at least one; null once the other end finished or is gone. */
  fun read(id: Int, completion: (ByteArray?) -> Unit) =
    run({ completion(null) }) {
      val buffer = ByteArray(MAX_READ_BYTES)
      val count =
        try {
          connection(id)?.getInputStream()?.read(buffer) ?: -1
        } catch (error: Exception) {
          -1
        }
      completion(if (count > 0) buffer.copyOf(count) else null)
    }

  /** Answers once the system took the bytes, and false when the connection is gone. */
  fun write(id: Int, bytes: ByteArray, completion: (Boolean) -> Unit) =
    run({ completion(false) }) {
      val taken =
        try {
          val output = connection(id)?.getOutputStream()
          output?.write(bytes)
          output != null
        } catch (error: Exception) {
          false
        }
      completion(taken)
    }

  /** Closes a connection once what was written has left. */
  fun end(id: Int) {
    var oldest: Socket? = null
    val socket =
      synchronized(lock) {
        val found = connections.remove(id) ?: return
        ending[id] = found
        if (ending.size > MAX_ENDING) {
          val first = ending.keys.first()
          oldest = ending.remove(first)
        }
        found
      }
    run({}) {
      oldest?.let { drop(it) }
      quietly { socket.shutdownOutput() }
      // Reads away what the other end still sends. Closing with bytes unread
      // would reset the connection and could cost it the end of its answer.
      quietly {
        val buffer = ByteArray(4 * 1024)
        val input = socket.getInputStream()
        while (input.read(buffer) >= 0) continue
      }
      ended(id)
    }
    try {
      timer.schedule({ ended(id) }, ENDING_MS, TimeUnit.MILLISECONDS)
    } catch (error: RejectedExecutionException) {
      ended(id)
    }
  }

  /** Drops a connection at once, whatever is still unsent. */
  fun close(id: Int) {
    val socket = synchronized(lock) { connections.remove(id) } ?: return
    run({ drop(socket) }) { drop(socket) }
  }

  /** Closes the port and every connection it took. */
  fun stop() {
    val held =
      synchronized(lock) {
        if (stopped) return
        stopped = true
        val all = connections.values + ending.values
        connections.clear()
        ending.clear()
        all
      }
    // Closing the sockets is also what ends every read, write and accept that waits.
    val closing = Thread {
      quietly { synchronized(lock) { server }?.close() }
      held.forEach { drop(it) }
    }
    closing.start()
    waiting.shutdown()
    timer.shutdownNow()
  }

  private fun connection(id: Int): Socket? = synchronized(lock) { connections[id] }

  private fun ended(id: Int) {
    val socket = synchronized(lock) { ending.remove(id) } ?: return
    quietly { socket.close() }
  }

  /** Resets the connection, so nothing unsent is still delivered. */
  private fun drop(socket: Socket) {
    quietly { socket.setSoLinger(true, 0) }
    quietly { socket.close() }
  }

  private fun run(refused: () -> Unit, work: () -> Unit) {
    try {
      waiting.execute(work)
    } catch (error: RejectedExecutionException) {
      refused()
    }
  }

  private inline fun quietly(work: () -> Unit) {
    try {
      work()
    } catch (_: Exception) {}
  }
}
