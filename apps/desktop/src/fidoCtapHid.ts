/**
 * CTAPHID (FIDO2 / U2F USB HID framing protocol, CTAP 2.1 §11.2.9).
 *
 * Operates over any 64-byte HID report channel so the framing, keepalive and
 * cancellation logic is shared across macOS, Linux and unit-test virtual keys.
 */
import { randomBytes } from "node:crypto";

export const CTAPHID_PACKET_SIZE = 64;
export const CTAPHID_BROADCAST_CID = 0xffffffff;
const CTAPHID_INIT_PAYLOAD_CAPACITY = CTAPHID_PACKET_SIZE - 7; // 57 bytes
const CTAPHID_CONT_PAYLOAD_CAPACITY = CTAPHID_PACKET_SIZE - 5; // 59 bytes
const CTAPHID_MAX_PAYLOAD_LENGTH = 7609;

export const CTAPHID_CMD = {
  ping: 0x81,
  msg: 0x83,
  lock: 0x84,
  init: 0x86,
  wink: 0x88,
  cbor: 0x90,
  cancel: 0x91,
  error: 0xbf,
  keepalive: 0xbb,
} as const;

export const CTAPHID_CAPABILITY = {
  wink: 0x01,
  cbor: 0x04,
  nmsg: 0x08,
} as const;

export const CTAPHID_KEEPALIVE_STATUS = {
  processing: 0x01,
  upNeeded: 0x02,
} as const;

export type CtapHidKeepalive = "processing" | "up-needed";

export interface CtapHidInitResult {
  readonly cid: number;
  readonly protocolVersion: number;
  readonly capabilities: number;
  readonly supportsCbor: boolean;
  readonly supportsU2f: boolean;
  readonly supportsWink: boolean;
}

/** Raw 64-byte HID report transport for one opened FIDO authenticator. */
export interface CtapHidReportChannel {
  writeReport(packet: Uint8Array): Promise<void>;
  readReport(signal?: AbortSignal): Promise<Uint8Array>;
  close(): Promise<void>;
}

export class CtapHidError extends Error {
  readonly code: number | undefined;
  constructor(message: string, code?: number) {
    super(message);
    this.name = "CtapHidError";
    this.code = code;
  }
}

/** Split one CTAPHID message into 64-byte init + continuation packets. */
export function frameCtapHidMessage(
  cid: number,
  cmd: number,
  payload: Uint8Array,
): ReadonlyArray<Uint8Array> {
  if ((cmd & 0x80) === 0) throw new CtapHidError("CTAPHID command must set bit 7.");
  if (payload.byteLength > CTAPHID_MAX_PAYLOAD_LENGTH) {
    throw new CtapHidError(`CTAPHID payload exceeds limit (${String(payload.byteLength)} bytes).`);
  }
  const packets: Array<Uint8Array> = [];
  const init = new Uint8Array(CTAPHID_PACKET_SIZE);
  const initView = new DataView(init.buffer);
  initView.setUint32(0, cid >>> 0, false);
  init[4] = cmd & 0xff;
  initView.setUint16(5, payload.byteLength, false);
  const firstChunkLen = Math.min(payload.byteLength, CTAPHID_INIT_PAYLOAD_CAPACITY);
  init.set(payload.subarray(0, firstChunkLen), 7);
  packets.push(init);

  let offset = firstChunkLen;
  let seq = 0;
  while (offset < payload.byteLength) {
    const cont = new Uint8Array(CTAPHID_PACKET_SIZE);
    new DataView(cont.buffer).setUint32(0, cid >>> 0, false);
    cont[4] = seq & 0x7f;
    const chunkLen = Math.min(payload.byteLength - offset, CTAPHID_CONT_PAYLOAD_CAPACITY);
    cont.set(payload.subarray(offset, offset + chunkLen), 5);
    packets.push(cont);
    offset += chunkLen;
    seq += 1;
  }
  return packets;
}

/** One initialized CTAPHID channel bound to a single HID device. */
export class CtapHidSession {
  readonly #channel: CtapHidReportChannel;
  readonly #init: CtapHidInitResult;
  #closed = false;

  private constructor(channel: CtapHidReportChannel, init: CtapHidInitResult) {
    this.#channel = channel;
    this.#init = init;
  }

  get cid(): number {
    return this.#init.cid;
  }

