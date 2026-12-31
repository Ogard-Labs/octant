import type {
  ConnectComputerHere,
  ConnectComputers,
} from "@octant/client-runtime/connect-computers";
import {
  PLATFORM_NAMES,
  connectAddRefusalWords,
  connectCodeRefusalWords,
} from "@octant/client-runtime/connect-words";
import {
  CONNECT_PASSKEYS_MAX,
  type ConnectAccountEntry,
  type ConnectEntryId,
  type ConnectHostAccount,
  type ConnectHostCommand,
  type ConnectLeftBehind,
} from "@octant/contracts/octant-connect";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { formatWhen } from "../host/hubEntranceAction";
import type { PairedComputerOnConnect } from "../host/PairedComputersSettingsSection";
import {
  useHostFederationStack,
  type HostFederationStack,
} from "../host/useHostFederationLifecycle";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { useNumberedNames, useSettingsDisplay } from "../privacy/displayMask";
import {
  SettingRow,
  SettingGroup,
  SettingsEmptyRow,
  SettingsSkeletonRows,
  SettingsState,
  SettingsStateWord,
} from "../settings/primitives";
import type { HubAdministrationBridge, OctantHostBridge } from "../shell/hostBridge";
import type { ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog, type ConfirmQuestion } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { connectComputersInWindow } from "./connectComputersInWindow";
import { ConnectBrowserRow, openSignInPage } from "./ConnectSignIn";
import { connectStandingIsSettled } from "./ConnectStandingRows";
import { ConnectDataRows } from "./ConnectTermsAndData";
import { connectDay, connectUsedAgo } from "./connectWindowWords";
import { useBrowserAnswer } from "./useBrowserAnswer";
import { connectHostOf, type ConnectHost, type ConnectOutcome } from "./useConnectHost";

const REFRESH_MS = 30_000;

interface Question {
  readonly title: ConfirmQuestion;
  readonly body: string;
  readonly confirm: string;
  readonly act: () => Promise<void>;
  readonly retry?: { readonly label: string; readonly act: () => Promise<void> } | undefined;
}

/** What was read of one person's account, and what is said and asked about it. */
interface Held {
  /** Whose it is; undefined while there is no account to show here. */
  readonly person: string | undefined;
  readonly account?: ConnectHostAccount;
  /** Why the list could not be read, until it can. */
  readonly unread?: string | undefined;
  /** What the last command left to know. A later look at the list does not take it away. */
  readonly problem?: string | undefined;
  /** Why the browser added no way to sign in. */
  readonly addProblem?: string | undefined;
  /** The ways to sign in as adding one began here, since only a new one says that it worked. */
  readonly waysInBefore?: ReadonlyArray<string> | undefined;
  readonly question?: Question | undefined;
}

/** What the list calls a computer this app is paired with; undefined for one it is not. */
type NameOfPaired = (hostId: string) => string | undefined;

/** The account's part of the one list of computers and devices, and the account's own rows. */
export interface ConnectAccountParts {
  /** The account's other computers and devices, where they can be read here. */
  readonly count: number;
  /** What a paired computer's row says and offers when it is on Octant Connect too. */
  readonly onConnect: (
    hostId: string,
    nameOfPaired: NameOfPaired,
  ) => PairedComputerOnConnect | undefined;
  /** Whether Connect can carry a connection to that computer now; undefined when it is not on the account. */
  readonly reach: (hostId: string) => "standby" | "offline" | undefined;
  /**
   * The rows of the list for everything signed in to the account, but for the
   * computers that have a row there already because this app is paired with them.
   */
  readonly rows: (nameOfPaired: NameOfPaired) => ReactNode;
  /** Said under the list. */
  readonly problem: ReactNode;
  /** The rows of the account itself. */
  readonly account: ReactNode;
  /** The question an action asks first. */
  readonly question: ReactNode;
  /** Whether the list is known to have no computer left without this one. */
  readonly onlyComputer: boolean;
}

/**
 * What the account this computer is signed in to holds: the person's computers
 * and devices, which of the computers this app shows, what signs each one out,
 * and the account's own rows. Reads nothing while signed out, or until this
 * computer is accepted.
 */
