import type { Certificate } from "electron";

type SelectClientCertificateListener = (
  event: { readonly preventDefault: () => void },
  webContents: object | null,
  url: string,
  certificateList: ReadonlyArray<Certificate>,
  callback: (certificate?: Certificate) => void,
) => void;

export interface ClientCertificateEvents {
  readonly on: (
    event: "select-client-certificate",
    listener: SelectClientCertificateListener,
  ) => void;
}

/**
 * Since Electron 44 a request made through the net module (a session's own
 * `fetch`, which the browser's favicons use) also asks for a client
 * certificate, with no web contents, and when nothing answers, Electron
 * presents the first matching certificate from the person's store; before, the
 * request failed. Measured on Electron 45.5.0 (2026-11-28): such a request to a
 * local server that asked for one offered 174 of this Mac's certificates.
 * Octant presents none of the person's certificates on its own behalf, so
 * these requests continue without one. A page's request still reaches the
 * handler of its own web contents.
 */
export function refuseClientCertificatesWithoutPage(app: ClientCertificateEvents): void {
  app.on("select-client-certificate", (event, webContents, _url, _list, callback) => {
    if (webContents !== null) return;
    event.preventDefault();
    callback();
  });
}
