// A running service with people who are signed in to it on computers of their
// own, for the tests that go over the wire and sign what they send.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONNECT_LIBRARY_BODY_HEADER } from "@octant/contracts/connect-library-store";
import {
  CONNECT_PROOF_HEADER,
  CONNECT_ROUTES,
  type ConnectReach,
} from "@octant/contracts/octant-connect";
import { connectCircleEntryText } from "@octant/domain/octant-connect-circle";
import { runAdmin } from "./adminCli.ts";
import {
  computerClaim,
  computerMember,
  proofFor,
  registration,
  signedList,
  testKey,
  type TestKey,
} from "./connect.test-support.ts";
import { sha256Hex } from "./keys.ts";
import type { TestStanding } from "./library.test-support.ts";
import type { Mail } from "./mail.ts";
import { type ConnectService, startConnectService } from "./server.ts";
import { ConnectStore } from "./store.ts";

export interface Sent {
  readonly body?: string | Uint8Array;
  /** What the request says that its body is, where that is not what it is. */
  readonly claims?: string | Uint8Array;
  readonly headers?: Readonly<Record<string, string>>;
}

export const bodyDigest = (body: string | Uint8Array) =>
  createHash("sha256").update(body).digest("base64url");

/** One that is signed in, and in on a list that it began. */
export interface SignedInComputer {
  readonly key: TestKey;
  readonly identity: TestKey;
  readonly standing: TestStanding;
}

let hosts = 0;

export class TestService {
  readonly dataDir = mkdtempSync(join(tmpdir(), "octant-connect-"));
  readonly mails: Mail[] = [];
  readonly #service: ConnectService;
  readonly #sockets: WebSocket[] = [];

  constructor(firstEmail: string, accountMegabits = 0) {
    this.#service = startConnectService(
      {
        host: "127.0.0.1",
        port: 0,
        address: undefined,
        dataDir: this.dataDir,
        firstEmail,
        smtp: {
          host: "mail.example.com",
          port: 587,
          security: "starttls",
          user: undefined,
          password: undefined,
          from: "octant@example.com",
        },
        provider: undefined,
        share: undefined,
        trustProxy: false,
        accountMegabits,
        maxSockets: 6_000,
        panel: undefined,
      },
      { sendMail: async (mail) => void this.mails.push(mail) },
    );
  }

  get address(): string {
    return this.#service.address;
  }
  get listening(): string {
    return this.#service.listening;
  }

  /** Its data stays until `remove`. */
  stop(): void {
    for (const socket of this.#sockets.splice(0)) socket.close();
    this.#service.stop();
  }
  remove(): void {
    this.stop();
    rmSync(this.dataDir, { recursive: true, force: true });
  }

  admin(...args: string[]) {
    const store = new ConnectStore(this.dataDir);
    try {
      return runAdmin(args, store);
    } finally {
      store.close();
    }
  }

  /** Signs a request as an app does, whose body may be bytes. */
  headersFor(method: string, path: string, key: TestKey, sent: Sent) {
    const claims = sent.claims ?? sent.body ?? "";
    const request = { method, path, body: claims as string };
    return {
      [CONNECT_PROOF_HEADER]: proofFor(key, request, { address: this.address, at: Date.now() }),
      ...(claims === "" ? {} : { [CONNECT_LIBRARY_BODY_HEADER]: bodyDigest(claims) }),
      ...sent.headers,
    };
  }

  ask(method: string, path: string, key: TestKey, sent: Sent = {}): Promise<Response> {
    return fetch(`${this.address}${path}`, {
      method,
      headers: this.headersFor(method, path, key, sent),
      ...(sent.body === undefined ? {} : { body: sent.body as string }),
    });
  }

  async askJson(method: string, path: string, key: TestKey, value?: unknown) {
    const sent = value === undefined ? {} : { body: JSON.stringify(value) };
    // Tests read whatever came back.
    return (await (await this.ask(method, path, key, sent)).json()) as any;
  }

  /** Signs in with a code from the server, which shows who the person is. */
  async signIn(email: string): Promise<TestKey> {
    const key = testKey();
    const asked = { registration: registration(key, "computer", "Studio", "macos"), email };
    const started = await fetch(`${this.address}/v1/sign-in/email`, {
      method: "POST",
      body: JSON.stringify(asked),
    });
    const { requestId } = (await started.json()) as { requestId: string };
    const code = this.admin("code", email).message.split("\n")[0] ?? "";
    const done = await this.askJson("POST", "/v1/sign-in/complete", key, { requestId, code });
    if (done.status !== "signed-in") throw new Error("Not signed in.");
    return key;
  }

  /** One computer that is in, on a list that it begins. */
  async computer(email: string): Promise<SignedInComputer> {
    hosts += 1;
    const hostId = `3f0e7a52-6e0f-4c57-9c3b-${String(hosts).padStart(12, "0")}`;
    const [key, identity] = [await this.signIn(email), testKey()];
    const claim = computerClaim(key, identity, hostId);
    const claimed = await this.askJson("PUT", "/v1/circle/computer", key, claim);
    const change = { kind: "start", member: computerMember(identity, hostId) } as const;
    const entries = signedList(identity, [change], Date.now());
    const write = { after: 0, entries, startOver: true };
    const written = await this.askJson("POST", "/v1/circle", key, write);
    if (claimed.status !== "ok" || written.status !== "ok") throw new Error("Not on a list.");
    const digests = entries.map((entry) => sha256Hex(connectCircleEntryText(entry)));
    const [entry = ""] = digests;
    return { key, identity, standing: { identity, list: entry, digests, entry } };
  }

  /** Keeps in touch as a computer does. Answers what it is told, by its kind. */
  async contact(key: TestKey, knows: Partial<ConnectReach>) {
    const body = JSON.stringify({ fingerprints: [], reachable: false, ...knows });
    const path = CONNECT_ROUTES.contact;
    const socket = new WebSocket(`${this.address.replace("http", "ws")}${path}`);
    this.#sockets.push(socket);
    const heard: string[] = [];
    let hears = () => {};
    socket.onmessage = ({ data }) => {
      heard.push((JSON.parse(String(data)) as { kind: string }).kind);
      hears();
    };
    await new Promise<void>((resolve, reject) => {
      socket.onerror = () => reject(new Error("Not let in."));
      socket.onopen = () => {
        const signed = { address: this.address, at: Date.now() };
        socket.send(
          JSON.stringify({ proof: proofFor(key, { method: "GET", path, body }, signed), body }),
        );
        resolve();
      };
    });
    /** Done once it was told something of that kind. */
    const isTold = (kind: string) =>
      new Promise<void>((resolve) => {
        hears = () => {
          if (heard.includes(kind)) resolve();
        };
        hears();
      });
    return { heard, isTold };
  }
}
