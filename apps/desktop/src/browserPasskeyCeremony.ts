/**
 * Passkeys on Browser pages, served from Octant's own Keychain group.
 *
 * Electron serves a page's passkey request with Touch ID once the app is
 * configured with a Keychain group (`passkeyPlatformOptions`). A discoverable
 * sign-in then asks the page's session which account to use; with no listener
 * Electron cancels it even when one passkey matches. Each Browser partition's
 * session gets exactly one listener (`answerPasskeyAccounts`), and no other
 * session gets one, so Octant's own window and other non-Browser contents keep
 * Electron's cancel.
 *
 * Who drives the page is not checked: the macOS Touch ID or password prompt
 * that follows every answer is the person's consent. Nothing here records,
 * logs or reports an account, a credential id or the site.
 */

/** The Browser page that started a ceremony, as the account choice needs it. */
export interface PasskeyPage {
  readonly owner: "window" | "execution";
  /** Shown in a Nightly window through Stable's hidden window. */
  readonly embedded: boolean;
  /** The Stable window that shows the page; absent for unattended and Nightly-shown pages. */
  readonly windowId?: string;
}

/** One discoverable passkey Electron offers for the request. */
export interface PasskeyAccount {
  readonly credentialId: string;
  readonly displayName?: string;
  readonly name?: string;
}

export type PasskeyAccountAnswer =
  | { readonly status: "answer"; readonly credentialId: string }
  | { readonly status: "choose" }
  | { readonly status: "refused"; readonly reason: "no-account" };

/** One account is answered at once: the macOS prompt that follows confirms it. */
export function passkeyAccountAnswer(
  accounts: ReadonlyArray<PasskeyAccount>,
): PasskeyAccountAnswer {
  const [only, ...rest] = accounts;
  if (only === undefined) return { status: "refused", reason: "no-account" };
  if (rest.length === 0) return { status: "answer", credentialId: only.credentialId };
  return { status: "choose" };
}

export interface PasskeyAccountRequest {
  readonly relyingPartyId: string;
  readonly accounts: ReadonlyArray<PasskeyAccount>;
  /** Electron's initiating frame; null once it navigated or was destroyed. */
  readonly frame: unknown;
}

/** The part of an Electron session the account listener needs. */
export interface PasskeyAccountSessionPort {
  on(
    event: "select-webauthn-account",
    listener: (
      event: unknown,
      details: PasskeyAccountRequest,
      callback: (credentialId?: string | null) => void,
    ) => void,
  ): void;
}

export interface PasskeyAccountChoiceRequest {
  readonly page: PasskeyPage | undefined;
  readonly relyingPartyId: string;
  readonly accounts: ReadonlyArray<PasskeyAccount>;
}

export interface PasskeyAccountsOptions {
  readonly pageOf: (frame: unknown) => PasskeyPage | undefined;
  /** The chosen credential id, or undefined when the person dismissed the choice. */
  readonly chooseAccount: (request: PasskeyAccountChoiceRequest) => Promise<string | undefined>;
}

/**
 * Puts the account listener on one Browser session. Electron keeps the
 * request pending until the callback runs, so it runs exactly once on every
 * path: a lookup or choice that throws or rejects answers nothing, which
 * cancels the request and gives the page `NotAllowedError`.
 */
export function answerPasskeyAccounts(
  session: PasskeyAccountSessionPort,
  options: PasskeyAccountsOptions,
): void {
  session.on("select-webauthn-account", (_event, details, callback) => {
    let answered = false;
    const answer = (credentialId?: string): void => {
      if (answered) return;
      answered = true;
      if (credentialId === undefined) callback();
      else callback(credentialId);
    };
    void serveAccountRequest(details, options).then(answer, () => answer());
  });
}

async function serveAccountRequest(
  details: PasskeyAccountRequest,
  options: PasskeyAccountsOptions,
): Promise<string | undefined> {
  const accounts = details.accounts;
  const decided = passkeyAccountAnswer(accounts);
  if (decided.status === "answer") return decided.credentialId;
  if (decided.status === "refused") return undefined;
  const page = options.pageOf(details.frame);
  const chosen = await options.chooseAccount({
    page,
    relyingPartyId: details.relyingPartyId,
    accounts,
  });
  if (chosen === undefined) return undefined;
  // A page closed while the person chose answers nothing.
  if (page !== undefined && options.pageOf(details.frame) === undefined) return undefined;
  return accounts.some((account) => account.credentialId === chosen) ? chosen : undefined;
}

/** A native message box, as Electron's `dialog.showMessageBox` takes it. */
export interface PasskeyChoiceDialog {
  readonly message: string;
  readonly detail: string;
  readonly buttons: ReadonlyArray<string>;
  readonly cancelId: number;
  readonly defaultId: number;
}

export interface PasskeyChoicePorts<TWindow> {
  /** The visible window with this id, or undefined. */
  readonly windowOf: (windowId: string) => TWindow | undefined;
  readonly show: (
    parent: TWindow | undefined,
    dialog: PasskeyChoiceDialog,
  ) => Promise<{ readonly response: number }>;
}

/**
 * Shows one button per account and Cancel. The choice is parented to the
 * window that shows the page; an unattended page, a Nightly-shown page or a
 * frame that is gone has no window here, so the choice stands alone.
 */
export async function choosePasskeyAccount<TWindow>(
  request: PasskeyAccountChoiceRequest,
  ports: PasskeyChoicePorts<TWindow>,
): Promise<string | undefined> {
  const page = request.page;
  const parent =
    page?.windowId === undefined || page.embedded ? undefined : ports.windowOf(page.windowId);
  const labels = request.accounts.map(accountLabel);
  const cancelId = labels.length;
  const { response } = await ports.show(parent, {
    message: "Choose a passkey to sign in",
    detail: request.relyingPartyId,
    buttons: [...labels, "Cancel"],
    cancelId,
    defaultId: 0,
  });
  return response === cancelId ? undefined : request.accounts[response]?.credentialId;
}

function accountLabel(account: PasskeyAccount): string {
  const displayName = account.displayName?.trim() ?? "";
  const name = account.name?.trim() ?? "";
  if (displayName === "") return name === "" ? "Passkey" : name;
  return name === "" || name === displayName ? displayName : `${displayName} (${name})`;
}

/** The only shape of Keychain group a signed Stable build may name. */
const PASSKEY_KEYCHAIN_GROUP = /^[A-Z0-9]{10}\.app\.octant\.desktop\.webauthn$/;

/** Whether `value` is Octant's own dedicated Touch ID passkey Keychain group. */
export function isOctantPasskeyKeychainGroup(value: unknown): value is string {
  return typeof value === "string" && PASSKEY_KEYCHAIN_GROUP.test(value);
}

/**
 * What `app.configureWebAuthn` is given, or undefined for no call. Only a
 * macOS build whose runtime manifest names Octant's Keychain group serves
 * passkeys, and only with Touch ID: no platform passkeys, no prompt reason
 * and no authenticator listener. Without the call Electron serves no
 * platform request, which is the off state everywhere else.
 */
export function passkeyPlatformOptions(
  manifest: unknown,
  platform: NodeJS.Platform,
): { readonly touchID: { readonly keychainAccessGroup: string } } | undefined {
  if (platform !== "darwin" || typeof manifest !== "object" || manifest === null) return undefined;
  const group = (manifest as { readonly octantPasskeyKeychainGroup?: unknown })
    .octantPasskeyKeychainGroup;
  if (!isOctantPasskeyKeychainGroup(group)) return undefined;
  return { touchID: { keychainAccessGroup: group } };
}
