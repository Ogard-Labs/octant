import { CommandCredentialBindingsSettings } from "./CommandCredentialBindingsSettings";
import type { SecretStoresClient } from "@octant/client-runtime/secret-stores-client";
import { createThreadSecretsClient } from "@octant/client-runtime/thread-secrets-client";
import type {
  AwsCliKeyReference,
  SecretStoreCheckOutcome,
  SecretStoreSummary,
  SecretStoresCommand,
  SecretStoresResult,
  SecretStoreToolState,
} from "@octant/contracts/secret-stores";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { GoogleCliAccountSettings } from "./GoogleCliAccountSettings";
import { ManagedOnePasswordSettings } from "./ManagedOnePasswordSettings";
import { ThreadSecretsSettings } from "./ThreadSecretsSettings";
import "../styles/secret-stores.css";
import { KeyRound } from "../ui/icons";
import {
  SettingAnchor,
  SettingRow,
  SettingsEmptyPage,
  SettingsSection,
  SettingsState,
} from "./primitives";

/** What to say of a store that cannot answer, in plain words. */
const STORE_NOT_READY_TEXT: Readonly<
  Record<Exclude<SecretStoreToolState, "ready">, (label: string) => string>
> = {
  locked: (label) => `${label} is locked. Unlock it first.`,
  "not-installed": (label) =>
    `${label}'s command line tool (op) is not installed on this computer.`,
  unavailable: (label) => `Octant could not reach ${label}.`,
};

/**
 * What keeps a store from answering, on a line of its own with the way to ask
 * again: at the end of a sentence it read as part of what linking gives.
 */
function StoreNotReady(props: {
  readonly label: string;
  readonly tool: Exclude<SecretStoreToolState, "ready">;
  readonly retryDisabled: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <OctantAlert
      layout="row"
      onRetry={props.onRetry}
      retryDisabled={props.retryDisabled}
      role="status"
      tone={props.tool === "unavailable" ? "danger" : "warning"}
    >
      {STORE_NOT_READY_TEXT[props.tool](props.label)}
    </OctantAlert>
  );
}

export const SECRET_STORE_CHECK_TEXT: Readonly<Record<SecretStoreCheckOutcome, string>> = {
  found: "Found. Octant can read this item.",
  locked: "The password manager is locked. Unlock it, then check again.",
  missing: "No item with that reference was found.",
  unavailable: "Octant could not reach the password manager.",
  "not-linked": "Link the password manager first.",
  "invalid-reference": "That is not a valid item reference.",
};

const REFERENCE_PLACEHOLDER = "op://Vault/Item/field";

export interface SecretStoresSettingsSectionProps {
  /** Absent off this host: linking a store is host authority. */
  readonly client: SecretStoresClient | undefined;
  readonly projectNames?: ReadonlyMap<string, string>;
  readonly focusedSetting?: string | undefined;
}

/**
 * Settings › Password manager: link a password manager you already use, then
 * point a provider's API key at an item in it from the provider's own page.
 * Octant keeps the item's address and fetches the key when it is used. This
 * page never asks for, receives, or shows a key.
 *
 * Until a store is linked the page is one group that says what linking gives
 * and links it: checking an item, the two command lines and credential
 * commands all read from a linked store. A part that was set up before the
 * store was unlinked, and a secret a thread already has, stay on the page to
 * be taken away.
 */
