// What this computer remembers about Octant Connect: where it is signed in,
// what its person turned on, and which paired devices may come through. The
// key itself is in the credential broker. A file that does not read back
// exactly counts as signed out, so nothing is reachable by mistake.

import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ConnectAddress,
  ConnectEntryId,
  ConnectName,
  ConnectRole,
} from "@octant/contracts/octant-connect";
import {
  CanvasPublicShareServiceUrl,
  UserEmailAddress,
  UserProfile,
  UtcTimestamp,
} from "@octant/contracts";
import { Schema } from "effect";

const SUBDIR = "remote";
const FILE = "octant-connect.json";

const Uuid = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
);

const ConnectHostSignedIn = Schema.Struct({
  address: ConnectAddress,
  /** Names the key in the credential broker. */
  keyRef: Uuid,
  entryId: ConnectEntryId,
  email: UserEmailAddress,
  name: ConnectName,
  role: ConnectRole,
  shareAddress: Schema.optional(CanvasPublicShareServiceUrl),
  providerName: Schema.optional(ConnectName),
  /** Connect no longer knows the key: signed out elsewhere, or its address left the list. */
  ended: Schema.optional(Schema.Literal(true)),
});
export type ConnectHostSignedIn = typeof ConnectHostSignedIn.Type;

const ConnectHostState = Schema.Struct({
  signedIn: Schema.optional(ConnectHostSignedIn),
  listed: Schema.Boolean,
  reachable: Schema.Boolean,
  /** The paired devices the person ticked. */
  deviceIds: Schema.Array(Schema.String).check(Schema.isMaxLength(1_000)),
  /** Present while the profile is kept in step. */
  profile: Schema.optional(
    Schema.Struct({
      /** The last copy this computer and Connect agreed on. */
      synced: Schema.optional(
        Schema.Struct({ revision: Schema.Number, profile: UserProfile, at: UtcTimestamp }),
      ),
    }),
  ),
  /** Keys written to the broker that no sign-in uses; deleted when the broker lets it. */
  unusedKeys: Schema.Array(Uuid),
});
export type ConnectHostState = typeof ConnectHostState.Type;

export const SIGNED_OUT: ConnectHostState = {
  listed: false,
  reachable: false,
  deviceIds: [],
  unusedKeys: [],
};

const decode = Schema.decodeUnknownSync(ConnectHostState);
const encode = Schema.encodeSync(ConnectHostState);

export interface ConnectStatePort {
  readonly load: () => ConnectHostState;
  readonly save: (state: ConnectHostState) => void;
}

export function createConnectStateStore(dataDirectory: string): ConnectStatePort {
  const directory = join(dataDirectory, SUBDIR);
  const path = join(directory, FILE);
  return {
    load: () => {
      try {
        return decode(JSON.parse(readFileSync(path, "utf8")));
      } catch {
        return SIGNED_OUT;
      }
    },
    save: (state) => {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const staging = `${path}.${process.pid}.tmp`;
      writeFileSync(staging, JSON.stringify(encode(state)), { mode: 0o600 });
      // The mode applies only to a file this call made; one a crash left is narrowed here.
      chmodSync(staging, 0o600);
      renameSync(staging, path);
    },
  };
}
