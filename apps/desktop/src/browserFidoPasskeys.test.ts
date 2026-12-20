import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHash,
  createHmac,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { describe, expect, it } from "vitest";
import { createFidoPasskeyCeremonies, resolveEffectiveRpId } from "./browserFidoPasskeys";
import type { FidoPromptHandle, FidoPromptOpener } from "./browserFidoPrompt";
import {
  decodeFidoPromptState,
  type FidoPromptAction,
  type FidoPromptState,
} from "./browserFidoPromptProtocol";
import { asCborBytes, asCborMap, asCborNumber, cborMap, decodeCbor, encodeCbor } from "./fidoCbor";
import {
  CTAPHID_BROADCAST_CID,
  CTAPHID_CAPABILITY,
  CTAPHID_CMD,
  CTAPHID_PACKET_SIZE,
  frameCtapHidMessage,
  type CtapHidReportChannel,
} from "./fidoCtapHid";
import { CTAP2_CMD, CTAP2_STATUS } from "./fidoCtap2";
import type { FidoHidDeviceInfo, FidoHidTransportFactory } from "./fidoHidTransport";

function makeU2fOnlyKeyChannel(): CtapHidReportChannel {
  const cid = 0x05060708;
  const out: Array<Uint8Array> = [];
  const waiters: Array<(pkt: Uint8Array) => void> = [];
  return {
    writeReport: async (pkt) => {
      const view = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength);
      const c = view.getUint32(0, false);
      const cmd = pkt[4] ?? 0;
      if (cmd === CTAPHID_CMD.init && c === CTAPHID_BROADCAST_CID) {
        const res = new Uint8Array(17);
        res.set(pkt.subarray(7, 15), 0);
        new DataView(res.buffer).setUint32(8, cid, false);
        res[12] = 2;
        res[16] = 0; // No CBOR capability (CTAP1/U2F-only).
        for (const replyPkt of frameCtapHidMessage(CTAPHID_BROADCAST_CID, CTAPHID_CMD.init, res)) {
          const w = waiters.shift();
          if (w !== undefined) w(replyPkt);
          else out.push(replyPkt);
        }
      }
    },
    readReport: async (signal) => {
      const next = out.shift();
      if (next !== undefined) return next;
      return await new Promise<Uint8Array>((resolve, reject) => {
        const onAbort = () => reject(new Error("aborted"));
        signal?.addEventListener("abort", onAbort, { once: true });
        waiters.push((pkt) => {
          signal?.removeEventListener("abort", onAbort);
          resolve(pkt);
        });
      });
    },
    close: async () => {},
  };
}

