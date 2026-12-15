/*
 * The workflow worker's IPC framing, shared by the host and the worker. It
 * imports nothing, so the worker bundles it on its own.
 *
 * A message is its JSON text, cut into lines of at most 64 KiB each. A line
 * starts with `+` when more of the message follows, or `=` on its last line.
 * JSON text holds no raw newline, so a line never splits inside one, and the
 * cut never splits a UTF-16 surrogate pair. A reader joins the lines and
 * refuses a message over 1 MiB, a line over 64 KiB before its newline, a
 * line that is not a frame, or an empty continuation line, so neither side
 * buffers more than that.
 */

export const SCRIPTED_WORKFLOW_IPC_FRAME_BYTES = 64 * 1024;
export const SCRIPTED_WORKFLOW_IPC_MESSAGE_BYTES = 1024 * 1024;

const MORE = "+";
const LAST = "=";

function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

export type ScriptedWorkflowFrameEncoding =
  | { readonly status: "framed"; readonly lines: ReadonlyArray<string> }
  | { readonly status: "too-large"; readonly bytes: number };

/** Each returned line ends with its newline. */
export function encodeScriptedWorkflowFrames(message: unknown): ScriptedWorkflowFrameEncoding {
  const text = JSON.stringify(message);
  const bytes = utf8Bytes(text);
  if (bytes > SCRIPTED_WORKFLOW_IPC_MESSAGE_BYTES) return { status: "too-large", bytes };
  // The marker and the newline take one byte each.
  const budget = SCRIPTED_WORKFLOW_IPC_FRAME_BYTES - 2;
  const lines: string[] = [];
  let start = 0;
  while (start < text.length || lines.length === 0) {
    let end = start;
    let used = 0;
    while (end < text.length) {
      const code = text.charCodeAt(end);
      const pair =
        code >= 0xd800 &&
        code <= 0xdbff &&
        end + 1 < text.length &&
        text.charCodeAt(end + 1) >= 0xdc00 &&
        text.charCodeAt(end + 1) <= 0xdfff;
      const width = pair ? 4 : code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
      if (used + width > budget) break;
      used += width;
      end += pair ? 2 : 1;
    }
    const last = end >= text.length;
    lines.push(`${last ? LAST : MORE}${text.slice(start, end)}\n`);
    start = end;
    if (last) break;
  }
  return { status: "framed", lines };
}

/**
 * The messages a chunk completed, in order. `broken` names the first fault;
 * the messages before it still count, so a `finished` that came before a
 * garbled line keeps its precedence over the transport's failure.
 */
export interface ScriptedWorkflowFrameRead {
  readonly messages: ReadonlyArray<unknown>;
  readonly broken?: string;
}

/**
 * Joins frames from a stream of text chunks. Once broken it stays broken:
 * the caller ends the activation, and nothing later is read.
 */
export class ScriptedWorkflowFrameReader {
  #pending = "";
  #pendingBytes = 0;
  /**
   * A high surrogate that ended the last chunk. Counted alone, each half of a
   * split pair would read as three bytes, and a full frame as too long.
   */
  #carry = "";
  #message: string[] = [];
  #messageBytes = 0;
  #broken: string | undefined;

  push(chunk: string): ScriptedWorkflowFrameRead {
    if (this.#broken !== undefined) return { messages: [], broken: this.#broken };
    const messages: unknown[] = [];
    let rest = this.#carry + chunk;
    this.#carry = "";
    const tail = rest.charCodeAt(rest.length - 1);
    if (tail >= 0xd800 && tail <= 0xdbff) {
      this.#carry = rest.slice(-1);
      rest = rest.slice(0, -1);
    }
    while (rest.length > 0) {
      const newline = rest.indexOf("\n");
      const piece = newline < 0 ? rest : rest.slice(0, newline);
      this.#pending += piece;
      this.#pendingBytes += utf8Bytes(piece);
      if (this.#pendingBytes + 1 > SCRIPTED_WORKFLOW_IPC_FRAME_BYTES) {
        return this.#break(messages, "A frame is longer than 64 KiB.");
      }
      if (newline < 0) break;
      rest = rest.slice(newline + 1);
      const line = this.#pending;
      const lineBytes = this.#pendingBytes;
      this.#pending = "";
      this.#pendingBytes = 0;
      const marker = line.slice(0, 1);
      if (marker !== MORE && marker !== LAST)
        return this.#break(messages, "A line is not a frame.");
      // A writer never sends an empty continuation line. Each one would add a
      // piece and no bytes, so the 1 MiB cap would never stop a stream of them.
      if (marker === MORE && lineBytes === 1) {
        return this.#break(messages, "A continuation line is empty.");
      }
      this.#message.push(line.slice(1));
      this.#messageBytes += lineBytes - 1;
      if (this.#messageBytes > SCRIPTED_WORKFLOW_IPC_MESSAGE_BYTES) {
        return this.#break(messages, "A message is longer than 1 MiB.");
      }
      if (marker === MORE) continue;
      const text = this.#message.join("");
      this.#message = [];
      this.#messageBytes = 0;
      try {
        messages.push(JSON.parse(text));
      } catch {
        return this.#break(messages, "A message is not JSON.");
      }
    }
    return { messages };
  }

  #break(messages: ReadonlyArray<unknown>, reason: string): ScriptedWorkflowFrameRead {
    this.#broken = reason;
    this.#pending = "";
    this.#carry = "";
    this.#message = [];
    return { messages, broken: reason };
  }
}
