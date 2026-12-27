// A head's bytes as text and back, one character for one byte. The platform's
// own "latin1" decoder is really windows-1252, which gives 27 of the bytes from
// 0x80 to 0x9F another value, and a phone's JavaScript engine may differ again.

const PIECE = 4096;

export function latin1Text(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.byteLength; at += PIECE) {
    text += String.fromCharCode(...bytes.subarray(at, at + PIECE));
  }
  return text;
}

/** Throws at a character no single byte holds: cut to one, some would end a header's line. */
export function latin1Bytes(text: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code > 0xff) throw new TypeError("A header holds a character it cannot carry.");
    bytes[at] = code;
  }
  return bytes;
}
