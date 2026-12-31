/**
 * How many of the newer fields a client's host was found not to know, by the
 * client. They stay out of what it sends until the window is loaded again.
 */
const fieldsLeftOut = new WeakMap<object, number>();

/**
 * Sends settings that can carry fields an older host does not know. A window
 * can be newer than its host, and a host refuses settings with an unknown field
 * as invalid before it saves anything, so the same settings go again with one
 * field fewer, newest first, until they are what a window of its age sends.
 */
export async function sendWithNewField<Settings, Answer>(
  client: object,
  settings: Settings,
  /**
   * The settings without each field, or the same object when they carry none,
   * from the newest field to the oldest: a host that does not know one knows
   * none that came after it.
   */
  withoutFields: ReadonlyArray<(settings: Settings) => Settings>,
  send: (settings: Settings) => Promise<Answer>,
): Promise<Answer> {
  let left = fieldsLeftOut.get(client) ?? 0;
  let sent = withoutFields.slice(0, left).reduce((rest, without) => without(rest), settings);
  for (;;) {
    try {
      const answer = await send(sent);
      fieldsLeftOut.set(client, left);
      return answer;
    } catch (error) {
      if (!refusedAsInvalid(error)) throw error;
      const refused = sent;
      while (sent === refused && left < withoutFields.length) {
        sent = withoutFields[left]?.(refused) ?? refused;
        left += 1;
      }
      if (sent === refused) throw error;
    }
  }
}

/** Whether the host refused what it was sent as something it does not understand. */
export function refusedAsInvalid(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "category" in error &&
    error.category === "invalid"
  );
}