export function useConnectAccount(props: {
  readonly connect: ConnectHost;
  readonly hub: HubAdministrationBridge;
  readonly addComputerThroughConnect: OctantHostBridge["addComputerThroughConnect"];
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly focusedSetting?: string | undefined;
  readonly now?: (() => number) | undefined;
}): ConnectAccountParts | undefined {
  const { connect } = props;
  const { readAccount, status } = connect;
  const signedIn =
    status === undefined ||
    status.signedIn?.contact === "ended" ||
    !connectStandingIsSettled(status)
      ? undefined
      : status.signedIn;
  const windowless = signedIn?.role === "computer";
  const person =
    signedIn === undefined || windowless ? undefined : `${signedIn.address} ${signedIn.email}`;
  const inApp = useComputersInApp(
    useHostFederationStack(),
    props.hub,
    props.addComputerThroughConnect,
  );
  // Another account's devices are read, and asked about, anew.
  const [held, setHeld] = useState<Held>({ person });
  if (held.person !== person) setHeld({ person });
  const { account, addProblem, problem, question, unread } = held;
  /** An answer that comes after the person changed is about someone else, and is left out. */
  const hold = useCallback(
    (change: Omit<Held, "person">) =>
      setHeld((before) => (before.person === person ? { ...before, ...change } : before)),
    [person],
  );
  const opener = useRef<HTMLElement | null>(null);
  const questionTitleId = useId();
  const questionDescId = useId();
  const display = useSettingsDisplay();
  const connectName = useNumberedNames(
    [
      ...(account?.entries.map(({ entryId }) => String(entryId)) ?? []),
      ...(account?.leftBehind.map(({ member }) => String(member)) ?? []),
    ],
    (number) => `Connect device ${number}`,
  );

  const refresh = useCallback(async () => {
    if (person === undefined) return undefined;
    const answer = await readAccount();
    if (typeof answer === "string") {
      hold({ unread: answer });
      return undefined;
    }
    hold({ account: answer, unread: undefined });
    return answer;
  }, [hold, person, readAccount]);
  // Read again whenever something here changes it, and now and then for the others.
  const changed = JSON.stringify([
    signedIn?.entryId,
    signedIn?.name,
    signedIn?.contact,
    status?.reachable,
    status?.standing.kind,
    status?.asking.map(({ joinId }) => joinId),
  ]);
  useEffect(() => {
    if (person === undefined) return;
    return scheduleVisibleInterval(() => void refresh(), REFRESH_MS, { runImmediately: true });
  }, [changed, person, refresh]);

  const adding =
    person !== undefined && status?.signIn?.linking === true ? status.signIn : undefined;
  const stopAdding = useBrowserAnswer(adding, (over) => {
    const before = held.waysInBefore;
    void refresh().then((after) => {
      if (after === undefined || before === undefined) return;
      if (waysIn(after).every((id) => before.includes(id))) {
        hold({ addProblem: connectCodeRefusalWords("code-refused", over) });
      }
    });
  });

  if (status === undefined || signedIn === undefined) return undefined;

  if (windowless) {
    return {
      count: 0,
      onConnect: () => undefined,
      reach: () => undefined,
      rows: () => null,
      problem: null,
      account: (
        <div className="setgroup">
          <SettingsEmptyRow>
            This computer was signed in from the command line, so it sees none of the others. Sign
            out and in again here to use them in this app.
          </SettingsEmptyRow>
        </div>
      ),
      question: null,
      onlyComputer: false,
    };
  }

  // Where there can be no passkeys, a link to them lands on the list.
  const focusedSetting =
    props.focusedSetting === "connect-passkey" &&
    account !== undefined &&
    account.passkeys === undefined
      ? "connect-devices"
      : props.focusedSetting;
  const run = async (command: ConnectHostCommand) => {
    hold({ addProblem: undefined });
    const { refused } = await connect.run(command);
    hold({ problem: refused });
    if (refused === undefined) await refresh();
  };
  /**
   * Nothing was done yet: either the artifact library or shared artifacts raised
   * a separate warning. Confirming one never suppresses an unseen warning from
   * the other.
   */
  const askAnyway = (
    { kind, refused }: ConnectOutcome,
    {
      title,
      confirm,
      name,
      actLibrary,
      actShares,
      retryShares,
    }: Pick<Question, "title" | "confirm"> & {
      readonly name: string;
      readonly actLibrary: () => Promise<void>;
      readonly actShares: () => Promise<void>;
      readonly retryShares?: (() => Promise<void>) | undefined;
    },
  ): boolean => {
    const isLibrary =
      kind === "library-no-end" || kind === "library-short-end" || kind === "library-last";
    const isShares = kind === "shares-last" || kind === "shares-unchecked";
    if (!isLibrary && !isShares) return false;
    const lost =
      kind === "library-last" || isShares
        ? ""
        : ` If you go on here, the last artifacts ${name} sent may be left out on your other computers.`;
    hold({
      problem: undefined,
      question: {
        title,
        body: `${refused ?? ""}${lost}`,
        confirm,
        act: isShares ? actShares : actLibrary,
        ...(kind === "shares-unchecked" && retryShares !== undefined
          ? { retry: { label: "Try again", act: retryShares } }
          : {}),
      },
    });
    return true;
  };
  type AnywayFlags = { readonly anyway?: true; readonly sharesAnyway?: true };
  const takeOff = async (
    member: ConnectLeftBehind["member"],
    name: string,
    flags: AnywayFlags = {},
  ) => {
    const outcome = await connect.run({
      kind: "take-off",
      member,
      ...(flags.anyway === true ? { anyway: true as const } : {}),
      ...(flags.sharesAnyway === true ? { sharesAnyway: true as const } : {}),
    });
    const isAsked = askAnyway(outcome, {
      title: `Take ${name} off anyway?`,
      confirm: "Take off anyway",
      name,
      actLibrary: () => takeOff(member, name, { ...flags, anyway: true }),
      actShares: () => takeOff(member, name, { ...flags, sharesAnyway: true }),
      retryShares: () => takeOff(member, name, flags),
    });
    if (isAsked) return;
    hold({ problem: outcome.refused });
    if (outcome.refused === undefined) await refresh();
  };
  const signOut = async (entryId: ConnectEntryId, name: string, flags: AnywayFlags = {}) => {
    const outcome = await connect.run({
      kind: "sign-out-entry",
      entryId,
      ...(flags.anyway === true ? { anyway: true as const } : {}),
      ...(flags.sharesAnyway === true ? { sharesAnyway: true as const } : {}),
    });
    const isAsked = askAnyway(outcome, {
      title: `Sign out ${name} anyway?`,
      confirm: "Sign out anyway",
      name,
      actLibrary: () => signOut(entryId, name, { ...flags, anyway: true }),
      actShares: () => signOut(entryId, name, { ...flags, sharesAnyway: true }),
      retryShares: () => signOut(entryId, name, flags),
    });
    if (isAsked) return;
    const { kind, refused } = outcome;
    // Its sign-in is gone; that others may still let it in is what is left to know.
    const signedOut = refused === undefined || kind === "still-accepted";
    hold({
      problem:
        kind === "still-accepted"
          ? `${name} is signed out of Octant Connect, but your other computers may still accept it. Take it off on one of them.`
          : refused,
    });
    if (signedOut) await refresh();
  };
  const signOutEverywhere = async (sharesAnyway?: true) => {
    hold({ addProblem: undefined });
    const outcome = await connect.run(
      sharesAnyway === true
        ? { kind: "sign-out-everywhere", sharesAnyway: true }
        : { kind: "sign-out-everywhere" },
    );
    if (outcome.kind === "shares-incomplete" || outcome.kind === "shares-unchecked") {
      hold({
        problem: undefined,
        question: {
          title: "Sign out everywhere without finishing shares?",
          body:
            outcome.refused ??
            "Octant could not finish closing or leaving all shared artifacts. Other people may still have access if you continue.",
          confirm: "Sign out everywhere anyway",
          act: () => signOutEverywhere(true),
          retry: { label: "Try again", act: () => signOutEverywhere() },
        },
      });
      return;
    }
    hold({ problem: outcome.refused });
    if (outcome.refused === undefined) await refresh();
  };
  const add = async (kind: "link-provider" | "add-passkey") => {
    hold({ waysInBefore: account === undefined ? undefined : waysIn(account) });
    const { refused, status: after } = await connect.run({ kind });
    hold({ addProblem: refused });
    if (refused === undefined) openSignInPage(props.externalUrlHost, after?.signIn);
  };
  const ask = (next: Question) => (event: { readonly currentTarget: HTMLElement }) => {
    opener.current = event.currentTarget;
    hold({ question: next });
  };
  const entries = [...(account?.entries ?? [])].sort(
    (left, right) =>
      Number(right.current) - Number(left.current) ||
      Number(right.computer !== undefined) - Number(left.computer !== undefined) ||
      left.name.localeCompare(right.name),
  );
  const links = account?.providerLinks ?? [];
  const passkeys = account?.passkeys;
  const acceptances = new Map(account?.accepted.map((each) => [each.entryId, each]));
  const now = props.now?.() ?? Date.now();
  const passkeyFrom = ({ addedOn, notOnList }: Passkey): string =>
    notOnList ? NOT_ON_LIST : display.text(addedOn, "host");

  const hereOf = (entry: ConnectAccountEntry) =>
    inApp.computers?.find(({ entryId }) => entryId === entry.entryId);
  // A computer this app is paired with is called what its row in the list says.
  const nameOf = (entry: ConnectAccountEntry, nameOfPaired: NameOfPaired): string => {
    const paired = entry.computer && nameOfPaired(entry.computer.hostId);
    if (paired !== undefined) return paired;
    const here = hereOf(entry);
    return connectName(
      String(entry.entryId),
      here === undefined ? entry.name : (inApp.names.get(here.hostId) ?? here.name),
    );
  };
  /** When and where it was let in, by the word of the computer that signed it. */
  const acceptedWords = (
    entry: ConnectAccountEntry,
    nameOfPaired: NameOfPaired,
  ): string | undefined => {
    const acceptance = acceptances.get(entry.entryId);
    if (acceptance === undefined) return undefined;
    const day = connectDay(acceptance.at, now);
    if (acceptance.by === entry.entryId) return `First computer, ${day}.`;
    const by = entries.find(({ entryId }) => entryId === acceptance.by);
    return by === undefined
      ? `Accepted ${day}.`
      : `Accepted on ${nameOf(by, nameOfPaired)}, ${day}.`;
  };
  const acceptedAt = ({ entryId }: ConnectAccountEntry): number =>
    Date.parse(acceptances.get(entryId)?.at ?? "") || 0;
  /** Whom a computer let in stays when it goes, the newest first here, and so does a linked account. Its passkeys do not. */
  const leavesBehind = (entry: ConnectAccountEntry, nameOfPaired: NameOfPaired): string => {
    const letIn = entries
      .filter((each) => {
        const by = acceptances.get(each.entryId)?.by;
        return by === entry.entryId && each !== entry && !each.current;
      })
      .toSorted((left, right) => acceptedAt(right) - acceptedAt(left))
      .map((each) => nameOf(each, nameOfPaired));
    // The window is told no keys, so a name two computers share says nothing.
    const alone = entries.filter(({ computer, name }) => computer && name === entry.name);
    const added =
      passkeys?.filter(({ addedOn, notOnList }) => !notOnList && addedOn === entry.name) ?? [];
    const go = acceptances.has(entry.entryId) && alone.length === 1 ? added.length : 0;
    return `${letInWords(letIn)}${passkeysGoWords(go)}${linksStayWords(links)}`;
  };
  const seen = (entry: ConnectAccountEntry, nameOfPaired: NameOfPaired) => ({
    accepted: status.standing.kind !== "in" || acceptances.has(entry.entryId),
    entry,
    here: hereOf(entry),
    leavesBehind: () => leavesBehind(entry, nameOfPaired),
    name: nameOf(entry, nameOfPaired),
    now,
    removedHere: account?.removedHere.includes(entry.entryId) === true,
  });
  const controls = ({ entry, here, name, removedHere, ...row }: ReturnType<typeof seen>) => (
    <>
      {!removedHere ? null : (
        <OctantButton
          aria-label={`Let ${name} back in`}
          disabled={connect.busy}
          onClick={() => void run({ kind: "let-back-in", entryId: entry.entryId })}
          size="sm"
          type="button"
          variant="secondary"
        >
          Let back in
        </OctantButton>
      )}
      {here?.here !== "changed" ? null : (
        <OctantButton
          aria-haspopup="dialog"
          aria-label={`Replace ${name}`}
          disabled={connect.busy}
          onClick={ask({
            title: `Replace ${name}?`,
            body: "This computer is not the one you paired with. Replace it only if you reinstalled Octant there.",
            confirm: "Replace",
            act: () => inApp.replace(here.hostId),
          })}
          size="sm"
          type="button"
          variant="secondary"
        >
          Replace…
        </OctantButton>
      )}
      {entry.current ? (
        <OctantStatusChip tone="neutral">This computer</OctantStatusChip>
      ) : (
        <OctantButton
          aria-haspopup="dialog"
          aria-label={`Sign out ${name}`}
          disabled={connect.busy}
          onClick={ask({
            title: `Sign out ${name}?`,
            body:
              entry.computer === undefined
                ? "It can no longer use the computers it was given through Octant Connect. If you paired it with a code as well, revoke it on that computer too."
                : `It leaves your computers, and every app that got it through Octant Connect loses it. What you paired with a code stays paired.${row.leavesBehind()}`,
            confirm: "Sign out",
            act: () => signOut(entry.entryId, name),
          })}
          size="sm"
          type="button"
          variant="destructive"
        >
          Sign out…
        </OctantButton>
      )}
      {here === undefined ? null : (
        // The switch says in words what it does: bare beside Sign out, nobody
        // could tell. Its press area takes the words in.
        <label className="connect-entry__shown">
          Show in this app
          <OctantSwitch
            checked={here.here !== "off"}
            label={`Show in this app: ${name}`}
            onCheckedChange={(on) => void inApp.use(here.hostId, on)}
          />
        </label>
      )}
    </>
  );

  return {
    count: entries.filter(({ current }) => !current).length + (account?.leftBehind.length ?? 0),
    onConnect: (hostId, nameOfPaired) => {
      const entry = entries.find(({ computer }) => computer?.hostId === hostId);
      if (entry === undefined) return undefined;
      const row = seen(entry, nameOfPaired);
      return {
        note: entryState(row, "paired"),
        more: acceptedWords(entry, nameOfPaired),
        controls: controls(row),
      };
    },
    reach: (hostId) => {
      const computer = entries.find((entry) => entry.computer?.hostId === hostId)?.computer;
      if (computer === undefined) return undefined;
      return computer.online && computer.reachable ? "standby" : "offline";
    },
    rows: (nameOfPaired) => (
      <>
        {account === undefined && unread === undefined ? (
          <SettingsSkeletonRows label="Reading your computers and devices" rows={2} />
        ) : null}
        {entries
          .filter(
            ({ computer }) => computer === undefined || nameOfPaired(computer.hostId) === undefined,
          )
          .map((entry) => {
            const row = seen(entry, nameOfPaired);
            return (
              <SettingRow
                description={entryState(row, "listed")}
                focused={entry.current && focusedSetting === "connect-devices"}
                key={entry.entryId}
                label={row.name}
                more={acceptedWords(entry, nameOfPaired)}
                scope="host"
                settingId={`connect-entry-${entry.entryId}`}
              >
                <div className="host-settings__controls">
                  {entry.current || entry.computer?.online !== true ? null : (
                    <SettingsStateWord tone="ok">Online</SettingsStateWord>
                  )}
                  {controls(row)}
                </div>
              </SettingRow>
            );
          })}
        {account?.leftBehind.map((left) => {
          const name = connectName(String(left.member), leftBehindName(left));
          return (
            <SettingRow
              description={`Signed out of Octant Connect, but your computers still accept it · Accepted ${formatWhen(Date.parse(left.acceptedAt), now)}`}
              key={left.member}
              label={name}
              scope="host"
              settingId={`connect-left-${left.member}`}
            >
              <OctantButton
                aria-haspopup="dialog"
                aria-label={`Take off ${name}`}
                disabled={connect.busy}
                onClick={ask({
                  title: `Take ${name} off?`,
                  body: "Your computers take it off, and it reaches them no more on any network. To use it again, sign in on it and accept it.",
                  confirm: "Take off",
                  act: () => takeOff(left.member, name),
                })}
                size="sm"
                type="button"
                variant="destructive"
              >
                Take off…
              </OctantButton>
            </SettingRow>
          );
        })}
      </>
    ),
    problem: (
      <>
        {unread === undefined ? null : <SettingsState kind="error">{unread}</SettingsState>}
        {problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>}
      </>
    ),
    account: (
      <SettingGroup label="Account">
        {adding === undefined ? null : (
          <ConnectBrowserRow
            connect={connect}
            externalUrlHost={props.externalUrlHost}
            onStop={stopAdding}
            signIn={adding}
          />
        )}
        {links.map((link) => (
          <SettingRow
            description={`Signs in to this account · Linked ${formatWhen(Date.parse(link.linkedAt), now)}`}
            focused={focusedSetting === "connect-provider"}
            key={link.linkId}
            label={link.name}
            scope="host"
            settingId={`connect-link-${link.linkId}`}
          >
            <OctantButton
              aria-haspopup="dialog"
              aria-label={`Unlink ${link.name}`}
              disabled={connect.busy}
              onClick={ask({
                title: `Unlink ${link.name}?`,
                body: `Everything that signed in with ${link.name} is signed out. An email code still works.`,
                confirm: "Unlink",
                act: () => run({ kind: "unlink-provider", linkId: link.linkId }),
              })}
              size="sm"
              type="button"
              variant="destructive"
            >
              Unlink…
            </OctantButton>
          </SettingRow>
        ))}
        {signedIn.provider === undefined ||
        account === undefined ||
        adding !== undefined ||
        links.length > 0 ? null : (
          <SettingRow
            description="Then you can sign in with it instead of an email code."
            focused={focusedSetting === "connect-provider"}
            label={signedIn.provider.name}
            scope="host"
            settingId="connect-provider"
          >
            <OctantButton
              disabled={connect.busy}
              onClick={() => void add("link-provider")}
              size="sm"
              type="button"
              variant="secondary"
            >
              Link {signedIn.provider.name}
            </OctantButton>
          </SettingRow>
        )}
        {passkeys?.length !== 0 || adding !== undefined ? null : (
          <SettingRow
            description="Next time, sign in with your fingerprint, face or screen lock instead of a code."
            focused={focusedSetting === "connect-passkey"}
            label="Passkey"
            more="It also lets you start over if you lose every computer. New devices still have to be accepted."
            scope="host"
            settingId="connect-passkey"
          >
            <OctantButton
              disabled={connect.busy}
              onClick={() => void add("add-passkey")}
              size="sm"
              type="button"
              variant="secondary"
            >
              Add a passkey
            </OctantButton>
          </SettingRow>
        )}
        {passkeys?.map((passkey, place) => (
          <SettingRow
            description={passkeyWords(passkey, now, passkeyFrom(passkey))}
            focused={place === 0 && focusedSetting === "connect-passkey"}
            key={passkey.passkeyId}
            label="Passkey"
            scope="host"
            settingId={`connect-passkey-${passkey.passkeyId}`}
          >
            <div className="host-settings__controls">
              {place !== passkeys.length - 1 ||
              passkeys.length >= CONNECT_PASSKEYS_MAX ||
              adding !== undefined ? null : (
                <OctantButton
                  disabled={connect.busy}
                  onClick={() => void add("add-passkey")}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Add another
                </OctantButton>
              )}
              <OctantButton
                aria-haspopup="dialog"
                aria-label={`Remove the passkey added on ${passkeyFrom(passkey)}`}
                disabled={connect.busy}
                onClick={ask({
                  title: "Remove this passkey?",
                  body: "You can no longer sign in with it. Devices already signed in stay signed in.",
                  confirm: "Remove",
                  act: () => run({ kind: "remove-passkey", passkeyId: passkey.passkeyId }),
                })}
                size="sm"
                type="button"
                variant="destructive"
              >
                Remove…
              </OctantButton>
            </div>
          </SettingRow>
        ))}
        {status.threadSettings === undefined ? null : (
          <SettingRow
            description="Delete all shared groups, including any this computer doesn’t sync."
            focused={focusedSetting === "connect-thread-settings-copy"}
            label="Thread settings copy"
            scope="host"
            settingId="connect-thread-settings-copy"
          >
            <OctantButton
              aria-haspopup="dialog"
              disabled={connect.busy}
              onClick={ask({
                title: "Delete the thread settings copy?",
                body: "This deletes every group of thread settings from Octant Connect, even those unchecked here. All computers stop syncing them when they next check. Each keeps its own settings.",
                confirm: "Delete copy",
                act: () => run({ kind: "delete-thread-settings-copy" }),
              })}
              size="sm"
              type="button"
              variant="destructive"
            >
              Delete settings copy…
            </OctantButton>
          </SettingRow>
        )}
        <SettingRow
          description="Each computer keeps its own when you delete the copy on Octant Connect."
          focused={focusedSetting === "connect-profile-copy"}
          label="Profile copy"
          scope="host"
          settingId="connect-profile-copy"
        >
          <OctantButton
            aria-haspopup="dialog"
            disabled={connect.busy}
            onClick={ask({
              title: "Delete the profile copy?",
              body: "Octant Connect forgets your name, email, color and picture, and every computer stops syncing them. What each computer shows stays as it is.",
              confirm: "Delete copy",
              act: () => run({ kind: "delete-profile-copy" }),
            })}
            size="sm"
            type="button"
            variant="destructive"
          >
            Delete copy…
          </OctantButton>
        </SettingRow>
        <SettingRow
          description="Every computer and device leaves Octant Connect, this one included."
          focused={focusedSetting === "connect-sign-out-everywhere"}
          label="Lost a computer or a phone?"
          scope="host"
          settingId="connect-sign-out-everywhere"
        >
          <OctantButton
            aria-haspopup="dialog"
            disabled={connect.busy || account === undefined}
            onClick={ask({
              title: "Sign everything out?",
              body: "Every computer and device, this one included, is signed out and must be accepted again. Any artifacts you shared with other people will be closed, and you will leave artifacts others shared with you. What you only paired with a code stays paired.",
              confirm: "Sign out everywhere",
              act: () => signOutEverywhere(),
            })}
            size="sm"
            type="button"
            variant="destructive"
          >
            Sign out everywhere…
          </OctantButton>
        </SettingRow>
        <ConnectDataRows
          connect={connect}
          focusedSetting={focusedSetting}
          hub={props.hub}
          now={now}
          offersCopy
          signedIn={signedIn}
        />
        {adding !== undefined || addProblem === undefined ? null : (
          <SettingsState kind="error">{addProblem}</SettingsState>
        )}
      </SettingGroup>
    ),
    question: (
      <OctantDialogPresence>
        {question === undefined ? null : question.retry !== undefined ? (
          <OctantDialog
            describedBy={questionDescId}
            label={question.title}
            labelledBy={questionTitleId}
            onClose={() => hold({ question: undefined })}
            open
          >
            <OctantDialogHeader
              description={question.body}
              descriptionId={questionDescId}
              onClose={() => hold({ question: undefined })}
              title={question.title}
              titleId={questionTitleId}
            />
            <OctantDialogFooter>
              <OctantButton
                disabled={connect.busy}
                onClick={() => hold({ question: undefined })}
                type="button"
                variant="secondary"
              >
                Cancel
              </OctantButton>
              <OctantButton
                disabled={connect.busy}
                onClick={() => {
                  const retry = question.retry;
                  hold({ question: undefined });
                  if (retry !== undefined) void retry.act();
                }}
                type="button"
                variant="secondary"
              >
                {question.retry.label}
              </OctantButton>
              <OctantButton
                disabled={connect.busy}
                onClick={() => {
                  hold({ question: undefined });
                  void question.act();
                }}
                type="button"
                variant="destructive"
              >
                {question.confirm}
              </OctantButton>
            </OctantDialogFooter>
          </OctantDialog>
        ) : (
          <OctantConfirmDialog
            confirmLabel={question.confirm}
            destructive
            onCancel={() => hold({ question: undefined })}
            onConfirm={() => {
              hold({ question: undefined });
              void question.act();
            }}
            restoreFocus={opener}
            title={question.title}
          >
            {question.body}
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    ),
    onlyComputer:
      status.standing.kind === "in" &&
      unread === undefined &&
      account !== undefined &&
      isOnlyComputer(account),
  };
}

function isOnlyComputer({ accepted, entries, leftBehind }: ConnectHostAccount): boolean {
  const on = new Set(accepted.map(({ entryId }) => entryId));
  const others = entries.filter(({ current, role }) => !current && role !== "device");
  return (
    !others.some(({ entryId }) => on.has(entryId)) && !leftBehind.some((left) => left.computer)
  );
}

/** Its name went with its sign-in, unless this computer was given one. */
const leftBehindName = ({ computer, name }: ConnectLeftBehind): string =>
  name ?? (computer ? "Earlier computer" : "Earlier device");

/**
 * What is left to say of a computer beside its **Show in this app** switch,
 * which says on and off itself. On is the person's choice, so one this app has
 * not reached yet says what it waits for.
 */
function hereWords({ here, refusal }: ConnectComputerHere): string | undefined {
  switch (here) {
    case "on":
    case "off":
      return undefined;
    case "adding":
      return "Being added to this app";
    case "waiting":
      return refusal === "offline" ? "Added when it is next online" : "Not added yet";
    case "changed":
      return "Not the computer you paired with";
  }
}

/** Every way to sign in that was added, by its id. */
const waysIn = ({ passkeys, providerLinks }: ConnectHostAccount): ReadonlyArray<string> => [
  ...providerLinks.map(({ linkId }) => String(linkId)),
  ...(passkeys ?? []).map(({ passkeyId }) => String(passkeyId)),
];

const LIST = new Intl.ListFormat("en", { type: "conjunction" });

/** The devices a computer let in stay on the list when it goes, so the person is told which. */
function letInWords(names: ReadonlyArray<string>): string {
  if (names.length === 0) return "";
  if (names.length === 1) {
    return ` It accepted ${names.join()}, which stays accepted. Sign it out too if it is not yours.`;
  }
  const shown =
    names.length > 3 ? [...names.slice(0, 2), `${String(names.length - 2)} others`] : names;
  return ` It accepted ${LIST.format(shown)}, which stay accepted. Sign them out too if they are not yours.`;
}

const passkeysGoWords = (count: number): string =>
  count === 0
    ? ""
    : count === 1
      ? " The passkey it added goes too."
      : " The passkeys it added go too.";

/** A link does not say which computer made it, so the person looks whether it is theirs. */
function linksStayWords(links: ConnectHostAccount["providerLinks"]): string {
  const names = [...new Set(links.map(({ name }) => name))];
  if (names.length === 0) return "";
  return names.length === 1
    ? ` ${names.join()} stays linked. Unlink it under Account if it is not yours.`
    : ` ${LIST.format(names)} stay linked. Unlink them under Account if they are not yours.`;
}

type Passkey = NonNullable<ConnectHostAccount["passkeys"]>[number];

/** Whoever added one off the list chose the name it was added under, so that is not shown. */
const NOT_ON_LIST = "a computer that is not on your list";

function passkeyWords(passkey: Passkey, now: number, from: string): string {
  const { addedAt, lastUsedAt, notOnList } = passkey;
  return [
    `Added on ${from}, ${connectDay(addedAt, now)}.`,
    ...(notOnList ? ["Remove it if you do not know it."] : []),
    ...(lastUsedAt === undefined ? [] : [`Last used ${connectUsedAgo(lastUsedAt, now)}.`]),
  ].join(" ");
}

interface EntrySeen {
  readonly entry: ConnectAccountEntry;
  readonly accepted: boolean;
  readonly removedHere: boolean;
  readonly here: ConnectComputerHere | undefined;
  readonly now: number;
}

/**
 * Being on the account's list pairs nothing by itself, so a row says which of
 * the two it is. A computer this app is paired with has said the rest already,
 * but not that another one answers in its place.
 */
function entryState(input: EntrySeen, row: "listed" | "paired"): string {
  const { accepted, entry, here, now, removedHere } = input;
  const { computer } = entry;
  const lastUsed = formatWhen(Date.parse(entry.lastUsedAt), now);
  const added = here && (row === "listed" || here.here === "changed") ? hereWords(here) : undefined;
  return [
    ...(row === "listed" && here?.here === "on" ? ["Paired"] : []),
    ...(row === "listed" && here?.here === "on" ? [] : [LISTED]),
    PLATFORM_NAMES[entry.platform],
    // One that is there now says so in its state word.
    ...(entry.current || row === "paired" || computer?.online === true
      ? []
      : [`Last ${computer === undefined ? "used" : "seen"} ${lastUsed}`]),
    ...(accepted ? [] : ["Not accepted yet"]),
    ...(removedHere ? ["Removed on this computer"] : []),
    ...(added === undefined ? [] : [added]),
    // Said only where it is news: being offline is said above.
    ...(here?.refusal === undefined || here.refusal === "offline"
      ? []
      : [connectAddRefusalWords(here.refusal)]),
  ].join(" · ");
}

const LISTED = "Listed on Octant Connect";

interface ComputersInApp {
  /** Undefined until they were read, and where no window can add one. */
  readonly computers: ReadonlyArray<ConnectComputerHere> | undefined;
  /** The names this app has for them, which each computer gave itself. */
  readonly names: ReadonlyMap<string, string>;
  readonly use: (hostId: string, on: boolean) => Promise<void>;
  /** Pairs again with one that has another key than the person paired with. */
  readonly replace: (hostId: string) => Promise<void>;
}

const NONE = () => undefined;
const NEVER = () => NONE;

function useComputersInApp(
  stack: HostFederationStack | undefined,
  hub: HubAdministrationBridge,
  addComputerThroughConnect: OctantHostBridge["addComputerThroughConnect"],
): ComputersInApp {
  const connect = connectHostOf(hub);
  const all: ConnectComputers | undefined = useMemo(
    () =>
      stack === undefined || addComputerThroughConnect === undefined
        ? undefined
        : connectComputersInWindow({ connect, stack, bridge: { addComputerThroughConnect } }),
    [addComputerThroughConnect, connect, stack],
  );
  // The window keeps them up to date; a person who opens this page looks at them now.
  useEffect(() => void all?.sync().catch(() => undefined), [all]);
  const computers = useSyncExternalStore(all?.subscribe ?? NEVER, all?.current ?? NONE);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (stack === undefined || computers === undefined) return;
    let closed = false;
    const on = new Set(computers.flatMap(({ here, hostId }) => (here === "on" ? [hostId] : [])));
    void stack.registry.list().then(
      (hosts) => {
        if (closed) return;
        setNames(
          new Map(
            hosts.flatMap(({ displayName, hostId }) =>
              on.has(String(hostId)) ? [[String(hostId), displayName] as const] : [],
            ),
          ),
        );
      },
      () => undefined,
    );
    return () => {
      closed = true;
    };
  }, [computers, stack]);
  return {
    computers,
    names,
    use: async (hostId, on) => await all?.use(hostId, on).catch(() => undefined),
    replace: async (hostId) => await all?.replace(hostId).catch(() => undefined),
  };
}
