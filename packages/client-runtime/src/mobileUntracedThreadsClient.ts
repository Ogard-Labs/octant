import { decodeHostAnswer } from "@octant/contracts";
import { PersonMemoryUntracedThread } from "@octant/contracts/person-memory";
import { Schema } from "effect";
import type { MobileRemoteTransport } from "./mobileInboxClient";

/**
 * Only what the phone needs of the memory view: which threads the person
 * marked Leave no trace. Fields a newer host adds are ignored.
 */
const UntracedAnswer = Schema.Struct({
  kind: Schema.Literal("person-memory"),
  untracedThreads: Schema.Array(PersonMemoryUntracedThread),
});
const decodeUntraced = decodeHostAnswer(UntracedAnswer);

/**
 * `refused` is a computer that will not show this session the person's memory
 * (only a device the host's own person paired may read it), and `unavailable`
 * one that could not be reached or answered in a way this phone cannot read.
 * Neither tells that a thread is traced, so a caller keeps nothing on either.
 */
export type MobileUntracedThreadsRead =
  | { readonly status: "read"; readonly threads: ReadonlySet<string> }
  | { readonly status: "refused" }
  | { readonly status: "unavailable" };

/** The threads a computer marks Leave no trace, each as `${mode}:${threadId}`. */
export async function readMobileUntracedThreads(
  transport: MobileRemoteTransport,
): Promise<MobileUntracedThreadsRead> {
  let response: Response;
  try {
    response = await transport.authenticatedFetch({ method: "GET", path: "/api/person-memory" });
  } catch {
    return { status: "unavailable" };
  }
  if (response.status === 401 || response.status === 403) return { status: "refused" };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { status: "unavailable" };
  }
  if (
    typeof body === "object" &&
    body !== null &&
    "kind" in body &&
    body.kind === "person-memory-refused"
  )
    return { status: "refused" };
  if (!response.ok) return { status: "unavailable" };
  try {
    const answer = decodeUntraced(body);
    return {
      status: "read",
      threads: new Set(answer.untracedThreads.map((entry) => `${entry.mode}:${entry.threadId}`)),
    };
  } catch {
    return { status: "unavailable" };
  }
}
