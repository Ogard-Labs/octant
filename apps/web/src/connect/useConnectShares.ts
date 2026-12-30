import { connectSharedRefusalWords } from "@octant/client-runtime/connect-shared-words";
import {
  decodeCanvasId,
  type CanvasDesignAssetsOutcome,
  type CanvasDesignRunOutcome,
  type CanvasVideoTicketOutcome,
} from "@octant/contracts";
import type { CanvasLookFontsOutcome } from "@octant/contracts/canvas-look-fonts";
import {
  decodeConnectSharedHostAnswer,
  decodeConnectSharedHostStatus,
  decodeConnectSharedPageDesignAssetsAnswer,
  decodeConnectSharedPageDesignRunAnswer,
  decodeConnectSharedPageEditAnswer,
  decodeConnectSharedPageGetAnswer,
  decodeConnectSharedPageHistoryAnswer,
  decodeConnectSharedPageLookFontsAnswer,
  decodeConnectSharedPageVideoTicketAnswer,
  type ConnectSharedHostAnswer,
  type ConnectSharedHostCommand,
  type ConnectSharedHostRefusalKind,
  type ConnectSharedHostStatus,
  type ConnectSharedPageDesignAssetsRequest,
  type ConnectSharedPageDesignRunRequest,
  type ConnectSharedPageEditAnswer,
  type ConnectSharedPageEditRequest,
  type ConnectSharedPageGetAnswer,
  type ConnectSharedPageHistoryAnswer,
  type ConnectSharedPageLookFontsRequest,
  type ConnectSharedPageTarget,
  type ConnectSharedPageVideoTicketRequest,
} from "@octant/contracts/connect-shared-host";
import { useEffect, useSyncExternalStore } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import type { HubAdministrationBridge } from "../shell/hostBridge";

type Done = Extract<ConnectSharedHostAnswer, { readonly status: "ok" }>;

export interface ConnectSharesOutcome extends Partial<
  Pick<
    Done,
    | "preview"
    | "share"
    | "code"
    | "list"
    | "numbers"
    | "found"
    | "copied"
    | "begunAnew"
    | "closePreview"
  >
> {
  /** Why it was refused, in words. Absent once done. */
  readonly refused?: string;
  /** Which refusal it was. Absent too when this computer did not answer at all. */
  readonly kind?: ConnectSharedHostRefusalKind;
  /** The Connect address named by an invitation for another service. */
  readonly address?: string;
  /** How it stands after that, unless this computer did not answer. */
  readonly status?: ConnectSharedHostStatus;
}

export interface ConnectShares {
  readonly status: ConnectSharedHostStatus | undefined;
  readonly unread: boolean;
  readonly busy: boolean;
  readonly refresh: () => Promise<void>;
  readonly run: (command: ConnectSharedHostCommand) => Promise<ConnectSharesOutcome>;
  readonly pageGet: (target: ConnectSharedPageTarget) => Promise<ConnectSharedPageGetAnswer>;
  readonly pageHistory: (share: string) => Promise<ConnectSharedPageHistoryAnswer>;
  readonly pageDesignAssets: (
    request: ConnectSharedPageDesignAssetsRequest,
  ) => Promise<CanvasDesignAssetsOutcome>;
  readonly pageLookFonts: (
    request: ConnectSharedPageLookFontsRequest,
  ) => Promise<CanvasLookFontsOutcome>;
  readonly pageDesignRun: (
    request: ConnectSharedPageDesignRunRequest,
  ) => Promise<CanvasDesignRunOutcome>;
  readonly pageVideoTicket: (
    request: ConnectSharedPageVideoTicketRequest,
  ) => Promise<CanvasVideoTicketOutcome>;
  readonly pageEdit: (
    request: ConnectSharedPageEditRequest,
  ) => Promise<ConnectSharedPageEditAnswer>;
}

const NOT_DONE = "Octant could not do that right now. Try again.";
const UNAVAILABLE_CANVAS_ID = decodeCanvasId("00000000-0000-4000-8000-000000000000");
export const CONNECT_SHARES_REFRESH_MS = 5_000;
export const CONNECT_SHARES_NOTICE_MS = 30_000;

