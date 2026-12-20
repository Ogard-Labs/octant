import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHash,
  createHmac,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  asCborArray,
  asCborBoolean,
  asCborBytes,
  asCborMap,
  asCborNumber,
  asCborString,
  cborMap,
  decodeCbor,
  encodeCbor,
  type CborValue,
} from "./fidoCbor";
import {
  CTAPHID_BROADCAST_CID,
  CTAPHID_CAPABILITY,
  CTAPHID_CMD,
  CTAPHID_KEEPALIVE_STATUS,
  CTAPHID_PACKET_SIZE,
  CtapHidSession,
  frameCtapHidMessage,
  type CtapHidReportChannel,
} from "./fidoCtapHid";
import {
  CTAP2_CMD,
  CTAP2_STATUS,
  fidoRegister,
  fidoSignIn,
  type FidoCeremonyCallbacks,
} from "./fidoCtap2";

interface StoredCredential {
  readonly id: Uint8Array;
  readonly rpId: string;
  readonly userId: Uint8Array;
  readonly userName: string;
  readonly userDisplayName: string;
  readonly alg: number;
  readonly privateKeyPem: string;
  readonly cosePublicKey: ReadonlyMap<number | string, CborValue>;
  readonly resident: boolean;
  signCount: number;
}

/**
 * Virtual CTAP 2.0 / 2.1 + CTAP1/U2F USB HID authenticator speaking real
 * 64-byte CTAPHID packets, real P-256 ECDH ClientPIN Protocol 1 & 2,
 * real KEEPALIVE UPNEEDED frames, and real ECDSA/Ed25519 signatures.
 */
class VirtualFidoAuthenticator {
  readonly #cid = 0x11223344;
  readonly #pinProtocol: 1 | 2;
  readonly #supportsCbor: boolean;
  readonly #supportsU2f: boolean;
  readonly #pinUvAuthToken: boolean;
  readonly #alwaysUv: boolean;
  readonly #silentProbeStatus: number | undefined;
  readonly #silentProbeRequiresAuth: boolean;
  readonly #interactiveGetAssertionStatus: number | undefined;
  readonly #maxCredentialCountInList: number | undefined;
  readonly #maxMsgSize: number;
  readonly #keyAgreementEcdh = createECDH("prime256v1");
  readonly #keyAgreementPub: Buffer;
  #pin: string | undefined;
  #pinRetries = 8;
  #pinToken: Uint8Array | undefined;
  #pinPermissions: number | undefined;
  #credentials: Array<StoredCredential> = [];
  #u2fCredentials = new Map<
    string,
    { readonly appHash: Uint8Array; readonly privateKeyPem: string }
  >();
  #pendingAssertions: Array<StoredCredential> = [];
  #lastClientDataHash: Uint8Array = new Uint8Array(32);
  #u2fTouchCount = 0;

  readonly #outQueue: Array<Uint8Array> = [];
  readonly #waiters: Array<(packet: Uint8Array) => void> = [];
  #incomingCid = 0;
  #incomingCmd = 0;
  #incomingExpectedLen = 0;
  #incomingSeq = 0;
  #incomingChunks: Array<Uint8Array> = [];
  #incomingReceived = 0;
  cancelReceived = false;

  constructor(
    options: {
      readonly pin?: string;
      readonly pinProtocol?: 1 | 2;
      readonly supportsCbor?: boolean;
      readonly supportsU2f?: boolean;
      readonly pinUvAuthToken?: boolean;
      readonly alwaysUv?: boolean;
      readonly silentProbeStatus?: number;
      readonly silentProbeRequiresAuth?: boolean;
      readonly interactiveGetAssertionStatus?: number;
      readonly maxCredentialCountInList?: number;
      readonly maxMsgSize?: number;
    } = {},
  ) {
    this.#pin = options.pin;
    this.#pinProtocol = options.pinProtocol ?? 2;
    this.#supportsCbor = options.supportsCbor ?? true;
    this.#supportsU2f = options.supportsU2f ?? true;
    this.#pinUvAuthToken = options.pinUvAuthToken ?? true;
    this.#alwaysUv = options.alwaysUv ?? false;
    this.#silentProbeStatus = options.silentProbeStatus;
    this.#silentProbeRequiresAuth = options.silentProbeRequiresAuth ?? false;
    this.#interactiveGetAssertionStatus = options.interactiveGetAssertionStatus;
    this.#maxCredentialCountInList = options.maxCredentialCountInList;
    this.#maxMsgSize = options.maxMsgSize ?? 2048;
    this.#keyAgreementPub = this.#keyAgreementEcdh.generateKeys();
  }

