// Asking a computer this app has never paired with whether it runs Octant.
//
// Every other request to a listener is held to a trust its pairing stored.
// Here there is none yet, so this is the one request that takes the key the
// listener happens to serve: the first connection only reads that key and
// sends nothing, and the second is held to it and carries `GET
// /api/remote/hello` with a fresh nonce and nothing about this app or its
// person. The key is dropped with the answer. The address rule applies to both
// connections as to any other. It imports the Node transport, so the package
// barrel does not export it and browser and phone bundles never load it.

import { decodeHostAnswer } from "@octant/contracts";
import { HostHelloV1 } from "@octant/contracts/remote-access";
import { createHelloClientNonce, hostHelloUrl, verifyHostHello } from "./hostHelloVerification";
import {
  createListenerFetch,
  readServedListenerPin,
  type ListenerFetch,
  type ServedListenerPin,
} from "./remoteListenerTlsNode";
import type { ListenerOriginTrust } from "./remoteListenerTrust";

/** How long a computer has for each step of either connection: to answer, to shake hands, to say hello. */
const STEP_TIMEOUT_MS = 4_000;
/** A hello is under 2 KiB; whatever answers with more is not one. */
const HELLO_MAX_BYTES = 16 * 1024;

/**
 * The hello of the Octant host at an origin, or nothing where none answers. An
 * answer counts only when it is signed by the key it names, answers this
 * request's nonce and names the origin asked, so a recorded hello or another
 * computer's does not pass. It still says only that some host answers there
 * under that name: it is not the trust a pairing needs.
 */
export const askUnpairedHostHello = (origin: string): Promise<HostHelloV1 | undefined> =>
  askUnpairedHostHelloOver(origin, {
    servedPin: (each) => readServedListenerPin({ origin: each, timeoutMs: STEP_TIMEOUT_MS }),
    fetchFor: (each, trust) =>
      createListenerFetch({ origin: each, trust, timeoutMs: STEP_TIMEOUT_MS }),
    helloTimeoutMs: STEP_TIMEOUT_MS,
  });

/** The same over replaceable connections, for tests. */
export async function askUnpairedHostHelloOver(
  origin: string,
  network: {
    readonly servedPin: (origin: string) => Promise<ServedListenerPin>;
    readonly fetchFor: (origin: string, trust: ListenerOriginTrust) => ListenerFetch;
    readonly helloTimeoutMs: number;
  },
): Promise<HostHelloV1 | undefined> {
  const served = await network.servedPin(origin);
  if (served.status !== "served") return undefined;
  const clientNonce = createHelloClientNonce();
  const deadline = AbortSignal.timeout(network.helloTimeoutMs);
  try {
    const fetch = network.fetchFor(origin, { current: { kind: "pinned", pin: served.pin } });
    const response = await fetch(hostHelloUrl(origin, clientNonce), { signal: deadline });
    const text = await readBounded(response, HELLO_MAX_BYTES, deadline);
    if (response.status !== 200 || text === undefined) return undefined;
    const hello = decodeHostAnswer(HostHelloV1)(JSON.parse(text));
    if (hello.remoteOrigin !== origin) return undefined;
    const verified = await verifyHostHello(hello, { now: Date.now(), clientNonce });
    return verified.status === "verified" ? hello : undefined;
  } catch {
    // Whatever this is, it did not answer as Octant does.
    return undefined;
  }
}

/** The body as text, or nothing once it passes the limit or the deadline; either way the connection ends. */
async function readBounded(
  response: Response,
  maxBytes: number,
  deadline: AbortSignal,
): Promise<string | undefined> {
  const reader = response.body?.getReader();
  if (reader === undefined) return undefined;
  const stop = (): void => void reader.cancel().catch(() => undefined);
  deadline.addEventListener("abort", stop, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const next = await reader.read();
      if (deadline.aborted) return undefined;
      if (next.done) return Buffer.concat(chunks).toString("utf8");
      size += next.value.byteLength;
      if (size > maxBytes) return undefined;
      chunks.push(next.value);
    }
  } finally {
    deadline.removeEventListener("abort", stop);
    stop();
  }
}
