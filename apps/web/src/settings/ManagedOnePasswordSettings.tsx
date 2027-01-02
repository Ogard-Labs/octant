import type { ManagedOnePasswordClient } from "@octant/client-runtime/secret-stores-client";
import type {
  ManagedOnePasswordAccountSummary,
  ManagedOnePasswordAvailableOperation,
  ManagedOnePasswordBindingSummary,
  ManagedOnePasswordStatusView,
  ManagedOnePasswordVaultItemSummary,
} from "@octant/contracts/secret-stores";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { SettingRow, SettingsSection, SettingsState } from "./primitives";

const ONE_PASSWORD_SERVICE_ACCOUNT_DOCS =
  "https://www.1password.dev/service-accounts/manage-service-accounts";

export interface ManagedOnePasswordSettingsProps {
  readonly client: ManagedOnePasswordClient | undefined;
  readonly focusedSetting?: string | undefined;
}

/**
 * Settings › Password manager › 1Password dedicated read-only vault.
 *
 * Host-local only: binds a revocable read-only 1Password service account token
 * (stored inside this computer's credential storage) to one verified custom
 * vault, and maps short opaque labels to specific approved actions. Never
 * displays or retains the service account token or any vault field value.
 */
export function ManagedOnePasswordSettings(props: ManagedOnePasswordSettingsProps) {
  const { client } = props;
  const display = useSettingsDisplay();
  const fieldId = useId();
  const [status, setStatus] = useState<ManagedOnePasswordStatusView>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [notice, setNotice] = useState<string>();

  // Connect form state (token is cleared before the network call completes).
  const [displayName, setDisplayName] = useState("");
  const [token, setToken] = useState("");
  const [confirmedScope, setConfirmedScope] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // Binding form state.
  const [items, setItems] = useState<ReadonlyArray<ManagedOnePasswordVaultItemSummary>>();
  const [itemsTruncated, setItemsTruncated] = useState(false);
  const [loadingItems, setLoadingItems] = useState(false);
  const [bindingName, setBindingName] = useState("");
  const [autoBindingName, setAutoBindingName] = useState(true);
  const [selectedItemId, setSelectedItemId] = useState("");
  const selectedItemIdRef = useRef(selectedItemId);
  selectedItemIdRef.current = selectedItemId;
  const bindingNameRef = useRef(bindingName);
  bindingNameRef.current = bindingName;
  const selectedFieldIdRef = useRef("credential");
  const [selectedFieldId, setSelectedFieldId] = useState("credential");
  selectedFieldIdRef.current = selectedFieldId;
  const [fieldOtp, setFieldOtp] = useState(false);
  const [selectedOps, setSelectedOps] = useState<ReadonlyArray<string>>([]);
  const selectedItemValid =
    items !== undefined &&
    selectedItemId !== "" &&
    items.some((item) => item.id === selectedItemId);

  const load = useCallback(async () => {
    if (client === undefined) return;
    try {
      const result = await client.status();
      if (result.kind === "managed-onepassword-status") {
        setStatus(result.status);
        setLoadFailed(false);
        setProblem(undefined);
      } else if (result.kind === "managed-onepassword-refused") {
        setProblem(result.message);
        setLoadFailed(true);
      }
    } catch {
      setLoadFailed(true);
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  if (client === undefined) return null;

  const disabled = busy || display.enabled;

  const handleConfigure = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = displayName.trim();
    const submittedToken = token.trim();
    if (disabled || !trimmedName || !submittedToken || !confirmedScope) return;
    setBusy(true);
    setProblem(undefined);
    setNotice(undefined);
    // Clear the token from state immediately before submitting.
    setToken("");
    try {
      const result = await client.execute({
        kind: "configure",
        displayName: trimmedName,
        token: submittedToken,
        ownerConfirmedReadOnlyScope: true,
      });
      if (result.kind === "managed-onepassword-configured") {
        setDisplayName("");
        setConfirmedScope(false);
        setItems(undefined);
        setNotice("Connected the dedicated read-only 1Password vault on this computer.");
        await load();
      } else if (result.kind === "managed-onepassword-refused") {
        setProblem(result.message);
      }
    } catch {
      setProblem("Could not connect 1Password right now. The token was cleared.");
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    if (disabled) return;
    setConfirmRemove(false);
    setBusy(true);
    setProblem(undefined);
    setNotice(undefined);
    try {
      const result = await client.execute({ kind: "remove" });
      if (result.kind === "managed-onepassword-removed") {
        setItems(undefined);
        setBindingName("");
        setAutoBindingName(true);
        setSelectedItemId("");
        setSelectedFieldId("credential");
        setFieldOtp(false);
        setSelectedOps([]);
        setNotice(
          result.pendingDeletion === true
            ? "Connection removed, but this computer's credential storage was locked. Unlock it and remove again to finish cleanup."
            : "Removed the 1Password service account from this computer. Revoke the token in 1Password to end access at the source.",
        );
        await load();
      } else if (result.kind === "managed-onepassword-refused") {
        setProblem(result.message);
      }
    } catch {
      setProblem("Could not remove the 1Password connection right now.");
    } finally {
      setBusy(false);
    }
  };

  const handleRetryCleanup = async () => {
    if (disabled) return;
    setBusy(true);
    setProblem(undefined);
    setNotice(undefined);
    try {
      const result = await client.execute({ kind: "remove", cleanupOnly: true });
      if (result.kind === "managed-onepassword-removed") {
        if (result.pendingDeletion === true) {
          setProblem(
            "This computer's credential storage is still locked. Unlock it and retry cleanup.",
          );
        } else {
          setNotice(
            "Finished removing the earlier 1Password token from this computer's credential storage.",
          );
        }
        await load();
      } else if (result.kind === "managed-onepassword-refused") {
        setProblem(result.message);
      }
    } catch {
      setProblem("Could not finish removing the earlier 1Password token right now.");
    } finally {
      setBusy(false);
    }
  };

  const handleLoadItems = async () => {
    if (disabled || loadingItems) return;
    setLoadingItems(true);
    setProblem(undefined);
    try {
      const result = await client.execute({ kind: "list-items" });
      if (result.kind === "managed-onepassword-items") {
        setItems(result.items);
        setItemsTruncated(result.truncated);
        const currentSelectedItemId = selectedItemIdRef.current;
        if (result.items.length === 0) {
          setSelectedItemId("");
          setBindingName("");
          setAutoBindingName(true);
          setSelectedFieldId("credential");
          setFieldOtp(false);
          setSelectedOps([]);
        } else if (currentSelectedItemId !== "") {
          const stillPresent = result.items.some((item) => item.id === currentSelectedItemId);
          if (!stillPresent) {
            setSelectedItemId("");
            setBindingName("");
            setAutoBindingName(true);
            setSelectedFieldId("credential");
            setFieldOtp(false);
            setSelectedOps([]);
            setNotice(undefined);
            setProblem(
              "The previously selected vault item is no longer in this vault. Pick an item again before saving.",
            );
          }
        } else {
          const firstItem = result.items[0];
          if (firstItem !== undefined) {
            setSelectedItemId(firstItem.id);
            if (selectedFieldIdRef.current.trim() === "") setSelectedFieldId("credential");
            if (bindingNameRef.current.trim() === "") {
              setBindingName(firstItem.title.slice(0, 80));
              setAutoBindingName(true);
            }
          }
        }
      } else if (result.kind === "managed-onepassword-refused") {
        setProblem(result.message);
      }
    } catch {
      setProblem("Could not read items from the dedicated 1Password vault.");
    } finally {
      setLoadingItems(false);
    }
  };

  const handleSaveBinding = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = bindingName.trim();
    const trimmedField = selectedFieldId.trim();
    if (
      disabled ||
      !trimmedName ||
      !selectedItemValid ||
      !trimmedField ||
      selectedOps.length === 0
    ) {
      return;
    }
    setBusy(true);
    setProblem(undefined);
    setNotice(undefined);
    try {
      const result = await client.execute({
        kind: "save-binding",
        displayName: trimmedName,
        itemId: selectedItemId,
        fieldId: trimmedField,
        ...(fieldOtp ? { otp: true } : {}),
        allowedOperationIds: selectedOps,
      });
      if (result.kind === "managed-onepassword-binding-saved") {
        setBindingName("");
        setAutoBindingName(true);
        setSelectedFieldId("credential");
        setFieldOtp(false);
        setSelectedOps([]);
        setNotice("Saved the 1Password action binding.");
        await load();
      } else if (result.kind === "managed-onepassword-refused") {
        setProblem(result.message);
      }
    } catch {
      setProblem("Could not save the 1Password binding right now.");
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveBinding = async (bindingId: string) => {
    if (disabled) return;
    setBusy(true);
    setProblem(undefined);
    setNotice(undefined);
    try {
      const result = await client.execute({ kind: "remove-binding", bindingId });
      if (result.kind === "managed-onepassword-binding-removed") {
        setNotice("Removed the saved 1Password binding.");
        await load();
      } else if (result.kind === "managed-onepassword-refused") {
        setProblem(result.message);
      }
    } catch {
      setProblem("Could not remove the saved 1Password binding.");
    } finally {
      setBusy(false);
    }
  };

  const toggleOperation = (operationId: string) => {
    setSelectedOps((current) =>
      current.includes(operationId)
        ? current.filter((id) => id !== operationId)
        : [...current, operationId],
    );
  };

  const accountSummary = (account: ManagedOnePasswordAccountSummary): string => {
    if (display.enabled) {
      return "Connected · Dedicated read-only vault (details hidden while Broadcast is on).";
    }
    return `Connected to vault "${account.vaultTitle}" on ${account.signInHost} (${String(account.activeItemCount)} ${account.activeItemCount === 1 ? "item" : "items"}). Read-only custom vault verified; each use still asks in the thread.`;
  };

  const operationLabel = (
    operationId: string,
    available: ReadonlyArray<ManagedOnePasswordAvailableOperation>,
  ): string => {
    const match = available.find((op) => op.id === operationId);
    return match === undefined ? operationId : `${match.label} (${match.consumer})`;
  };

  return (
    <SettingsSection
      description="Approve 1Password actions inside any thread on this computer or your paired phone without an on-screen 1Password prompt. Give Octant a read-only service account for one dedicated custom vault, and keep that vault limited to credentials meant for Octant."
      title="1Password dedicated read-only vault"
    >
      {status === undefined ? (
        loadFailed ? (
          <OctantAlert layout="row" onRetry={() => void load()} retryDisabled={busy} tone="danger">
            {!display.enabled && problem !== undefined
              ? problem
              : "Octant could not read the 1Password vault connection on this computer."}
          </OctantAlert>
        ) : (
          <SettingsState kind="loading">Checking 1Password vault connection…</SettingsState>
        )
      ) : !status.available ? (
        <SettingsState kind="empty">
          Dedicated read-only 1Password connections are unavailable on this computer.
        </SettingsState>
      ) : (
        <>
          {status.pendingDeletion === true ? (
            <div className="setgroup">
              <OctantAlert
                action={
                  <OctantButton
                    disabled={disabled}
                    onClick={() => void handleRetryCleanup()}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Retry cleanup
                  </OctantButton>
                }
                layout="row"
                tone="warning"
              >
                An earlier 1Password token could not be deleted while this computer's credential
                storage was locked. Unlock it and retry cleanup to finish removing it without
                affecting any active connection.
              </OctantAlert>
            </div>
          ) : null}
          {status.configured && status.account !== undefined ? (
            <>
              <div className="setgroup">
                <SettingRow
                  description={accountSummary(status.account)}
                  focused={props.focusedSetting === "managed-onepassword"}
                  label={display.enabled ? "1Password connection" : status.account.displayName}
                  scope="host"
                  settingId="managed-onepassword"
                >
                  <OctantButton
                    disabled={disabled}
                    onClick={() => setConfirmRemove(true)}
                    size="sm"
                    type="button"
                    variant="destructive"
                  >
                    Remove connection
                  </OctantButton>
                </SettingRow>
              </div>

              <div className="setgroup">
                <SettingRow
                  description="Named accounts that appear on one-use approval cards for matching actions. Cards never show vault addresses or secret values."
                  label="Saved action bindings"
                  scope="host"
                  settingId="managed-onepassword-bindings"
                >
                  <OctantButton
                    disabled={disabled || loadingItems}
                    onClick={() => void handleLoadItems()}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {loadingItems ? "Loading items…" : "Load vault items"}
                  </OctantButton>
                </SettingRow>
                {status.bindings.length === 0 ? (
                  <SettingsState kind="empty">
                    No action bindings saved yet. Load items from the dedicated vault to bind an
                    account name to an approved action.
                  </SettingsState>
                ) : (
                  status.bindings.map((binding: ManagedOnePasswordBindingSummary) => (
                    <SettingRow
                      description={
                        display.enabled
                          ? "Allowed actions hidden while Broadcast is on."
                          : `Allowed for: ${binding.allowedOperationIds
                              .map((id) => operationLabel(id, status.availableOperations))
                              .join(", ")}`
                      }
                      key={binding.bindingId}
                      label={display.enabled ? "Saved 1Password account" : binding.displayName}
                      scope="host"
                      settingId={`managed-onepassword-binding-${binding.bindingId}`}
                    >
                      <OctantButton
                        disabled={disabled}
                        onClick={() => void handleRemoveBinding(binding.bindingId)}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Remove
                      </OctantButton>
                    </SettingRow>
                  ))
                )}
              </div>

              {items === undefined ? null : (
                <form
                  aria-label="Add 1Password action binding"
                  className="setgroup"
                  noValidate
                  onSubmit={(event) => void handleSaveBinding(event)}
                >
                  {items.length === 0 ? (
                    <SettingsState kind="empty">
                      The dedicated vault has no items yet. Add a credential item in 1Password, then
                      reload items.
                    </SettingsState>
                  ) : (
                    <>
                      <SettingRow
                        description="Short name shown on approval cards (never a vault path)."
                        label="Account name"
                        scope="host"
                        settingId="managed-onepassword-binding-name"
                      >
                        <OctantInput
                          aria-label="Binding account name"
                          autoComplete="off"
                          className="settings-view__text-input"
                          disabled={busy}
                          id={`${fieldId}-binding-name`}
                          maxLength={80}
                          {...display.field(
                            bindingName,
                            (next) => {
                              setBindingName(next);
                              setAutoBindingName(next.trim() === "");
                            },
                            "secret",
                          )}
                          placeholder={display.enabled ? undefined : "Work account"}
                        />
                      </SettingRow>
                      <SettingRow
                        description={
                          itemsTruncated
                            ? "Showing the first items in the dedicated vault."
                            : "Pick the item in the dedicated vault."
                        }
                        label="Vault item"
                        scope="host"
                        settingId="managed-onepassword-binding-item"
                      >
                        <OctantSelectField
                          aria-label="1Password vault item"
                          className="settings-view__select"
                          disabled={disabled || loadingItems}
                          onValueChange={(value) => {
                            setSelectedItemId(value);
                            const picked = items.find((item) => item.id === value);
                            if (
                              picked !== undefined &&
                              (autoBindingName || bindingName.trim() === "")
                            ) {
                              setBindingName(picked.title.slice(0, 80));
                              setAutoBindingName(true);
                            }
                            setProblem(undefined);
                          }}
                          options={[
                            ...(!selectedItemValid
                              ? [{ id: "", label: "Choose a vault item…" }]
                              : []),
                            ...items.map((item, index) => ({
                              id: item.id,
                              label: display.enabled
                                ? `Vault item ${String(index + 1)}`
                                : item.title,
                            })),
                          ]}
                          value={selectedItemValid ? selectedItemId : ""}
                        />
                      </SettingRow>
                      <SettingRow
                        description="Field ID Octant reads after you click Allow once (for example, credential or password)."
                        label="Item field"
                        scope="host"
                        settingId="managed-onepassword-binding-field"
                      >
                        <div className="voice-settings__choice">
                          <OctantInput
                            aria-label="1Password item field"
                            autoComplete="off"
                            className="settings-view__text-input"
                            disabled={busy}
                            maxLength={128}
                            {...display.field(selectedFieldId, setSelectedFieldId, "secret")}
                            placeholder={display.enabled ? undefined : "credential"}
                            spellCheck={false}
                          />
                          <label className="managed-onepassword__checkbox">
                            <OctantCheckbox
                              checked={fieldOtp}
                              disabled={disabled}
                              onChange={(event) => setFieldOtp(event.currentTarget.checked)}
                            />
                            <span>Read as a one-time code (OTP)</span>
                          </label>
                        </div>
                      </SettingRow>
                      <SettingRow
                        description="Choose which registered actions may use this account after in-thread approval."
                        label="Allowed actions"
                        scope="host"
                        settingId="managed-onepassword-binding-operations"
                      >
                        {status.availableOperations.length === 0 ? (
                          <span>No actions are registered on this computer yet.</span>
                        ) : (
                          <div className="voice-settings__choice">
                            {status.availableOperations.map((operation) => (
                              <label className="managed-onepassword__checkbox" key={operation.id}>
                                <OctantCheckbox
                                  checked={selectedOps.includes(operation.id)}
                                  disabled={disabled}
                                  onChange={() => toggleOperation(operation.id)}
                                />
                                <span>{`${operation.label} (${operation.consumer})`}</span>
                              </label>
                            ))}
                          </div>
                        )}
                      </SettingRow>
                      <SettingRow
                        label="Save binding"
                        scope="host"
                        settingId="managed-onepassword-binding-save"
                      >
                        <OctantButton
                          disabled={
                            disabled ||
                            bindingName.trim() === "" ||
                            !selectedItemValid ||
                            selectedFieldId.trim() === "" ||
                            selectedOps.length === 0
                          }
                          size="sm"
                          type="submit"
                          variant="default"
                        >
                          Save binding
                        </OctantButton>
                      </SettingRow>
                    </>
                  )}
                </form>
              )}
            </>
          ) : (
            <form
              aria-label="Connect dedicated 1Password vault"
              className="setgroup"
              noValidate
              onSubmit={(event) => void handleConfigure(event)}
            >
              <SettingRow
                description="Label for this computer's dedicated read-only 1Password connection."
                focused={props.focusedSetting === "managed-onepassword"}
                label="Connection name"
                scope="host"
                settingId="managed-onepassword"
              >
                <OctantInput
                  aria-label="1Password connection name"
                  autoComplete="off"
                  className="settings-view__text-input"
                  disabled={busy}
                  maxLength={80}
                  {...display.field(displayName, setDisplayName, "secret")}
                  placeholder={display.enabled ? undefined : "Octant dedicated vault"}
                />
              </SettingRow>
              <SettingRow
                description="Stored only in this computer's credential storage. Cleared right after submitting and never written to conversation history or logs."
                label="Service account token"
                scope="host"
                settingId="managed-onepassword-token"
              >
                <OctantInput
                  aria-label="1Password service account token"
                  autoComplete="off"
                  className="settings-view__text-input"
                  disabled={busy}
                  maxLength={4096}
                  {...display.field(token, setToken, "secret")}
                  placeholder={display.enabled ? undefined : "ops_…"}
                  spellCheck={false}
                  type="password"
                />
              </SettingRow>
              <SettingRow
                description="Octant checks that the token sees one custom vault, and rejects write access when reported. Confirm the service account's read-only scope and that no Environments are attached in 1Password before connecting."
                label="Confirm read-only scope"
                scope="host"
                settingId="managed-onepassword-scope"
              >
                <div className="voice-settings__choice">
                  <label className="managed-onepassword__checkbox">
                    <OctantCheckbox
                      checked={confirmedScope}
                      disabled={disabled}
                      onChange={(event) => setConfirmedScope(event.currentTarget.checked)}
                    />
                    <span>
                      I verified in 1Password that this service account has read-only access to one
                      dedicated custom vault and no Environments.
                    </span>
                  </label>
                  <a
                    href={ONE_PASSWORD_SERVICE_ACCOUNT_DOCS}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    Open 1Password service account settings guide
                  </a>
                </div>
              </SettingRow>
              <SettingRow
                description="Each action still requires a fresh in-thread Allow once confirmation before reading a field."
                label="Connect"
                scope="host"
                settingId="managed-onepassword-connect"
              >
                <OctantButton
                  disabled={
                    disabled || displayName.trim() === "" || token.trim() === "" || !confirmedScope
                  }
                  size="sm"
                  type="submit"
                  variant="default"
                >
                  Connect dedicated vault
                </OctantButton>
              </SettingRow>
            </form>
          )}
        </>
      )}

      <div aria-live="polite">
        {problem === undefined ? null : (
          <SettingsState kind="error">
            {display.enabled ? "The 1Password action could not be completed." : problem}
          </SettingsState>
        )}
        {notice === undefined ? null : <SettingsState kind="success">{notice}</SettingsState>}
      </div>

      <OctantDialogPresence key={String(display.enabled)}>
        {!confirmRemove ? null : (
          <OctantConfirmDialog
            confirmDisabled={display.enabled}
            confirmLabel="Remove connection"
            destructive
            onCancel={() => setConfirmRemove(false)}
            onConfirm={() => void handleRemove()}
            pending={busy}
            title="Remove 1Password connection?"
          >
            This removes the service account token and saved action bindings from this computer and
            stops any pending managed lookups. To end access in 1Password itself, revoke the service
            account token in 1Password.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </SettingsSection>
  );
}
