import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildDeviceHelper,
  DEVICE_HELPER_SOURCES,
  deviceHelperBuildArgs,
  shouldBuildDeviceHelper,
} from "./build-device-helper";

const repositoryRoot = resolve(import.meta.dirname, "..");
const sourceDirectory = resolve(repositoryRoot, "apps/desktop/native/device-helper");
// A well-formed identifier no Simulator on any host carries.
const absentSimulator = "00000000-0000-4000-8000-0000000000FF";
let fixtureRoot = "";
let helperPath = "";

type JsonObject = Record<string, unknown>;

function frame(value: JsonObject): Buffer {
  const payload = Buffer.from(JSON.stringify(value));
  const header = Buffer.alloc(4);
  header.writeUInt32BE(payload.length);
  return Buffer.concat([header, payload]);
}

function responseReader(child: ChildProcessWithoutNullStreams) {
  let buffered = Buffer.alloc(0);
  const ready: JsonObject[] = [];
  const waiting: Array<(value: JsonObject) => void> = [];
  child.stdout.on("data", (chunk: Buffer) => {
    buffered = Buffer.concat([buffered, chunk]);
    while (buffered.length >= 4) {
      const length = buffered.readUInt32BE(0);
      if (buffered.length < length + 4) return;
      const value = JSON.parse(buffered.subarray(4, length + 4).toString("utf8")) as JsonObject;
      buffered = buffered.subarray(length + 4);
      const next = waiting.shift();
      if (next === undefined) ready.push(value);
      else next(value);
    }
  });
  return () =>
    new Promise<JsonObject>((resolveResponse) => {
      const value = ready.shift();
      if (value === undefined) waiting.push(resolveResponse);
      else resolveResponse(value);
    });
}

beforeAll(async () => {
  if (!shouldBuildDeviceHelper()) return;
  fixtureRoot = await mkdtemp(join(tmpdir(), "octant-device-helper-test-"));
  helperPath = join(fixtureRoot, "octant-device-helper");
  await buildDeviceHelper(undefined, helperPath);
}, 120_000);

afterAll(async () => {
  if (fixtureRoot === "") return;
  await rm(fixtureRoot, { recursive: true, force: true });
});

describe("device helper build", () => {
  it("skips the Swift device helper off macOS so Linux builds do not require swiftc", () => {
    expect(shouldBuildDeviceHelper("darwin")).toBe(true);
    expect(shouldBuildDeviceHelper("linux")).toBe(false);
    expect(shouldBuildDeviceHelper("win32")).toBe(false);
  });

  it("pins an optimized Apple Silicon macOS 14 executable built from the listed sources only", async () => {
    expect(deviceHelperBuildArgs("/repo/helper", "/repo/dist/helper")).toEqual([
      "swiftc",
      "-O",
      "-target",
      "arm64-apple-macos14.0",
      "-o",
      "/repo/dist/helper",
      ...DEVICE_HELPER_SOURCES.map((source) => `/repo/helper/${source}`),
    ]);
    for (const source of DEVICE_HELPER_SOURCES) {
      await expect(access(resolve(sourceDirectory, source))).resolves.toBeUndefined();
    }
    if (!shouldBuildDeviceHelper()) return;
    expect((await stat(helperPath)).mode & 0o111).toBe(0o111);
  });

  it("ships the license of the vendored wire models beside them", async () => {
    await expect(
      access(resolve(sourceDirectory, "vendor/simulator-hid/LICENSE")),
    ).resolves.toBeUndefined();
  });
});

