// Opens what this computer sealed with the code the phone runs: the Swift of
// the iPhone's notification service extension (on macOS) and the Kotlin of
// Android's messaging service (on a JVM). The published test vector for the
// suite pins both to the standard as well, so a mistake that the sealer and an
// opener happened to share would still show.

import { execFileSync } from "node:child_process";
import type { KeyObject } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { decodeStableHostId, type UtcTimestamp } from "@octant/contracts";
import { buildPushAlert } from "@octant/domain/push-notification-policy";
import { pushTextContent, sealPushText } from "./sealedPushText";
import { phoneTextKeys } from "./sealedPushText.test-support";

const pushModule = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../apps/mobile/modules/octant-push",
);
const scratch = mkdtempSync(join(tmpdir(), "octant-sealed-push-text-"));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function hasTool(name: string): boolean {
  try {
    execFileSync("which", [name], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const canRunSwift = process.platform === "darwin" && hasTool("swiftc");
const canRunKotlin = hasTool("kotlinc") && hasTool("java");
const requireKotlin = process.env.OCTANT_REQUIRE_KOTLINC === "1";
/** Both compilers start cold on a CI runner. */
const COMPILE_TIMEOUT_MS = 120_000;

const studio = "11111111-1111-4111-8111-111111111111";
const laptop = "22222222-2222-4222-8222-222222222222";
const deviceId = "33333333-3333-4333-8333-333333333333";
const threadId = "00000000-0000-4000-8000-000000000001";

const fromHex = (hex: string) => Buffer.from(hex, "hex").toString("base64url");
// CFRG test-vectors.json: mode 0, KEM 0x0020, KDF 0x0001, AEAD 0x0002, first encryption.
const vector = {
  privateKey: fromHex("497b4502664cfea5d5af0b39934dac72242a74f8480451e1aee7d6a53320333d"),
  encapsulatedKey: fromHex("6c93e09869df3402d7bf231bf540fadd35cd56be14f97178f0954db94b7fc256"),
  info: fromHex("4f6465206f6e2061204772656369616e2055726e"),
  associatedData: fromHex("436f756e742d30"),
  ciphertext: fromHex(
    "e5d84cd531cfb583096e7cfa9641bd3079cf3a91cda813c52deb5f512be9931980a41de125a925cdad859d5b7a",
  ),
};
const vectorPlaintext = fromHex("4265617574792069732074727574682c20747275746820626561757479");

const rawPrivate = (key: KeyObject) => String(key.export({ format: "jwk" }).d);
const studioKeys = phoneTextKeys();
const laptopKeys = phoneTextKeys();

interface HeldKey {
  readonly hostId: string;
  readonly deviceId: string;
  readonly privateKey: string;
}
const studioKey: HeldKey = {
  hostId: studio,
  deviceId,
  privateKey: rawPrivate(studioKeys.privateKey),
};
const laptopKey: HeldKey = {
  hostId: laptop,
  deviceId,
  privateKey: rawPrivate(laptopKeys.privateKey),
};

type Content = Readonly<Record<string, string | number>>;

function seal(content: Content, to: Partial<Parameters<typeof sealPushText>[0]> = {}) {
  const sealed = sealPushText({
    hostId: studio,
    deviceId,
    textKey: studioKeys.textKey,
    content,
    ...to,
  });
  if (sealed === undefined) throw new Error("expected a sealed text");
  return { key: sealed.encapsulatedKey, text: sealed.ciphertext };
}

const waiting: Content = {
  v: 2,
  kind: "waiting",
  hostId: studio,
  threadId,
  mode: "work",
  title: "Waiting for you: Ærlig “plan” 🌿",
  body: "Acme \\ web on Studio",
};
const waitingShown = {
  status: "parsed",
  hostId: studio,
  kind: "waiting",
  title: waiting.title,
  body: waiting.body,
  deepLink: `octant://hosts/${studio}/threads/work/${threadId}`,
};
const { threadId: _thread, mode: _mode, ...withoutThread } = waiting;
const placeholder = { status: "placeholder" };

/** A real alert, through the same shaping the computer seals. */
function builtAlert(): Content {
  const built = buildPushAlert({
    source: "thread",
    kind: "approval-needed",
    hostId: decodeStableHostId(studio),
    threadId,
    mode: "code",
    computerLabel: "Studio",
    threadTitle: "Fix the login",
    threadTitles: true,
    collapseId: "q2HnS1wZcV0k3fA8uYt7Rg",
    sequence: 1,
    occurredAt: "2026-12-27T12:00:00.000Z" as UtcTimestamp,
    heldSecrets: { status: "ready", values: [] },
  });
  if (built.type !== "alert") throw new Error("expected an alert");
  return pushTextContent(built.alert);
}
const built = builtAlert();

/** The sealed text with one byte changed. */
function tampered(sealed: { readonly key: string; readonly text: string }) {
  const bytes = Buffer.from(sealed.text, "base64url");
  bytes[100] = (bytes[100] ?? 0) ^ 1;
  return { ...sealed, text: bytes.toString("base64url") };
}

interface Case {
  readonly name: string;
  /** The fields beside the version, or a direct alert's own. */
  readonly alert: Content | Record<string, string>;
  readonly version?: 2 | 3;
  readonly keys?: ReadonlyArray<HeldKey>;
  readonly forgottenHosts?: ReadonlyArray<string>;
  readonly shown: Readonly<Record<string, unknown>>;
  /** What Android does instead: it decides whether to show an alert at all, which an iPhone cannot. */
  readonly onAndroid?: Readonly<Record<string, unknown>>;
}

const sealedWaiting = seal(waiting);
const cases: ReadonlyArray<Case> = [
  { name: "opens a thread's alert", alert: sealedWaiting, shown: waitingShown },
  {
    name: "opens an alert as the computer builds it",
    alert: seal(built),
    shown: {
      status: "parsed",
      hostId: studio,
      kind: "approval-needed",
      title: built.title,
      body: built.body,
      deepLink: `octant://hosts/${studio}/threads/code/${threadId}`,
    },
  },
  {
    name: "tries every key it holds",
    alert: sealedWaiting,
    keys: [laptopKey, { ...studioKey, privateKey: laptopKey.privateKey }, studioKey],
    shown: waitingShown,
  },
  ...(
    [
      ["held-summary", "octant://inbox"],
      ["move-waiting", `octant://hosts/${studio}/moves`],
      ["device-joined", `octant://hosts/${studio}/new-devices`],
      ["test", `octant://hosts/${studio}`],
    ] as const
  ).map(([kind, deepLink]) => ({
    name: `opens a ${kind} alert, which names no thread`,
    alert: seal({ ...withoutThread, kind }),
    shown: { ...waitingShown, kind, deepLink },
  })),
  { name: "holds no key", alert: sealedWaiting, keys: [], shown: placeholder },
  {
    name: "holds only another computer's key",
    alert: sealedWaiting,
    keys: [laptopKey],
    shown: placeholder,
  },
  {
    name: "refuses a text sealed for another device id",
    alert: seal(waiting, { deviceId: laptop }),
    shown: placeholder,
  },
  {
    name: "refuses a text sealed as another computer",
    alert: seal(waiting, { hostId: laptop }),
    shown: placeholder,
  },
  {
    name: "refuses a computer that speaks for another",
    alert: seal({ ...waiting, hostId: laptop }),
    keys: [studioKey, laptopKey],
    shown: placeholder,
  },
  { name: "refuses a changed text", alert: tampered(sealedWaiting), shown: placeholder },
  {
    name: "refuses another length",
    alert: { ...sealedWaiting, text: sealedWaiting.text.slice(0, 400) },
    shown: placeholder,
  },
  {
    name: "refuses the encapsulated key that makes the same secret for everybody",
    alert: { ...sealedWaiting, key: Buffer.alloc(32).toString("base64url") },
    shown: placeholder,
  },
  {
    name: "refuses characters outside base64url",
    alert: { ...sealedWaiting, key: `${sealedWaiting.key.slice(0, 42)}+` },
    shown: placeholder,
  },
  {
    name: "keeps the placeholder when the computer had no key for this phone",
    alert: {},
    shown: placeholder,
  },
  {
    name: "keeps the placeholder with only half of a sealed text",
    alert: { key: sealedWaiting.key },
    shown: placeholder,
  },
  {
    name: "hides a computer the person removed",
    alert: sealedWaiting,
    forgottenHosts: [studio],
    shown: placeholder,
    onAndroid: { status: "dropped" },
  },
  ...(
    [
      ["another version inside", { ...waiting, v: 3 }],
      ["a version that is text", { ...waiting, v: "2" }],
      ["a kind it does not know", { ...waiting, kind: "other" }],
      ["a thread id that could leave the link", { ...waiting, threadId: "../settings" }],
      ["a thread that is no text", { ...waiting, threadId: 1 }],
      ["a thread on an alert that has none", { ...waiting, kind: "test" }],
      ["a title over the bound", { ...waiting, title: "x".repeat(81) }],
      ["no title", { v: 2, kind: "test", hostId: studio, body: "Hi" }],
      ["no body", { v: 2, kind: "test", hostId: studio, title: "Hi" }],
    ] as ReadonlyArray<readonly [string, Content]>
  ).map(([what, content]) => ({
    name: `holds an opened text to the rules of a direct alert: ${what}`,
    alert: seal(content),
    shown: placeholder,
  })),
  {
    name: "strips what could reorder an opened text",
    alert: seal({ ...waiting, title: "Wait\u202Eing\u0007" }),
    shown: { ...waitingShown, title: "Waiting" },
  },
  {
    name: "shows a direct alert as before, and reads no key for it",
    alert: waiting,
    version: 2,
    shown: { ...waitingShown, keysRead: false },
  },
];

interface PhoneAnswer {
  readonly vector: string;
  readonly publicKeys: ReadonlyArray<string>;
  readonly results: ReadonlyArray<unknown>;
}

function expectPhoneOpens(
  command: string,
  args: ReadonlyArray<string>,
  payloads: ReadonlyArray<object>,
  shownFor: (entry: Case) => Readonly<Record<string, unknown>> = ({ shown }) => shown,
) {
  const answer = JSON.parse(
    execFileSync(command, [...args], {
      input: JSON.stringify({
        vector,
        privateKeys: [studioKey.privateKey, laptopKey.privateKey],
        cases: payloads,
      }),
      encoding: "utf8",
    }),
  ) as PhoneAnswer;
  expect(answer.vector).toBe(vectorPlaintext);
  // The key the phone registers is the public half of the one it keeps.
  expect(answer.publicKeys).toEqual([studioKeys.textKey, laptopKeys.textKey]);
  expect(cases.map(({ name }, index) => ({ name, shown: answer.results[index] }))).toMatchObject(
    cases.map((entry) => ({ name: entry.name, shown: shownFor(entry) })),
  );
}

const held = ({ keys = [studioKey], forgottenHosts = [] }: Case) => ({ keys, forgottenHosts });

describe("an alert this computer sealed, on the phone", () => {
  it.skipIf(!canRunSwift)(
    "opens in the iPhone's extension with the right key alone, and otherwise leaves the placeholder",
    () => {
      const binary = join(scratch, "sealed-text-swift");
      execFileSync(
        "swiftc",
        [
          ...[
            "ios/DirectNotification.swift",
            "ios/SealedPushText.swift",
            "ios/WidgetSnapshot.swift",
            "ios/ComputerNames.swift",
            "ios/OutsideWords.swift",
            "test/ios/sealed_text_main.swift",
          ].map((file) => join(pushModule, file)),
          "-o",
          binary,
        ],
        { stdio: "pipe" },
      );
      expectPhoneOpens(
        binary,
        [],
        cases.map((entry) => {
          const direct = entry.version === 2;
          const { title, body, ...metadata } = entry.alert as Content;
          return {
            octant: direct ? metadata : { v: 3, ...entry.alert },
            title: direct ? title : "Octant",
            body: direct ? body : "A paired computer has an update",
            ...held(entry),
          };
        }),
      );
    },
    COMPILE_TIMEOUT_MS,
  );

  it.skipIf(!canRunKotlin && !requireKotlin)(
    "opens in Android's messaging service with the right key alone, and otherwise leaves the placeholder",
    () => {
      const jar = join(scratch, "sealed-text-kotlin.jar");
      const main = join(pushModule, "android/src/main/java/sh/octant/push");
      execFileSync(
        "kotlinc",
        [
          ...[
            "DirectNotification.kt",
            "LiveStatusNotification.kt",
            "Hpke.kt",
            "X25519.kt",
            "SealedPushText.kt",
            "OutsideWords.kt",
          ].map((file) => join(main, file)),
          join(pushModule, "test/android/SealedTextMain.kt"),
          "-include-runtime",
          "-d",
          jar,
        ],
        { stdio: "pipe" },
      );
      expectPhoneOpens(
        "java",
        ["-jar", jar],
        cases.map((entry) => ({
          // A data message carries text only.
          data: Object.fromEntries(
            Object.entries(entry.version === 2 ? entry.alert : { v: 3, ...entry.alert }).map(
              ([name, value]) => [name, String(value)],
            ),
          ),
          ...held(entry),
        })),
        ({ onAndroid, shown }) => onAndroid ?? shown,
      );
    },
    COMPILE_TIMEOUT_MS,
  );
});
