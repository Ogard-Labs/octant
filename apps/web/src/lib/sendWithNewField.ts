/**
 * Clients whose host refused a field and then took the same settings without
 * it: an older host. The field stays out of what they send until the window is
 * loaded again.
 */
const clientsOfOlderHosts = new WeakSet<object>();

/**
 * Sends settings that can carry a field an older host does not know. A window
 * can be newer than its host, and a host refuses settings with an unknown field
 * as invalid before it saves anything, so the same settings go once more
 * without the field, which is exactly what an older window sends.
 */
export async function sendWithNewField<Settings, Answer>(
  client: object,
  settings: Settings,
  /** The settings without the field, or the same object when they carry none. */
  withoutField: (settings: Settings) => Settings,
  send: (settings: Settings) => Promise<Answer>,
): Promise<Answer> {
  const plain = withoutField(settings);
  if (plain === settings || clientsOfOlderHosts.has(client)) return send(plain);
  try {
    return await send(settings);
  } catch (error) {
    if (!refusedAsInvalid(error)) throw error;
    const answer = await send(plain);
    clientsOfOlderHosts.add(client);
    return answer;
  }
}

function refusedAsInvalid(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "category" in error &&
    error.category === "invalid"
  );
}
