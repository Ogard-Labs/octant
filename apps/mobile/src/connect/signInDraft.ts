import type { ConnectAbout, ConnectTerms } from "@octant/contracts/octant-connect";

/** What the person gave on the way in, before the service was asked for a sign-in. */
export interface SignInDraft {
  readonly address: string;
  /** The person asked for a server of their own, instead of the one Octant comes with. */
  readonly ownServer: boolean;
  /** The service found at that address, once it answered. */
  readonly about: ConnectAbout | undefined;
  /** What signing in there accepts, asked together with that. */
  readonly terms: ConnectTerms | undefined;
  readonly email: string;
}

/**
 * Kept beside this phone's sign-in, which outlives the lock that closes every
 * screen: a person who left to look up the address or their mail finds it as
 * they left it. In memory only, and dropped once the phone is signed in.
 */
const drafts = new WeakMap<object, SignInDraft>();

export const signInDraft = (connect: object): SignInDraft | undefined => drafts.get(connect);
export const keepSignInDraft = (connect: object, draft: SignInDraft): void =>
  void drafts.set(connect, draft);
export const dropSignInDraft = (connect: object): void => void drafts.delete(connect);
