import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecureContext, TLSSocket } from "node:tls";
import type { SmtpConfig } from "./config.ts";
import { codeMail, sendSmtpMail, signedInMail, waysInMail } from "./mail.ts";

const folder = mkdtempSync(join(tmpdir(), "octant-connect-mail-"));
const made = Bun.spawnSync([
  "openssl",
  "req",
  "-x509",
  "-newkey",
  "rsa:2048",
  "-nodes",
  "-days",
  "2",
  "-subj",
  "/CN=localhost",
  "-addext",
  "subjectAltName=DNS:localhost",
  "-keyout",
  join(folder, "key.pem"),
  "-out",
  join(folder, "cert.pem"),
]);
if (made.exitCode !== 0) throw new Error("openssl could not make a test certificate.");
const cert = readFileSync(join(folder, "cert.pem"), "utf8");
const key = readFileSync(join(folder, "key.pem"), "utf8");
rmSync(folder, { recursive: true, force: true });

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

/** A mail server that speaks just enough SMTP, and keeps what each side of TLS heard. */
async function mailServer(options: { readonly offersTls: boolean; readonly refuses?: string }) {
  const clear: string[] = [];
  const secure: string[] = [];
  const serve = (socket: Socket, heard: string[], inTls: boolean): void => {
    let body = false;
    let held = "";
    socket.on("error", () => undefined);
    socket.on("data", (chunk: Buffer) => {
      held += chunk.toString("utf8");
      for (let end = held.indexOf("\r\n"); end >= 0; end = held.indexOf("\r\n")) {
        const line = held.slice(0, end);
        held = held.slice(end + 2);
        heard.push(line);
        if (body) {
          if (line === ".") {
            body = false;
            socket.write("250 kept\r\n");
          }
          continue;
        }
        const word = line.split(" ")[0]?.toUpperCase() ?? "";
        if (options.refuses === word) socket.write("550 no such person me@example.com\r\n");
        else if (word === "EHLO") {
          const offers = inTls ? "250 AUTH PLAIN" : options.offersTls ? "250 STARTTLS" : "250 SIZE";
          socket.write(`250-mail\r\n${offers}\r\n`);
        } else if (word === "STARTTLS") {
          socket.removeAllListeners("data");
          socket.write("220 go on\r\n");
          const tls = new TLSSocket(socket, {
            isServer: true,
            secureContext: createSecureContext({ cert, key }),
          });
          serve(tls, secure, true);
          return;
        } else if (word === "AUTH") socket.write("235 welcome\r\n");
        else if (word === "DATA") {
          body = true;
          socket.write("354 go on\r\n");
        } else if (word === "QUIT") socket.end("221 bye\r\n");
        else socket.write("250 fine\r\n");
      }
    });
  };
  const listening = createServer((socket) => {
    socket.write("220 mail\r\n");
    serve(socket, clear, false);
  });
  server = listening;
  await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", resolve));
  const address = listening.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return { clear, secure, port };
}

const config = (port: number, overrides: Partial<SmtpConfig> = {}): SmtpConfig => ({
  host: "localhost",
  port,
  security: "starttls",
  user: "octant",
  password: "hush",
  from: "octant@example.com",
  ...overrides,
});
const mail = codeMail({
  to: "me@example.com",
  code: "12345678",
  address: "https://octant.example.com",
  at: Date.parse("2026-12-22T08:00:00.000Z"),
});

describe("sending mail", () => {
  test("says nothing worth reading before TLS", async () => {
    const { clear, secure, port } = await mailServer({ offersTls: true });
    await sendSmtpMail(config(port), mail, { ca: cert });
    expect(clear).toEqual(["EHLO octant-connect", "STARTTLS"]);
    expect(secure).toContain("MAIL FROM:<octant@example.com>");
    expect(secure).toContain("RCPT TO:<me@example.com>");
    const blank = secure.indexOf("");
    const text = Buffer.from(
      secure.slice(blank + 1, secure.indexOf(".")).join(""),
      "base64",
    ).toString("utf8");
    expect(text).toContain("Your code is 1234 5678");
    expect(text).toContain("octant.example.com");
  });

  test("stops rather than send in the clear or to a server it cannot name", async () => {
    const plain = await mailServer({ offersTls: false });
    await expect(sendSmtpMail(config(plain.port), mail, { ca: cert })).rejects.toThrow("STARTTLS");
    expect(plain.clear).toEqual(["EHLO octant-connect"]);
    server?.close();
    const untrusted = await mailServer({ offersTls: true });
    await expect(sendSmtpMail(config(untrusted.port), mail)).rejects.toThrow();
    expect(untrusted.secure).toEqual([]);
  });

  test("keeps the server's own words out of its error, and refuses a crafted address", async () => {
    const { port } = await mailServer({ offersTls: true, refuses: "RCPT" });
    const failure = await sendSmtpMail(config(port), mail, { ca: cert }).then(
      () => "",
      (error: Error) => error.message,
    );
    expect(failure).toBe("The mail server answered 550.");
    await expect(
      sendSmtpMail(config(port), { ...mail, to: "a@example.com>\r\nRCPT TO:<b@example.com" }),
    ).rejects.toThrow("cannot be addressed");
  });
});

describe("what a mail says", () => {
  const about = {
    to: "me@example.com",
    address: "https://octant.example.com",
    at: Date.parse("2026-12-22T08:00:00.000Z"),
  };

  test("tells its own code from the one a computer asks for", () => {
    expect(mail.text).toContain(
      "If a computer asks for the code on a new device's screen, it is not this one.",
    );
  });

  test("tells whoever did not sign in how to end it, also when no computer asks", () => {
    const { text } = signedInMail({ ...about, platform: "macOS" });
    expect(text).toContain("It opens none of your computers until you accept it on one of them.");
    expect(text).toContain(
      "choose Not mine if a computer asks, or sign it out in Octant under Settings › Computers & devices.",
    );
  });

  test("says to remove a way in that was added, and only then", () => {
    const says = (what: Parameters<typeof waysInMail>[0]["what"]) =>
      waysInMail({ ...about, what }).text.includes("Remove it there, and sign out any computer");
    expect([says("passkey-added"), says("provider-linked")]).toEqual([true, true]);
    expect([says("passkey-removed"), says("provider-unlinked")]).toEqual([false, false]);
  });

  test("names the way in that changed and when, with no link to follow", () => {
    const first = (what: Parameters<typeof waysInMail>[0]["what"]) =>
      waysInMail({ ...about, what }).text.split("\r\n")[0];
    const where = "at 2026-12-22 08:00 UTC, on the Octant Connect at octant.example.com.";
    expect(first("passkey-added")).toBe(`A passkey was added to your account ${where}`);
    expect(first("passkey-removed")).toBe(`A passkey was removed from your account ${where}`);
    expect(first("provider-linked")).toBe(`A sign-in provider was linked to your account ${where}`);
    expect(first("provider-unlinked")).toBe(
      `A sign-in provider was unlinked from your account ${where}`,
    );
    for (const { text } of [
      mail,
      signedInMail({ ...about, platform: "macOS" }),
      waysInMail({ ...about, what: "passkey-added" }),
    ]) {
      expect(text).not.toContain("://");
    }
  });
});
