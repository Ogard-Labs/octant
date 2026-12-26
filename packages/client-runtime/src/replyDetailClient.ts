import {
  decodeHostAnswer,
  REPLY_DETAIL_PATH,
  ReplyDetailReading,
  SHELL_SETTINGS_PATH,
  ShellSettingsReading,
  type ReplyDetailLevel,
  type ReplyDetailReading as ReplyDetailReadingType,
} from "@octant/contracts";
import { withThreadReplyDetail, type ReplyDetailThread } from "@octant/domain/reply-detail-policy";
import type { MobileRemoteTransport } from "./mobileInboxClient";

/**
 * The host's Reply detail default and the threads that chose their own level,
 * for a client that cannot read shell settings: the phone and a paired
 * browser. Anything but the host's own answer reads as `undefined`, and the
 * caller draws the quiet Low default; a presentation preference never blocks
 * a transcript from showing.
 */
async function readReplyDetail(
  send: () => Promise<Response>,
): Promise<ReplyDetailReadingType | undefined> {
  try {
    const response = await send();
    if (!response.ok) return undefined;
    return decodeHostAnswer(ReplyDetailReading)(await response.json());
  } catch {
    return undefined;
  }
}

export function readMobileReplyDetail(input: {
  readonly transport: MobileRemoteTransport;
  readonly signal?: AbortSignal;
}): Promise<ReplyDetailReadingType | undefined> {
  return readReplyDetail(() =>
    input.transport.authenticatedFetch({
      method: "GET",
      path: REPLY_DETAIL_PATH,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    }),
  );
}

/** A thread's own level (`undefined` follows the default again), or the default itself. */
export type ReplyDetailChange =
  | { readonly thread: ReplyDetailThread; readonly level: ReplyDetailLevel | undefined }
  | { readonly defaultLevel: ReplyDetailLevel };

/**
 * Replaces the host's shell settings with one Reply detail choice changed. The
 * host opens that route only to a device its own person paired. The host gets
 * its own document back, with any setting a newer host added, since an app can
 * be older than the computer it talks to.
 */
async function changeReplyDetail(
  send: (body?: string) => Promise<Response>,
  change: ReplyDetailChange,
): Promise<ReplyDetailReadingType | undefined> {
  try {
    const current = await send();
    if (!current.ok) return undefined;
    const body: unknown = await current.json();
    const { settings, version } = decodeHostAnswer(ShellSettingsReading)(body);
    const replaced = await send(
      JSON.stringify({
        expectedVersion: version,
        settings: {
          ...(body as { readonly settings: object }).settings,
          ...("thread" in change
            ? {
                threadReplyDetail: withThreadReplyDetail(
                  settings.threadReplyDetail,
                  change.thread,
                  change.level,
                ),
              }
            : { replyDetail: change.defaultLevel }),
        },
      }),
    );
    if (!replaced.ok) return undefined;
    const answer: unknown = await replaced.json();
    const saved = decodeHostAnswer(ShellSettingsReading)({
      settings: (answer as { readonly settings?: unknown }).settings,
      version: (answer as { readonly version?: unknown }).version,
    }).settings;
    return { defaultLevel: saved.replyDetail, threads: saved.threadReplyDetail };
  } catch {
    return undefined;
  }
}

/**
 * Saves a Reply detail choice made on the phone. Answers the reading after the
 * change, or `undefined` when the host refused it or its settings changed
 * underneath.
 */
export function saveMobileReplyDetail(input: {
  readonly transport: MobileRemoteTransport;
  readonly change: ReplyDetailChange;
}): Promise<ReplyDetailReadingType | undefined> {
  return changeReplyDetail(
    (body) =>
      input.transport.authenticatedFetch({
        path: SHELL_SETTINGS_PATH,
        ...(body === undefined
          ? { method: "GET" }
          : { method: "POST", contentType: "application/json", body }),
      }),
    input.change,
  );
}

export interface ReplyDetailClient {
  readonly read: (signal?: AbortSignal) => Promise<ReplyDetailReadingType | undefined>;
  /**
   * Sets a thread's own level, or clears it, through the host's shell
   * settings route, which the host opens only to a device its own person
   * paired. Answers the reading after the change, or `undefined` when the
   * host refused or the settings changed underneath (the caller reads again).
   */
  readonly setThreadLevel: (
    thread: ReplyDetailThread,
    level: ReplyDetailLevel | undefined,
  ) => Promise<ReplyDetailReadingType | undefined>;
}

/** Reads over a product fetch port, as a paired browser's clients do. */
export function createReplyDetailClient(port: {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
}): ReplyDetailClient {
  return {
    read: (signal) =>
      readReplyDetail(() =>
        port.fetch(new URL(REPLY_DETAIL_PATH, port.baseUrl), {
          method: "GET",
          headers: { accept: "application/json" },
          ...(signal === undefined ? {} : { signal }),
        }),
      ),
    setThreadLevel: (thread, level) =>
      changeReplyDetail(
        (body) =>
          port.fetch(new URL(SHELL_SETTINGS_PATH, port.baseUrl), {
            ...(body === undefined ? { method: "GET" } : { method: "POST", body }),
            headers: {
              accept: "application/json",
              ...(body === undefined ? {} : { "content-type": "application/json" }),
            },
          }),
        { thread, level },
      ),
  };
}
