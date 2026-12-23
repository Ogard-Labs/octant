import type {
  ConnectComputerHere,
  ConnectComputers,
} from "@octant/client-runtime/connect-computers";
import { PLATFORM_NAMES, connectAddRefusalWords } from "@octant/client-runtime/connect-words";
import type {
  ConnectAccountEntry,
  ConnectHostAccount,
  ConnectHostStatus,
  ConnectLeftBehind,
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
import { ConnectCodeRow, openProviderPage } from "./ConnectSignIn";
import { connectHostOf, type ConnectHost } from "./useConnectHost";

const REFRESH_MS = 30_000;

interface Question {
  readonly title: string;
  readonly body: string;
  readonly confirm: string;
  readonly command: Parameters<ConnectHost["run"]>[0];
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
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly focusedSetting?: string | undefined;
  readonly now?: () => number;
}) {
  const { connect, signedIn, status } = props;
  const readAccount = connect.readAccount;
  const windowless = signedIn.role === "computer";
  const inApp = useComputersInApp(
    useHostFederationStack(),
    props.hub,
    props.addComputerThroughConnect,
  );
  const [account, setAccount] = useState<ConnectHostAccount>();
  const [problem, setProblem] = useState<string>();
  /** Why the last linking ended; said once its code row, which says it meanwhile, is gone. */
  const [linkProblem, setLinkProblem] = useState<string>();
  const [question, setQuestion] = useState<Question>();
  const opener = useRef<HTMLElement | null>(null);

  const refresh = useCallback(async () => {
    const answer = await readAccount();
    if (typeof answer === "string") {
      setProblem(answer);
      return;
    }
    setAccount(answer);
    setProblem(undefined);
  }, [readAccount]);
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

  const run = async (command: Question["command"]) => {
    const { refused, status: after } = await connect.run(command);
    setLinkProblem(undefined);
    if (command.kind === "link-provider") {
      openProviderPage(props.externalUrlHost, after?.signIn);
    }
    if (refused === undefined) await refresh();
    else setProblem(refused);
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
              command: { kind: "sign-out-everywhere" },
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
          {account === undefined && problem === undefined ? (
            <SettingsSkeletonRows label="Reading your computers and devices" rows={2} />
          ) : null}
          {entries.map((entry) => {
            const here = inApp.computers?.find(({ entryId }) => entryId === entry.entryId);
            const accepted =
              status.standing.kind !== "in" || account?.accepted.includes(entry.entryId) === true;
            const removedHere = account?.removedHere.includes(entry.entryId) === true;
            const name =
              here === undefined ? entry.name : (inApp.names.get(here.hostId) ?? here.name);
            return (
              <SettingRow
                description={entryState({ entry, accepted, removedHere, here, now })}
                focused={entry.current && props.focusedSetting === "connect-devices"}
                key={entry.entryId}
                label={name}
                scope="host"
                settingId={`connect-entry-${entry.entryId}`}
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
                    command: { kind: "take-off", member: left.member },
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
        {problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>}
      </SettingsSection>
      <SettingsSection title="Account">
        <div className="setgroup">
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
                variant="secondary"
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
          {status.threadSettings === undefined ? null : (
            <SettingRow
              label="Thread settings copy"
              description="Delete all shared groups, including any this computer doesn’t sync."
              focused={props.focusedSetting === "connect-thread-settings-copy"}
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
                  command: { kind: "delete-thread-settings-copy" },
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
              variant="secondary"
            >
              Delete copy…
            </OctantButton>
          </SettingRow>
        </div>
        {linking !== undefined || linkProblem === undefined ? null : (
          <SettingsState kind="error">{linkProblem}</SettingsState>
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
              void run(question.command);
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
};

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
