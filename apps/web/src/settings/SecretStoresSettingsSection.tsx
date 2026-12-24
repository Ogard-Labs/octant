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
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { GoogleCliAccountSettings } from "./GoogleCliAccountSettings";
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

/** What each state of the tool means for the person, in plain words. */
export const SECRET_STORE_TOOL_STATE_TEXT: Readonly<Record<SecretStoreToolState, string>> = {
  ready: "Ready. The command line tool is installed and the store is unlocked.",
  locked: "Locked. Unlock it, then try again.",
  "not-installed": "The command line tool (op) is not installed on this computer.",
  unavailable: "Octant could not reach it.",
};

export const SECRET_STORE_CHECK_TEXT: Readonly<Record<SecretStoreCheckOutcome, string>> = {
  found: "Found. Octant can read this item.",
  locked: "The store is locked. Unlock it, then check again.",
  missing: "No item with that reference was found.",
  unavailable: "Octant could not reach the store.",
  "not-linked": "Link the store first.",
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
 * Settings › Secret stores: link a password manager you already use, then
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

  const run = async (command: SecretStoresCommand): Promise<SecretStoresResult | undefined> => {
    if (client === undefined) return undefined;
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await client.execute(command);
      accept(result);
      return result;
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Secret stores are unavailable.");
      return undefined;
    } finally {
      setBusy(false);
    }
  };

  if (client === undefined) {
    return (
      <div className="settings-section-stack" id="settings-secret-stores">
        <SettingsSection
          description="Link a secret store in the Octant app on the computer running Octant."
          title="Linked secret stores"
        />
      </div>
    );
  }

  const linkedStore = view?.stores.find((store) => store.linked);

  const check = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (linkedStore === undefined || reference.trim() === "") return;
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
    if (linkedStore === undefined) return;
    if (awsKeyIdReference.trim() === "" || awsSecretReference.trim() === "") return;
    runAws({
      kind: "point-aws-cli-key",
      store: linkedStore.kind,
      accessKeyIdReference: awsKeyIdReference.trim(),
      secretAccessKeyReference: awsSecretReference.trim(),
    });
  };

  const linked = linkedStore !== undefined;
  const unlinkedStore = linked
    ? undefined
    : (view?.stores.find((store) => store.tool === "ready" || store.tool === "locked") ??
      view?.stores[0]);
  const problemLine =
    problem === undefined || view === undefined ? null : (
      <SettingsState kind="error">{problem}</SettingsState>
    );

  return (
    <div className="settings-section-stack" id="settings-secret-stores">
      {view === undefined ? (
        <SettingsSection title="Linked secret stores">
          <SettingsState kind={loadFailed ? "error" : "loading"}>
            {loadFailed
              ? (problem ?? "Secret stores could not be read from this computer.")
              : "Reading secret stores…"}
          </SettingsState>
        </SettingsSection>
      ) : linked ? (
        <SettingsSection
          description="Octant keeps only an item's address and asks the store for the key each time. It never stores, logs, or shows the key."
          title="Linked secret stores"
        >
          <div className="setgroup">
            {view.stores.map((store) => (
              <SettingRow
                description={`${store.linked ? "Linked" : "Not linked"} · ${SECRET_STORE_TOOL_STATE_TEXT[store.tool]}`}
                focused={props.focusedSetting === "secret-store-link"}
                key={store.kind}
                label={store.label}
                scope="host"
                settingId="secret-store-link"
              >
                {store.linked ? (
                  <OctantButton
                    disabled={busy}
                    onClick={() => setUnlinking(store)}
                    size="sm"
                    type="button"
                    variant="destructive"
                  >
                    Unlink
                  </OctantButton>
                ) : (
                  <OctantButton
                    disabled={busy}
                    onClick={() => void run({ kind: "link-store", store: store.kind })}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Link {store.label}
                  </OctantButton>
                )}
              </SettingRow>
            ))}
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
                onChange={(event) => {
                  setReference(event.target.value);
                  setChecked(undefined);
                }}
                placeholder={REFERENCE_PLACEHOLDER}
                spellCheck={false}
                value={reference}
              />
              <OctantButton
                disabled={busy || reference.trim() === ""}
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
                  : "This computer cannot link a secret store"
              }
              {...(!view.brokerAvailable || unlinkedStore === undefined
                ? {}
                : {
                    action: (
                      <OctantButton
                        disabled={busy}
                        onClick={() => void run({ kind: "link-store", store: unlinkedStore.kind })}
                        size="sm"
                        type="button"
                        variant="default"
                      >
                        Link {unlinkedStore.label}
                      </OctantButton>
                    ),
                  })}
            >
              {view.brokerAvailable
                ? `Octant asks it for a key each time one is needed, and never stores, logs or shows the key.${
                    unlinkedStore === undefined || unlinkedStore.tool === "ready"
                      ? ""
                      : ` ${unlinkedStore.label}: ${SECRET_STORE_TOOL_STATE_TEXT[unlinkedStore.tool]}`
                  }`
                : "It has no keychain Octant can use. The Octant app on macOS and a Linux computer with a keyring provide one."}
            </SettingsEmptyPage>
          </SettingAnchor>
          <div aria-live="polite">{problemLine}</div>
        </div>
      )}

      {threadSecrets === undefined ? null : (
        <ThreadSecretsSettings
          client={threadSecrets}
          focusedSetting={props.focusedSetting}
          hiddenWhileEmpty={!linked}
        />
      )}

      {view?.brokerAvailable === true && (linked || (awsKey ?? null) !== null) ? (
        <SettingsSection
          description="Let the AWS command line in Octant's own shell sign in without your credentials file. Point it at the two items that hold your access key pair. Each command gets a session that lasts one hour, made from that pair; the pair itself never leaves Octant's keychain."
          title="AWS command line"
        >
          <form aria-label="AWS command line" className="setgroup" noValidate onSubmit={pointAws}>
            {/* The two items first, then the row that uses them: "Use these
                items" above the fields it reads pointed at nothing yet. */}
            <SettingRow
              description={
                linkedStore === undefined ? "Link a store first." : "The item holding the key ID."
              }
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
                onChange={(event) => setAwsKeyIdReference(event.target.value)}
                placeholder="op://Vault/AWS/key id"
                spellCheck={false}
                value={awsKeyIdReference}
              />
            </SettingRow>
            <SettingRow
              description={
                linkedStore === undefined
                  ? "Link a store first."
                  : "The item holding the secret access key."
              }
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
                onChange={(event) => setAwsSecretReference(event.target.value)}
                placeholder="op://Vault/AWS/secret"
                spellCheck={false}
                value={awsSecretReference}
              />
            </SettingRow>
            <SettingRow
              description={
                awsKey === undefined
                  ? "Reading…"
                  : awsKey === null
                    ? "Not set, so commands get no AWS credentials from Octant."
                    : `Set: the key ID comes from ${awsKey.accessKeyIdReference} and the secret key from ${awsKey.secretAccessKeyReference}.`
              }
              focused={props.focusedSetting === "secret-store-aws-cli"}
              label="Key pair"
              scope="host"
              settingId="secret-store-aws-cli"
            >
              <OctantButton
                disabled={
                  busy ||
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
                  disabled={busy}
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
              <SettingsState kind="error">{awsProblem}</SettingsState>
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

      <OctantDialogPresence>
        {unlinking === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel={`Unlink ${unlinking.label}`}
            destructive
            onCancel={() => setUnlinking(undefined)}
            onConfirm={() => {
              const store = unlinking;
              setUnlinking(undefined);
              setChecked(undefined);
              void run({ kind: "unlink-store", store: store.kind });
            }}
            pending={busy}
            title={`Unlink ${unlinking.label}?`}
          >
            Providers whose key points at an item in {unlinking.label} stop getting their key until
            you link it again. Nothing in {unlinking.label} is changed or deleted.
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
