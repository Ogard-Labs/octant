// Asks the browser for a passkey, or for a new one, with what this service
// answered, and gives back what it is sent. Both pages here use it, and the
// service's tests run it against the service.

const base64Url = (buffer) => {
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};
const bytes = (text) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (each) =>
    each.charCodeAt(0),
  );

export async function getPasskey(options) {
  const { id, response } = await navigator.credentials.get({
    publicKey: { ...options, challenge: bytes(options.challenge) },
  });
  return {
    id,
    clientDataJSON: base64Url(response.clientDataJSON),
    authenticatorData: base64Url(response.authenticatorData),
    signature: base64Url(response.signature),
    userHandle: base64Url(response.userHandle ?? new ArrayBuffer(0)),
  };
}

export async function makePasskey(options) {
  const { id, response } = await navigator.credentials.create({
    publicKey: {
      ...options,
      challenge: bytes(options.challenge),
      user: { ...options.user, id: bytes(options.user.id) },
      excludeCredentials: options.excludeCredentials.map((held) => ({
        ...held,
        id: bytes(held.id),
      })),
    },
  });
  return {
    id,
    clientDataJSON: base64Url(response.clientDataJSON),
    authenticatorData: base64Url(response.getAuthenticatorData()),
    publicKey: base64Url(response.getPublicKey()),
    algorithm: response.getPublicKeyAlgorithm(),
  };
}

/**
 * Posts one message about a passkey. The service takes it only from this
 * page's own origin. Under this page's referrer policy a browser says which
 * that is only in the ordinary mode, so no `mode` is set here.
 */
export async function post(path, value) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(value),
  });
  return await response.json();
}
