import type {
  ConnectComputerHere,
  ConnectComputers,
} from "@octant/client-runtime/connect-computers";
import { PLATFORM_NAMES, connectAddRefusalWords } from "@octant/client-runtime/connect-words";
import type {
  ConnectAccountEntry,
  ConnectHostAccount,
  ConnectLeftBehind,
} from "@octant/contracts/octant-connect";
import {
  useCallback,
  useEffect,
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
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { connectComputersInWindow } from "./connectComputersInWindow";
import { ConnectCodeRow, openProviderPage } from "./ConnectSignIn";
import { connectHostOf, type ConnectHost } from "./useConnectHost";

const REFRESH_MS = 30_000;

interface Question {
  readonly title: ConfirmQuestion;
  readonly body: string;
  readonly confirm: string;
  readonly command: Parameters<ConnectHost["run"]>[0];
}

/** The account's part of the one list of computers and devices, and the account's own rows. */
export interface ConnectAccountParts {
  /** The account's other computers and devices, where they can be read here. */
  readonly count: number;
  /** What a paired computer's row says and offers when it is on Octant Connect too. */
  readonly onConnect: (hostId: string) => PairedComputerOnConnect | undefined;
  /**
   * The rows of the list for everything signed in to the account, but for the
   * computers that have a row there already because this app is paired with them.
   */
  readonly rows: (paired: ReadonlySet<string>) => ReactNode;
  /** Said under the list. */
  readonly problem: ReactNode;
  /** The rows of the account itself. */
  readonly account: ReactNode;
  /** The question an action asks first. */
  readonly question: ReactNode;
}

/**
 * What the account this computer is signed in to holds: the person's computers
 * and devices, which of the computers this app shows, what signs each one out,
 * and the account's own rows. Reads nothing while signed out.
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
  const signedIn = status?.signedIn?.contact === "ended" ? undefined : status?.signedIn;
  const windowless = signedIn?.role === "computer";
  const inApp = useComputersInApp(
    useHostFederationStack(),
    props.hub,
    props.addComputerThroughConnect,
  );
  /** Kept with the sign-in it was read for, so the next one starts from nothing. */
  const [read, setRead] = useState<{
    readonly entryId: string;
    readonly account?: ConnectHostAccount;
    readonly problem?: string;
  }>();
  /** Why the last linking ended; said once its code row, which says it meanwhile, is gone. */
  const [linkProblem, setLinkProblem] = useState<string>();
  const [question, setQuestion] = useState<Question>();
  const opener = useRef<HTMLElement | null>(null);

  const entryId = signedIn?.entryId;
  const { account, problem } = read !== undefined && read.entryId === entryId ? read : NOT_READ;
  const refresh = useCallback(async () => {
    if (entryId === undefined) return;
    const answer = await readAccount();
    setRead((before) =>
      typeof answer === "string"
        ? { ...(before?.entryId === entryId ? before : {}), entryId, problem: answer }
        : { entryId, account: answer },
    );
  }, [entryId, readAccount]);
  // Read again whenever something here changes it, and now and then for the others.
  const changed = JSON.stringify([
    signedIn?.name,
    signedIn?.contact,
    status?.reachable,
    status?.standing.kind,
    status?.asking.map(({ joinId }) => joinId),
  ]);
  useEffect(() => {
    if (windowless || entryId === undefined) return;
    return scheduleVisibleInterval(() => void refresh(), REFRESH_MS, { runImmediately: true });
  }, [changed, entryId, refresh, windowless]);

  if (status === undefined || signedIn === undefined || entryId === undefined) return undefined;

  if (windowless) {
    return {
      count: 0,
      onConnect: () => undefined,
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
    };
  }

  const run = async (command: Question["command"]) => {
    const { refused, status: after } = await connect.run(command);
    setLinkProblem(undefined);
    if (command.kind === "link-provider") {
      openProviderPage(props.externalUrlHost, after?.signIn);
    }
    if (refused === undefined) await refresh();
    else setRead({ ...(account === undefined ? {} : { account }), entryId, problem: refused });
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
  const linking = status.signIn?.linking === true ? status.signIn : undefined;
  const links = account?.providerLinks ?? [];
  const now = props.now?.() ?? Date.now();

  const seen = (entry: ConnectAccountEntry) => {
    const here = inApp.computers?.find((each) => each.entryId === entry.entryId);
    const accepted =
      status.standing.kind !== "in" || account?.accepted.includes(entry.entryId) === true;
    const removedHere = account?.removedHere.includes(entry.entryId) === true;
    const name = here === undefined ? entry.name : (inApp.names.get(here.hostId) ?? here.name);
    return { accepted, entry, here, name, now, removedHere };
  };
  const controls = ({ entry, here, name, removedHere }: ReturnType<typeof seen>) => (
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
                : "It leaves your computers, and every app that got it through Octant Connect loses it. What you paired with a code stays paired.",
            confirm: "Sign out",
            command: { kind: "sign-out-entry", entryId: entry.entryId },
          })}
          size="sm"
          type="button"
          variant="destructive"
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
    </>
  );

  return {
    count: entries.filter(({ current }) => !current).length + (account?.leftBehind.length ?? 0),
    onConnect: (hostId) => {
      const entry = entries.find(({ computer }) => computer?.hostId === hostId);
      if (entry === undefined) return undefined;
      const row = seen(entry);
      return { note: entryState(row, "paired"), controls: controls(row) };
    },
    rows: (paired) => (
      <>
        {account === undefined && problem === undefined ? (
          <SettingsSkeletonRows label="Reading your computers and devices" rows={2} />
        ) : null}
        {entries
          .filter(({ computer }) => computer === undefined || !paired.has(computer.hostId))
          .map((entry) => {
            const row = seen(entry);
            return (
              <SettingRow
                description={entryState(row, "listed")}
                focused={entry.current && props.focusedSetting === "connect-devices"}
                key={entry.entryId}
                label={row.name}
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
          const name = leftBehindName(left);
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
                  command: { kind: "take-off", member: left.member },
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
    problem: problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>,
    account: (
      <SettingGroup label="Account">
        {linking !== undefined ? (
          <ConnectCodeRow
            connect={connect}
            externalUrlHost={props.externalUrlHost}
            key={linking.requestId}
            onEnded={(reason) => (reason === undefined ? void refresh() : setLinkProblem(reason))}
            signIn={linking}
          />
        ) : null}
        {links.map((link) => (
          <SettingRow
            description={`Signs in to this account · Linked ${formatWhen(Date.parse(link.linkedAt), now)}`}
            focused={props.focusedSetting === "connect-provider"}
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
                command: { kind: "unlink-provider", linkId: link.linkId },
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
        linking !== undefined ||
        links.length > 0 ? null : (
          <SettingRow
            description="Then you can sign in with it instead of an email code."
            focused={props.focusedSetting === "connect-provider"}
            label={signedIn.provider.name}
            scope="host"
            settingId="connect-provider"
          >
            <OctantButton
              disabled={connect.busy}
              onClick={() => void run({ kind: "link-provider" })}
              size="sm"
              type="button"
              variant="secondary"
            >
              Link {signedIn.provider.name}
            </OctantButton>
          </SettingRow>
        )}
        <SettingRow
          description="Each computer keeps its own when you delete the copy on Octant Connect."
          focused={props.focusedSetting === "connect-profile-copy"}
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
              command: { kind: "delete-profile-copy" },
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
          focused={props.focusedSetting === "connect-sign-out-everywhere"}
          label="Lost a computer or a phone?"
          scope="host"
          settingId="connect-sign-out-everywhere"
        >
          <OctantButton
            aria-haspopup="dialog"
            disabled={connect.busy || account === undefined}
            onClick={ask({
              title: "Sign everything out?",
              body: "Every computer and device, this one included, is signed out and must be accepted again. What you only paired with a code stays paired.",
              confirm: "Sign out everywhere",
              command: { kind: "sign-out-everywhere" },
            })}
            size="sm"
            type="button"
            variant="destructive"
          >
            Sign out everywhere…
          </OctantButton>
        </SettingRow>
        {linking !== undefined || linkProblem === undefined ? null : (
          <SettingsState kind="error">{linkProblem}</SettingsState>
        )}
      </SettingGroup>
    ),
    question: (
      <OctantDialogPresence>
        {question === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel={question.confirm}
            destructive
            onCancel={() => setQuestion(undefined)}
            onConfirm={() => {
              setQuestion(undefined);
              void run(question.command);
            }}
            restoreFocus={opener}
            title={question.title}
          >
            {question.body}
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    ),
  };
}

const NOT_READ: { readonly account?: ConnectHostAccount; readonly problem?: string } = {};

/** Its name went with its sign-in, unless this computer was given one. */
const leftBehindName = ({ computer, name }: ConnectLeftBehind): string =>
  name ?? (computer ? "Earlier computer" : "Earlier device");

const HERE: Readonly<Record<ConnectComputerHere["here"], string>> = {
  on: "In this app",
  off: "Not in this app",
  adding: "Being added to this app",
  waiting: "Not in this app yet",
};

interface EntrySeen {
  readonly entry: ConnectAccountEntry;
  readonly accepted: boolean;
  readonly removedHere: boolean;
  readonly here: ConnectComputerHere | undefined;
  readonly now: number;
}

/**
 * Being on the account's list pairs nothing by itself, so a row says which of
 * the two it is. A computer this app is paired with has said the rest already.
 */
function entryState(input: EntrySeen, row: "listed" | "paired"): string {
  const { accepted, entry, here, now, removedHere } = input;
  const { computer } = entry;
  const lastUsed = formatWhen(Date.parse(entry.lastUsedAt), now);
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
    ...(here === undefined || row === "paired" ? [] : [HERE[here.here]]),
    // Said only where it is news: the row says already that it is offline.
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
  };
}
