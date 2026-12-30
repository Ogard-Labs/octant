// A verified webhook delivery waits for its routine in one owner-only file,
// apart from the hub state file, which is written whole on every save and
// would otherwise carry every unread body each time. A file is written before
// the delivery's state row, so a crash leaves at most an orphan file, which the
// next start removes; it is deleted once the delivery is read.
//
// Each accepted delivery also leaves a copy, its body cut at 64 KiB, under
// `log/` while this computer's log of the latest 50 deliveries names it, so the
// person can open a delivery after its routine read it.

import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { WEBHOOK_LEFT_OUT_PARTS } from "@octant/contracts";
import type { WebhookRequest } from "@octant/domain";
import { writeOwnerOnly } from "../remote/selfMadeListenerCertificate";

const HUB_DIRECTORY = "hub";
const BODIES_DIRECTORY = "webhook-bodies";
const LOG_DIRECTORY = "log";
const FILE_NAME = /^[0-9a-f]{64}\.json$/;
/** How much of a body a log copy keeps. */
export const WEBHOOK_LOG_BODY_MAX_BYTES = 64 * 1024;

const StoredWebhookRequest = Schema.Struct({
  method: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(16))),
  contentType: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
  headers: Schema.Record(Schema.String, Schema.String),
  query: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  body: Schema.optionalKey(Schema.String),
  cut: Schema.optionalKey(Schema.Array(Schema.Literals(WEBHOOK_LEFT_OUT_PARTS))),
});
const decodeStored = Schema.decodeUnknownSync(StoredWebhookRequest);
const decodeStoredCopy = Schema.decodeUnknownSync(
  Schema.Struct({ ...StoredWebhookRequest.fields, bodyCut: Schema.Boolean }),
);

/** A delivery's request as its log keeps it: the body cut at 64 KiB, and whether it was. */
export interface WebhookDeliveryCopy {
  readonly request: WebhookRequest & { readonly bodyCut: boolean };
}

export interface WebhookBodyFiles {
  readonly write: (endpointId: string, deliveryId: string, request: WebhookRequest) => void;
  /** Nothing when no file names the delivery, or it cannot be read. */
  readonly read: (endpointId: string, deliveryId: string) => WebhookRequest | undefined;
  readonly remove: (endpointId: string, deliveryIds: ReadonlyArray<string>) => void;
  readonly removeEndpoint: (endpointId: string) => void;
  readonly writeLog: (endpointId: string, deliveryId: string, request: WebhookRequest) => void;
  readonly readLog: (endpointId: string, deliveryId: string) => WebhookDeliveryCopy | undefined;
  readonly removeLog: (endpointId: string, deliveryIds: ReadonlyArray<string>) => void;
  /**
   * Deletes every body file no kept delivery names, every log copy no log
   * entry names, and staging files a crashed write left.
   */
  readonly sweep: (
    kept: ReadonlyMap<string, ReadonlySet<string>>,
    logged: ReadonlyMap<string, ReadonlySet<string>>,
  ) => void;
}

/** Cuts text to at most `maxBytes` of UTF-8 without splitting a character. */
export function cutUtf8(
  text: string,
  maxBytes: number,
): { readonly text: string; readonly cut: boolean } {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= maxBytes) return { text, cut: false };
  let end = maxBytes;
  // The first byte left out continuing a character means the cut split it.
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return { text: bytes.subarray(0, end).toString("utf8"), cut: true };
}

export function webhookBodyFileName(deliveryId: string): string {
  return `${createHash("sha256").update(deliveryId).digest("hex")}.json`;
}

