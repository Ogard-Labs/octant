import { createHash } from "node:crypto";
import {
  decodeMovedConversation,
  PERSONAL_MOVE_PART_BYTES,
  PERSONAL_MOVE_INLINE_BYTES,
  PERSONAL_MOVE_CONTENT_BYTES,
  type MovedConversation,
  type PersonalMove,
  type PersonalMoveReply,
  type PersonalMoveRequest,
} from "@octant/contracts/thread-move-requests";

import { checkedMoveNote } from "./moveNote";

type Part = Extract<PersonalMoveRequest, { kind: "prepare-part" }>;

export async function sendMovePreparation(
  move: PersonalMove,
  snapshot: { readonly conversation: MovedConversation; readonly bytes: number },
  current: () => boolean,
  send: (
    destination: string,
    request: PersonalMoveRequest,
  ) => Promise<PersonalMoveReply | undefined>,
  note?: string,
) {
  if (snapshot.bytes <= PERSONAL_MOVE_INLINE_BYTES)
    return send(move.destination, {
      kind: "prepare",
      move,
      ...(note ? { note } : {}),
      conversation: snapshot.conversation,
    });
  const body = Buffer.from(JSON.stringify(snapshot.conversation));
  let offset = 0;
  while (offset < body.length && current()) {
    const end = Math.min(offset + PERSONAL_MOVE_PART_BYTES, body.length);
    const response = await send(move.destination, {
      kind: "prepare-part",
      ...(offset === 0 && note ? { note } : {}),
      move,
      totalBytes: body.length,
      offset,
      data: body.toString("base64", offset, end),
    });
    if (end === body.length) return response;
    if (
      response?.status !== "receiving" ||
      response.moveId !== move.moveId ||
      response.digest !== move.digest ||
      response.nextOffset < end ||
      response.nextOffset >= body.length ||
      response.nextOffset % PERSONAL_MOVE_PART_BYTES !== 0
    )
      return;
    offset = response.nextOffset;
  }
}

interface Upload {
  readonly key: string;
  readonly note: string | undefined;
  readonly bytes: Buffer;
  readonly expires: ReturnType<typeof setTimeout>;
  readonly current: () => boolean;
  offset: number;
}

// The receiver retains at most one partial body per host, only in memory.
// After a restart the sender still owns the original and can start at zero.
export class MoveParts {
  #upload: Upload | undefined;

  discard(key: string) {
    const upload = this.#upload;
    if (upload?.key !== key) return;
    clearTimeout(upload.expires);
    this.#upload = undefined;
  }

  accept(
    key: string,
    part: Part,
    current: () => boolean,
  ):
    | PersonalMoveReply
    | {
        readonly status: "assembled";
        readonly note: string | undefined;
        readonly conversation: MovedConversation;
      } {
    const refused = { status: "refused" } as const;
    const { move, offset, totalBytes, data } = part;
    if (this.#upload && !this.#upload.current()) this.discard(this.#upload.key);
    if (
      !current() ||
      totalBytes <= PERSONAL_MOVE_INLINE_BYTES ||
      totalBytes > PERSONAL_MOVE_CONTENT_BYTES ||
      offset < 0 ||
      offset >= totalBytes ||
      offset % PERSONAL_MOVE_PART_BYTES !== 0
    )
      return refused;
    const length = Math.min(PERSONAL_MOVE_PART_BYTES, totalBytes - offset);
    if (data.length !== 4 * Math.ceil(length / 3)) return refused;
    const chunk = Buffer.from(data, "base64");
    if (chunk.length !== length || chunk.toString("base64") !== data) return refused;
    if (!this.#upload) {
      if (offset !== 0) return refused;
      const expires = setTimeout(() => this.discard(key), 120_000);
      expires.unref();
      this.#upload = {
        key,
        expires,
        current,
        note: checkedMoveNote(part.note, move.noteDigest),
        bytes: Buffer.alloc(totalBytes),
        offset: 0,
      };
    }
    const upload = this.#upload;
    if (upload.key !== key || upload.bytes.length !== totalBytes || offset > upload.offset)
      return refused;
    if (offset < upload.offset) {
      if (!upload.bytes.subarray(offset, offset + length).equals(chunk)) return refused;
    } else {
      chunk.copy(upload.bytes, offset);
      upload.offset += length;
    }
    upload.expires.refresh();
    if (upload.offset !== totalBytes)
      return {
        status: "receiving",
        moveId: move.moveId,
        digest: move.digest,
        nextOffset: upload.offset,
      };
    this.discard(key);
    if (createHash("sha256").update(upload.bytes).digest("hex") !== move.digest) return refused;
    return {
      status: "assembled",
      note: upload.note,
      conversation: decodeMovedConversation(JSON.parse(upload.bytes.toString("utf8"))),
    };
  }
}