function makeMinimalPinKeyChannel(pin: string): CtapHidReportChannel {
  const cid = 0x0a0b0c0d;
  const ecdh = createECDH("prime256v1");
  const pub = ecdh.generateKeys();
  const out: Array<Uint8Array> = [];
  const waiters: Array<(pkt: Uint8Array) => void> = [];
  let token = new Uint8Array(32);

  let inCid = 0;
  let inCmd = 0;
  let inLen = 0;
  let inBuf: Array<Uint8Array> = [];
  let inGot = 0;

  const enqueue = (targetCid: number, cmd: number, payload: Uint8Array) => {
    for (const pkt of frameCtapHidMessage(targetCid, cmd, payload)) {
      const w = waiters.shift();
      if (w !== undefined) w(pkt);
      else out.push(pkt);
    }
  };
  const replyCbor = (status: number, map?: ReadonlyMap<number | string, unknown>) => {
    const body = map === undefined ? new Uint8Array(0) : encodeCbor(map as never);
    const raw = new Uint8Array(1 + body.byteLength);
    raw[0] = status;
    raw.set(body, 1);
    enqueue(cid, CTAPHID_CMD.cbor, raw);
  };

  return {
    writeReport: async (pkt) => {
      const view = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength);
      const c = view.getUint32(0, false);
      const cmdOrSeq = pkt[4] ?? 0;
      if ((cmdOrSeq & 0x80) !== 0) {
        if (cmdOrSeq === CTAPHID_CMD.cancel) return;
        inCid = c;
        inCmd = cmdOrSeq;
        inLen = view.getUint16(5, false);
        const take = Math.min(inLen, CTAPHID_PACKET_SIZE - 7);
        inBuf = [pkt.slice(7, 7 + take)];
        inGot = take;
      } else {
        const take = Math.min(inLen - inGot, CTAPHID_PACKET_SIZE - 5);
        inBuf.push(pkt.slice(5, 5 + take));
        inGot += take;
      }
      if (inGot < inLen) return;
      const payload = new Uint8Array(inLen);
      let off = 0;
      for (const part of inBuf) {
        payload.set(part, off);
        off += part.byteLength;
      }
      if (inCmd === CTAPHID_CMD.init && inCid === CTAPHID_BROADCAST_CID) {
        const res = new Uint8Array(17);
        res.set(payload.subarray(0, 8), 0);
        new DataView(res.buffer).setUint32(8, cid, false);
        res[12] = 2;
        res[16] = CTAPHID_CAPABILITY.cbor;
        enqueue(CTAPHID_BROADCAST_CID, CTAPHID_CMD.init, res);
        return;
      }
      if (inCmd === CTAPHID_CMD.cbor) {
        const cmd = payload[0];
        const body = payload.subarray(1);
        if (cmd === CTAP2_CMD.getInfo) {
          replyCbor(
            CTAP2_STATUS.ok,
            cborMap([
              [1, ["FIDO_2_1"]],
              [3, new Uint8Array(16)],
              [
                4,
                cborMap([
                  ["rk", true],
                  ["up", true],
                  ["clientPin", true],
                  ["pinUvAuthToken", true],
                ]),
              ],
              [6, [2]],
              [13, 4],
            ]),
          );
          return;
        }
        if (cmd === CTAP2_CMD.clientPin) {
          const req = asCborMap(decodeCbor(body))!;
          const sub = asCborNumber(req.get(2));
          if (sub === 0x01) {
            replyCbor(CTAP2_STATUS.ok, cborMap([[3, 8]]));
            return;
          }
          if (sub === 0x02) {
            replyCbor(
              CTAP2_STATUS.ok,
              cborMap([
                [
                  1,
                  cborMap([
                    [1, 2],
                    [3, -25],
                    [-1, 1],
                    [-2, new Uint8Array(pub.subarray(1, 33))],
                    [-3, new Uint8Array(pub.subarray(33, 65))],
                  ]),
                ],
              ]),
            );
            return;
          }
          if (sub === 0x09) {
            const peer = asCborMap(req.get(3))!;
            const z = ecdh.computeSecret(
              Buffer.concat([
                Buffer.from([0x04]),
                asCborBytes(peer.get(-2))!,
                asCborBytes(peer.get(-3))!,
              ]),
            );
            const aesKey = new Uint8Array(
              hkdfSync("sha256", z, new Uint8Array(32), Buffer.from("CTAP2 AES key"), 32),
            );
            const encPin = asCborBytes(req.get(6))!;
            const dec = createDecipheriv("aes-256-cbc", aesKey, encPin.subarray(0, 16));
            dec.setAutoPadding(false);
            const gotPinHash = Buffer.concat([dec.update(encPin.subarray(16)), dec.final()]);
            const wantHash = createHash("sha256").update(pin).digest().subarray(0, 16);
            if (!gotPinHash.equals(wantHash)) {
              replyCbor(CTAP2_STATUS.pinInvalid);
              return;
            }
            token = new Uint8Array(randomBytes(32));
            const iv = new Uint8Array(randomBytes(16));
            const enc = createCipheriv("aes-256-cbc", aesKey, iv);
            enc.setAutoPadding(false);
            const ct = new Uint8Array(Buffer.concat([iv, enc.update(token), enc.final()]));
            replyCbor(CTAP2_STATUS.ok, cborMap([[2, ct]]));
            return;
          }
        }
        if (cmd === CTAP2_CMD.makeCredential) {
          const req = asCborMap(decodeCbor(body))!;
          const hash = asCborBytes(req.get(1))!;
          const pinAuth = asCborBytes(req.get(8))!;
          const expectedMac = createHmac("sha256", token).update(hash).digest();
          if (!expectedMac.equals(pinAuth)) {
            replyCbor(CTAP2_STATUS.pinAuthInvalid);
            return;
          }
          const kp = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
          const jwk = kp.publicKey.export({ format: "jwk" });
          const coseBytes = encodeCbor(
            cborMap([
              [1, 2],
              [3, -7],
              [-1, 1],
              [-2, new Uint8Array(Buffer.from(jwk.x!, "base64url"))],
              [-3, new Uint8Array(Buffer.from(jwk.y!, "base64url"))],
            ]),
          );
          const credId = Uint8Array.of(10, 20, 30, 40);
          const authData = new Uint8Array(55 + credId.byteLength + coseBytes.byteLength);
          authData.set(createHash("sha256").update("npmjs.com").digest(), 0);
          authData[32] = 0x45;
          new DataView(authData.buffer).setUint16(53, credId.byteLength, false);
          authData.set(credId, 55);
          authData.set(coseBytes, 55 + credId.byteLength);
          replyCbor(
            CTAP2_STATUS.ok,
            cborMap([
              [1, "none"],
              [2, authData],
              [3, new Map()],
            ]),
          );
        }
      }
    },
    readReport: async (signal) => {
      const next = out.shift();
      if (next !== undefined) return next;
      return await new Promise<Uint8Array>((resolve, reject) => {
        const onAbort = () => reject(new Error("aborted"));
        signal?.addEventListener("abort", onAbort, { once: true });
        waiters.push((pkt) => {
          signal?.removeEventListener("abort", onAbort);
          resolve(pkt);
        });
      });
    },
    close: async () => {},
  };
}