/** The body files under `hub/webhook-bodies/<endpoint id>/` in the data directory. */
export function webhookBodyFiles(dataDirectory: string): WebhookBodyFiles {
  const hub = join(dataDirectory, HUB_DIRECTORY);
  const root = join(hub, BODIES_DIRECTORY);
  const folder = (endpointId: string) => join(root, endpointId);
  const logFolder = (endpointId: string) => join(folder(endpointId), LOG_DIRECTORY);
  const ownerOnlyDirectory = (directory: string) => {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    chmodSync(directory, 0o700);
  };
  return {
    write: (endpointId, deliveryId, request) => {
      ownerOnlyDirectory(hub);
      ownerOnlyDirectory(root);
      ownerOnlyDirectory(folder(endpointId));
      writeOwnerOnly(
        join(folder(endpointId), webhookBodyFileName(deliveryId)),
        JSON.stringify(request),
      );
    },
    read: (endpointId, deliveryId) => {
      try {
        const stored = decodeStored(
          JSON.parse(
            readFileSync(join(folder(endpointId), webhookBodyFileName(deliveryId)), "utf8"),
          ),
        );
        return {
          ...stored,
          query: stored.query ?? {},
        };
      } catch {
        return undefined;
      }
    },
    remove: (endpointId, deliveryIds) => {
      for (const deliveryId of deliveryIds) {
        rmSync(join(folder(endpointId), webhookBodyFileName(deliveryId)), { force: true });
      }
    },
    writeLog: (endpointId, deliveryId, request) => {
      ownerOnlyDirectory(hub);
      ownerOnlyDirectory(root);
      ownerOnlyDirectory(folder(endpointId));
      ownerOnlyDirectory(logFolder(endpointId));
      const body =
        request.body === undefined ? undefined : cutUtf8(request.body, WEBHOOK_LOG_BODY_MAX_BYTES);
      writeOwnerOnly(
        join(logFolder(endpointId), webhookBodyFileName(deliveryId)),
        JSON.stringify({
          ...request,
          ...(body === undefined ? {} : { body: body.text }),
          bodyCut: body?.cut ?? false,
        }),
      );
    },
    readLog: (endpointId, deliveryId) => {
      try {
        const stored = decodeStoredCopy(
          JSON.parse(
            readFileSync(join(logFolder(endpointId), webhookBodyFileName(deliveryId)), "utf8"),
          ),
        );
        return { request: { ...stored, query: stored.query ?? {} } };
      } catch {
        return undefined;
      }
    },
    removeLog: (endpointId, deliveryIds) => {
      for (const deliveryId of deliveryIds) {
        rmSync(join(logFolder(endpointId), webhookBodyFileName(deliveryId)), { force: true });
      }
    },
    removeEndpoint: (endpointId) => {
      rmSync(folder(endpointId), { recursive: true, force: true });
    },
    sweep: (kept, logged) => {
      let endpoints;
      try {
        endpoints = readdirSync(root, { withFileTypes: true });
      } catch {
        return;
      }
      for (const endpoint of endpoints) {
        const names = kept.get(endpoint.name);
        if (!endpoint.isDirectory() || names === undefined) {
          rmSync(join(root, endpoint.name), { recursive: true, force: true });
          continue;
        }
        const keptFiles = new Set([...names].map(webhookBodyFileName));
        for (const file of readdirSync(folder(endpoint.name), { withFileTypes: true })) {
          if (file.isFile() && FILE_NAME.test(file.name) && keptFiles.has(file.name)) continue;
          if (file.isDirectory() && file.name === LOG_DIRECTORY) continue;
          rmSync(join(folder(endpoint.name), file.name), { recursive: true, force: true });
        }
        const loggedFiles = new Set(
          [...(logged.get(endpoint.name) ?? [])].map(webhookBodyFileName),
        );
        let copies;
        try {
          copies = readdirSync(logFolder(endpoint.name), { withFileTypes: true });
        } catch {
          continue;
        }
        for (const file of copies) {
          if (file.isFile() && FILE_NAME.test(file.name) && loggedFiles.has(file.name)) continue;
          rmSync(join(logFolder(endpoint.name), file.name), { recursive: true, force: true });
        }
      }
    },
  };
}
