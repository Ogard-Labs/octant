// Where the system browser brings its answer back to this computer after a
// passkey or an account provider: a port on the loopback address, open only
// while a sign-in waits for it. Another program or user of this computer could
// post here too, so nothing is trusted for having come this way: the code works
// only with the key of the app that asked, and Connect is what checks it.
// Rules: docs/design/octant-connect.md, "Signing in".

import { createServer, type IncomingMessage } from "node:http";
import { CONNECT_RETURN_PATH } from "@octant/contracts/octant-connect";
import { CONNECT_RETURN_CODE } from "@octant/domain";

/** Two short fields; a browser says how long its form is. */
const MAX_BODY_BYTES = 2 * 1_024;
/** A browser may open a connection it never uses. */
const REQUEST_TIMEOUT_MS = 10_000;

const DONE = "You can go back to Octant.";
const FAILED = "That did not work. Start again in Octant.";

export interface ConnectReturn {
  readonly port: number;
  /** Takes nothing more. An answer that is being written still goes out. */
  readonly close: () => void;
}

export async function openConnectReturn(options: {
  /** The sign-in that waits now; undefined once none does. */
  readonly requestId: () => string | undefined;
  /** Finishes that sign-in, and says whether it worked. Called once at most. */
  readonly take: (code: string) => Promise<boolean>;
}): Promise<ConnectReturn> {
  let taken = false;
  const answer = async (incoming: IncomingMessage) => {
    const refused = refusalOf(incoming);
    if (refused !== undefined) return { status: refused, words: FAILED };
    const fields = new URLSearchParams(await textOf(incoming));
    const code = fields.get("code") ?? "";
    // Another request leaves it open, so a page elsewhere cannot end the wait.
    if (
      fields.size !== 2 ||
      fields.get("request") !== options.requestId() ||
      !CONNECT_RETURN_CODE.test(code) ||
      taken
    ) {
      return { status: 400, words: FAILED };
    }
    taken = true;
    const worked = await options.take(code).catch(() => false);
    close();
    return worked ? { status: 200, words: DONE } : { status: 400, words: FAILED };
  };
  const server = createServer((incoming, outgoing) => {
    void answer(incoming)
      .catch(() => ({ status: 400, words: FAILED }))
      .then(({ status, words }) => {
        outgoing.writeHead(status, {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": "default-src 'none'",
          "cache-control": "no-store",
          connection: "close",
        });
        outgoing.end(
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Octant</title></head><body><p>${words}</p></body></html>`,
        );
      });
  });
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.headersTimeout = REQUEST_TIMEOUT_MS;
  const close = () => {
    server.close();
    server.closeIdleConnections();
  };
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    close();
    throw new Error("No port to come back to.");
  }
  return { port: address.port, close };
}

/** Why a request is not the browser's answer, as its status, before any of its body is read. */
function refusalOf({ headers, method, socket, url }: IncomingMessage): number | undefined {
  if (!["127.0.0.1", "::ffff:127.0.0.1"].includes(socket.remoteAddress ?? "")) return 400;
  if (url !== CONNECT_RETURN_PATH) return 404;
  if (method !== "POST") return 405;
  const [type] = (headers["content-type"] ?? "").split(";");
  if (type?.trim().toLowerCase() !== "application/x-www-form-urlencoded") return 415;
  const length = headers["content-length"];
  if (length === undefined || !/^\d+$/.test(length)) return 411;
  return Number(length) > MAX_BODY_BYTES ? 413 : undefined;
}

/** No longer than it said, which the parser holds it to. */
async function textOf(incoming: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of incoming) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
