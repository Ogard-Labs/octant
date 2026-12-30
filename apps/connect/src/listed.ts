import {
  type LibraryAcceptance,
  type LibraryList,
  libraryListOf,
} from "@octant/domain/connect-library-rows";
import { keyFingerprint } from "./keys.ts";
import { type ConnectStore, readStoredCircle, type StoredEntry } from "./store.ts";

/** A computer that is in, by its acceptance on its person's list that stands. */
export interface Listed {
  readonly accountId: string;
  readonly own: LibraryAcceptance;
  readonly list: LibraryList;
}

/** The computers of an account by the list that stands, or nothing when it has none. */
export function listOf(store: ConnectStore, accountId: string): LibraryList | undefined {
  const stands = store.standingCircle(accountId);
  return stands === undefined ? undefined : libraryListOf(readStoredCircle(stands), keyFingerprint);
}

/** Whoever asks, or nothing for a sign-in that waits and for one that is no computer. */
export function whoAsks(
  store: ConnectStore,
  { accountId, memberKey }: Pick<StoredEntry, "accountId" | "memberKey">,
): Listed | undefined {
  if (memberKey === undefined) return undefined;
  const list = listOf(store, accountId);
  const own = [...(list?.computers.values() ?? [])].find(
    ({ member, off }) => member === memberKey && off === undefined,
  );
  return list === undefined || own === undefined ? undefined : { accountId, own, list };
}
