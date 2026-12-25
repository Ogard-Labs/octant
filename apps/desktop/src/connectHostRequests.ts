// What main asks this app's own host about Octant Connect. The host holds the
// app's Connect key, so it signs the first message of a connection and asks
// another of the person's computers to add this app. The window only says which
// computer it means: the certificate pin that comes back is kept by main, never
// taken from a window. Rules: docs/design/octant-connect.md.

import type { ConnectOpening } from "@octant/client-runtime/connect-tunnel";
import type { PairedComputerIdentity } from "@octant/contracts/desktop-bridge";
import {
  CONNECT_HOST_ROUTES,
  decodeConnectHostOpenAnswer,
  decodeConnectHostStatus,
} from "@octant/contracts/octant-connect";
import {
  decodeConnectHostAddAnswer,
  type ConnectHostAddAnswer,
} from "@octant/contracts/octant-connect-circle";
import { connectRoleMay } from "@octant/domain/octant-connect-policy";
import type { HubAdministrationControlRuntime } from "./hubAdministrationControls";

const TIMEOUT_MS = 5_000;
/** The host asks the other computer, which has fifteen seconds to answer. */
const ADD_TIMEOUT_MS = 25_000;
/** A sign-in or sign-out is noticed this soon. */
const SIGNED_IN_FRESH_MS = 5_000;

async function askHost<Answer>(
  runtime: HubAdministrationControlRuntime,
  request: { readonly path: string; readonly body?: unknown; readonly timeoutMs?: number },
  decode: (value: unknown) => Answer,
): Promise<Answer | undefined> {
  const { body, path, timeoutMs } = request;
  const response = await runtime.fetch(new URL(path, runtime.serverUrl), {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs ?? TIMEOUT_MS),
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      "x-octant-desktop-secret": runtime.desktopBridgeSecret,
      "x-octant-window-capability": runtime.windowCapability,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return response.status === 200 ? decode(await response.json()) : undefined;
}

/** Undefined while this app is signed in to no Connect service, or its host does not answer. */
export async function askConnectOpening(
  runtime: HubAdministrationControlRuntime,
  pairing: PairedComputerIdentity & { readonly hostId: string },
): Promise<ConnectOpening | undefined> {
  const { hostId, identityFingerprint, pairingKeyFingerprint } = pairing;
  const answer = await askHost(
    runtime,
    {
      path: CONNECT_HOST_ROUTES.open,
      body: { hostId, identityFingerprint, pairingKeyFingerprint },
    },
    decodeConnectHostOpenAnswer,
  );
  return answer?.status === "ok"
    ? { address: answer.connectAddress, hello: answer.hello }
    : undefined;
}

/** Has one of the person's computers add this app under a key the window made for it. */
export async function askConnectToAdd(
  runtime: HubAdministrationControlRuntime,
  request: { readonly hostId: string; readonly devicePublicKey: string },
): Promise<ConnectHostAddAnswer> {
  const { devicePublicKey, hostId } = request;
  try {
    const answer = await askHost(
      runtime,
      {
        path: CONNECT_HOST_ROUTES.addComputer,
        body: { hostId, devicePublicKey },
        timeoutMs: ADD_TIMEOUT_MS,
      },
      decodeConnectHostAddAnswer,
    );
    return answer ?? { status: "refused", kind: "unreachable" };
  } catch {
    return { status: "refused", kind: "unreachable" };
  }
}

/**
 * The sign-in this app may go through Octant Connect under now, told from any
 * other, so a computer that is out of reach is not said to have failed there
 * while the app is signed out. Every request shares one answer for a few seconds.
 */
export function createConnectSignInLook(
  now: () => number = Date.now,
): (runtime: () => HubAdministrationControlRuntime) => Promise<string | undefined> {
  let looked: { readonly at: number; readonly signIn: Promise<string | undefined> } | undefined;
  const look = async (
    runtime: () => HubAdministrationControlRuntime,
  ): Promise<string | undefined> => {
    try {
      const status = await askHost(
        runtime(),
        { path: CONNECT_HOST_ROUTES.status },
        decodeConnectHostStatus,
      );
      const signedIn = status?.signedIn;
      return signedIn !== undefined &&
        signedIn.contact !== "ended" &&
        connectRoleMay(signedIn.role, "open-connection")
        ? `${signedIn.address} ${signedIn.entryId}`
        : undefined;
    } catch {
      return undefined;
    }
  };
  return (runtime) => {
    if (looked === undefined || now() - looked.at >= SIGNED_IN_FRESH_MS) {
      looked = { at: now(), signIn: look(runtime) };
    }
    return looked.signIn;
  };
}
