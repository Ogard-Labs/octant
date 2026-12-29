import { connect as connectTcp, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";
import type { ConnectTerms } from "@octant/contracts/octant-connect";
import type { SmtpConfig } from "./config.ts";

const TIMEOUT_MS = 20_000;
const MAX_REPLY_BYTES = 64 * 1024;

export interface Mail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export type SendMail = (mail: Mail) => Promise<void>;

interface Reply {
  readonly code: number;
  readonly lines: ReadonlyArray<string>;
}

/** Reads SMTP replies off a socket, one whole reply at a time. */
class Replies {
  readonly #waiting: Array<{ resolve: (reply: Reply) => void; reject: (error: Error) => void }> =
    [];
  readonly #ready: Array<Reply> = [];
  #text = "";
  #lines: string[] = [];
  #failed: Error | undefined;
  readonly #socket: Socket;
  readonly #onData = (chunk: Buffer) => this.#read(chunk.toString("utf8"));
  readonly #onEnd = () => this.#fail(new Error("The mail server closed the connection."));
  readonly #onError = () => this.#fail(new Error("The mail server cannot be reached."));

  constructor(socket: Socket) {
    this.#socket = socket;
    socket.on("data", this.#onData);
    socket.on("close", this.#onEnd);
    socket.on("error", this.#onError);
  }

  /** Lets go of the socket before TLS takes it. Bytes already waiting mean someone spoke too early. */
  detach(): boolean {
    this.#socket.off("data", this.#onData);
    this.#socket.off("close", this.#onEnd);
    return this.#text === "" && this.#lines.length === 0 && this.#ready.length === 0;
  }

  next(): Promise<Reply> {
    const ready = this.#ready.shift();
    if (ready !== undefined) return Promise.resolve(ready);
    if (this.#failed !== undefined) return Promise.reject(this.#failed);
    return new Promise((resolve, reject) => this.#waiting.push({ resolve, reject }));
  }

  #fail(error: Error): void {
    this.#failed ??= error;
    for (const waiting of this.#waiting.splice(0)) waiting.reject(this.#failed);
  }

  #read(chunk: string): void {
    this.#text += chunk;
    if (this.#text.length > MAX_REPLY_BYTES) return this.#fail(new Error("Too long a reply."));
    for (;;) {
      const end = this.#text.indexOf("\r\n");
      if (end < 0) return;
      const line = this.#text.slice(0, end);
      this.#text = this.#text.slice(end + 2);
      const parts = /^(\d{3})([ -])(.*)$/.exec(line);
      if (parts === null) return this.#fail(new Error("The mail server did not answer in SMTP."));
      this.#lines.push(parts[3] ?? "");
      if (parts[2] === "-") continue;
      const reply = { code: Number(parts[1]), lines: this.#lines };
      this.#lines = [];
      const waiting = this.#waiting.shift();
      if (waiting === undefined) this.#ready.push(reply);
      else waiting.resolve(reply);
    }
  }
}

function opened(socket: Socket, event: "connect" | "secureConnect"): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once(event, () => resolve());
    socket.once("error", () => reject(new Error("The mail server cannot be reached.")));
  });
}

/**
 * Sends one plain-text mail over SMTP. TLS is checked against the server's
 * name, and with `starttls` a server that does not offer it is an error, never
 * a reason to send in the clear.
 */
export async function sendSmtpMail(
  config: SmtpConfig,
  mail: Mail,
  options: { readonly now?: Date; readonly ca?: string } = {},
): Promise<void> {
  if (/[\r\n<>\s]/.test(mail.to) || /[\r\n]/.test(mail.subject)) {
    throw new Error("The mail cannot be addressed.");
  }
  const trust = options.ca === undefined ? {} : { ca: options.ca };
  let socket: Socket =
    config.security === "tls"
      ? connectTls({ host: config.host, port: config.port, servername: config.host, ...trust })
      : connectTcp({ host: config.host, port: config.port });
  const timer = setTimeout(() => socket.destroy(), TIMEOUT_MS);
  try {
    let replies = new Replies(socket);
    await opened(socket, config.security === "tls" ? "secureConnect" : "connect");
    const expect = async (...codes: ReadonlyArray<number>): Promise<Reply> => {
      const reply = await replies.next();
      // The reply's own words may quote the address or the command, so they go nowhere.
      if (!codes.includes(reply.code)) {
        throw new Error(`The mail server answered ${String(reply.code)}.`);
      }
      return reply;
    };
    const say = async (command: string, ...codes: ReadonlyArray<number>): Promise<Reply> => {
      socket.write(`${command}\r\n`);
      return await expect(...codes);
    };
    await expect(220);
    let hello = await say("EHLO octant-connect", 250);
    if (config.security === "starttls") {
      if (!hello.lines.some((line) => line.toUpperCase() === "STARTTLS")) {
        throw new Error("The mail server does not offer STARTTLS.");
      }
      await say("STARTTLS", 220);
      if (!replies.detach()) throw new Error("The mail server spoke before TLS.");
      socket = connectTls({ socket, servername: config.host, ...trust });
      replies = new Replies(socket);
      await opened(socket, "secureConnect");
      hello = await say("EHLO octant-connect", 250);
    }
    if (config.user !== undefined && config.password !== undefined) {
      const methods = hello.lines
        .find((line) => line.toUpperCase().startsWith("AUTH "))
        ?.toUpperCase()
        .split(" ");
      if (methods?.includes("PLAIN") === true) {
        const word = Buffer.from(`\0${config.user}\0${config.password}`).toString("base64");
        await say(`AUTH PLAIN ${word}`, 235);
      } else if (methods?.includes("LOGIN") === true) {
        await say("AUTH LOGIN", 334);
        await say(Buffer.from(config.user).toString("base64"), 334);
        await say(Buffer.from(config.password).toString("base64"), 235);
      } else {
        throw new Error("The mail server offers no sign-in this service knows.");
      }
    }
    await say(`MAIL FROM:<${config.from}>`, 250);
    await say(`RCPT TO:<${mail.to}>`, 250, 251);
    await say("DATA", 354);
    const now = options.now ?? new Date();
    const domain = config.from.split("@")[1] ?? "localhost";
    const message = [
      `From: Octant Connect <${config.from}>`,
      `To: <${mail.to}>`,
      `Subject: ${mail.subject}`,
      `Date: ${now.toUTCString().replace("GMT", "+0000")}`,
      `Message-ID: <${crypto.randomUUID()}@${domain}>`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: base64",
      "Auto-Submitted: auto-generated",
      "",
      ...(Buffer.from(mail.text, "utf8")
        .toString("base64")
        .match(/.{1,76}/g) ?? []),
      ".",
    ].join("\r\n");
    await say(message, 250);
    socket.write("QUIT\r\n");
  } finally {
    clearTimeout(timer);
    socket.end();
  }
}

export const time = (at: number) =>
  `${new Date(at).toISOString().replace("T", " ").slice(0, 16)} UTC`;

const day = (at: number) => new Date(at).toISOString().slice(0, 10);

/** What signing in accepts, for a mail and for a command that prints a code. */
export const termsSentences = (
  { privacy, terms }: ConnectTerms,
  whose: string,
): ReadonlyArray<string> => [
  `By signing in you accept the terms of ${whose}: ${terms}`,
  `Its privacy notice says what it keeps about you: ${privacy}`,
];

/**
 * The code mail. It has nothing the asker wrote, so it cannot be made to say
 * anything else. Its only links are the two pages that whoever runs this set.
 */
export function codeMail(input: {
  readonly to: string;
  readonly code: string;
  readonly address: string;
  readonly at: number;
  readonly terms?: ConnectTerms | undefined;
}): Mail {
  return {
    to: input.to,
    subject: "Your Octant Connect code",
    text: [
      `Your code is ${input.code.slice(0, 4)} ${input.code.slice(4)}`,
      "",
      "Type it in the Octant app that asked for it. It works once, for ten minutes. If a computer asks for the code on a new device's screen, it is not this one.",
      "",
      ...(input.terms === undefined
        ? []
        : [...termsSentences(input.terms, new URL(input.address).host), ""]),
      `Asked for at ${time(input.at)}, for the Octant Connect at ${new URL(input.address).host}.`,
      "Give it to nobody. If you did not ask for it, someone else typed your address, and you can ignore this mail.",
      "",
    ].join("\r\n"),
  };
}

/** The same for an address that is not listed yet, whose code makes it an account. */
export function signUpMail(input: Parameters<typeof codeMail>[0]): Mail {
  const mail = codeMail(input);
  const [code = "", empty = "", ...rest] = mail.text.split("\r\n");
  const makes = "Typing it makes an account for this address there.";
  return { ...mail, text: [code, empty, makes, ...rest].join("\r\n") };
}

/** Sent once to an address that has to wait until whoever runs this lets it in. It accepted nothing. */
export function waitingMail(input: Omit<Parameters<typeof codeMail>[0], "code">): Mail {
  const host = new URL(input.address).host;
  return {
    to: input.to,
    subject: "You are on the waiting list for Octant Connect",
    text: [
      `Someone asked at ${time(input.at)} to sign in with this address to the Octant Connect at ${host}.`,
      "",
      "It is on the waiting list now. You get one more mail if whoever runs it lets you in, and nothing before that. After 90 days without an answer the address is forgotten.",
      "",
      ...(input.terms === undefined
        ? []
        : [`What it keeps about you is in its privacy notice: ${input.terms.privacy}`, ""]),
      "If it was not you, someone else typed your address, and you can ignore this mail.",
      "",
    ].join("\r\n"),
  };
}

/** Sent when whoever runs the service lets an address in from the waiting list. */
export function letInMail(input: Omit<Parameters<typeof codeMail>[0], "code">): Mail {
  const host = new URL(input.address).host;
  return {
    to: input.to,
    subject: "You can sign in to Octant Connect",
    text: [
      `This address may sign in to the Octant Connect at ${host} from now on.`,
      "",
      `In Octant, open Settings › Computers & devices, enter ${host} and sign in with this address.`,
      "",
      "If you never asked for this, you can ignore this mail. Nothing is made before you sign in.",
      "",
    ].join("\r\n"),
  };
}

/** Sent after a sign-in. The new app's own name is left out, since whoever signed in chose it. */
export function signedInMail(input: {
  readonly to: string;
  readonly platform: string;
  readonly address: string;
  readonly at: number;
}): Mail {
  return {
    to: input.to,
    subject: "New sign-in to your Octant Connect",
    text: [
      `An app on ${input.platform} signed in at ${time(input.at)}, on the Octant Connect at ${new URL(input.address).host}.`,
      "",
      "It opens none of your computers until you accept it on one of them. If this was not you, choose Not mine if a computer asks, or sign it out in Octant under Settings › Computers & devices. Then check who can read this mailbox.",
      "",
    ].join("\r\n"),
  };
}

/** What was added stays until it is removed itself, so signing a computer out is not enough. */
const AFTER_ADDING =
  "open Settings › Computers & devices in Octant on a computer you trust. Remove it there, and sign out any computer you do not know.";
const AFTER_REMOVING =
  "look under Settings › Computers & devices on a computer you trust, and sign out any you do not know.";
const WAYS_IN = {
  "passkey-added": ["A passkey was added to your account", AFTER_ADDING],
  "passkey-removed": ["A passkey was removed from your account", AFTER_REMOVING],
  "provider-linked": ["A sign-in provider was linked to your account", AFTER_ADDING],
  "provider-unlinked": ["A sign-in provider was unlinked from your account", AFTER_REMOVING],
} as const;
export type WayInChange = keyof typeof WAYS_IN;

/** Sent when a way to sign in changes. It names no computer, since somebody chose that name. */
export function waysInMail(input: {
  readonly to: string;
  readonly what: WayInChange;
  readonly address: string;
  readonly at: number;
}): Mail {
  const [happened, advice] = WAYS_IN[input.what];
  return {
    to: input.to,
    subject: "A way to sign in to your Octant Connect changed",
    text: [
      `${happened} at ${time(input.at)}, on the Octant Connect at ${new URL(input.address).host}.`,
      "",
      `It was done on one of the computers you have accepted. If it was not you, ${advice}`,
      "",
    ].join("\r\n"),
  };
}

/** That somebody without a computer that may do it at once ordered the whole artifact library to go. */
export function libraryGoesMail(input: {
  readonly to: string;
  readonly address: string;
  readonly at: number;
  readonly goesAt: number;
}): Mail {
  return {
    to: input.to,
    subject: "Your artifacts on Octant Connect will be deleted",
    text: [
      `At ${time(input.at)}, somebody signed in to your Octant Connect at ${new URL(input.address).host} and asked for every artifact it keeps for you to be deleted. It happens at ${time(input.goesAt)}. What is on your computers stays there.`,
      "",
      "If it was not you, open Octant on one of your computers, go to Settings › Computers & devices › Sync, and stop it. Then remove the passkeys you do not know.",
      "",
    ].join("\r\n"),
  };
}

const WHERE = "Settings › Computers & devices";
const GOES = "with all that it keeps for you there. What is on your computers stays there.";

/** That there are terms, or new ones, to somebody who has not accepted them yet. */
export function termsMail(input: {
  readonly to: string;
  readonly address: string;
  readonly terms: ConnectTerms;
  /** It accepted earlier ones. */
  readonly areNew: boolean;
}): Mail {
  const { from, privacy, terms } = input.terms;
  const { host } = new URL(input.address);
  return {
    to: input.to,
    subject: input.areNew ? "New terms for Octant Connect" : "Terms for Octant Connect",
    text: [
      `You have an account on the Octant Connect at ${host}, which has ${input.areNew ? "new terms" : "terms now"}. They hold from ${from}.`,
      "",
      `Terms: ${terms}`,
      `Privacy notice: ${privacy}`,
      "",
      `You can accept them in Octant now, in ${WHERE}. Using the service after that day means that you accept them.`,
      "",
      `If you do not want to, choose Delete my account… there. It deletes the account ${GOES}`,
      "",
    ].join("\r\n"),
  };
}

/** That somebody who may not delete the account at once ordered it to go. */
export function accountGoesMail(input: {
  readonly to: string;
  readonly address: string;
  readonly at: number;
  readonly goesAt: number;
}): Mail {
  return {
    to: input.to,
    subject: "Your Octant Connect account will be deleted",
    text: [
      `At ${time(input.at)}, somebody signed in to your account on the Octant Connect at ${new URL(input.address).host} and asked for it to be deleted, ${GOES} It happens at ${time(input.goesAt)}.`,
      "",
      `If it was you, there is nothing more to do. If it was not, open Octant on one of your computers, go to ${WHERE}, and choose Keep my account. Then sign out what you do not know there, and check who can read this mailbox.`,
      "",
    ].join("\r\n"),
  };
}

/** That it stays after all, since another one took off what had ordered that. */
export function accountStaysMail(input: {
  readonly to: string;
  readonly address: string;
  readonly at: number;
}): Mail {
  return {
    to: input.to,
    subject: "Your Octant Connect account is not deleted",
    text: [
      `At ${time(input.at)}, one of your computers signed out the phone or computer that had asked for your account on the Octant Connect at ${new URL(input.address).host} to be deleted. So the account stays, with all that is kept for you there.`,
      "",
      `If you want it deleted all the same, open Octant on one of your computers, go to ${WHERE}, and choose Delete my account.`,
      "",
    ].join("\r\n"),
  };
}

const GONE = {
  asked: "was deleted, as it was asked for",
  unused: "was deleted, since nobody had used it for long",
} as const;

/** The last thing that an address hears, once nothing is kept for it. */
export function accountGoneMail(input: {
  readonly to: string;
  readonly address: string;
  readonly at: number;
  readonly why: keyof typeof GONE;
}): Mail {
  return {
    to: input.to,
    subject: "Your Octant Connect account is deleted",
    text: [
      `Your account on the Octant Connect at ${new URL(input.address).host} ${GONE[input.why]}. It went at ${time(input.at)}, with every sign-in, the profile, the artifacts and all else that was kept for you there. Links that you published through it end too.`,
      "",
      "What is on your computers stays there. This is the last mail you get about that account.",
      "",
    ].join("\r\n"),
  };
}

/** That an account goes soon which nobody has used for as long as whoever runs this allows. */
export function accountUnusedMail(input: {
  readonly to: string;
  readonly address: string;
  readonly usedAt: number;
  readonly goesAt: number;
}): Mail {
  const { host } = new URL(input.address);
  return {
    to: input.to,
    subject: "Your unused Octant Connect account will be deleted",
    text: [
      `Nobody has used your account on the Octant Connect at ${host} since ${day(input.usedAt)}. It will be deleted after ${day(input.goesAt)}, ${GOES}`,
      "",
      `To keep it, sign in once before then: in Octant, open ${WHERE}, enter ${host} and use this address. If you do not need it any more, there is nothing to do.`,
      "",
    ].join("\r\n"),
  };
}

/** The code that opens the panel, for the one address it is sent to. */
export function panelCodeMail(input: Parameters<typeof codeMail>[0]): Mail {
  const { host } = new URL(input.address);
  return {
    to: input.to,
    subject: "Your code for the Octant Connect panel",
    text: [
      `Your code is ${input.code.slice(0, 4)} ${input.code.slice(4)}`,
      "",
      `Type it on the page that asked for it, at ${host}. It works once, for ten minutes. Whoever has it can run your service, so give it to nobody.`,
      "",
      `Asked for at ${time(input.at)}. If you did not ask for it, somebody else has your panel's page open. It opens nothing without this code.`,
      "",
    ].join("\r\n"),
  };
}

const PANEL_WAYS = {
  "add-passkey": "A passkey was added to",
  "remove-passkey": "A passkey was taken off",
  "add-authenticator": "An authenticator app was added to",
  "remove-authenticator": "The authenticator app was taken off",
} as const;
export type PanelWayChange = keyof typeof PANEL_WAYS;

/** Sent when what opens the panel changes there. It leaves out the name somebody gave a passkey. */
export function panelWaysMail(input: {
  readonly to: string;
  readonly what: PanelWayChange;
  readonly address: string;
  readonly at: number;
}): Mail {
  return {
    to: input.to,
    subject: "What opens your Octant Connect panel changed",
    text: [
      `${PANEL_WAYS[input.what]} the panel at ${new URL(input.address).host}, at ${time(input.at)}.`,
      "",
      "If it was not you, somebody else reads this mailbox or has your panel open. Make sure first that only you can read it, or set another address for the panel. Then run octant-connect panel-reset on the server. It signs everyone out of the panel and takes every passkey and the authenticator app off, so that a code to this address opens it again.",
      "",
    ].join("\r\n"),
  };
}
