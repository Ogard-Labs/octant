// A verified webhook delivery waits for its routine in one owner-only file,
// apart from the hub state file, which is written whole on every save and
// would otherwise carry every unread body each time. A file is written before
// the delivery's state row, so a crash leaves at most an orphan file, which the
// next start removes; it is deleted once the delivery is read.

import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import type { WebhookRequest } from "@octant/domain";
import { writeOwnerOnly } from "../remote/selfMadeListenerCertificate";

const HUB_DIRECTORY = "hub";
const BODIES_DIRECTORY = "webhook-bodies";
const FILE_NAME = /^[0-9a-f]{64}\.json$/;

const StoredWebhookRequest = Schema.Struct({
  method: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(16))),
  contentType: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
  headers: Schema.Record(Schema.String, Schema.String),
  query: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  body: Schema.optionalKey(Schema.String),
});
const decodeStored = Schema.decodeUnknownSync(StoredWebhookRequest);

export interface WebhookBodyFiles {
  readonly write: (endpointId: string, deliveryId: string, request: WebhookRequest) => void;
  /** Nothing when no file names the delivery, or it cannot be read. */
  readonly read: (endpointId: string, deliveryId: string) => WebhookRequest | undefined;
  readonly remove: (endpointId: string, deliveryIds: ReadonlyArray<string>) => void;
  readonly removeEndpoint: (endpointId: string) => void;
  /** Deletes every file no kept delivery names, and staging files a crashed write left. */
  readonly sweep: (kept: ReadonlyMap<string, ReadonlySet<string>>) => void;
}

export function webhookBodyFileName(deliveryId: string): string {
  return `${createHash("sha256").update(deliveryId).digest("hex")}.json`;
}

/** The body files under `hub/webhook-bodies/<endpoint id>/` in the data directory. */
export function webhookBodyFiles(dataDirectory: string): WebhookBodyFiles {
  const hub = join(dataDirectory, HUB_DIRECTORY);
  const root = join(hub, BODIES_DIRECTORY);
  const folder = (endpointId: string) => join(root, endpointId);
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
    removeEndpoint: (endpointId) => {
      rmSync(folder(endpointId), { recursive: true, force: true });
    },
    sweep: (kept) => {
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
          rmSync(join(folder(endpoint.name), file.name), { recursive: true, force: true });
        }
      }
    },
  };
}
