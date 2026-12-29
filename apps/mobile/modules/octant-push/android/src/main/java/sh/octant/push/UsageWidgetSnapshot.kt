package sh.octant.push

/**
 * The opt-in Usage widget receives only the phone's display snapshot. A checked
 * projection is rebuilt before caching so extra bridge fields cannot persist.
 */
internal data class UsageWidgetSnapshot(
  val updatedAt: String,
  val computers: List<Computer>,
) {
  data class Computer(val label: String, val accounts: List<Account>)
  data class Account(val provider: String, val label: String?, val windows: List<Window>)
  data class Window(val name: String, val share: String, val fraction: Double, val resetsAt: String?) {
    val resetMs = resetsAt?.let(LiveStatusNotificationParser::parseStaleEpochMs)
  }
  data class Line(val computer: String, val account: String, val window: Window)

  fun current(now: Long): List<Line> = computers.flatMap { computer ->
    computer.accounts.flatMap { account ->
      val title = listOfNotNull(account.provider, account.label).joinToString(" · ")
      account.windows.filter { it.resetMs == null || it.resetMs > now }
        .map { Line(computer.label, title, it) }
    }
  }

  fun fields() = mapOf(
    "version" to 1, "updatedAt" to updatedAt,
    "computers" to computers.map { computer ->
      mapOf("label" to computer.label, "accounts" to computer.accounts.map { account ->
        mapOf("provider" to account.provider, "label" to account.label,
          "windows" to account.windows.map { window ->
            mapOf("name" to window.name, "share" to window.share,
              "fraction" to window.fraction, "resetsAt" to window.resetsAt)
          })
      })
    },
  )

  companion object {
    private val email = Regex("""[@＠][\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+""")

    private fun text(value: Any?) = (value as? String)
      ?.let(DirectNotificationParser::displayText)
      ?.takeIf { it.isNotEmpty() }

    fun parse(json: String): UsageWidgetSnapshot? {
      val root = MinimalJson.parse(json) as? Map<*, *> ?: return null
      if (root["version"] != 1L) return null
      val updated = root["updatedAt"] as? String ?: return null
      if (LiveStatusNotificationParser.parseStaleEpochMs(updated) == null) return null
      val computers = (root["computers"] as? List<*> ?: return null).map { rawComputer ->
        val computer = rawComputer as? Map<*, *> ?: return null
        val name = text(computer["label"]) ?: return null
        val accounts = (computer["accounts"] as? List<*> ?: return null).map { rawAccount ->
          val account = rawAccount as? Map<*, *> ?: return null
          val provider = text(account["provider"]) ?: return null
          val label = text(account["label"])?.takeUnless(email::containsMatchIn)
          val windows = (account["windows"] as? List<*> ?: return null).map { rawWindow ->
            val window = rawWindow as? Map<*, *> ?: return null
            val fraction = (window["fraction"] as? Number)?.toDouble() ?: return null
            if (fraction !in 0.0..1.0) return null
            val reset = window["resetsAt"]
            if (reset != null && (reset !is String || LiveStatusNotificationParser.parseStaleEpochMs(reset) == null)) return null
            Window(text(window["name"]) ?: return null,
              text(window["share"]) ?: return null, fraction, reset as? String)
          }
          Account(provider, label, windows)
        }
        Computer(if (email.containsMatchIn(name)) OutsideWords.text("Your computer") else name, accounts)
      }
      return UsageWidgetSnapshot(updated, computers)
    }
  }
}
