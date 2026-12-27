// What this computer remembers about Octant Connect: where it is signed in,
// its own copy of the circle, the devices it added for others in it, and what
// its person chose. The key itself is in the credential broker. A file that
// does not read back exactly counts as signed out, so nothing is reachable by
// mistake.

import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CONNECT_CODES_SHOWN,
  ConnectAddress,
  ConnectEntryId,
  ConnectName,
  ConnectRole,
  ConnectThreadSettingsPart,
  ConnectThreadGroups,
  CONNECT_THREAD_GROUPS,
} from "@octant/contracts/octant-connect";
import {
  CONNECT_CIRCLE_MAX_ENTRIES,
  ConnectCircleEntry,
} from "@octant/contracts/octant-connect-circle";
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

const CircleDigest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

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

/** A request to be accepted that is under way, and what its code was made from once answered. */
const ConnectHostJoining = Schema.Struct({
  joinId: Uuid,
  nonce: Schema.String,
  answered: Schema.optional(Schema.Struct({ circleId: Schema.String, random: Schema.String })),
});
export type ConnectHostJoining = typeof ConnectHostJoining.Type;

/**
 * Another circle that stands where this computer's own did, and what its
 * person said about it: that it is not theirs, or that they started it.
 * `ownEnded` once Connect said that this computer's own cannot be put back.
 */
const ConnectHostOther = Schema.Struct({
  id: Schema.String,
  answer: Schema.optional(Schema.Literals(["keep", "move"])),
  ownEnded: Schema.optional(Schema.Literal(true)),
});
export type ConnectHostOther = typeof ConnectHostOther.Type;

/** The device this computer added for one member of the circle. */
const ConnectHostAdded = Schema.Struct({
  member: Schema.String,
  deviceId: Schema.String,
  /** The person had paired it with a code already, so signing out here keeps it. */
  paired: Schema.optional(Schema.Literal(true)),
  /**
   * Its member is gone and nobody took it off, so what was paired with a code
   * stays, whoever is in later, until that member is in again.
   */
  stayed: Schema.optional(Schema.Literal(true)),
  /** Gone, and noted for the access it had: it keeps nobody out. */
  letBack: Schema.optional(Schema.Literal(true)),
});
export type ConnectHostAdded = typeof ConnectHostAdded.Type;

const ConnectHostState = Schema.Struct({
  signedIn: Schema.optional(ConnectHostSignedIn),
  reachable: Schema.Boolean,
  /** Present once this computer is in, by its own person's word. */
  circle: Schema.optional(
    Schema.Array(ConnectCircleEntry).check(Schema.isMaxLength(CONNECT_CIRCLE_MAX_ENTRIES)),
  ),
  joining: Schema.optional(ConnectHostJoining),
  /** When it last showed a code, newest last. */
  shown: Schema.optional(
    Schema.Array(Schema.Number).check(Schema.isMaxLength(CONNECT_CODES_SHOWN)),
  ),
  other: Schema.optional(ConnectHostOther),
  /**
   * The list entries of computers whose eight digits its person matched here,
   * newest last. The artifact library goes by these, also when it is turned on
   * later. One from a list that is gone says nothing any more.
   */
  matched: Schema.optional(
    Schema.Array(CircleDigest).check(Schema.isMaxLength(CONNECT_CIRCLE_MAX_ENTRIES)),
  ),
  added: Schema.optional(Schema.Array(ConnectHostAdded).check(Schema.isMaxLength(1_000))),
  /** A pending first choice survives a restart without reviving a deleted copy. */
  threadSettings: Schema.optional(
    Schema.Struct({
      groups: ConnectThreadGroups,
      seenRevision: Schema.optional(Schema.Int),
      at: Schema.optional(UtcTimestamp),
      agreed: Schema.Array(
        Schema.Struct({ revision: Schema.Int, settings: ConnectThreadSettingsPart }),
      ).check(Schema.isMaxLength(CONNECT_THREAD_GROUPS.length)),
    }),
  ),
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

export const SIGNED_OUT: ConnectHostState = { reachable: false, unusedKeys: [] };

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
        const saved = JSON.parse(readFileSync(path, "utf8"));
        // Early builds kept one agreement for all settings. It grants no
        // consent for the new groups and must not invalidate the sign-in.
        if (saved?.threadSettings && !("groups" in saved.threadSettings)) {
          return decode({ ...saved, threadSettings: undefined });
        }
        return decode(saved);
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
