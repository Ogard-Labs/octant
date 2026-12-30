// The SSH login reports a listener pin. A fresh signed challenge binds that
// listener to a computer identity before installation or maintenance succeeds.

import { randomBytes } from "node:crypto";
import { Schema } from "effect";
import { remoteListenerOrigin } from "@octant/domain";
import type { InstalledComputerIdentity } from "@octant/contracts/shield-servers";
import { HubMemberId, decodeHostAnswer } from "@octant/contracts";
import { HOST_HELLO_CLIENT_NONCE_PARAMETER, HostHelloV1 } from "@octant/contracts/remote-access";
import type { MemberHelloReading } from "../shield/memberUpkeep";
import { digestFromListenerPin, listenerPinFromDigest } from "./hubCrypto";
import { originIsPrivate } from "./privateListenerReading";
import { helloIsProven } from "./signedHello";
import type { HubTransport } from "./pinnedHubTransport";

/** An installed computer as it was added: where it listens, its pin, and its identity key. */
export interface InstalledComputerListener {
  readonly memberId: string;
  readonly origin: string;
  readonly pin: string;
  readonly identityKeyFingerprint: string;
}

export async function readMemberHello(input: {
  readonly member: InstalledComputerListener;
  readonly transport: HubTransport;
  readonly now: () => number;
}): Promise<MemberHelloReading> {
  const { member } = input;
  const hello = await readPinnedHello({ ...input, origin: member.origin, pin: member.pin });
  if ("status" in hello) return hello;
  if (
    hello.hostKeyFingerprint !== member.identityKeyFingerprint ||
    String(hello.hostId) !== String(member.memberId)
  )
    return { status: "unproven" };
  return {
    status: "read",
    buildVersion: hello.serverBuildVersion,
    protocolRange: hello.supportedProtocolRange,
  };
}

export async function identifyInstalledComputer(input: {
  readonly address: string;
  readonly port: number;
  readonly output: string;
  readonly version: string;
  readonly transport: HubTransport;
  readonly now: () => number;
  readonly protocolVersion: number;
}): Promise<InstalledComputerIdentity | undefined> {
  const origin = remoteListenerOrigin(input.address, input.port);
  if (!originIsPrivate(origin)) return;
  const lines = input.output.split(/\r?\n/);
  const pins = lines.filter((line) => line.startsWith("Key pin "));
  const origins = lines.filter((line) => line.startsWith("Origin "));
  const pin = pins[0]?.slice(8);
  const digest = pin && digestFromListenerPin(pin);
  if (
    origins.length !== 1 ||
    origins[0] !== "Origin " + origin ||
    pins.length !== 1 ||
    !pin ||
    !digest ||
    listenerPinFromDigest(digest) !== pin
  )
    return;
  const hello = await readPinnedHello({ ...input, origin, pin });
  if (
    "status" in hello ||
    hello.serverBuildVersion !== input.version ||
    hello.supportedProtocolRange.min > input.protocolVersion ||
    hello.supportedProtocolRange.max < input.protocolVersion
  )
    return;
  return {
    hostId: Schema.decodeUnknownSync(HubMemberId)(hello.hostId),
    fingerprint: hello.hostKeyFingerprint,
    pin,
  };
}

async function readPinnedHello(input: {
  readonly origin: string;
  readonly pin: string;
  readonly transport: HubTransport;
  readonly now: () => number;
}): Promise<HostHelloV1 | { readonly status: "unreachable" | "unproven" }> {
  const clientNonce = randomBytes(32).toString("base64url");
  const url = new URL("/api/remote/hello", input.origin);
  url.searchParams.set(HOST_HELLO_CLIENT_NONCE_PARAMETER, clientNonce);
  let body: unknown;
  try {
    const response = await input.transport({ origin: input.origin, pin: input.pin })(
      url.toString(),
      { signal: AbortSignal.timeout(10_000) },
    );
    if (!response.ok) return { status: "unreachable" };
    body = await response.json();
  } catch {
    return { status: "unreachable" };
  }
  let hello: HostHelloV1;
  try {
    hello = decodeHostAnswer(HostHelloV1)(body);
  } catch {
    return { status: "unproven" };
  }
  if (hello.remoteOrigin !== input.origin || !helloIsProven(hello, clientNonce, input.now())) {
    return { status: "unproven" };
  }
  return hello;
}
