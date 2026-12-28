import type { Terminal } from "@xterm/xterm";

// Leave room for base64 and framing within a single 64 KiB live publish.
const MAX_COPY_BYTES = 32 * 1024;
const MAX_ENCODED = 4 * Math.ceil(MAX_COPY_BYTES / 3);

function copyText(payload: string): string | undefined {
  // Only the system clipboard (c) or the default selection. In particular a
  // query (?), a clear and a request for another selection do nothing.
  const encoded = payload.startsWith("52;c;")
    ? payload.slice(5)
    : payload.startsWith("52;;")
      ? payload.slice(4)
      : "";
  if (!encoded || encoded.length > MAX_ENCODED || encoded.length % 4 !== 0) return;
  try {
    const bytes = atob(encoded);
    // atob accepts whitespace and non-zero padding bits.
    if (bytes.length > MAX_COPY_BYTES || btoa(bytes) !== encoded) return;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(bytes, (byte) => byte.charCodeAt(0)),
    );
    if (text !== "" && !text.includes("\0")) return text;
  } catch {
    // Invalid base64 or UTF-8. Never report a program's data.
  }
}

/**
 * xterm parses asynchronously, can join history to a live suffix, and ends
 * an OSC at ESC before seeing if a backslash follows. Consume every OSC 52
 * there, but recognise writes only in uninterrupted focused live output at
 * arrival. Keep at most one bounded unfinished request and never queue writes.
 */
export function followTerminalClipboard(terminal: Terminal) {
  const handler = terminal.parser.registerOscHandler(52, () => true);
  const input = terminal.textarea;
  const doc = input?.ownerDocument;
  let payload: string | undefined;
  let escaped = false;
  let writing = false;
  let disposed = false;
  const reset = () => {
    payload = undefined;
    escaped = false;
  };
  const finish = async () => {
    const request = payload;
    reset();
    if (request === undefined || writing) return;
    const text = copyText(request);
    if (text === undefined) return;
    writing = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard unavailable or permission refused. No reply, notice or retry.
    } finally {
      writing = false;
    }
  };
  input?.addEventListener("blur", reset);
  doc?.defaultView?.addEventListener("blur", reset);
  doc?.addEventListener("visibilitychange", reset);
  return {
    append(chunk: string) {
      if (
        disposed ||
        writing ||
        !input?.isConnected ||
        doc?.activeElement !== input ||
        doc.visibilityState !== "visible" ||
        !doc.hasFocus()
      ) {
        reset();
        return;
      }
      if (
        payload === undefined &&
        !escaped &&
        !chunk.includes("\u001b") &&
        !chunk.includes("\u009d")
      )
        return;
      for (const character of chunk) {
        // A write started earlier in this chunk. Even a prefix left over
        // here could finish in a later frame after that write settles.
        if (writing) return;
        if (escaped) {
          escaped = false;
          if (character === "\\") {
            void finish();
            continue;
          }
          payload = undefined;
          if (character === "]") {
            payload = "";
            continue;
          }
        }
        if (character === "\u001b") escaped = true;
        else if (character === "\u009d") payload = "";
        else if (payload !== undefined) {
          if (character === "\u0007" || character === "\u009c") void finish();
          else if (
            payload.length >= MAX_ENCODED + 5 ||
            (payload.length < 3 && character !== "52;"[payload.length])
          ) {
            payload = undefined;
          } else payload += character;
        }
      }
    },
    reset,
    dispose() {
      disposed = true;
      reset();
      handler.dispose();
      input?.removeEventListener("blur", reset);
      doc?.defaultView?.removeEventListener("blur", reset);
      doc?.removeEventListener("visibilitychange", reset);
    },
  };
}