  addCtap2Credential(rpId: string, credId: Uint8Array): void {
    const kp = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const jwk = kp.publicKey.export({ format: "jwk" });
    this.#credentials.push({
      id: credId,
      rpId,
      userId: Uint8Array.of(1),
      userName: "user",
      userDisplayName: "User",
      alg: -7,
      privateKeyPem: kp.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      cosePublicKey: cborMap([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, new Uint8Array(Buffer.from(jwk.x!, "base64url"))],
        [-3, new Uint8Array(Buffer.from(jwk.y!, "base64url"))],
      ]),
      resident: false,
      signCount: 0,
    });
  }

  addU2fCredential(appIdOrRpId: string, keyHandle: Uint8Array): { readonly publicKeyDer: Buffer } {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    this.#u2fCredentials.set(Buffer.from(keyHandle).toString("hex"), {
      appHash: new Uint8Array(createHash("sha256").update(appIdOrRpId).digest()),
      privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    });
    return { publicKeyDer: publicKey.export({ type: "spki", format: "der" }) };
  }

  channel(): CtapHidReportChannel {
    return {
      writeReport: async (packet) => {
        expect(packet.byteLength).toBe(CTAPHID_PACKET_SIZE);
        this.#handlePacket(packet);
      },
      readReport: async (signal) => {
        const queued = this.#outQueue.shift();
        if (queued !== undefined) return queued;
        return await new Promise<Uint8Array>((resolve, reject) => {
          const onAbort = () => reject(new Error("aborted"));
          signal?.addEventListener("abort", onAbort, { once: true });
          this.#waiters.push((pkt) => {
            signal?.removeEventListener("abort", onAbort);
            resolve(pkt);
          });
        });
      },
      close: async () => {},
    };
  }

  #enqueueMessage(cid: number, cmd: number, payload: Uint8Array): void {
    for (const packet of frameCtapHidMessage(cid, cmd, payload)) {
      const waiter = this.#waiters.shift();
      if (waiter !== undefined) waiter(packet);
      else this.#outQueue.push(packet);
    }
  }

  #handlePacket(packet: Uint8Array): void {
    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    const cid = view.getUint32(0, false);
    const cmdOrSeq = packet[4] ?? 0;
    if ((cmdOrSeq & 0x80) !== 0) {
      if (cmdOrSeq === CTAPHID_CMD.cancel) {
        this.cancelReceived = true;
        return;
      }
      const total = view.getUint16(5, false);
      const firstLen = Math.min(total, CTAPHID_PACKET_SIZE - 7);
      this.#incomingCid = cid;
      this.#incomingCmd = cmdOrSeq;
      this.#incomingExpectedLen = total;
      this.#incomingSeq = 0;
      this.#incomingChunks = [packet.slice(7, 7 + firstLen)];
      this.#incomingReceived = firstLen;
    } else {
      expect(cid).toBe(this.#incomingCid);
      expect(cmdOrSeq).toBe(this.#incomingSeq);
      this.#incomingSeq += 1;
      const chunkLen = Math.min(
        this.#incomingExpectedLen - this.#incomingReceived,
        CTAPHID_PACKET_SIZE - 5,
      );
      this.#incomingChunks.push(packet.slice(5, 5 + chunkLen));
      this.#incomingReceived += chunkLen;
    }

    if (this.#incomingReceived >= this.#incomingExpectedLen) {
      const payload = new Uint8Array(this.#incomingExpectedLen);
      let offset = 0;
      for (const chunk of this.#incomingChunks) {
        payload.set(chunk, offset);
        offset += chunk.byteLength;
      }
      this.#dispatch(this.#incomingCid, this.#incomingCmd, payload);
    }
  }

  #dispatch(cid: number, cmd: number, payload: Uint8Array): void {
    if (cmd === CTAPHID_CMD.init && cid === CTAPHID_BROADCAST_CID) {
      const out = new Uint8Array(17);
      out.set(payload.subarray(0, 8), 0);
      new DataView(out.buffer).setUint32(8, this.#cid, false);
      out[12] = 2;
      out[16] =
        (this.#supportsCbor ? CTAPHID_CAPABILITY.cbor : 0) |
        (this.#supportsU2f ? 0 : CTAPHID_CAPABILITY.nmsg);
      this.#enqueueMessage(CTAPHID_BROADCAST_CID, CTAPHID_CMD.init, out);
      return;
    }
    if (cmd === CTAPHID_CMD.cbor) {
      const ctapCmd = payload[0] ?? 0;
      const body = payload.subarray(1);
      this.#dispatchCtap2(ctapCmd, body);
      return;
    }
    if (cmd === CTAPHID_CMD.msg) {
      this.#dispatchU2f(payload);
    }
  }

  #replyCbor(status: number, map?: ReadonlyMap<number | string, CborValue>): void {
    const encoded = map === undefined ? new Uint8Array(0) : encodeCbor(map);
    const out = new Uint8Array(1 + encoded.byteLength);
    out[0] = status;
    out.set(encoded, 1);
    this.#enqueueMessage(this.#cid, CTAPHID_CMD.cbor, out);
  }

  #deriveShared(peerKeyMap: ReadonlyMap<number | string, CborValue>, protocol: 1 | 2) {
    const x = asCborBytes(peerKeyMap.get(-2))!;
    const y = asCborBytes(peerKeyMap.get(-3))!;
    const rawZ = new Uint8Array(
      this.#keyAgreementEcdh.computeSecret(Buffer.concat([Buffer.from([0x04]), x, y])),
    );
    if (protocol === 1) {
      const secret = new Uint8Array(createHash("sha256").update(rawZ).digest());
      const iv = new Uint8Array(16);
      return {
        encrypt: (pt: Uint8Array) => {
          const c = createCipheriv("aes-256-cbc", secret, iv);
          c.setAutoPadding(false);
          return new Uint8Array(Buffer.concat([c.update(pt), c.final()]));
        },
        decrypt: (ct: Uint8Array) => {
          const d = createDecipheriv("aes-256-cbc", secret, iv);
          d.setAutoPadding(false);
          return new Uint8Array(Buffer.concat([d.update(ct), d.final()]));
        },
        verifyHmac: (msg: Uint8Array, tag: Uint8Array) =>
          Buffer.from(createHmac("sha256", secret).update(msg).digest().subarray(0, 16)).equals(
            tag,
          ),
      };
    }
    const salt = new Uint8Array(32);
    const hmacKey = new Uint8Array(
      hkdfSync("sha256", rawZ, salt, Buffer.from("CTAP2 HMAC key"), 32),
    );
    const aesKey = new Uint8Array(hkdfSync("sha256", rawZ, salt, Buffer.from("CTAP2 AES key"), 32));
    return {
      encrypt: (pt: Uint8Array) => {
        const iv = new Uint8Array(randomBytes(16));
        const c = createCipheriv("aes-256-cbc", aesKey, iv);
        c.setAutoPadding(false);
        return new Uint8Array(Buffer.concat([iv, c.update(pt), c.final()]));
      },
      decrypt: (ct: Uint8Array) => {
        const d = createDecipheriv("aes-256-cbc", aesKey, ct.subarray(0, 16));
        d.setAutoPadding(false);
        return new Uint8Array(Buffer.concat([d.update(ct.subarray(16)), d.final()]));
      },
      verifyHmac: (msg: Uint8Array, tag: Uint8Array) =>
        Buffer.from(createHmac("sha256", hmacKey).update(msg).digest()).equals(tag),
    };
  }

  #verifyPinParam(
    protocol: number | undefined,
    param: Uint8Array | undefined,
    hash: Uint8Array,
    requiredPermission?: number,
  ): boolean {
    if (this.#pinToken === undefined || param === undefined) return false;
    if (
      requiredPermission !== undefined &&
      this.#pinPermissions !== undefined &&
      (this.#pinPermissions & requiredPermission) === 0
    ) {
      return false;
    }
    const mac = createHmac("sha256", this.#pinToken).update(hash).digest();
    const expected = protocol === 1 ? mac.subarray(0, 16) : mac;
    return Buffer.from(expected).equals(param);
  }

  #dispatchCtap2(cmd: number, body: Uint8Array): void {
    if (1 + body.byteLength > this.#maxMsgSize) {
      this.#replyCbor(CTAP2_STATUS.requestTooLarge);
      return;
    }
    if (cmd === CTAP2_CMD.getInfo) {
      this.#replyCbor(
        CTAP2_STATUS.ok,
        cborMap([
          [1, ["FIDO_2_1", "FIDO_2_0", "U2F_V2"]],
          [3, new Uint8Array(16).fill(0x55)],
          [
            4,
            cborMap([
              ["rk", true],
              ["up", true],
              ["clientPin", this.#pin !== undefined],
              ["pinUvAuthToken", this.#pinUvAuthToken],
              ...(this.#alwaysUv ? ([["alwaysUv", true]] as const) : []),
            ]),
          ],
          [5, this.#maxMsgSize],
          [6, this.#pinProtocol === 2 ? [2, 1] : [1]],
          [7, this.#maxCredentialCountInList],
          [9, ["usb"]],
          [13, 4],
        ]),
      );
      return;
    }

    if (cmd === CTAP2_CMD.clientPin) {
      const req = asCborMap(decodeCbor(body))!;
      const protocol = (asCborNumber(req.get(1)) ?? 1) as 1 | 2;
      const sub = asCborNumber(req.get(2));
      if (sub === 0x01) {
        this.#replyCbor(CTAP2_STATUS.ok, cborMap([[3, this.#pinRetries]]));
        return;
      }
      if (sub === 0x02) {
        const keyMap = cborMap([
          [1, 2],
          [3, -25],
          [-1, 1],
          [-2, new Uint8Array(this.#keyAgreementPub.subarray(1, 33))],
          [-3, new Uint8Array(this.#keyAgreementPub.subarray(33, 65))],
        ]);
        this.#replyCbor(CTAP2_STATUS.ok, cborMap([[1, keyMap]]));
        return;
      }
      if (sub === 0x03) {
        const peer = asCborMap(req.get(3))!;
        const auth = asCborBytes(req.get(4))!;
        const newPinEnc = asCborBytes(req.get(5))!;
        const shared = this.#deriveShared(peer, protocol);
        if (!shared.verifyHmac(newPinEnc, auth)) {
          this.#replyCbor(CTAP2_STATUS.pinAuthInvalid);
          return;
        }
        const padded = shared.decrypt(newPinEnc);
        const end = padded.indexOf(0);
        const pin = new TextDecoder().decode(end === -1 ? padded : padded.subarray(0, end));
        if (pin.length < 4) {
          this.#replyCbor(CTAP2_STATUS.pinPolicyViolation);
          return;
        }
        this.#pin = pin;
        this.#replyCbor(CTAP2_STATUS.ok);
        return;
      }
      if (sub === 0x05 || sub === 0x09) {
        const peer = asCborMap(req.get(3))!;
        const pinHashEnc = asCborBytes(req.get(6))!;
        const shared = this.#deriveShared(peer, protocol);
        const decryptedHash = shared.decrypt(pinHashEnc);
        const expectedHash = createHash("sha256")
          .update(this.#pin ?? "")
          .digest()
          .subarray(0, 16);
        if (!Buffer.from(decryptedHash).equals(expectedHash)) {
          this.#pinRetries = Math.max(0, this.#pinRetries - 1);
          this.#replyCbor(
            this.#pinRetries === 0 ? CTAP2_STATUS.pinBlocked : CTAP2_STATUS.pinInvalid,
          );
          return;
        }
        this.#pinRetries = 8;
        this.#pinToken = new Uint8Array(randomBytes(32));
        this.#pinPermissions = sub === 0x09 ? asCborNumber(req.get(9)) : undefined;
        this.#replyCbor(CTAP2_STATUS.ok, cborMap([[2, shared.encrypt(this.#pinToken)]]));
        return;
      }
      this.#replyCbor(CTAP2_STATUS.invalidCommand);
      return;
    }

    if (cmd === CTAP2_CMD.makeCredential) {
      const req = asCborMap(decodeCbor(body))!;
      const clientDataHash = asCborBytes(req.get(1))!;
      const rp = asCborMap(req.get(2))!;
      const user = asCborMap(req.get(3))!;
      const params = asCborArray(req.get(4)) ?? [];
      const excludeList = asCborArray(req.get(5)) ?? [];
      const options = asCborMap(req.get(7));
      const pinUvAuthParam = asCborBytes(req.get(8));
      const pinUvAuthProtocol = asCborNumber(req.get(9));

      if (this.#pin !== undefined) {
        if (pinUvAuthParam === undefined) {
          this.#replyCbor(CTAP2_STATUS.puatRequired);
          return;
        }
        if (!this.#verifyPinParam(pinUvAuthProtocol, pinUvAuthParam, clientDataHash, 0x01)) {
          this.#replyCbor(CTAP2_STATUS.pinAuthInvalid);
          return;
        }
      }

      const rpId = asCborString(rp.get("id"))!;
      for (const item of excludeList) {
        const id = asCborBytes(asCborMap(item)?.get("id"));
        if (
          id !== undefined &&
          this.#credentials.some((c) => c.rpId === rpId && Buffer.from(c.id).equals(id))
        ) {
          this.#replyCbor(CTAP2_STATUS.credentialExcluded);
          return;
        }
      }

      const preferredAlg = params
        .map((p) => asCborNumber(asCborMap(p)?.get("alg")))
        .find((alg) => alg === -7 || alg === -8);
      if (preferredAlg === undefined) {
        this.#replyCbor(CTAP2_STATUS.unsupportedAlgorithm);
        return;
      }

      // Emit a real KEEPALIVE(UPNEEDED) packet before returning the credential.
      this.#enqueueMessage(
        this.#cid,
        CTAPHID_CMD.keepalive,
        Uint8Array.of(CTAPHID_KEEPALIVE_STATUS.upNeeded),
      );

      const credId = new Uint8Array(randomBytes(32));
      let privateKeyPem: string;
      let cosePublicKey: ReadonlyMap<number | string, CborValue>;
      if (preferredAlg === -8) {
        const kp = generateKeyPairSync("ed25519");
        privateKeyPem = kp.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
        const jwk = kp.publicKey.export({ format: "jwk" });
        cosePublicKey = cborMap([
          [1, 1],
          [3, -8],
          [-1, 6],
          [-2, new Uint8Array(Buffer.from(jwk.x!, "base64url"))],
        ]);
      } else {
        const kp = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
        privateKeyPem = kp.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
        const jwk = kp.publicKey.export({ format: "jwk" });
        cosePublicKey = cborMap([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, new Uint8Array(Buffer.from(jwk.x!, "base64url"))],
          [-3, new Uint8Array(Buffer.from(jwk.y!, "base64url"))],
        ]);
      }

      const cred: StoredCredential = {
        id: credId,
        rpId,
        userId: asCborBytes(user.get("id"))!,
        userName: asCborString(user.get("name")) ?? "",
        userDisplayName: asCborString(user.get("displayName")) ?? "",
        alg: preferredAlg,
        privateKeyPem,
        cosePublicKey,
        resident: asCborBoolean(options?.get("rk")) === true,
        signCount: 0,
      };
      this.#credentials.push(cred);

      const rpIdHash = new Uint8Array(createHash("sha256").update(rpId).digest());
      const coseBytes = encodeCbor(cosePublicKey);
      const authData = new Uint8Array(
        32 + 1 + 4 + 16 + 2 + credId.byteLength + coseBytes.byteLength,
      );
      authData.set(rpIdHash, 0);
      authData[32] = 0x41 | (pinUvAuthParam !== undefined ? 0x04 : 0); // UP | AT | (UV)
      authData.fill(0x55, 37, 53); // non-zero AAGUID
      new DataView(authData.buffer).setUint16(53, credId.byteLength, false);
      authData.set(credId, 55);
      authData.set(coseBytes, 55 + credId.byteLength);

      this.#replyCbor(
        CTAP2_STATUS.ok,
        cborMap([
          [1, "packed"],
          [2, authData],
          [
            3,
            cborMap([
              ["alg", preferredAlg],
              ["sig", Uint8Array.of(1, 2, 3)],
            ]),
          ],
        ]),
      );
      return;
    }

    if (cmd === CTAP2_CMD.getAssertion) {
      const req = asCborMap(decodeCbor(body))!;
      const rpId = asCborString(req.get(1))!;
      const clientDataHash = asCborBytes(req.get(2))!;
      const allowList = asCborArray(req.get(3)) ?? [];
      const options = asCborMap(req.get(5));
      const pinUvAuthParam = asCborBytes(req.get(6));
      const pinUvAuthProtocol = asCborNumber(req.get(7));
      const up = asCborBoolean(options?.get("up")) !== false;

      if (
        this.#maxCredentialCountInList !== undefined &&
        allowList.length > this.#maxCredentialCountInList
      ) {
        this.#replyCbor(CTAP2_STATUS.requestTooLarge);
        return;
      }

      const matches =
        allowList.length > 0
          ? this.#credentials.filter(
              (c) =>
                c.rpId === rpId &&
                allowList.some((entry) => {
                  const id = asCborBytes(asCborMap(entry)?.get("id"));
                  return id !== undefined && Buffer.from(c.id).equals(id);
                }),
            )
          : this.#credentials.filter((c) => c.rpId === rpId && c.resident);

      if (!up) {
        if (this.#silentProbeStatus !== undefined) {
          this.#replyCbor(this.#silentProbeStatus);
          return;
        }
        if (this.#silentProbeRequiresAuth && this.#pin !== undefined) {
          if (pinUvAuthParam === undefined) {
            this.#replyCbor(CTAP2_STATUS.puatRequired);
            return;
          }
          if (!this.#verifyPinParam(pinUvAuthProtocol, pinUvAuthParam, clientDataHash, 0x02)) {
            this.#replyCbor(CTAP2_STATUS.pinAuthInvalid);
            return;
          }
        }
        this.#replyCbor(matches.length > 0 ? CTAP2_STATUS.ok : CTAP2_STATUS.noCredentials);
        return;
      }

      if (this.#interactiveGetAssertionStatus !== undefined) {
        this.#replyCbor(this.#interactiveGetAssertionStatus);
        return;
      }

      if (this.#pin !== undefined) {
        if (pinUvAuthParam === undefined) {
          this.#replyCbor(CTAP2_STATUS.puatRequired);
          return;
        }
        if (!this.#verifyPinParam(pinUvAuthProtocol, pinUvAuthParam, clientDataHash, 0x02)) {
          this.#replyCbor(CTAP2_STATUS.pinAuthInvalid);
          return;
        }
      }

      if (matches.length === 0) {
        this.#replyCbor(CTAP2_STATUS.noCredentials);
        return;
      }

      this.#enqueueMessage(
        this.#cid,
        CTAPHID_CMD.keepalive,
        Uint8Array.of(CTAPHID_KEEPALIVE_STATUS.upNeeded),
      );
      this.#lastClientDataHash = clientDataHash;
      this.#pendingAssertions = matches.slice(1);
      this.#replyAssertion(matches[0]!, matches.length, pinUvAuthParam !== undefined);
      return;
    }

    if (cmd === CTAP2_CMD.getNextAssertion) {
      const next = this.#pendingAssertions.shift();
      if (next === undefined) {
        this.#replyCbor(CTAP2_STATUS.noCredentials);
        return;
      }
      this.#replyAssertion(next, undefined, this.#pin !== undefined);
    }
  }

  #replyAssertion(cred: StoredCredential, totalCount: number | undefined, uv: boolean): void {
    cred.signCount += 1;
    const authData = new Uint8Array(37);
    authData.set(createHash("sha256").update(cred.rpId).digest(), 0);
    authData[32] = 0x01 | (uv ? 0x04 : 0);
    new DataView(authData.buffer).setUint32(33, cred.signCount, false);
    const toSign = Buffer.concat([authData, this.#lastClientDataHash]);
    const signature =
      cred.alg === -8
        ? new Uint8Array(sign(null, toSign, cred.privateKeyPem))
        : new Uint8Array(sign("sha256", toSign, cred.privateKeyPem));
    this.#replyCbor(
      CTAP2_STATUS.ok,
      cborMap([
        [
          1,
          cborMap([
            ["id", cred.id],
            ["type", "public-key"],
          ]),
        ],
        [2, authData],
        [3, signature],
        [
          4,
          cborMap([
            ["id", cred.userId],
            ["name", cred.userName],
            ["displayName", cred.userDisplayName],
          ]),
        ],
        [5, totalCount !== undefined && totalCount > 1 ? totalCount : undefined],
      ]),
    );
  }

  #dispatchU2f(apdu: Uint8Array): void {
    const ins = apdu[1];
    const p1 = apdu[2];
    const dataLen = ((apdu[5] ?? 0) << 8) | (apdu[6] ?? 0);
    const data = apdu.subarray(7, 7 + dataLen);
    const replySw = (body: Uint8Array, sw: number) => {
      const out = new Uint8Array(body.byteLength + 2);
      out.set(body, 0);
      out[body.byteLength] = (sw >>> 8) & 0xff;
      out[body.byteLength + 1] = sw & 0xff;
      this.#enqueueMessage(this.#cid, CTAPHID_CMD.msg, out);
    };
    if (ins === 0x02) {
      const challengeHash = data.subarray(0, 32);
      const appHash = data.subarray(32, 64);
      const khLen = data[64] ?? 0;
      const keyHandle = data.subarray(65, 65 + khLen);
      const stored = this.#u2fCredentials.get(Buffer.from(keyHandle).toString("hex"));
      if (stored === undefined || !Buffer.from(stored.appHash).equals(appHash)) {
        replySw(new Uint8Array(0), 0x6a80);
        return;
      }
      if (p1 === 0x07) {
        replySw(new Uint8Array(0), 0x6985);
        return;
      }
      this.#u2fTouchCount += 1;
      if (this.#u2fTouchCount === 1) {
        // First enforce-UP poll asks for touch; second succeeds.
        replySw(new Uint8Array(0), 0x6985);
        return;
      }
      const counter = new Uint8Array(4);
      new DataView(counter.buffer).setUint32(0, 7, false);
      const toSign = Buffer.concat([appHash, Uint8Array.of(0x01), counter, challengeHash]);
      const sig = new Uint8Array(sign("sha256", toSign, stored.privateKeyPem));
      const body = new Uint8Array(5 + sig.byteLength);
      body[0] = 0x01;
      body.set(counter, 1);
      body.set(sig, 5);
      replySw(body, 0x9000);
    }
  }
}

function callbacks(overrides: Partial<FidoCeremonyCallbacks> = {}): FidoCeremonyCallbacks {
  return {
    onTouchNeeded: vi.fn(),
    onProcessing: vi.fn(),
    requestPin: vi.fn<FidoCeremonyCallbacks["requestPin"]>(async () => ({
      status: "submitted",
      pin: "123456",
    })),
    selectAccount: vi.fn<FidoCeremonyCallbacks["selectAccount"]>(async () => ({
      status: "selected",
      index: 0,
    })),
    ...overrides,
  };
}

describe("FIDO2 CTAP2 & U2F protocol engine", () => {
  it.each([1, 2] as const)(
    "registers and signs in with a PIN-protected discoverable passkey using ClientPIN Protocol %i and verifies real signatures",
    async (pinProtocol) => {
      const key = new VirtualFidoAuthenticator({ pin: "246810", pinProtocol });
      const session = await CtapHidSession.open(key.channel());
      const cb = callbacks({
        requestPin: vi
          .fn<FidoCeremonyCallbacks["requestPin"]>()
          // Wrong PIN first to verify retry feedback, then right PIN.
          .mockResolvedValueOnce({ status: "submitted", pin: "000000" })
          .mockResolvedValueOnce({ status: "submitted", pin: "246810" })
          .mockResolvedValueOnce({ status: "submitted", pin: "246810" }),
      });

      const registered = await fidoRegister(
        session,
        {
          origin: "https://www.npmjs.com",
          rpId: "npmjs.com",
          rpName: "npm",
          challenge: new Uint8Array([1, 2, 3, 4]),
          user: { id: new Uint8Array([9, 8, 7]), name: "henrik", displayName: "Henrik" },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          excludeCredentials: [],
          residentKey: "required",
          userVerification: "required",
          attestation: "none",
          credProps: true,
        },
        cb,
      );
      expect(registered.status).toBe("ok");
      if (registered.status !== "ok") return;
      expect(cb.onTouchNeeded).toHaveBeenCalledWith("touch");
      expect(cb.requestPin).toHaveBeenNthCalledWith(1, {
        mode: "enter",
        minLength: 4,
        retriesRemaining: 8,
      });
      expect(cb.requestPin).toHaveBeenNthCalledWith(2, {
        mode: "enter",
        minLength: 4,
        retriesRemaining: 7,
        error: "invalid-pin",
      });
      expect(registered.credential.authenticatorAttachment).toBe("cross-platform");
      expect(registered.credential.publicKeyAlgorithm).toBe(-7);
      expect(registered.credential.extensions).toEqual({ credProps: { rk: true } });
      // Attestation "none" strips AAGUID and attestation statement.
      const attObj = asCborMap(
        decodeCbor(
          new Uint8Array(Buffer.from(registered.credential.attestationObject, "base64url")),
        ),
      );
      expect(asCborString(attObj?.get("fmt"))).toBe("none");
      const authData = new Uint8Array(
        Buffer.from(registered.credential.authenticatorData, "base64url"),
      );
      expect(Array.from(authData.subarray(37, 53))).toEqual(Array.from({ length: 16 }, () => 0));

      // Sign in with an empty allowCredentials list (discoverable passkey).
      const signed = await fidoSignIn(
        session,
        {
          origin: "https://www.npmjs.com",
          rpId: "npmjs.com",
          challenge: new Uint8Array([5, 6, 7, 8]),
          allowCredentials: [],
          userVerification: "preferred",
        },
        cb,
      );
      expect(signed.status).toBe("ok");
      if (signed.status !== "ok") return;
      expect(signed.credential.credentialId).toBe(registered.credential.credentialId);
      expect(signed.credential.userHandle).toBe(Buffer.from([9, 8, 7]).toString("base64url"));

      // Cryptographically verify the assertion signature against the exported SPKI key.
      const spki = createPublicKey({
        key: Buffer.from(registered.credential.publicKey, "base64url"),
        format: "der",
        type: "spki",
      });
      const signedAuthData = Buffer.from(signed.credential.authenticatorData, "base64url");
      const clientDataHash = createHash("sha256")
        .update(Buffer.from(signed.credential.clientDataJSON, "base64url"))
        .digest();
      const signature = Buffer.from(signed.credential.signature, "base64url");
      expect(
        verify("sha256", Buffer.concat([signedAuthData, clientDataHash]), spki, signature),
      ).toBe(true);
    },
  );

  it("supports Ed25519 (-8), multi-account selection, setting an initial PIN, and batched allowCredentials", async () => {
    const key = new VirtualFidoAuthenticator({ maxCredentialCountInList: 2 });
    const session = await CtapHidSession.open(key.channel());
    const cb = callbacks({
      requestPin: vi
        .fn<FidoCeremonyCallbacks["requestPin"]>()
        // Initial setPIN flow when key has no PIN yet and UV is required.
        .mockResolvedValueOnce({ status: "submitted", pin: "778899" })
        // Second registration + sign-in use the newly-set PIN.
        .mockResolvedValue({ status: "submitted", pin: "778899" }),
      selectAccount: vi.fn<FidoCeremonyCallbacks["selectAccount"]>(async () => ({
        status: "selected",
        index: 1,
      })),
    });

    const first = await fidoRegister(
      session,
      {
        origin: "https://github.com",
        rpId: "github.com",
        challenge: new Uint8Array([1]),
        user: { id: new Uint8Array([1]), name: "alice@example.com", displayName: "Alice" },
        pubKeyCredParams: [{ type: "public-key", alg: -8 }],
        excludeCredentials: [],
        residentKey: "required",
        userVerification: "required",
        attestation: "direct",
      },
      cb,
    );
    expect(first.status).toBe("ok");
    if (first.status !== "ok") return;
    expect(first.credential.publicKeyAlgorithm).toBe(-8);

    const second = await fidoRegister(
      session,
      {
        origin: "https://github.com",
        rpId: "github.com",
        challenge: new Uint8Array([2]),
        user: { id: new Uint8Array([2]), name: "bob@example.com", displayName: "Bob" },
        pubKeyCredParams: [{ type: "public-key", alg: -8 }],
        excludeCredentials: [],
        residentKey: "required",
        userVerification: "preferred",
        attestation: "none",
      },
      cb,
    );
    expect(second.status).toBe("ok");
    if (second.status !== "ok") return;

    // Discoverable sign-in finds both accounts and returns the selected second account (Bob).
    const multi = await fidoSignIn(
      session,
      {
        origin: "https://github.com",
        rpId: "github.com",
        challenge: new Uint8Array([3]),
        allowCredentials: [],
        userVerification: "preferred",
      },
      cb,
    );
    expect(multi.status).toBe("ok");
    if (multi.status !== "ok") return;
    expect(cb.selectAccount).toHaveBeenCalledWith([
      {
        credentialId: first.credential.credentialId,
        displayName: "Alice",
        name: "alice@example.com",
      },
      { credentialId: second.credential.credentialId, displayName: "Bob", name: "bob@example.com" },
    ]);
    expect(multi.credential.credentialId).toBe(second.credential.credentialId);

    // Batched allowCredentials (> maxCredentialCountInList=2) finds the credential in chunk 2.
    const batched = await fidoSignIn(
      session,
      {
        origin: "https://github.com",
        rpId: "github.com",
        challenge: new Uint8Array([4]),
        allowCredentials: [
          { type: "public-key", id: new Uint8Array(16).fill(1) },
          { type: "public-key", id: new Uint8Array(16).fill(2) },
          {
            type: "public-key",
            id: new Uint8Array(Buffer.from(first.credential.credentialId, "base64url")),
          },
        ],
        userVerification: "preferred",
      },
      cb,
    );
    expect(batched.status).toBe("ok");
    if (batched.status !== "ok") return;
    expect(batched.credential.credentialId).toBe(first.credential.credentialId);
  });

  it("falls back to CTAP1/U2F with appid extension for legacy security key credentials", async () => {
    const key = new VirtualFidoAuthenticator({
      pin: "1234",
      supportsCbor: true,
      supportsU2f: true,
    });
    const keyHandle = new Uint8Array(64).fill(0x42);
    const { publicKeyDer } = key.addU2fCredential(
      "https://github.com/u2f/trusted_facets",
      keyHandle,
    );
    const session = await CtapHidSession.open(key.channel());
    const cb = callbacks();

    const signed = await fidoSignIn(
      session,
      {
        origin: "https://github.com",
        rpId: "github.com",
        challenge: new Uint8Array([9, 9, 9]),
        allowCredentials: [{ type: "public-key", id: keyHandle }],
        userVerification: "discouraged",
        appid: "https://github.com/u2f/trusted_facets",
      },
      cb,
    );
    expect(signed.status).toBe("ok");
    if (signed.status !== "ok") return;
    expect(signed.credential.extensions).toEqual({ appid: true });
    // PIN was never requested because CTAP2 probe returned NO_CREDENTIALS and U2F fallback ran.
    expect(cb.requestPin).not.toHaveBeenCalled();

    const spki = createPublicKey({ key: publicKeyDer, format: "der", type: "spki" });
    const authData = Buffer.from(signed.credential.authenticatorData, "base64url");
    const clientDataHash = createHash("sha256")
      .update(Buffer.from(signed.credential.clientDataJSON, "base64url"))
      .digest();
    expect(
      verify(
        "sha256",
        Buffer.concat([authData, clientDataHash]),
        spki,
        Buffer.from(signed.credential.signature, "base64url"),
      ),
    ).toBe(true);
  });

  it("batches allowCredentials to stay within maxMsgSize even when maxCredentialCountInList is absent", async () => {
    const key = new VirtualFidoAuthenticator({ maxMsgSize: 1024 });
    const firstId = new Uint8Array(600).fill(0xaa);
    const secondId = new Uint8Array(600).fill(0xbb);
    key.addCtap2Credential("npmjs.com", secondId);
    const session = await CtapHidSession.open(key.channel());

    const signed = await fidoSignIn(
      session,
      {
        origin: "https://www.npmjs.com",
        rpId: "npmjs.com",
        challenge: new Uint8Array([7, 7, 7]),
        allowCredentials: [
          { type: "public-key", id: firstId },
          { type: "public-key", id: secondId },
        ],
        userVerification: "discouraged",
      },
      callbacks(),
    );
    expect(signed.status).toBe("ok");
    if (signed.status !== "ok") return;
    expect(signed.credential.credentialId).toBe(Buffer.from(secondId).toString("base64url"));
  });

  it("refuses U2F-only registration with NotSupportedError when pubKeyCredParams excludes ES256 (-7)", async () => {
    const key = new VirtualFidoAuthenticator({ supportsCbor: false, supportsU2f: true });
    const session = await CtapHidSession.open(key.channel());
    const cb = callbacks();

    const result = await fidoRegister(
      session,
      {
        origin: "https://example.com",
        rpId: "example.com",
        challenge: new Uint8Array([1, 2, 3]),
        user: { id: new Uint8Array([1]), name: "user" },
        pubKeyCredParams: [{ type: "public-key", alg: -257 }],
        excludeCredentials: [],
        residentKey: "discouraged",
        userVerification: "discouraged",
        attestation: "none",
      },
      cb,
    );
    expect(result).toEqual({ status: "error", name: "NotSupportedError" });
    expect(cb.onTouchNeeded).not.toHaveBeenCalled();
  });

  it("tries all inconclusive allowCredentials batches after PIN verification when silent probes are rejected", async () => {
    const key = new VirtualFidoAuthenticator({
      pin: "135790",
      alwaysUv: true,
      silentProbeStatus: CTAP2_STATUS.puatRequired,
      maxCredentialCountInList: 1,
    });
    const firstId = new Uint8Array(16).fill(0x11);
    const secondId = new Uint8Array(16).fill(0x22);
    const thirdId = new Uint8Array(16).fill(0x33);
    key.addCtap2Credential("npmjs.com", thirdId);
    const session = await CtapHidSession.open(key.channel());
    const cb = callbacks({
      requestPin: vi.fn<FidoCeremonyCallbacks["requestPin"]>(async () => ({
        status: "submitted",
        pin: "135790",
      })),
    });

    const signed = await fidoSignIn(
      session,
      {
        origin: "https://www.npmjs.com",
        rpId: "npmjs.com",
        challenge: new Uint8Array([4, 5, 6]),
        allowCredentials: [
          { type: "public-key", id: firstId },
          { type: "public-key", id: secondId },
          { type: "public-key", id: thirdId },
        ],
        userVerification: "required",
      },
      cb,
    );
    expect(signed.status).toBe("ok");
    if (signed.status !== "ok") return;
    expect(signed.credential.credentialId).toBe(Buffer.from(thirdId).toString("base64url"));
    // PIN token is acquired once and reused across inconclusive batches.
    expect(cb.requestPin).toHaveBeenCalledTimes(1);
  });

  it("tries all inconclusive allowCredentials batches when silent up=false probing is unsupported", async () => {
    const key = new VirtualFidoAuthenticator({
      supportsU2f: false,
      silentProbeStatus: CTAP2_STATUS.unsupportedOption,
      maxCredentialCountInList: 1,
    });
    const firstId = new Uint8Array(16).fill(0x44);
    const secondId = new Uint8Array(16).fill(0x55);
    key.addCtap2Credential("example.com", secondId);
    const session = await CtapHidSession.open(key.channel());

    const signed = await fidoSignIn(
      session,
      {
        origin: "https://example.com",
        rpId: "example.com",
        challenge: new Uint8Array([7, 8, 9]),
        allowCredentials: [
          { type: "public-key", id: firstId },
          { type: "public-key", id: secondId },
        ],
        userVerification: "discouraged",
      },
      callbacks(),
    );
    expect(signed.status).toBe("ok");
    if (signed.status !== "ok") return;
    expect(signed.credential.credentialId).toBe(Buffer.from(secondId).toString("base64url"));

    // When no batch matches, returns no-credentials after checking every inconclusive batch.
    const missed = await fidoSignIn(
      session,
      {
        origin: "https://example.com",
        rpId: "example.com",
        challenge: new Uint8Array([10, 11, 12]),
        allowCredentials: [
          { type: "public-key", id: new Uint8Array(16).fill(0x66) },
          { type: "public-key", id: new Uint8Array(16).fill(0x77) },
        ],
        userVerification: "discouraged",
      },
      callbacks(),
    );
    expect(missed).toEqual({ status: "no-credentials" });
  });

  it("enforces batched excludeCredentials via authenticated silent probes when unauthenticated up=false is rejected", async () => {
    const key = new VirtualFidoAuthenticator({
      pin: "445566",
      alwaysUv: true,
      silentProbeRequiresAuth: true,
      maxCredentialCountInList: 1,
    });
    const excludedId = new Uint8Array(16).fill(0x99);
    key.addCtap2Credential("npmjs.com", excludedId);
    const session = await CtapHidSession.open(key.channel());
    const cb = callbacks({
      requestPin: vi.fn<FidoCeremonyCallbacks["requestPin"]>(async () => ({
        status: "submitted",
        pin: "445566",
      })),
    });

    // Matching credential in batch #3 must reject registration with InvalidStateError.
    const rejected = await fidoRegister(
      session,
      {
        origin: "https://www.npmjs.com",
        rpId: "npmjs.com",
        challenge: new Uint8Array([1, 2, 3]),
        user: { id: new Uint8Array([1]), name: "user" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        excludeCredentials: [
          { type: "public-key", id: new Uint8Array(16).fill(0x11) },
          { type: "public-key", id: new Uint8Array(16).fill(0x22) },
          { type: "public-key", id: excludedId },
        ],
        residentKey: "discouraged",
        userVerification: "preferred",
        attestation: "none",
      },
      cb,
    );
    expect(rejected).toEqual({ status: "error", name: "InvalidStateError" });
    expect(cb.requestPin).toHaveBeenCalledTimes(1);

    // When none of the batched exclusions match, registration proceeds using the MC|GA token.
    const created = await fidoRegister(
      session,
      {
        origin: "https://www.npmjs.com",
        rpId: "npmjs.com",
        challenge: new Uint8Array([4, 5, 6]),
        user: { id: new Uint8Array([2]), name: "user2" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        excludeCredentials: [
          { type: "public-key", id: new Uint8Array(16).fill(0x11) },
          { type: "public-key", id: new Uint8Array(16).fill(0x22) },
        ],
        residentKey: "discouraged",
        userVerification: "preferred",
        attestation: "none",
      },
      cb,
    );
    expect(created.status).toBe("ok");
    expect(cb.requestPin).toHaveBeenCalledTimes(2);
  });

  it("enforces batched excludeCredentials interactively or inline when up=false is unsupported, and fails closed on probe error", async () => {
    const firstId = new Uint8Array(16).fill(0xaa);
    const secondId = new Uint8Array(16).fill(0xbb);

    // Excluded credential in batch #1 (checked interactively via up=true).
    const keyFirst = new VirtualFidoAuthenticator({
      silentProbeStatus: CTAP2_STATUS.unsupportedOption,
      maxCredentialCountInList: 1,
    });
    keyFirst.addCtap2Credential("example.com", firstId);
    const sessionFirst = await CtapHidSession.open(keyFirst.channel());
    const rejectedFirst = await fidoRegister(
      sessionFirst,
      {
        origin: "https://example.com",
        rpId: "example.com",
        challenge: new Uint8Array([1, 2, 3]),
        user: { id: new Uint8Array([1]), name: "user" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        excludeCredentials: [
          { type: "public-key", id: firstId },
          { type: "public-key", id: secondId },
        ],
        residentKey: "discouraged",
        userVerification: "discouraged",
        attestation: "none",
      },
      callbacks(),
    );
    expect(rejectedFirst).toEqual({ status: "error", name: "InvalidStateError" });

    // Excluded credential in batch #2 (offloaded inline into makeCredential's excludeList).
    const keySecond = new VirtualFidoAuthenticator({
      silentProbeStatus: CTAP2_STATUS.unsupportedOption,
      maxCredentialCountInList: 1,
    });
    keySecond.addCtap2Credential("example.com", secondId);
    const sessionSecond = await CtapHidSession.open(keySecond.channel());
    const rejectedSecond = await fidoRegister(
      sessionSecond,
      {
        origin: "https://example.com",
        rpId: "example.com",
        challenge: new Uint8Array([4, 5, 6]),
        user: { id: new Uint8Array([1]), name: "user" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        excludeCredentials: [
          { type: "public-key", id: firstId },
          { type: "public-key", id: secondId },
        ],
        residentKey: "discouraged",
        userVerification: "discouraged",
        attestation: "none",
      },
      callbacks(),
    );
    expect(rejectedSecond).toEqual({ status: "error", name: "InvalidStateError" });

    // If an unresolved exclusion batch cannot be verified, fail closed instead of creating.
    const keyFailClosed = new VirtualFidoAuthenticator({
      silentProbeStatus: CTAP2_STATUS.unsupportedOption,
      interactiveGetAssertionStatus: CTAP2_STATUS.operationDenied,
      maxCredentialCountInList: 1,
    });
    const sessionFailClosed = await CtapHidSession.open(keyFailClosed.channel());
    const refused = await fidoRegister(
      sessionFailClosed,
      {
        origin: "https://example.com",
        rpId: "example.com",
        challenge: new Uint8Array([7, 8, 9]),
        user: { id: new Uint8Array([1]), name: "user" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        excludeCredentials: [
          { type: "public-key", id: firstId },
          { type: "public-key", id: secondId },
        ],
        residentKey: "discouraged",
        userVerification: "discouraged",
        attestation: "none",
      },
      callbacks(),
    );
    expect(refused).toEqual({ status: "error", name: "NotAllowedError" });
  });
});
