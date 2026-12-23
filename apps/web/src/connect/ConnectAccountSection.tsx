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
  type ConnectHostStatus,
  type ConnectLeftBehind,
} from "@octant/contracts/octant-connect";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { formatWhen } from "../host/hubEntranceAction";
import {
  useHostFederationStack,
  type HostFederationStack,
} from "../host/useHostFederationLifecycle";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import {
  SettingRow,
  SettingsEmptyRow,
  SettingsSection,
  SettingsSkeletonRows,
  SettingsState,
} from "../settings/primitives";
import type { HubAdministrationBridge, OctantHostBridge } from "../shell/hostBridge";
import type { ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { connectComputersInWindow } from "./connectComputersInWindow";
import { ConnectBrowserRow, openSignInPage } from "./ConnectSignIn";
import { connectDay, connectUsedAgo } from "./connectWindowWords";
import { useBrowserAnswer } from "./useBrowserAnswer";
import { connectHostOf, type ConnectHost } from "./useConnectHost";

const REFRESH_MS = 30_000;

interface Question {
  readonly title: string;
  readonly body: string;
  readonly confirm: string;
  readonly act: () => Promise<void>;
}

/**
 * The person's computers and devices: which of the computers this app shows,
 * and what signs each one out.
 */
export function ConnectAccountSection(props: {
  readonly connect: ConnectHost;
  readonly hub: HubAdministrationBridge;
  readonly addComputerThroughConnect: OctantHostBridge["addComputerThroughConnect"];
  readonly status: ConnectHostStatus;
  readonly signedIn: NonNullable<ConnectHostStatus["signedIn"]>;
  /** The account as it was last read, or nothing when it could not be. */
  readonly onRead: (account: ConnectHostAccount | undefined) => void;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly focusedSetting?: string | undefined;
  readonly now?: () => number;
}) {
  const { connect, onRead, signedIn, status } = props;
  const readAccount = connect.readAccount;
  const windowless = signedIn.role === "computer";
  const inApp = useComputersInApp(
    useHostFederationStack(),
    props.hub,
    props.addComputerThroughConnect,
  );
  const [account, setAccount] = useState<ConnectHostAccount>();
  /** Why the list could not be read, until it can. */
  const [unread, setUnread] = useState<string>();
  /** What the last command left to know. A later look at the list does not take it away. */
  const [problem, setProblem] = useState<string>();
  /** Why the browser added no way to sign in. */
  const [addProblem, setAddProblem] = useState<string>();
  /** The ways to sign in as adding one began here, since only a new one says that it worked. */
  const waysInBefore = useRef<ReadonlyArray<string>>(undefined);
  const [question, setQuestion] = useState<Question>();
  const opener = useRef<HTMLElement | null>(null);

  const refresh = useCallback(async () => {
    const answer = await readAccount();
    onRead(typeof answer === "string" ? undefined : answer);
    if (typeof answer === "string") {
      setUnread(answer);
      return undefined;
    }
    setAccount(answer);
    setUnread(undefined);
    return answer;
  }, [onRead, readAccount]);
  // Read again whenever something here changes it, and now and then for the others.
  const changed = JSON.stringify([
    signedIn.name,
    signedIn.contact,
    status.reachable,
    status.standing.kind,
    status.asking.map(({ joinId }) => joinId),
  ]);
  useEffect(() => {
    if (windowless) return;
    return scheduleVisibleInterval(() => void refresh(), REFRESH_MS, { runImmediately: true });
  }, [changed, refresh, windowless]);

  // Where there can be no passkeys, a link to them lands on the list.
  const focusedSetting =
    props.focusedSetting === "connect-passkey" &&
    account !== undefined &&
    account.passkeys === undefined
      ? "connect-devices"
      : props.focusedSetting;
  const adding = status.signIn?.linking === true ? status.signIn : undefined;
  const stopAdding = useBrowserAnswer(adding, (over) => {
    void refresh().then((after) => {
      const before = waysInBefore.current;
      if (after === undefined || before === undefined) return;
      if (waysIn(after).every((id) => before.includes(id))) {
        setAddProblem(connectCodeRefusalWords("code-refused", over));
      }
    });
  });

  if (windowless) {
    return (
      <SettingsSection title="Computers and devices">
        <SettingsEmptyRow>
          This computer was signed in from the command line, so it sees none of the others. Sign out
          and in again here to use them in this app.
        </SettingsEmptyRow>
      </SettingsSection>
    );
  }

  const run = async (command: ConnectHostCommand) => {
    setAddProblem(undefined);
    const { refused } = await connect.run(command);
    setProblem(refused);
    if (refused === undefined) await refresh();
  };
  const signOut = async (entryId: ConnectEntryId, name: string) => {
    const { kind, refused } = await connect.run({ kind: "sign-out-entry", entryId });
    // Its sign-in is gone; that others may still let it in is what is left to know.
    const signedOut = refused === undefined || kind === "still-accepted";
    setProblem(
      kind === "still-accepted"
        ? `${name} is signed out of Octant Connect, but your other computers may still accept it. Take it off on one of them.`
        : refused,
    );
    if (signedOut) await refresh();
  };
  const add = async (kind: "link-provider" | "add-passkey") => {
    waysInBefore.current = account === undefined ? undefined : waysIn(account);
    const { refused, status: after } = await connect.run({ kind });
    setAddProblem(refused);
    if (refused === undefined) openSignInPage(props.externalUrlHost, after?.signIn);
  };
  const ask = (next: Question) => (event: { readonly currentTarget: HTMLElement }) => {
    opener.current = event.currentTarget;
    setQuestion(next);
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
  const hereOf = (entry: ConnectAccountEntry) =>
    inApp.computers?.find(({ entryId }) => entryId === entry.entryId);
  const nameOf = (entry: ConnectAccountEntry): string => {
    const here = hereOf(entry);
    return here === undefined ? entry.name : (inApp.names.get(here.hostId) ?? here.name);
  };
  /** When and where it was let in, by the word of the computer that signed it. */
  const acceptedWords = (entry: ConnectAccountEntry): string | undefined => {
    const acceptance = acceptances.get(entry.entryId);
    if (acceptance === undefined) return undefined;
    const day = connectDay(acceptance.at, now);
    if (acceptance.by === entry.entryId) return `First computer, ${day}.`;
    const by = entries.find(({ entryId }) => entryId === acceptance.by);
    return by === undefined ? `Accepted ${day}.` : `Accepted on ${nameOf(by)}, ${day}.`;
  };
  /** Whom a computer let in stays when it goes, the newest first here, and so does a linked account. Its passkeys do not. */
  const leavesBehind = (entry: ConnectAccountEntry): string => {
    const letIn = entries
      .filter((each) => {
        const by = acceptances.get(each.entryId)?.by;
        return by === entry.entryId && each !== entry && !each.current;
      })
      .toSorted((left, right) => acceptedAt(right) - acceptedAt(left))
      .map(nameOf);
    // The window is told no keys, so a name two computers share says nothing.
    const alone = entries.filter(({ computer, name }) => computer && name === entry.name);
    const added =
      passkeys?.filter(({ addedOn, notOnList }) => !notOnList && addedOn === entry.name) ?? [];
    const go = acceptances.has(entry.entryId) && alone.length === 1 ? added.length : 0;
    return `${letInWords(letIn)}${passkeysGoWords(go)}${linksStayWords(links)}`;
  };
  const acceptedAt = ({ entryId }: ConnectAccountEntry): number =>
    Date.parse(acceptances.get(entryId)?.at ?? "") || 0;
  return (
    <>
      <SettingsSection
        actions={
          <OctantButton
            aria-haspopup="dialog"
            disabled={connect.busy || account === undefined}
            onClick={ask({
              title: "Sign everything out?",
              body: "Every computer and device, this one included, is signed out and must be accepted again. What you only paired with a code stays paired.",
              confirm: "Sign out everywhere",
              act: () => run({ kind: "sign-out-everywhere" }),
            })}
            size="sm"
            type="button"
            variant="ghost"
          >
            Sign out everywhere…
          </OctantButton>
        }
        description="Turn a computer off to leave it out of this app. Your other apps keep it."
        title="Computers and devices"
      >
        <div className="setgroup">
          {account === undefined && unread === undefined ? (
            <SettingsSkeletonRows label="Reading your computers and devices" rows={2} />
          ) : null}
          {entries.map((entry) => {
            const here = hereOf(entry);
            const accepted = status.standing.kind !== "in" || acceptances.has(entry.entryId);
            const removedHere = account?.removedHere.includes(entry.entryId) === true;
            const name = nameOf(entry);
            const more = acceptedWords(entry);
            return (
              <SettingRow
                description={entryState({ entry, accepted, removedHere, here, now })}
                focused={entry.current && focusedSetting === "connect-devices"}
                key={entry.entryId}
                label={name}
                scope="host"
                settingId={`connect-entry-${entry.entryId}`}
                {...(more === undefined ? {} : { more })}
              >
                <div className="row">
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
                            : `It leaves your computers, and every app that got it through Octant Connect loses it. What you paired with a code stays paired.${leavesBehind(entry)}`,
                        confirm: "Sign out",
                        act: () => signOut(entry.entryId, name),
                      })}
                      size="sm"
                      type="button"
                      variant={here === undefined ? "secondary" : "ghost"}
                    >
                      Sign out…
                    </OctantButton>
                  )}
                  {here === undefined ? null : (
                    <OctantSwitch
                      checked={here.here !== "off"}
                      label={`Show ${name} in this app`}
                      onCheckedChange={(on) => void inApp.use(here.hostId, on)}
                    />
                  )}
                </div>
              </SettingRow>
            );
          })}
          {account?.leftBehind.map((left) => {
            const name = leftBehindName(left);
            return (
              <SettingRow
                description={`Signed out, but your computers still accept it · Accepted ${formatWhen(Date.parse(left.acceptedAt), now)}`}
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
                    act: () => run({ kind: "take-off", member: left.member }),
                  })}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Take off…
                </OctantButton>
              </SettingRow>
            );
          })}
        </div>
        {unread === undefined ? null : <SettingsState kind="error">{unread}</SettingsState>}
        {problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>}
      </SettingsSection>
      <SettingsSection title="Account">
        <div className="setgroup">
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
                variant="secondary"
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
              description={passkeyWords(passkey, now)}
              focused={place === 0 && focusedSetting === "connect-passkey"}
              key={passkey.passkeyId}
              label="Passkey"
              scope="host"
              settingId={`connect-passkey-${passkey.passkeyId}`}
            >
              <div className="row">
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
                  variant="secondary"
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
                variant="secondary"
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
              variant="secondary"
            >
              Delete copy…
            </OctantButton>
          </SettingRow>
        </div>
        {adding !== undefined || addProblem === undefined ? null : (
          <SettingsState kind="error">{addProblem}</SettingsState>
        )}
      </SettingsSection>
      <OctantDialogPresence>
        {question === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel={question.confirm}
            destructive
            onCancel={() => setQuestion(undefined)}
            onConfirm={() => {
              setQuestion(undefined);
              void question.act();
            }}
            restoreFocus={opener}
            title={question.title}
          >
            {question.body}
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </>
  );
}

