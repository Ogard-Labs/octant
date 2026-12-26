// Packing for answers that go through a relay, where a phone on a mobile
// network waits for every byte. The relay cannot read an answer, but it sees
// how long each one is, so what is packed is chosen with that in mind. Rules:
// docs/design/octant-connect.md.

import { randomBytes, randomInt } from "node:crypto";
import { gzip } from "node:zlib";
import { RELAYED_PACKING_HEADER, RELAYED_PACKING_MAX_BYTES } from "@octant/contracts";

/** Shorter ones fit in a packet or two as they are. */
const LEAST_BYTES = 1_024;
/**
 * Up to this many characters that mean nothing go with a packed answer. Its
 * length would otherwise say how well one text in it repeats another, which
 * somebody who can put text in a thread could use to guess at the rest of it.
 */
const PADDING_MOST = 128;
const PADDING_HEADER = "octant-relay-padding";

/**
 * Whether an answer may be packed: whole JSON a device asked to read. Never an
 * event stream, whose words would each show their length, and never the routes
 * or headers that hand out what a device signs in with.
 */
export function mayPack(
  asked: { readonly method: string; readonly path: string; readonly accepts: unknown },
  response: Response,
): boolean {
  return (
    asked.accepts === "gzip" &&
    asked.method === "GET" &&
    !asked.path.startsWith("/api/remote/") &&
    response.status === 200 &&
    response.body !== null &&
    /^application\/json\s*(?:;|$)/i.test(response.headers.get("content-type") ?? "") &&
    !response.headers.has("content-encoding") &&
    response.headers.getSetCookie().length === 0
  );
}

export interface RelayedBody {
  /** To lay over the answer's own headers. */
  readonly headers: Readonly<Record<string, string>>;
  readonly parts: ReadonlyArray<Uint8Array>;
  /** The rest is still to be read, and goes as it is. */
  readonly more: boolean;
}

/** Reads an answer to its end and packs it; one that is too large or gains nothing goes as it is. */
export async function packAnswer(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<RelayedBody> {
  const parts: Uint8Array[] = [];
  let total = 0;
  while (total <= RELAYED_PACKING_MAX_BYTES) {
    const next = await reader.read();
    if (next.done) return await packed(parts, total);
    parts.push(next.value);
    total += next.value.byteLength;
  }
  return { headers: {}, parts, more: true };
}

async function packed(parts: ReadonlyArray<Uint8Array>, total: number): Promise<RelayedBody> {
  const asIs = { headers: {}, parts, more: false };
  if (total < LEAST_BYTES) return asIs;
  const bytes = await new Promise<Buffer | undefined>((resolve) => {
    gzip(Buffer.concat(parts, total), (error, result) => resolve(error ? undefined : result));
  });
  if (bytes === undefined || bytes.byteLength >= total) return asIs;
  return {
    headers: {
      [RELAYED_PACKING_HEADER]: "gzip",
      [PADDING_HEADER]: randomBytes(PADDING_MOST)
        .toString("hex")
        .slice(0, randomInt(PADDING_MOST + 1)),
      "content-length": String(bytes.byteLength),
    },
    parts: [bytes],
    more: false,
  };
}
