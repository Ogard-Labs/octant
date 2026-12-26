import type {
  ThreadSecretAction,
  ThreadSecretsClient,
} from "@octant/client-runtime/thread-secrets-client";
import type {
  RememberedThreadSecret,
  ThreadSecretsHostView,
} from "@octant/contracts/thread-secrets";
import { useCallback, useEffect, useRef, useState } from "react";
import { THREAD_SECRET_SOURCES, threadSecretTimeLeft } from "../credentials/ActiveThreadSecrets";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { useNumberedNames, useSettingsDisplay } from "../privacy/displayMask";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import {
  SettingAnchor,
  SettingsCompactRow,
  SettingsEmptyRow,
  SettingsSection,
  SettingsState,
} from "./primitives";

const REFRESH_MS = 5_000;

type ActiveThreadSecret = ThreadSecretsHostView["active"][number];

/**
 * Every secret a thread may use now, then every secret Octant remembers, in
 * one list. Both leave it the same way: the value is deleted, so the button is
 * a destructive one and asks first.
 */
export function ThreadSecretsSettings(props: {
  readonly client: ThreadSecretsClient;
  readonly focusedSetting?: string | undefined;
  /** Leaves the section out while there is no secret, on a page not set up yet. */
  readonly hiddenWhileEmpty?: boolean;
}) {
  const { client, focusedSetting } = props;
  const [view, setView] = useState<ThreadSecretsHostView>();
  const [unread, setUnread] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [forgetting, setForgetting] = useState<RememberedThreadSecret>();
  const [revoking, setRevoking] = useState<ActiveThreadSecret>();
  const opener = useRef<HTMLButtonElement | null>(null);
  // A slow answer must not replace a newer one, such as the list after a Revoke.
  const asked = useRef(0);

  const load = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const next = await client.readHost();
      if (turn !== asked.current) return;
      setView(next);
      setUnread(false);
    } catch {
      if (turn === asked.current) setUnread(true);
    }
  }, [client]);

  useEffect(() => {
    const stop = scheduleVisibleInterval(() => void load(), REFRESH_MS, { runImmediately: true });
    return () => {
      stop();
      asked.current += 1;
    };
  }, [load]);

  const run = async (command: ThreadSecretAction, failure: string) => {
    setBusy(true);
    setProblem(undefined);
    try {
      const { status } = await client.execute(command);
      // Gone is what was asked for.
      if (status === "refused" || status === "not-taken") setProblem(failure);
    } catch {
      setProblem(failure);
    } finally {
      setBusy(false);
      await load();
    }
  };

  const active = view?.active ?? [];
  const remembered = view?.remembered ?? [];
  const { enabled: masked } = useSettingsDisplay();
  const secretName = useNumberedNames(
    [...active, ...remembered].map((entry) => entry.id),
    (number) => `Secret ${number}`,
  );
  useEffect(() => {
    if (masked) {
      setRevoking(undefined);
      setForgetting(undefined);
    }
  }, [masked]);
  const nothing = active.length === 0 && remembered.length === 0;
  if (props.hiddenWhileEmpty === true && nothing && !unread && problem === undefined) return null;
  // A link to a kind of secret that has no row lands on the list itself.
  const landsOnList =
    (focusedSetting === "thread-secrets-active" && active.length === 0) ||
    (focusedSetting === "thread-secrets-remembered" && remembered.length === 0);

  return (
    <>
      <SettingsSection
        description="What agents may use in your threads now, then the secrets Octant remembers. It offers a remembered one only on a card that asks for the same name."
        title="Thread secrets"
      >
        <SettingAnchor
          className="setgroup"
          focused={landsOnList}
          landsOn="section"
          settingId={
            focusedSetting === "thread-secrets-remembered"
              ? "thread-secrets-remembered"
              : "thread-secrets-active"
          }
        >
          {view === undefined ? (
            <SettingsState kind={unread ? "error" : "loading"}>
              {unread ? "Secrets could not be read from this computer." : "Reading secrets…"}
            </SettingsState>
          ) : nothing ? (
            <SettingsEmptyRow>No thread has a secret, and none is remembered.</SettingsEmptyRow>
          ) : null}
          {active.map((secret) => (
            <SettingsCompactRow
              focused={focusedSetting === "thread-secrets-active"}
              key={secret.id}
              label={secretName(secret.id, secret.label)}
              meta={[
                threadSecretTimeLeft(secret),
                THREAD_SECRET_SOURCES[secret.source],
                ...(masked ? [] : [secret.threadTitle, secret.name]),
              ]
                .filter(Boolean)
                .join(" · ")}
              labelWraps
              metaWraps
              settingId="thread-secrets-active"
            >
              <OctantButton
                aria-label={`Revoke ${secretName(secret.id, secret.label + ", " + secret.name)}`}
                disabled={busy || masked}
                onClick={(event) => {
                  opener.current = event.currentTarget;
                  setRevoking(secret);
                }}
                size="sm"
                type="button"
                variant="destructive"
              >
                Revoke
              </OctantButton>
            </SettingsCompactRow>
          ))}
          {remembered.map((secret) => (
            <SettingsCompactRow
              focused={focusedSetting === "thread-secrets-remembered"}
              key={secret.id}
              label={secretName(secret.id, secret.name)}
              labelWraps
              metaWraps
              meta={`Remembered · ${
                secret.source === "pasted"
                  ? "In this computer's credential store"
                  : "The address of a 1Password item"
              }`}
              settingId="thread-secrets-remembered"
            >
              <OctantButton
                aria-label={`Forget ${secretName(secret.id, secret.name)}`}
                disabled={busy || masked}
                onClick={(event) => {
                  opener.current = event.currentTarget;
                  setForgetting(secret);
                }}
                size="sm"
                type="button"
                variant="destructive"
              >
                Forget
              </OctantButton>
            </SettingsCompactRow>
          ))}
        </SettingAnchor>
        <div aria-live="polite">
          {problem === undefined ? null : (
            <SettingsState kind="error">
              {masked ? "The secret could not be updated. Try again." : problem}
            </SettingsState>
          )}
        </div>
      </SettingsSection>

      {/* Discard retained dialog content immediately, including during an exit animation. */}
      <OctantDialogPresence key={masked ? "hidden-revoke" : "revoke"}>
        {masked || revoking === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel="Revoke secret"
            destructive
            onCancel={() => setRevoking(undefined)}
            onConfirm={() => {
              const { id, label, threadId } = revoking;
              setRevoking(undefined);
              void run(
                { kind: "revoke", threadId, secretId: id },
                `${label} could not be revoked. Try again.`,
              );
            }}
            pending={busy}
            restoreFocus={opener}
            title={`Revoke ${revoking.label}?`}
          >
            The thread loses it at once, and the secret and its file are deleted from this computer.
            A command that already read it keeps what it read.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      <OctantDialogPresence key={masked ? "hidden-forget" : "forget"}>
        {masked || forgetting === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel="Forget secret"
            destructive
            onCancel={() => setForgetting(undefined)}
            onConfirm={() => {
              const { id, name } = forgetting;
              setForgetting(undefined);
              void run({ kind: "forget", id }, `${name} could not be forgotten. Try again.`);
            }}
            pending={busy}
            restoreFocus={opener}
            title={`Forget ${forgetting.name}?`}
          >
            {forgetting.source === "pasted"
              ? "Its value is deleted from this computer's credential store. "
              : "Nothing in 1Password is changed or deleted. "}
            A thread that has it keeps it until it is revoked there or its thread is archived.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </>
  );
}
