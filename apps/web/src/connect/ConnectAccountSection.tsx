import type {
  ConnectAccount,
  ConnectAccountEntry,
  ConnectHostStatus,
  ConnectPlatform,
} from "@octant/contracts/octant-connect";
import { useCallback, useEffect, useRef, useState } from "react";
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
import type { ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { ConnectCodeRow, openProviderPage } from "./ConnectSignIn";
import type { ConnectHost } from "./useConnectHost";

const REFRESH_MS = 30_000;

const PLATFORMS: Readonly<Record<ConnectPlatform, string>> = {
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
  ios: "iPhone or iPad",
  android: "Android",
  browser: "Browser",
};

interface Question {
  readonly title: string;
  readonly body: string;
  readonly confirm: string;
  readonly command: Parameters<ConnectHost["run"]>[0];
}

/**
 * The computers and devices signed in to one account, and what ends each
 * sign-in. Reading the list opens nothing: a computer is paired by its own
 * code before this app can use it.
 */
export function ConnectAccountSection(props: {
  readonly connect: ConnectHost;
  readonly status: ConnectHostStatus;
  readonly signedIn: NonNullable<ConnectHostStatus["signedIn"]>;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly focusedSetting?: string | undefined;
  readonly now?: () => number;
}) {
  const { connect, signedIn, status } = props;
  const readAccount = connect.readAccount;
  const windowless = signedIn.role === "computer";
  const paired = usePairedNames(useHostFederationStack());
  const [account, setAccount] = useState<ConnectAccount>();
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
  // Read again whenever this computer's own entry changes, and now and then for the others.
  useEffect(() => {
    if (windowless) return;
    return scheduleVisibleInterval(() => void refresh(), REFRESH_MS, { runImmediately: true });
  }, [refresh, windowless, signedIn.name, signedIn.contact, status.listed, status.reachable]);

  if (windowless) {
    return (
      <SettingsSection title="Computers and devices">
        <SettingsEmptyRow>
          This computer was signed in from the command line, so it sees no list. Sign out and in
          again here to see it.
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
              body: "Every computer and device, this one included, leaves Octant Connect. Each stays paired with the computers it is paired with now. To take that away, revoke it on each computer.",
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
        description="Being on this list opens nothing. Pair with each computer once, using its own code."
        title="Computers and devices"
      >
        <div className="setgroup">
          {account === undefined && problem === undefined ? (
            <SettingsSkeletonRows label="Reading your computers and devices" rows={2} />
          ) : null}
          {entries.map((entry) => (
            <SettingRow
              description={entryState(entry, paired, now)}
              focused={entry.current && props.focusedSetting === "connect-devices"}
              key={entry.entryId}
              label={pairedName(entry, paired) ?? entry.name}
              scope="host"
              settingId={`connect-entry-${entry.entryId}`}
            >
              {entry.current ? (
                <OctantStatusChip tone="neutral">This computer</OctantStatusChip>
              ) : (
                <OctantButton
                  aria-haspopup="dialog"
                  aria-label={`Sign out ${entry.name}`}
                  disabled={connect.busy}
                  onClick={ask({
                    title: `Sign out ${entry.name}?`,
                    body:
                      entry.computer === undefined
                        ? "It can no longer use Octant Connect. It stays paired with your computers and still connects directly. If you lost it, revoke it on each computer too."
                        : "It leaves this list, and connections to it through Octant Connect close. Devices stay paired with it.",
                    confirm: "Sign out",
                    command: { kind: "sign-out-entry", entryId: entry.entryId },
                  })}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Sign out…
                </OctantButton>
              )}
            </SettingRow>
          ))}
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

function entryState(
  entry: ConnectAccountEntry,
  paired: ReadonlyMap<string, string>,
  now: number,
): string {
  const platform = PLATFORMS[entry.platform];
  const { computer } = entry;
  if (computer === undefined) {
    return entry.current
      ? `${platform} · Not on your list`
      : `${platform} · Last used ${formatWhen(Date.parse(entry.lastUsedAt), now)}`;
  }
  return [
    platform,
    computer.online ? "Online" : `Last seen ${formatWhen(Date.parse(entry.lastUsedAt), now)}`,
    ...(computer.reachable ? ["Reachable through Connect"] : []),
    ...(entry.current
      ? []
      : [
          pairedName(entry, paired) === undefined
            ? "Not paired. Pair it on the same network"
            : "Paired",
        ]),
  ].join(" · ");
}

/** The name in this app's own pairing record, for the computer that record is about. */
function pairedName(
  { computer }: ConnectAccountEntry,
  paired: ReadonlyMap<string, string>,
): string | undefined {
  return computer === undefined
    ? undefined
    : paired.get(`${computer.hostId} ${computer.identityFingerprint}`);
}

/**
 * This window's pairings by host id and identity key, since a name on the list
 * proves nothing about which computer it is.
 */
function usePairedNames(stack: HostFederationStack | undefined): ReadonlyMap<string, string> {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (stack === undefined) return;
    let closed = false;
    void (async () => {
      const found = new Map<string, string>();
      for (const host of await stack.registry.list()) {
        if (host.kind !== "remote" || host.origin === undefined) continue;
        const record = await stack.deviceKeyStore.findByOrigin(host.origin);
        if (record === undefined) continue;
        found.set(`${host.hostId} ${record.hostKeyFingerprint}`, host.displayName);
      }
      if (!closed) setNames(found);
    })().catch(() => undefined);
    return () => {
      closed = true;
    };
  }, [stack]);
  return names;
}