// Only requests the helper answers on its own are exercised here. Anything that
// reaches for a Simulator first talks to the host's Simulator service, and on a
// build machine where that service is cold the first contact hung past 30 s.
describe.skipIf(!shouldBuildDeviceHelper())("device helper protocol", () => {
  it("refuses to start without one well-formed Simulator identifier", async () => {
    const child = spawn(helperPath, ["not-a-udid"], { stdio: ["pipe", "pipe", "pipe"] });
    const [exitCode] = (await once(child, "exit")) as [number | null];
    expect(exitCode).toBe(64);
  });

  it("refuses bad requests before it reaches for any Simulator, and exits when its owner goes away", async () => {
    const child = spawn(helperPath, [absentSimulator], { stdio: ["pipe", "pipe", "pipe"] });
    const read = responseReader(child);

    child.stdin.write(frame({ id: 1, op: "tap", x: 1.5, y: 0.5 }));
    expect(await read()).toMatchObject({ id: 1, ok: false, code: "malformed" });

    // JSON `true` is not the number 1, a usage is a whole number, and a
    // modifier list of the wrong shape is a mistake rather than "no modifiers".
    const malformed: Array<Record<string, unknown>> = [
      { op: "tap", x: true, y: 0.5 },
      { op: "key", usage: 40.9 },
      { op: "key", usage: 40, modifiers: "shift" },
      { op: "key", usage: 40, modifiers: [225.5] },
      { op: "describe-ui", maxElements: 0 },
      { op: "describe-ui", maxElements: 301 },
      { op: "describe-ui", maxElements: true },
      { op: "describe-ui", timeoutMs: 500 },
      { op: "describe-ui", screen: { width: 2007 } },
      { op: "facing", screen: "inner" },
      { op: "tap", x: 0.5, y: 0.5, screen: { width: 2007.5, height: 2853 } },
    ];
    for (const [index, request] of malformed.entries()) {
      child.stdin.write(frame({ id: 100 + index, ...request }));
      expect(await read()).toMatchObject({ id: 100 + index, ok: false, code: "malformed" });
    }

    child.stdin.write(frame({ id: 2, op: "text", text: "a日b" }));
    const refusedText = await read();
    expect(refusedText).toMatchObject({ id: 2, ok: false, code: "unsupported-character" });
    // Typed text never reaches a log, so a refusal must not quote it.
    expect(JSON.stringify(refusedText)).not.toContain("日");

    // Key positions are letters only on a QWERTY Simulator keyboard.
    const typed = async (id: number, identifier: string) => {
      child.stdin.write(frame({ id, op: "keyboard", identifier }));
      return (await read()).typed;
    };
    expect(await typed(10, "en_US@sw=QWERTY;hw=Automatic")).toBe(true);
    expect(await typed(11, "nb_NO@sw=QWERTY-Norwegian;hw=Automatic")).toBe(true);
    expect(await typed(12, "nb-NO")).toBe(true);
    expect(await typed(13, "fr_FR@sw=AZERTY-French;hw=Automatic")).toBe(false);
    expect(await typed(14, "de_DE@sw=QWERTZ-German;hw=Automatic")).toBe(false);
    expect(await typed(15, "en_US@sw=QWERTY;hw=French")).toBe(false);
    expect(await typed(16, "ja_JP@sw=Kana;hw=Automatic")).toBe(false);
    // A record with nothing before its settings has no language to judge by.
    expect(await typed(17, "@")).toBe(false);
    expect(await typed(18, "@sw=QWERTY;hw=Automatic")).toBe(false);

    // Symbols and accents have known keys on a US keyboard only.
    const keys = async (id: number, identifier: string, text: string) => {
      child.stdin.write(frame({ id, op: "keyboard", identifier, text }));
      return (await read()).keys;
    };
    const us = "en_US@sw=QWERTY;hw=Automatic";
    expect(await keys(20, us, "https://a.example/?q=1&b=2 (ok) #3")).toBe(34);
    expect(await keys(21, "en-US", "Æøå «hei»")).toBe(9);
    // An accent is two keys, whichever way the text spells the letter.
    expect(await keys(22, us, "\u00e9")).toBe(2);
    expect(await keys(23, us, "e\u0301")).toBe(2);
    expect(await keys(24, us, "hei 👋")).toBeUndefined();
    for (const [index, elsewhere] of ["en_GB@sw=QWERTY;hw=Automatic", "nb-NO", "en-NO"].entries()) {
      expect(await keys(30 + index, elsewhere, "abc 1")).toBe(5);
      expect(await keys(40 + index, elsewhere, "a.b")).toBeUndefined();
    }

    child.stdin.write(frame({ id: 3, op: "key", key: "nope" }));
    expect(await read()).toMatchObject({ id: 3, ok: false, code: "unsupported-key" });

    child.stdin.write(frame({ id: 4, op: "launch-missiles" }));
    expect(await read()).toMatchObject({ id: 4, ok: false, code: "malformed" });

    child.stdin.end();
    const [exitCode] = (await once(child, "exit")) as [number | null];
    expect(exitCode).toBe(0);
  });
});