/** Its name went with its sign-in, unless this computer was given one. */
const leftBehindName = ({ computer, name }: ConnectLeftBehind): string =>
  name ?? (computer ? "Earlier computer" : "Earlier device");

const HERE: Readonly<Record<ConnectComputerHere["here"], string>> = {
  on: "In this app",
  off: "Not in this app",
  adding: "Being added to this app",
  waiting: "Not in this app yet",
  changed: "Not the computer you paired with",
};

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
const passkeyFrom = ({ addedOn, notOnList }: Passkey): string =>
  notOnList ? "a computer that is not on your list" : addedOn;

function passkeyWords(passkey: Passkey, now: number): string {
  const { addedAt, lastUsedAt, notOnList } = passkey;
  return [
    `Added on ${passkeyFrom(passkey)}, ${connectDay(addedAt, now)}.`,
    ...(notOnList ? ["Remove it if you do not know it."] : []),
    ...(lastUsedAt === undefined ? [] : [`Last used ${connectUsedAgo(lastUsedAt, now)}.`]),
  ].join(" ");
}

function entryState(input: {
  readonly entry: ConnectAccountEntry;
  readonly accepted: boolean;
  readonly removedHere: boolean;
  readonly here: ConnectComputerHere | undefined;
  readonly now: number;
}): string {
  const { accepted, entry, here, now, removedHere } = input;
  const { computer } = entry;
  const lastUsed = formatWhen(Date.parse(entry.lastUsedAt), now);
  return [
    PLATFORM_NAMES[entry.platform],
    ...(entry.current
      ? []
      : [
          computer === undefined
            ? `Last used ${lastUsed}`
            : computer.online
              ? "Online"
              : `Last seen ${lastUsed}`,
        ]),
    ...(accepted ? [] : ["Not accepted yet"]),
    ...(removedHere ? ["Removed on this computer"] : []),
    ...(here === undefined ? [] : [HERE[here.here]]),
    // Said only where it is news: the row says already that it is offline.
    ...(here?.refusal === undefined || here.refusal === "offline"
      ? []
      : [connectAddRefusalWords(here.refusal)]),
  ].join(" · ");
}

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
