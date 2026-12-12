import {
  decodeHostAnswer,
  ShipApprovalResult,
  ShipBuildResult,
  ShipReceiptList,
  ShipResult,
  type ShipApprovalRequest,
  type ShipBuildRequest,
  type ShipCommand,
  type ShipReceipt,
  type ShipTarget,
} from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";

export interface ShipClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface ShipClient {
  targets(signal?: AbortSignal): Promise<ReadonlyArray<ShipTarget>>;
  receipts?(targetId?: string, signal?: AbortSignal): Promise<ReadonlyArray<ShipReceipt>>;
  observeBuild?(request: ShipBuildRequest, signal?: AbortSignal): Promise<ShipBuildResult>;
  approve?(request: ShipApprovalRequest, signal?: AbortSignal): Promise<ShipApprovalResult>;
  execute(command: ShipCommand, signal?: AbortSignal): Promise<ShipResult>;
  subscribeTargetsChanged?(listener: (targets: ReadonlyArray<ShipTarget>) => void): () => void;
}

export class ShipClientFailure extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ShipClientFailure";
    this.status = status;
  }
}

/**
 * Client for the host's publication surface.
 *
 * The host decides everything: which destinations exist, whether this build may
 * be published, and what a refusal says. A refusal arrives as a typed result
 * rather than an exception, because "that approval was for something else" is
 * something a person reads.
 */
export function createShipClient(options: ShipClientOptions): ShipClient {
  const fetch = bindFetchPort(options.fetch);
  const targetListeners = new Set<(targets: ReadonlyArray<ShipTarget>) => void>();

  const notifyTargets = (targets: ReadonlyArray<ShipTarget>) => {
    for (const listener of targetListeners) listener(targets);
  };

  const fetchTargets = async (signal?: AbortSignal): Promise<ReadonlyArray<ShipTarget>> => {
    const body = await send(
      fetch,
      new URL("/api/ship/targets", options.baseUrl).toString(),
      {
        method: "GET",
        headers: { "x-octant-window-capability": options.windowCapability },
        ...(signal === undefined ? {} : { signal }),
      },
      "Delivery destinations could not be loaded.",
    );
    const result = decodeHostAnswer(ShipResult)({
      kind: "ship-targets",
      targets: (body as { targets?: unknown }).targets ?? [],
    });
    return result.kind === "ship-targets" ? result.targets : [];
  };

  return {
    targets: fetchTargets,

    async receipts(targetId, signal) {
      const url = new URL("/api/ship/receipts", options.baseUrl);
      if (targetId !== undefined && targetId.length > 0) {
        url.searchParams.set("targetId", targetId);
      }
      const body = await send(
        fetch,
        url.toString(),
        {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
          ...(signal === undefined ? {} : { signal }),
        },
        "Delivery receipts could not be loaded.",
      );
      return decodeHostAnswer(ShipReceiptList)(body).receipts;
    },

    async observeBuild(request, signal) {
      const body = await send(
        fetch,
        new URL("/api/ship/builds", options.baseUrl).toString(),
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": options.windowCapability,
          },
          body: JSON.stringify(request),
          ...(signal === undefined ? {} : { signal }),
        },
        "Build observation failed.",
      );
      return decodeHostAnswer(ShipBuildResult)(body);
    },

    async approve(request, signal) {
      const body = await send(
        fetch,
        new URL("/api/ship/approvals", options.baseUrl).toString(),
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": options.windowCapability,
          },
          body: JSON.stringify(request),
          ...(signal === undefined ? {} : { signal }),
        },
        "Delivery approval failed.",
      );
      return decodeHostAnswer(ShipApprovalResult)(body);
    },

    async execute(command, signal) {
      const body = await send(
        fetch,
        new URL("/api/ship/commands", options.baseUrl).toString(),
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": options.windowCapability,
          },
          body: JSON.stringify(command),
          ...(signal === undefined ? {} : { signal }),
        },
        "Delivery command failed.",
      );
      const result = decodeHostAnswer(ShipResult)(body);
      if (result.kind === "ship-targets" && targetListeners.size > 0) {
        void fetchTargets().then(notifyTargets, () => undefined);
      }
      return result;
    },

    subscribeTargetsChanged(listener) {
      targetListeners.add(listener);
      return () => {
        targetListeners.delete(listener);
      };
    },
  };
}

async function send(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  unavailableMessage: string,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ShipClientFailure(unavailableMessage, 0);
  }
  const body = (await response.json().catch(() => ({}))) as unknown;
  if (!response.ok) {
    const message = (body as { error?: unknown }).error;
    throw new ShipClientFailure(
      typeof message === "string" ? message : unavailableMessage,
      response.status,
    );
  }
  return body;
}