export function SecretStoresSettingsSection(props: SecretStoresSettingsSectionProps) {
  const { client } = props;
  const display = useSettingsDisplay();
  const threadSecretsHost = client?.threadSecretsHost;
  const threadSecrets = useMemo(
    () =>
      threadSecretsHost === undefined ? undefined : createThreadSecretsClient(threadSecretsHost),
    [threadSecretsHost],
  );
  const [view, setView] = useState<Extract<SecretStoresResult, { kind: "secret-stores-view" }>>();
  const [problem, setProblem] = useState<string>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unlinking, setUnlinking] = useState<SecretStoreSummary>();
  const [reference, setReference] = useState("");
  const [checked, setChecked] = useState<SecretStoreCheckOutcome>();
  const [awsKey, setAwsKey] = useState<AwsCliKeyReference | null>();
  const [awsKeyIdReference, setAwsKeyIdReference] = useState("");
  const [awsSecretReference, setAwsSecretReference] = useState("");
  const [awsProblem, setAwsProblem] = useState<string>();

  const accept = useCallback((result: SecretStoresResult): boolean => {
    if (result.kind === "secret-stores-view") {
      setView(result);
      setProblem(undefined);
      return true;
    }
    if (result.kind === "secret-stores-refused") setProblem(result.message);
    return false;
  }, []);

  const load = useCallback(async () => {
    if (client === undefined) return;
    try {
      const result = await client.read();
      setLoadFailed(!accept(result));
    } catch {
      setLoadFailed(true);
    }
  }, [client, accept]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (client === undefined) return;
    void client
      .execute({ kind: "read-aws-cli-key" })
      .then((result) => {
        if (result.kind === "secret-stores-aws-cli-key") setAwsKey(result.reference);
      })
      .catch(() => undefined);
  }, [client]);

  const disabled = busy || display.enabled;
  const run = async (command: SecretStoresCommand): Promise<SecretStoresResult | undefined> => {
    if (client === undefined || disabled) return undefined;
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await client.execute(command);
      accept(result);
      return result;
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : "The password manager cannot be reached.",
      );
      return undefined;
    } finally {
      setBusy(false);
    }
  };

  if (client === undefined) {
    return (
      <div className="settings-section-stack" id="settings-secret-stores">
        <SettingsSection
          description="Link a password manager in the Octant app on the computer running Octant."
          title="Linked password manager"
        />
      </div>
    );
  }

  const linkedStore = view?.stores.find((store) => store.linked);

  const check = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled || linkedStore === undefined || reference.trim() === "") return;
    setChecked(undefined);
    void run({
      kind: "check-reference",
      store: linkedStore.kind,
      reference: reference.trim(),
    }).then((result) => {
      if (result?.kind === "secret-stores-checked") setChecked(result.outcome);
    });
  };

  const runAws = (command: SecretStoresCommand) => {
    setAwsProblem(undefined);
    void run(command).then((result) => {
      if (result?.kind === "secret-stores-aws-cli-key") {
        setAwsKey(result.reference);
        setAwsKeyIdReference("");
        setAwsSecretReference("");
      } else if (result?.kind === "secret-stores-refused") {
        setAwsProblem(result.message);
        setProblem(undefined);
      }
    });
  };

  const pointAws = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled || linkedStore === undefined) return;
    if (awsKeyIdReference.trim() === "" || awsSecretReference.trim() === "") return;
    runAws({
      kind: "point-aws-cli-key",
      store: linkedStore.kind,
      accessKeyIdReference: awsKeyIdReference.trim(),
      secretAccessKeyReference: awsSecretReference.trim(),
    });
  };

  const linked = linkedStore !== undefined;
  const storeLabel = (store: SecretStoreSummary) => (display.enabled ? "1Password" : store.label);
  const unlinkedStore = linked
    ? undefined
    : (view?.stores.find((store) => store.tool === "ready" || store.tool === "locked") ??
      view?.stores[0]);
  const problemLine =
    problem === undefined || view === undefined ? null : (
      <SettingsState kind="error">
        {display.enabled ? "The password manager request failed." : problem}
      </SettingsState>
    );

  const askAgain = () => {
    setBusy(true);
    void load().finally(() => setBusy(false));
  };
  // A refused link says the same thing in the host's own words, so its line
  // stands alone; the button that was refused asks again.
  const shownStore = linkedStore ?? unlinkedStore;
  const notReady =
    problem !== undefined || shownStore === undefined || shownStore.tool === "ready" ? null : (
      <StoreNotReady
        label={storeLabel(shownStore)}
        onRetry={askAgain}
        retryDisabled={busy}
        tool={shownStore.tool}
      />
    );

  return (
    <div className="settings-section-stack" id="settings-secret-stores">
      {view === undefined ? (
        <SettingsSection title="Linked password manager">
          {loadFailed ? (
            <OctantAlert layout="row" onRetry={askAgain} retryDisabled={busy} tone="danger">
              {!display.enabled && problem !== undefined
                ? problem
                : "Octant could not read the password manager link on this computer."}
            </OctantAlert>
          ) : (
            <SettingsState kind="loading">Reading the password manager link…</SettingsState>
          )}
        </SettingsSection>
      ) : linked ? (
        <SettingsSection
          description="Octant keeps only an item's address and asks the password manager for the key each time. Octant never stores, logs, or shows the key."
          title="Linked password manager"
        >
          <div className="setgroup">
            {view.stores.map((store) => (
              <SettingRow
                description={`${store.linked ? "Linked" : "Not linked"}${store.tool === "ready" ? " · Ready. Its command line tool is installed and it is unlocked." : ""}`}
                focused={props.focusedSetting === "secret-store-link"}
                key={store.kind}
                label={storeLabel(store)}
                scope="host"
                settingId="secret-store-link"
              >
                {store.linked ? (
                  <OctantButton
                    disabled={disabled}
                    onClick={() => setUnlinking(store)}
                    size="sm"
                    type="button"
                    variant="destructive"
                  >
                    Unlink
                  </OctantButton>
                ) : (
                  <OctantButton
                    disabled={disabled}
                    onClick={() => void run({ kind: "link-store", store: store.kind })}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Link {storeLabel(store)}
                  </OctantButton>
                )}
              </SettingRow>
            ))}
            {notReady}
          </div>
          <form aria-label="Check an item" className="setgroup" noValidate onSubmit={check}>
            <SettingRow
              description="Says whether Octant can read the item, and never shows it."
              focused={props.focusedSetting === "secret-store-check"}
              label="Check an item"
              more="To use an item as a provider's key, open that provider in Providers & Models."
              scope="host"
              settingId="secret-store-check"
            >
              <OctantInput
                aria-label="Item reference"
                autoComplete="off"
                className="settings-view__text-input"
                disabled={busy}
                maxLength={512}
                {...display.field(
                  reference,
                  (value) => {
                    setReference(value);
                    setChecked(undefined);
                  },
                  "secret",
                )}
                placeholder={display.enabled ? undefined : REFERENCE_PLACEHOLDER}
                spellCheck={false}
              />
              <OctantButton
                disabled={disabled || reference.trim() === ""}
                size="sm"
                type="submit"
                variant="secondary"
              >
                Check
              </OctantButton>
            </SettingRow>
          </form>
          <div aria-live="polite">
            {problemLine}
            {checked === undefined ? null : (
              <SettingsState kind={checked === "found" ? "success" : "error"}>
                {SECRET_STORE_CHECK_TEXT[checked]}
              </SettingsState>
            )}
          </div>
        </SettingsSection>
      ) : (
        <div>
          {/* The page's one group stands for every row it cannot draw yet, so
              a link to any of them lands here. */}
          <SettingAnchor focused={props.focusedSetting !== undefined} settingId="secret-store-link">
            <SettingsEmptyPage
              icon={<KeyRound size={16} />}
              title={
                view.brokerAvailable
                  ? "Use the password manager you already have"
                  : "This computer cannot link a password manager"
              }
              {...(!view.brokerAvailable || unlinkedStore === undefined
                ? {}
                : {
                    action: (
                      <OctantButton
                        disabled={disabled}
                        onClick={() => void run({ kind: "link-store", store: unlinkedStore.kind })}
                        size="sm"
                        type="button"
                        variant="default"
                      >
                        Link {storeLabel(unlinkedStore)}
                      </OctantButton>
                    ),
                  })}
            >
              {view.brokerAvailable
                ? "Octant asks it for a key each time one is needed, and never stores, logs or shows the key."
                : "You can link 1Password in the Octant app on a Mac, or on Linux with a password store such as GNOME Keyring or KWallet."}
            </SettingsEmptyPage>
          </SettingAnchor>
          {notReady}
          <div aria-live="polite">{problemLine}</div>
        </div>
      )}

      <ManagedOnePasswordSettings
        client={client.managedOnePassword}
        focusedSetting={props.focusedSetting}
      />

      {threadSecrets === undefined ? null : (
        <ThreadSecretsSettings
          client={threadSecrets}
          focusedSetting={props.focusedSetting}
          hiddenWhileEmpty={!linked}
        />
      )}

      {view?.brokerAvailable === true && (linked || (awsKey ?? null) !== null) ? (
        <SettingsSection
          description="Let the AWS command line in Octant's own shell sign in without your credentials file. Point it at the two items that hold your access key pair. Each command gets a session that lasts one hour, made from that pair, and never the pair itself."
          title="AWS command line"
        >
          <form aria-label="AWS command line" className="setgroup" noValidate onSubmit={pointAws}>
            {/* The two items first, then the row that uses them: "Use these
                items" above the fields it reads pointed at nothing yet. */}
            <SettingRow
              {...(linkedStore === undefined
                ? { description: "Link a password manager first." }
                : {})}
              htmlFor="secret-store-aws-key-id"
              label="Access key ID item"
              scope="host"
              settingId="secret-store-aws-cli-key-id"
            >
              <OctantInput
                autoComplete="off"
                className="settings-view__text-input"
                disabled={busy || linkedStore === undefined}
                id="secret-store-aws-key-id"
                maxLength={512}
                {...display.field(awsKeyIdReference, setAwsKeyIdReference, "secret")}
                placeholder={display.enabled ? undefined : "op://Vault/AWS/key id"}
                spellCheck={false}
              />
            </SettingRow>
            <SettingRow
              {...(linkedStore === undefined
                ? { description: "Link a password manager first." }
                : {})}
              htmlFor="secret-store-aws-secret"
              label="Secret access key item"
              scope="host"
              settingId="secret-store-aws-cli-secret"
            >
              <OctantInput
                autoComplete="off"
                className="settings-view__text-input"
                disabled={busy || linkedStore === undefined}
                id="secret-store-aws-secret"
                maxLength={512}
                {...display.field(awsSecretReference, setAwsSecretReference, "secret")}
                placeholder={display.enabled ? undefined : "op://Vault/AWS/secret"}
                spellCheck={false}
              />
            </SettingRow>
            <SettingRow
              description={
                awsKey === undefined
                  ? "Reading…"
                  : awsKey === null
                    ? "Not set, so commands get no AWS credentials from Octant."
                    : display.enabled
                      ? "Key pair set. Item references are hidden."
                      : `Set: the key ID comes from ${awsKey.accessKeyIdReference} and the secret key from ${awsKey.secretAccessKeyReference}.`
              }
              focused={props.focusedSetting === "secret-store-aws-cli"}
              label="Key pair"
              scope="host"
              settingId="secret-store-aws-cli"
            >
              <OctantButton
                disabled={
                  disabled ||
                  linkedStore === undefined ||
                  awsKeyIdReference.trim() === "" ||
                  awsSecretReference.trim() === ""
                }
                size="sm"
                type="submit"
                variant="secondary"
              >
                {awsKey === null || awsKey === undefined ? "Use these items" : "Replace"}
              </OctantButton>
              {awsKey === null || awsKey === undefined ? null : (
                <OctantButton
                  disabled={disabled}
                  onClick={() => runAws({ kind: "clear-aws-cli-key" })}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Remove
                </OctantButton>
              )}
            </SettingRow>
          </form>
          <div aria-live="polite">
            {awsProblem === undefined ? null : (
              <SettingsState kind="error">
                {display.enabled ? "The AWS key pair could not be changed." : awsProblem}
              </SettingsState>
            )}
          </div>
        </SettingsSection>
      ) : null}

      {view?.brokerAvailable === true ? (
        <GoogleCliAccountSettings
          client={client}
          linkedStore={linkedStore}
          focusedSetting={props.focusedSetting}
          hiddenWhileEmpty={!linked}
        />
      ) : null}

      <OctantDialogPresence key={String(display.enabled)}>
        {unlinking === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel={`Unlink ${storeLabel(unlinking)}`}
            confirmDisabled={display.enabled}
            destructive
            onCancel={() => setUnlinking(undefined)}
            onConfirm={() => {
              const store = unlinking;
              setUnlinking(undefined);
              setChecked(undefined);
              void run({ kind: "unlink-store", store: store.kind });
            }}
            pending={busy}
            title={`Unlink ${storeLabel(unlinking)}?`}
          >
            Providers whose key points at an item in {storeLabel(unlinking)} stop getting their key
            until you link it again. Nothing in {storeLabel(unlinking)} is changed or deleted.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      <CommandCredentialBindingsSettings
        client={client.commandBindings}
        hiddenWhileEmpty={!linked}
        projectNames={props.projectNames ?? new Map()}
      />
    </div>
  );
}