type Send = HubAdministrationBridge["hubAdministrationRequest"];

export class ConnectSharesStore {
  readonly #send: Send;
  readonly #listeners = new Set<() => void>();
  #current: ConnectShares;
  #running = 0;
  #nextToken = 0;
  #appliedToken = 0;
  #startedMutationToken = 0;
  #reading: Promise<void> | undefined;

  constructor(send: Send) {
    this.#send = send;
    this.#current = {
      status: undefined,
      unread: false,
      busy: false,
      refresh: () => this.refresh(),
      run: (command) => this.#run(command),
      pageGet: (target) => this.#pageGet(target),
      pageHistory: (share) => this.#pageHistory(share),
      pageDesignAssets: (request) => this.#pageDesignAssets(request),
      pageLookFonts: (request) => this.#pageLookFonts(request),
      pageDesignRun: (request) => this.#pageDesignRun(request),
      pageVideoTicket: (request) => this.#pageVideoTicket(request),
      pageEdit: (request) => this.#pageEdit(request),
    };
  }

  readonly current = (): ConnectShares => this.#current;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  readonly refresh = (): Promise<void> => {
    this.#reading ??= this.#read().finally(() => {
      this.#reading = undefined;
    });
    return this.#reading;
  };

  #show(change: Partial<Pick<ConnectShares, "status" | "unread" | "busy">>): void {
    this.#current = { ...this.#current, ...change };
    for (const listener of this.#listeners) listener();
  }

  async #read(): Promise<void> {
    const token = (this.#nextToken += 1);
    try {
      const reply = await this.#send("connect-shares");
      if (reply.status !== 200) throw new Error("This computer refused.");
      const status = decodeConnectSharedHostStatus(reply.body);
      if (token > this.#appliedToken && token >= this.#startedMutationToken) {
        this.#appliedToken = token;
        this.#show({ status, unread: false });
      }
    } catch {
      if (token > this.#appliedToken && token >= this.#startedMutationToken) {
        this.#show({ unread: true });
      }
    }
  }

  async #run(command: ConnectSharedHostCommand): Promise<ConnectSharesOutcome> {
    const token = (this.#nextToken += 1);
    this.#startedMutationToken = token;
    this.#running += 1;
    this.#show({ busy: true });
    try {
      const reply = await this.#send("connect-shares-command", command);
      if (reply.status !== 200) throw new Error("This computer refused.");
      const answer = decodeConnectSharedHostAnswer(reply.body);
      const { shares } = answer;
      if (token > this.#appliedToken) {
        this.#appliedToken = token;
        this.#show({ status: shares, unread: false });
      }
      if (answer.status === "refused") {
        const { address, kind } = answer;
        return {
          status: shares,
          kind,
          ...(address === undefined ? {} : { address }),
          refused: connectSharedRefusalWords(kind, { address }),
        };
      }
      const { begunAnew, closePreview, code, copied, found, list, numbers, preview, share } =
        answer;
      return {
        status: shares,
        ...(preview === undefined ? {} : { preview }),
        ...(share === undefined ? {} : { share }),
        ...(code === undefined ? {} : { code }),
        ...(list === undefined ? {} : { list }),
        ...(numbers === undefined ? {} : { numbers }),
        ...(found === undefined ? {} : { found }),
        ...(copied === undefined ? {} : { copied }),
        ...(begunAnew === undefined ? {} : { begunAnew }),
        ...(closePreview === undefined ? {} : { closePreview }),
      };
    } catch {
      return { refused: NOT_DONE };
    } finally {
      this.#running -= 1;
      this.#show({ busy: this.#running > 0 });
    }
  }

  async #pageGet(target: ConnectSharedPageTarget): Promise<ConnectSharedPageGetAnswer> {
    const reply = await this.#send("connect-shares-page-get", target);
    if (reply.status !== 200) throw new Error("Could not load shared artifact.");
    return decodeConnectSharedPageGetAnswer(reply.body);
  }

  async #pageHistory(share: string): Promise<ConnectSharedPageHistoryAnswer> {
    const reply = await this.#send("connect-shares-page-history", { share });
    if (reply.status !== 200) throw new Error("Could not load shared artifact history.");
    return decodeConnectSharedPageHistoryAnswer(reply.body);
  }

  async #pageDesignAssets(
    request: ConnectSharedPageDesignAssetsRequest,
  ): Promise<CanvasDesignAssetsOutcome> {
    const reply = await this.#send("connect-shares-page-design-assets", request);
    if (reply.status !== 200) {
      return {
        kind: "unavailable",
        canvasId: UNAVAILABLE_CANVAS_ID,
        reason: "Design images are unavailable.",
      };
    }
    return decodeConnectSharedPageDesignAssetsAnswer(reply.body);
  }

  async #pageLookFonts(
    request: ConnectSharedPageLookFontsRequest,
  ): Promise<CanvasLookFontsOutcome> {
    const reply = await this.#send("connect-shares-page-look-fonts", request);
    if (reply.status !== 200) {
      return {
        kind: "unavailable",
        canvasId: UNAVAILABLE_CANVAS_ID,
        reason: "Fonts are unavailable.",
      };
    }
    return decodeConnectSharedPageLookFontsAnswer(reply.body);
  }

  async #pageDesignRun(
    request: ConnectSharedPageDesignRunRequest,
  ): Promise<CanvasDesignRunOutcome> {
    const reply = await this.#send("connect-shares-page-design-run", request);
    if (reply.status !== 200) {
      return {
        kind: "unavailable",
        canvasId: UNAVAILABLE_CANVAS_ID,
        reason: "Prototype could not be started.",
      };
    }
    return decodeConnectSharedPageDesignRunAnswer(reply.body);
  }

  async #pageVideoTicket(
    request: ConnectSharedPageVideoTicketRequest,
  ): Promise<CanvasVideoTicketOutcome> {
    const reply = await this.#send("connect-shares-page-video-ticket", request);
    if (reply.status !== 200) {
      return {
        kind: "unavailable",
        canvasId: UNAVAILABLE_CANVAS_ID,
        reason: "Video playback is unavailable.",
      };
    }
    return decodeConnectSharedPageVideoTicketAnswer(reply.body);
  }

  async #pageEdit(request: ConnectSharedPageEditRequest): Promise<ConnectSharedPageEditAnswer> {
    const token = (this.#nextToken += 1);
    this.#startedMutationToken = token;
    const reply = await this.#send("connect-shares-page-edit", request);
    if (reply.status !== 200) throw new Error("Could not save changes to shared artifact.");
    const answer = decodeConnectSharedPageEditAnswer(reply.body);
    if (token > this.#appliedToken) {
      this.#appliedToken = token;
      this.#show({ status: answer.shares, unread: false });
    }
    return answer;
  }
}

const stores = new WeakMap<Send, ConnectSharesStore>();

export function connectSharesOf(hub: HubAdministrationBridge): ConnectSharesStore {
  const send = hub.hubAdministrationRequest;
  const store = stores.get(send) ?? new ConnectSharesStore(send);
  stores.set(send, store);
  return store;
}

const NOTHING = { subscribe: () => () => {}, current: () => undefined };

export function useConnectShares(
  hub: HubAdministrationBridge | undefined,
  { for: reader = "page" }: { readonly for?: "page" | "notice" } = {},
): ConnectShares | undefined {
  const store = hub === undefined ? undefined : connectSharesOf(hub);
  const { current, subscribe } = store ?? NOTHING;
  const shares = useSyncExternalStore<ConnectShares | undefined>(subscribe, current);
  const everyMs = reader === "notice" ? CONNECT_SHARES_NOTICE_MS : CONNECT_SHARES_REFRESH_MS;
  useEffect(() => {
    if (store === undefined) return;
    return scheduleVisibleInterval(() => void store.refresh(), everyMs, { runImmediately: true });
  }, [store, everyMs]);
  return shares;
}
