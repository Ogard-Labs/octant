// Signs the page's requests the way the apps do, with a key this browser made
// and cannot export. The text is the one the service checks; the service's
// tests run this file against it.

const base64Url = (bytes) => {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};
const hex = (bytes) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const utf8 = (text) => new TextEncoder().encode(text);

export const makeKey = () =>
  crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);

export const publicKeyOf = async (keyPair) =>
  base64Url(await crypto.subtle.exportKey("spki", keyPair.publicKey));

export async function signedHeaders(keyPair, { address, method, path, body, now = Date.now() }) {
  const spki = await crypto.subtle.exportKey("spki", keyPair.publicKey);
  const fingerprint = hex(await crypto.subtle.digest("SHA-256", spki));
  const digest = base64Url(await crypto.subtle.digest("SHA-256", utf8(body)));
  const nonce = base64Url(crypto.getRandomValues(new Uint8Array(16)));
  const payload = ["octant/connect/v1", address, method, path, digest, now, nonce].join("|");
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    keyPair.privateKey,
    utf8(payload),
  );
  return {
    "octant-connect-proof": `v1.${fingerprint}.${now}.${nonce}.${base64Url(signature)}`,
  };
}
