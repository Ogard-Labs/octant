// How `octant connect` asks the Octant that runs on this computer, and the
// person at the terminal.

import { failureMessage, type OpenedLocalControlSession } from "./localControl";

export async function send(session: OpenedLocalControlSession, path: string, body?: unknown) {
  const response = await session.send(
    body === undefined ? { path, method: "GET" } : { path, method: "POST", body },
  );
  if (response.status === 200) return response.body;
  if (response.status === 404) {
    throw new Error("The Octant running here has no Octant Connect. Update it and try again.");
  }
  if (response.status === 400) throw new Error(OTHER_VERSION);
  throw new Error(failureMessage(response, "Octant could not do that right now."));
}

/** An Octant that was updated goes on running as it was until it is restarted. */
const OTHER_VERSION = "This command and the running Octant are different versions. Restart Octant.";

export function read<A>(decode: (value: unknown) => A, value: unknown): A {
  try {
    return decode(value);
  } catch {
    throw new Error(OTHER_VERSION);
  }
}

export type Say = (line: string) => void;
/** Says why it was not done, and gives the code to leave with. */
export type Fail = (line: string) => number;

export const saysYes = (answer: string | undefined): boolean =>
  ["y", "yes"].includes(answer?.trim().toLowerCase() ?? "");
