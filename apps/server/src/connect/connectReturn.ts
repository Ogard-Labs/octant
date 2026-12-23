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

/** What came of it. `done`: the person is signed in, or what they added is kept. */
export type ConnectReturned = "done" | "failed" | "another-account";
const WORDS: Readonly<Record<ConnectReturned, string>> = {
  done: "You can go back to Octant.",
  failed: "That did not work. Start again in Octant.",
  "another-account": "That was another account, so nothing was changed. Start again in Octant.",
};
interface Answer {
  readonly status: number;
  readonly words: string;
}
const answerOf = (returned: ConnectReturned, status = returned === "done" ? 200 : 400): Answer => ({
  status,
  words: WORDS[returned],
});

export interface ConnectReturn {
  readonly port: number;
  /** Takes nothing more. An answer that is being worked out or written still goes out first. */
  readonly close: () => void;
}

export async function openConnectReturn(options: {
  /** The sign-in that waits now; undefined once none does. */
  readonly requestId: () => string | undefined;
  /** Finishes that sign-in, and says what came of it. Called once at most. */
  readonly take: (code: string) => Promise<ConnectReturned>;
}): Promise<ConnectReturn> {
  let taken:
    | { readonly request: string; readonly code: string; readonly answer: Promise<Answer> }
    | undefined;
  let isWorking = false;
  const take = async (code: string): Promise<Answer> => {
    isWorking = true;
    const returned = await options.take(code).catch(() => "failed" as const);
    isWorking = false;
    close();
    return answerOf(returned);
  };
  const answer = async (incoming: IncomingMessage): Promise<Answer> => {
    const refused = refusalOf(incoming);
    if (refused !== undefined) return answerOf("failed", refused);
    const fields = new URLSearchParams(await textOf(incoming));
    const code = fields.get("code") ?? "";
    const request = fields.get("request");
    // A button on the page sends the same once more while the first is worked out.
    if (taken !== undefined) {
      const isSame = fields.size === 2 && request === taken.request && code === taken.code;
      return isSame ? await taken.answer : answerOf("failed");
    }
    // Another request leaves it open, so a page elsewhere cannot end the wait.
    if (
      fields.size !== 2 ||
      request === null ||
      request !== options.requestId() ||
      !CONNECT_RETURN_CODE.test(code)
    ) {
      return answerOf("failed");
    }
    taken = { request, code, answer: take(code) };
    return await taken.answer;
  };
  const server = createServer((incoming, outgoing) => {
    void answer(incoming)
      .catch(() => answerOf("failed"))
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
    if (isWorking) return;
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
