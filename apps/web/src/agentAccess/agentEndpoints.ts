import type { PrivateListenerPublicStatus } from "@octant/contracts/desktop-bridge";
import { useEffect, useState } from "react";

const AGENT_MCP_PATH = "/api/agent-access/mcp";

/** An address an app can sign in at: this computer's own, or over Tailscale HTTPS. */
export interface AgentEndpoint {
  readonly id: "this-computer" | "tailscale";
  readonly label: string;
  readonly url: string;
}

/**
 * Where the web app already knows the host's addresses: the local server's
 * own address, the listener's status in a local window, and the address a
 * paired browser reached the host at.
 */
export interface AgentEndpointSources {
  readonly loopbackUrl?: string;
  readonly readListener?: () => Promise<PrivateListenerPublicStatus>;
  readonly pairedOrigin?: string;
}

function endpointOf(origin: string): URL | undefined {
  try {
    return new URL(AGENT_MCP_PATH, origin);
  } catch {
    return undefined;
  }
}

export function loopbackEndpoint(serverUrl: string | undefined): AgentEndpoint | undefined {
  if (serverUrl === undefined) return undefined;
  const url = endpointOf(serverUrl);
  if (
    url === undefined ||
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  ) {
    return undefined;
  }
  return { id: "this-computer", label: "On this computer", url: url.toString() };
}

/** Sign-in works over Tailscale only on the listener's `ts.net` name with its Tailscale certificate. */
export function tailscaleEndpoint(origin: string | null | undefined): AgentEndpoint | undefined {
  if (origin === null || origin === undefined) return undefined;
  const url = endpointOf(origin);
  if (url === undefined || url.protocol !== "https:" || !url.hostname.endsWith(".ts.net")) {
    return undefined;
  }
  return { id: "tailscale", label: "Over Tailscale", url: url.toString() };
}

export function endpointsFromListener(
  status: PrivateListenerPublicStatus,
): AgentEndpoint | undefined {
  return status.state === "ready" &&
    status.exposureClass === "tailscale" &&
    status.certificateSource !== "self-made"
    ? tailscaleEndpoint(status.origin)
    : undefined;
}

/**
 * The addresses an app can sign in at, and whether the listener is known to be
 * off. The host refuses every agent request then, loopback included, because
 * connection codes and the host identity come from the listener; so the
 * loopback address alone does not mean an app can connect.
 */
export function useAgentEndpoints(sources: AgentEndpointSources | undefined): {
  readonly endpoints: ReadonlyArray<AgentEndpoint>;
  readonly listenerOff: boolean;
} {
  const readListener = sources?.readListener;
  const [fromListener, setFromListener] = useState<AgentEndpoint>();
  const [listenerOff, setListenerOff] = useState(false);
  useEffect(() => {
    if (readListener === undefined) return undefined;
    let current = true;
    readListener().then(
      (status) => {
        if (!current) return;
        setFromListener(endpointsFromListener(status));
        setListenerOff(status.state !== "ready");
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [readListener]);
  const paired = tailscaleEndpoint(sources?.pairedOrigin);
  const tailscale = fromListener ?? paired;
  return {
    endpoints: [loopbackEndpoint(sources?.loopbackUrl), tailscale].filter(
      (endpoint) => endpoint !== undefined,
    ),
    listenerOff,
  };
}