  get info(): CtapHidInitResult {
    return this.#init;
  }

  /** Allocate a dedicated CTAPHID channel via `CTAPHID_INIT`. */
  static async open(
    channel: CtapHidReportChannel,
    options: { readonly signal?: AbortSignal; readonly nonce?: Uint8Array } = {},
  ): Promise<CtapHidSession> {
    const nonce = options.nonce ?? new Uint8Array(randomBytes(8));
    if (nonce.byteLength !== 8) throw new CtapHidError("CTAPHID_INIT nonce must be 8 bytes.");
    const packets = frameCtapHidMessage(CTAPHID_BROADCAST_CID, CTAPHID_CMD.init, nonce);
    for (const packet of packets) await channel.writeReport(packet);

    // Discard stray frames from unrelated channels or stale init replies until
    // our 8-byte nonce matches.
    const maxReads = 64;
    for (let attempt = 0; attempt < maxReads; attempt += 1) {
      const reply = await readMessageForCid(channel, CTAPHID_BROADCAST_CID, {
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        expectedCmd: CTAPHID_CMD.init,
      });
      if (reply.payload.byteLength < 17) continue;
      let nonceMatches = true;
      for (let i = 0; i < 8; i += 1) {
        if (reply.payload[i] !== nonce[i]) {
          nonceMatches = false;
          break;
        }
      }
      if (!nonceMatches) continue;
      const view = new DataView(
        reply.payload.buffer,
        reply.payload.byteOffset,
        reply.payload.byteLength,
      );
      const cid = view.getUint32(8, false);
      const protocolVersion = reply.payload[12] ?? 0;
      const capabilities = reply.payload[16] ?? 0;
      return new CtapHidSession(channel, {
        cid,
        protocolVersion,
        capabilities,
        supportsCbor: (capabilities & CTAPHID_CAPABILITY.cbor) !== 0,
        supportsU2f: (capabilities & CTAPHID_CAPABILITY.nmsg) === 0,
        supportsWink: (capabilities & CTAPHID_CAPABILITY.wink) !== 0,
      });
    }
    throw new CtapHidError("Authenticator did not answer CTAPHID_INIT.");
  }

