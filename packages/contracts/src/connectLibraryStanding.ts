import { Schema } from "effect";
import { UtcTimestamp } from "./events";
import { NonNegativeInt } from "./schemaPrimitives";

/** How the artifact library on Octant Connect stands on one computer. */
export const ConnectLibraryStanding = Schema.Literals([
  "off",
  /** On here, while this computer is not signed in, or not on the person's list. */
  "signed-out",
  "reading",
  "sending",
  "in-step",
  /** The service, or this computer's credential store, did not do what was asked. */
  "trouble",
  /** Another computer has the library, and nothing says that their eight digits matched. */
  "needs-digits",
  /** Another computer has not given this one its keys yet. */
  "needs-keys",
  /** Somebody it knows had more of the signed list than this computer was given. */
  "needs-list",
  "full",
  /** The operator lets no new versions in. */
  "paused",
  /** Something that should be there has been missing for a while. */
  "missing",
]);
export type ConnectLibraryStanding = typeof ConnectLibraryStanding.Type;

/** The part of it that a paired browser or phone may read. */
export const ConnectLibrarySyncStatus = Schema.Struct({
  standing: ConnectLibraryStanding,
  /** Changes made there that the service does not have yet. */
  waiting: NonNegativeInt,
  lookedAt: Schema.optional(UtcTimestamp),
  /** How much of the account's room is used. */
  space: Schema.optional(Schema.Struct({ bytes: NonNegativeInt, mostBytes: NonNegativeInt })),
});
export type ConnectLibrarySyncStatus = typeof ConnectLibrarySyncStatus.Type;