function fakePromptHarness() {
  const states: Array<FidoPromptState> = [];
  const actions: Array<FidoPromptAction> = [];
  const waiters: Array<(action: FidoPromptAction) => void> = [];
  let closed = false;

  const pushAction = (action: FidoPromptAction) => {
    const w = waiters.shift();
    if (w !== undefined) w(action);
    else actions.push(action);
  };

  const openPrompt: FidoPromptOpener = ({ initialState }): FidoPromptHandle => {
    states.push(initialState);
    return {
      update: (state) => {
        states.push(state);
      },
      waitForAction: (signal) => {
        const queued = actions.shift();
        if (queued !== undefined) return Promise.resolve(queued);
        if (closed || signal?.aborted === true) return Promise.resolve({ type: "cancel" });
        return new Promise((resolve) => {
          const onAbort = () => {
            const idx = waiters.indexOf(wrapped);
            if (idx !== -1) waiters.splice(idx, 1);
            resolve({ type: "cancel" });
          };
          const wrapped = (action: FidoPromptAction) => {
            signal?.removeEventListener("abort", onAbort);
            resolve(action);
          };
          waiters.push(wrapped);
          signal?.addEventListener("abort", onAbort, { once: true });
        });
      },
      close: () => {
        closed = true;
      },
    };
  };

  return { states, pushAction, openPrompt, isClosed: () => closed };
}

describe("resolveEffectiveRpId", () => {
  it("accepts exact hosts and valid parent domains while refusing cross-domain and public suffixes", () => {
    expect(resolveEffectiveRpId(undefined, "https://www.npmjs.com")).toBe("www.npmjs.com");
    expect(resolveEffectiveRpId("npmjs.com", "https://www.npmjs.com")).toBe("npmjs.com");
    expect(resolveEffectiveRpId("localhost", "http://localhost:3000")).toBe("localhost");
    expect(resolveEffectiveRpId("127.0.0.1", "http://127.0.0.1:8080")).toBe("127.0.0.1");

    expect(resolveEffectiveRpId("npmjs.com", "https://evil.com")).toBe(undefined);
    expect(resolveEffectiveRpId("com", "https://npmjs.com")).toBe(undefined);
    expect(resolveEffectiveRpId("github.io", "https://me.github.io")).toBe(undefined);
    expect(resolveEffectiveRpId("internal", "https://a.internal")).toBe(undefined);
    expect(resolveEffectiveRpId("0.0.1", "http://127.0.0.1")).toBe(undefined);
  });
});