  /** Send `CTAPHID_CANCEL` so the key aborts an in-flight command and stops blinking. */
  async cancel(): Promise<void> {
    if (this.#closed) return;
    const packets = frameCtapHidMessage(this.#init.cid, CTAPHID_CMD.cancel, new Uint8Array(0));
    try {
      for (const packet of packets) await this.#channel.writeReport(packet);
    } catch {
      // Best-effort cancellation when the device was unplugged or already closed.
    }
  }

  /** Send one `CTAPHID_CBOR` command and return the raw CTAP2 status + payload bytes. */
  async cbor(
    commandByte: number,
    cborPayload?: Uint8Array,
    options: {
      readonly signal?: AbortSignal;
      readonly onKeepalive?: (status: CtapHidKeepalive) => void;
    } = {},
  ): Promise<{ readonly status: number; readonly data: Uint8Array }> {
    const payload =
      cborPayload === undefined || cborPayload.byteLength === 0
        ? Uint8Array.of(commandByte)
        : concatCommandAndBody(commandByte, cborPayload);
    const reply = await this.#exchange(CTAPHID_CMD.cbor, payload, options);
    if (reply.byteLength < 1) {
      throw new CtapHidError("Empty CTAPHID_CBOR response.");
    }
    return { status: reply[0] ?? 0xff, data: reply.subarray(1) };
  }

  /** Send one `CTAPHID_MSG` (CTAP1/U2F APDU) frame and return the raw response APDU. */
  async msg(
    apdu: Uint8Array,
    options: {
      readonly signal?: AbortSignal;
      readonly onKeepalive?: (status: CtapHidKeepalive) => void;
    } = {},
  ): Promise<Uint8Array> {
    return await this.#exchange(CTAPHID_CMD.msg, apdu, options);
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await this.#channel.close();
  }

  async #exchange(
    cmd: number,
    payload: Uint8Array,
    options: {
      readonly signal?: AbortSignal;
      readonly onKeepalive?: (status: CtapHidKeepalive) => void;
    },
  ): Promise<Uint8Array> {
    if (this.#closed) throw new CtapHidError("CTAPHID session is closed.");
    if (options.signal?.aborted === true) throw new CtapHidError("Operation aborted.");

    const onAbort = () => {
      void this.cancel();
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const packets = frameCtapHidMessage(this.#init.cid, cmd, payload);
      for (const packet of packets) await this.#channel.writeReport(packet);

      while (true) {
        const reply = await readMessageForCid(
          this.#channel,
          this.#init.cid,
          options.signal === undefined ? {} : { signal: options.signal },
        );
        if (reply.cmd === CTAPHID_CMD.keepalive) {
          const status = reply.payload[0];
          if (status === CTAPHID_KEEPALIVE_STATUS.upNeeded) options.onKeepalive?.("up-needed");
          else if (status === CTAPHID_KEEPALIVE_STATUS.processing)
            options.onKeepalive?.("processing");
          continue;
        }
        if (reply.cmd === CTAPHID_CMD.error) {
          const errorCode = reply.payload[0];
          throw new CtapHidError(
            `CTAPHID error 0x${(errorCode ?? 0).toString(16).padStart(2, "0")}`,
            errorCode,
          );
        }
        if (reply.cmd !== cmd) {
          throw new CtapHidError(
            `Unexpected CTAPHID response command 0x${reply.cmd.toString(16)}.`,
          );
        }
        return reply.payload;
      }
    } finally {
      options.signal?.removeEventListener("abort", onAbort);
    }
  }
}

function concatCommandAndBody(cmdByte: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + body.byteLength);
  out[0] = cmdByte & 0xff;
  out.set(body, 1);
  return out;
}

async function readMessageForCid(
  channel: CtapHidReportChannel,
  expectedCid: number,
  options: { readonly signal?: AbortSignal; readonly expectedCmd?: number },
): Promise<{ readonly cmd: number; readonly payload: Uint8Array }> {
  while (true) {
    const packet = await channel.readReport(options.signal);
    if (packet.byteLength < 7) continue;
    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    const cid = view.getUint32(0, false);
    if (cid !== expectedCid >>> 0) continue;
    const cmd = packet[4] ?? 0;
    // Ignore stray continuation packets while waiting for an init packet.
    if ((cmd & 0x80) === 0) continue;
    if (options.expectedCmd !== undefined && cmd !== options.expectedCmd) {
      if (cmd === CTAPHID_CMD.error) {
        const code = packet[7];
        throw new CtapHidError(
          `CTAPHID error 0x${(code ?? 0).toString(16).padStart(2, "0")}`,
          code,
        );
      }
      continue;
    }
    const totalLength = view.getUint16(5, false);
    if (totalLength > CTAPHID_MAX_PAYLOAD_LENGTH) {
      throw new CtapHidError(
        `Authenticator reported oversized CTAPHID payload (${String(totalLength)}).`,
      );
    }
    const payload = new Uint8Array(totalLength);
    const firstChunkLen = Math.min(totalLength, Math.max(0, packet.byteLength - 7));
    payload.set(packet.subarray(7, 7 + firstChunkLen), 0);
    let received = firstChunkLen;
    let expectedSeq = 0;

    while (received < totalLength) {
      const next = await channel.readReport(options.signal);
      if (next.byteLength < 5) continue;
      const nextView = new DataView(next.buffer, next.byteOffset, next.byteLength);
      if (nextView.getUint32(0, false) !== expectedCid >>> 0) continue;
      const seq = next[4] ?? 0;
      if ((seq & 0x80) !== 0) {
        // Keepalive or error interleaved on the same channel.
        if (seq === CTAPHID_CMD.error) {
          const code = next[7];
          throw new CtapHidError(
            `CTAPHID error 0x${(code ?? 0).toString(16).padStart(2, "0")}`,
            code,
          );
        }
        throw new CtapHidError("CTAPHID packet sequence interrupted.");
      }
      if (seq !== expectedSeq) {
        throw new CtapHidError(
          `CTAPHID out-of-order sequence (expected ${String(expectedSeq)}, got ${String(seq)}).`,
        );
      }
      const chunkLen = Math.min(totalLength - received, Math.max(0, next.byteLength - 5));
      payload.set(next.subarray(5, 5 + chunkLen), received);
      received += chunkLen;
      expectedSeq += 1;
    }
    return { cmd, payload };
  }
}