describe("FIDO passkey ceremony orchestration", () => {
  it("waits for a hot-plugged USB key, prompts for PIN, and completes registration", async () => {
    const prompt = fakePromptHarness();
    const devices: Array<FidoHidDeviceInfo> = [];
    const attachedListeners = new Set<(device: FidoHidDeviceInfo) => void>();

    const transport: FidoHidTransportFactory = async () => ({
      devices: () => [...devices],
      onDeviceAttached: (listener) => {
        attachedListeners.add(listener);
        return () => attachedListeners.delete(listener);
      },
      onDeviceDetached: () => () => {},
      open: async () => ({ status: "open", channel: makeMinimalPinKeyChannel("9876") }),
      close: async () => {},
    });

    const ceremonies = createFidoPasskeyCeremonies({
      transport,
      openPrompt: prompt.openPrompt,
      platform: "darwin",
      touchIdFallbackAvailable: false,
    });

    const controller = new AbortController();
    const pending = ceremonies.register(
      {
        challenge: new Uint8Array([1, 2, 3]),
        rp: { id: "npmjs.com", name: "npm" },
        user: { id: new Uint8Array([7]), name: "henrik", displayName: "Henrik" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      },
      { origin: "https://www.npmjs.com", parentWindow: undefined, signal: controller.signal },
    );

    // Wait a tick for waiting-for-key state, then hot-plug the key.
    await new Promise((r) => setTimeout(r, 15));
    expect(prompt.states[0]).toMatchObject({ kind: "waiting-for-key", rpId: "npmjs.com" });

    const yubikey: FidoHidDeviceInfo = {
      deviceId: "1",
      product: "YubiKey 5C",
      vendorId: 0x1050,
      productId: 0x0407,
    };
    devices.push(yubikey);
    for (const listener of attachedListeners) listener(yubikey);

    // Wait until prompt transitions to enter-pin, then submit the PIN.
    await new Promise((r) => setTimeout(r, 25));
    expect(prompt.states.some((s) => s.kind === "enter-pin" && s.deviceName === "YubiKey 5C")).toBe(
      true,
    );
    prompt.pushAction({ type: "submit-pin", pin: "9876" });

    const answer = await pending;
    expect(answer).toMatchObject({
      status: "registered",
      credential: {
        credentialId: Buffer.from([10, 20, 30, 40]).toString("base64url"),
        authenticatorAttachment: "cross-platform",
        publicKeyAlgorithm: -7,
      },
    });
    expect(prompt.isClosed()).toBe(true);
  });

  it("falls back to Touch ID when platform attachment is requested or the user clicks Use Touch ID", async () => {
    const prompt = fakePromptHarness();
    const transport: FidoHidTransportFactory = async () => ({
      devices: () => [],
      onDeviceAttached: () => () => {},
      onDeviceDetached: () => () => {},
      open: async () => ({ status: "unavailable", reason: "none" }),
      close: async () => {},
    });

    const ceremonies = createFidoPasskeyCeremonies({
      transport,
      openPrompt: prompt.openPrompt,
      platform: "darwin",
      touchIdFallbackAvailable: true,
    });

    // Platform attachment immediately hands off to browser (Touch ID) without opening the sheet.
    const platformOnly = await ceremonies.register(
      {
        challenge: new Uint8Array([1]),
        rp: { id: "npmjs.com", name: "npm" },
        user: { id: new Uint8Array([1]), name: "henrik" },
        authenticatorSelection: { authenticatorAttachment: "platform" },
      },
      {
        origin: "https://www.npmjs.com",
        parentWindow: undefined,
        signal: new AbortController().signal,
      },
    );
    expect(platformOnly).toEqual({ status: "fallback-to-browser" });
    expect(prompt.states).toHaveLength(0);

    // Clicking "Use Touch ID" during sign-in returns fallback-to-browser.
    const pending = ceremonies.signIn(
      { challenge: new Uint8Array([1]) },
      {
        origin: "https://www.npmjs.com",
        parentWindow: undefined,
        signal: new AbortController().signal,
      },
    );
    await new Promise((r) => setTimeout(r, 10));
    prompt.pushAction({ type: "use-touch-id" });
    expect(await pending).toEqual({ status: "fallback-to-browser" });
  });

  it("reports Linux hidraw udev permission-denied honestly and decodes prompt states strictly", async () => {
    const prompt = fakePromptHarness();
    const transport: FidoHidTransportFactory = async () => ({
      devices: () => [
        { deviceId: "hidraw3", product: "YubiKey 5", vendorId: 0x1050, productId: 0x0407 },
      ],
      onDeviceAttached: () => () => {},
      onDeviceDetached: () => () => {},
      open: async () => ({ status: "permission-denied" }),
      close: async () => {},
    });

    const ceremonies = createFidoPasskeyCeremonies({
      transport,
      openPrompt: prompt.openPrompt,
      platform: "linux",
      touchIdFallbackAvailable: false,
    });

    const pending = ceremonies.signIn(
      { challenge: new Uint8Array([1]) },
      {
        origin: "https://www.npmjs.com",
        parentWindow: undefined,
        signal: new AbortController().signal,
      },
    );
    await new Promise((r) => setTimeout(r, 15));
    const errorState = prompt.states.find((s) => s.kind === "error");
    expect(errorState?.kind === "error" ? errorState.message : "").toContain("udev");
    prompt.pushAction({ type: "cancel" });
    expect(await pending).toEqual({ status: "refused", name: "NotAllowedError" });

    expect(
      decodeFidoPromptState({
        kind: "enter-pin",
        mode: "sign-in",
        rpId: "npmjs.com",
        minLength: 4,
        retriesRemaining: 7,
        error: "invalid-pin",
      }),
    ).toEqual({
      kind: "enter-pin",
      mode: "sign-in",
      rpId: "npmjs.com",
      minLength: 4,
      retriesRemaining: 7,
      error: "invalid-pin",
    });
    expect(decodeFidoPromptState({ kind: "enter-pin", rpId: 42 })).toBe(undefined);
  });

  it("tries all other connected keys before showing an error when the first key fails or has no credential", async () => {
    const prompt = fakePromptHarness();
    const openedIds: Array<string> = [];
    const transport: FidoHidTransportFactory = async () => ({
      devices: () => [
        { deviceId: "key-1", product: "First Key", vendorId: 0x1050, productId: 0x0407 },
        { deviceId: "key-2", product: "Second Key", vendorId: 0x1050, productId: 0x0407 },
      ],
      onDeviceAttached: () => () => {},
      onDeviceDetached: () => () => {},
      open: async (deviceId) => {
        openedIds.push(deviceId);
        if (deviceId === "key-1") return { status: "unavailable", reason: "busy" };
        return { status: "open", channel: makeMinimalPinKeyChannel("1357") };
      },
      close: async () => {},
    });

    const ceremonies = createFidoPasskeyCeremonies({
      transport,
      openPrompt: prompt.openPrompt,
      platform: "darwin",
      touchIdFallbackAvailable: false,
    });

    const pending = ceremonies.register(
      {
        challenge: new Uint8Array([1, 2, 3]),
        rp: { id: "npmjs.com", name: "npm" },
        user: { id: new Uint8Array([7]), name: "henrik", displayName: "Henrik" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      },
      {
        origin: "https://www.npmjs.com",
        parentWindow: undefined,
        signal: new AbortController().signal,
      },
    );

    await new Promise((r) => setTimeout(r, 25));
    expect(openedIds).toEqual(["key-1", "key-2"]);
    expect(prompt.states.some((s) => s.kind === "error")).toBe(false);
    prompt.pushAction({ type: "submit-pin", pin: "1357" });

    const answer = await pending;
    expect(answer).toMatchObject({ status: "registered" });
    expect(prompt.isClosed()).toBe(true);
  });

  it("closes a newly opened channel immediately without starting HID init if cancelled while open() is pending", async () => {
    const prompt = fakePromptHarness();
    let writeCalls = 0;
    let closeCalls = 0;
    let resolveOpen:
      | ((res: { readonly status: "open"; readonly channel: CtapHidReportChannel }) => void)
      | undefined;

    const transport: FidoHidTransportFactory = async () => ({
      devices: () => [
        { deviceId: "key-1", product: "Slow Key", vendorId: 0x1050, productId: 0x0407 },
      ],
      onDeviceAttached: () => () => {},
      onDeviceDetached: () => () => {},
      open: () =>
        new Promise((resolve) => {
          resolveOpen = resolve;
        }),
      close: async () => {},
    });

    const ceremonies = createFidoPasskeyCeremonies({
      transport,
      openPrompt: prompt.openPrompt,
      platform: "darwin",
      touchIdFallbackAvailable: false,
    });

    const controller = new AbortController();
    const pending = ceremonies.signIn(
      { challenge: new Uint8Array([1]) },
      { origin: "https://www.npmjs.com", parentWindow: undefined, signal: controller.signal },
    );

    await new Promise((r) => setTimeout(r, 15));
    controller.abort();
    resolveOpen?.({
      status: "open",
      channel: {
        writeReport: async () => {
          writeCalls += 1;
        },
        readReport: async () => new Uint8Array(64),
        close: async () => {
          closeCalls += 1;
        },
      },
    });

    expect(await pending).toEqual({ status: "refused", name: "AbortError" });
    expect(writeCalls).toBe(0);
    expect(closeCalls).toBe(1);
    expect(prompt.isClosed()).toBe(true);
  });

  it("skips a U2F-only key on residentKey registration and completes on a second connected FIDO2 key", async () => {
    const prompt = fakePromptHarness();
    const openedIds: Array<string> = [];
    const transport: FidoHidTransportFactory = async () => ({
      devices: () => [
        { deviceId: "u2f-1", product: "Legacy U2F Key", vendorId: 0x1050, productId: 0x0120 },
        { deviceId: "fido2-2", product: "YubiKey 5C", vendorId: 0x1050, productId: 0x0407 },
      ],
      onDeviceAttached: () => () => {},
      onDeviceDetached: () => () => {},
      open: async (deviceId) => {
        openedIds.push(deviceId);
        return {
          status: "open",
          channel:
            deviceId === "u2f-1" ? makeU2fOnlyKeyChannel() : makeMinimalPinKeyChannel("2468"),
        };
      },
      close: async () => {},
    });

    const ceremonies = createFidoPasskeyCeremonies({
      transport,
      openPrompt: prompt.openPrompt,
      platform: "darwin",
      touchIdFallbackAvailable: false,
    });

    const pending = ceremonies.register(
      {
        challenge: new Uint8Array([1, 2, 3]),
        rp: { id: "npmjs.com", name: "npm" },
        user: { id: new Uint8Array([7]), name: "henrik", displayName: "Henrik" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      },
      {
        origin: "https://www.npmjs.com",
        parentWindow: undefined,
        signal: new AbortController().signal,
      },
    );

    await new Promise((r) => setTimeout(r, 25));
    expect(openedIds).toEqual(["u2f-1", "fido2-2"]);
    expect(prompt.states.some((s) => s.kind === "error")).toBe(false);
    prompt.pushAction({ type: "submit-pin", pin: "2468" });

    const answer = await pending;
    expect(answer).toMatchObject({ status: "registered" });
    expect(prompt.isClosed()).toBe(true);
  });

  it("shows a retryable unsupported-key prompt when only an incompatible key is connected and refuses with NotSupportedError on cancel", async () => {
    const prompt = fakePromptHarness();
    const transport: FidoHidTransportFactory = async () => ({
      devices: () => [
        { deviceId: "u2f-1", product: "Legacy U2F Key", vendorId: 0x1050, productId: 0x0120 },
      ],
      onDeviceAttached: () => () => {},
      onDeviceDetached: () => () => {},
      open: async () => ({ status: "open", channel: makeU2fOnlyKeyChannel() }),
      close: async () => {},
    });

    const ceremonies = createFidoPasskeyCeremonies({
      transport,
      openPrompt: prompt.openPrompt,
      platform: "linux",
      touchIdFallbackAvailable: false,
    });

    const pending = ceremonies.register(
      {
        challenge: new Uint8Array([1, 2, 3]),
        rp: { id: "npmjs.com", name: "npm" },
        user: { id: new Uint8Array([7]), name: "henrik" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { residentKey: "required" },
      },
      {
        origin: "https://www.npmjs.com",
        parentWindow: undefined,
        signal: new AbortController().signal,
      },
    );

    await new Promise((r) => setTimeout(r, 25));
    const errorState = prompt.states.find((s) => s.kind === "error");
    expect(errorState).toMatchObject({ kind: "error", retryable: true });
    prompt.pushAction({ type: "cancel" });

    expect(await pending).toEqual({ status: "refused", name: "NotSupportedError" });
    expect(prompt.isClosed()).toBe(true);
  });
});
