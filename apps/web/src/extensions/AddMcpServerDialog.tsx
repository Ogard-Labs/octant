import { useSettingsDisplay } from "../privacy/displayMask";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type {
  ExtensionCommandFailure,
  ExtensionCommandResult,
  UserAddedMcpServerRequest,
} from "@octant/contracts/extension-rpc";
import { Plus, X } from "../ui/icons";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useSecretStoresClient } from "../settings/SecretStoresClientContext";
import { thisComputerName, useHostPlatform } from "../platform";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { NEW_THREAD_OFFER_OTHERWISE } from "./NewThreadOfferSwitch";

type ServerKind = "stdio" | "streamable-http";

interface ValueRow {
  readonly id: number;
  readonly name: string;
  readonly value: string;
  readonly secret: boolean;
  /** The value is an item reference in a linked secret store, not a value. */
  readonly fromStore: boolean;
}

export interface AddMcpServerDialogProps {
  readonly open: boolean;
  readonly client: Pick<ExtensionClient, "addUserMcpServer">;
  /** Whether this host keeps secrets; a browser-hosted Settings cannot. */
  readonly secretsAvailable: boolean;
  readonly onClose: () => void;
  /** Whether this window may offer the server in every new thread. */
  readonly canOffer?: boolean;
  /**
   * Told once the server's package is installed and switched on: which one it
   * is, where the host said, and whether every new thread should start with it.
   */
  readonly onAdded: (added: AddedMcpServer | undefined, offerInNewThreads: boolean) => void;
}

export type AddedMcpServer = NonNullable<
  Extract<ExtensionCommandResult, { kind: "extension-state-updated" }>["addedPackage"]
>;

/**
 * Add MCP server: a command Octant starts, or an address it connects to. A
 * value marked secret goes to this host's credential store, not into the
 * package, and Octant cannot show it again. The server is installed, trusted
 * and switched on as one act; its tools still ask for approval per call.
 */
export function AddMcpServerDialog(props: AddMcpServerDialogProps) {
  const titleId = useId();
  return (
    <OctantDialog
      className="endpoint-add"
      label="Add an MCP server"
      labelledBy={titleId}
      onClose={props.onClose}
      open={props.open}
    >
      <OctantDialogHeader title="Add an MCP server" titleId={titleId} />
      <AddMcpServerForm
        canOffer={props.canOffer === true}
        client={props.client}
        onAdded={props.onAdded}
        onClose={props.onClose}
        secretsAvailable={props.secretsAvailable}
      />
    </OctantDialog>
  );
}

function AddMcpServerForm(props: Omit<AddMcpServerDialogProps, "open">) {
  const display = useSettingsDisplay();
  const ids = useId();
  const hostPlatform = useHostPlatform();
  const secretStores = useSecretStoresClient();
  // The first linked store, if any: a secret may name an item in it instead
  // of holding a value.
  const [linkedStore, setLinkedStore] = useState<{ kind: "onepassword"; label: string }>();
  useEffect(() => {
    let current = true;
    void secretStores?.read().then(
      (result) => {
        if (!current || result.kind !== "secret-stores-view") return;
        const linked = result.stores.find((store) => store.linked);
        setLinkedStore(
          linked === undefined ? undefined : { kind: linked.kind, label: linked.label },
        );
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [secretStores]);
  const [kind, setKind] = useState<ServerKind>("stdio");
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState("");
  const [allowNetwork, setAllowNetwork] = useState(false);
  const [url, setUrl] = useState("");
  const [offer, setOffer] = useState(false);
  // Environment variables and headers are separate lists. Sharing one list
  // made a variable typed for a local command reappear as a header after
  // switching to Address, so a value meant only for a process on this computer
  // was sent to the remote server. Each transport keeps its own rows, like its
  // command or address, and only the selected transport's rows are submitted.
  const [envRows, setEnvRows] = useState<ReadonlyArray<ValueRow>>([]);
  const [headerRows, setHeaderRows] = useState<ReadonlyArray<ValueRow>>([]);
  const rows = kind === "stdio" ? envRows : headerRows;
  const setRows = kind === "stdio" ? setEnvRows : setHeaderRows;
  const [nextRowId, setNextRowId] = useState(1);
  const [problem, setProblem] = useState<string>();
  const [failure, setFailure] = useState<ExtensionCommandFailure>();
  const [submitting, setSubmitting] = useState(false);

  const addRow = () => {
    setRows([...rows, { id: nextRowId, name: "", value: "", secret: false, fromStore: false }]);
    setNextRowId(nextRowId + 1);
  };
  const changeRow = (id: number, patch: Partial<Omit<ValueRow, "id">>) =>
    setRows(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const removeRow = (id: number) => setRows(rows.filter((row) => row.id !== id));

  // Add only installs the server and leaves trusting and turning it on as
  // separate steps; the submit button's one confirmation does all three.
  const installOnly = useRef(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (trimmedName.length === 0) return setProblem("Give the server a name.");
    const values = rows
      .map((row) =>
        row.fromStore && row.secret && linkedStore !== undefined
          ? {
              name: row.name.trim(),
              value: "",
              secret: true,
              linked: { store: linkedStore.kind, reference: row.value.trim() },
            }
          : { name: row.name.trim(), value: row.value, secret: row.secret },
      )
      .filter((row) => row.name.length > 0 || row.value.length > 0 || row.linked?.reference.length);
    const unnamed = values.find((row) => row.name.length === 0);
    if (unnamed !== undefined) {
      return setProblem(
        kind === "stdio" ? "Every variable needs a name." : "Every header needs a name.",
      );
    }
    let request: UserAddedMcpServerRequest;
    if (kind === "stdio") {
      const trimmedCommand = command.trim();
      if (trimmedCommand.length === 0) return setProblem("Enter the command that starts it.");
      request = {
        name: trimmedName,
        server: {
          type: "stdio",
          command: trimmedCommand,
          args: args
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line.length > 0),
          env: values,
          ...(allowNetwork ? { allowNetwork: true } : {}),
        },
      };
    } else {
      const trimmedUrl = url.trim();
      if (trimmedUrl.length === 0) return setProblem("Enter its address.");
      request = {
        name: trimmedName,
        server: { type: "streamable-http", url: trimmedUrl, headers: values },
      };
    }
    setProblem(undefined);
    setFailure(undefined);
    setSubmitting(true);
    try {
      const result = await props.client.addUserMcpServer(
        installOnly.current ? { ...request, installOnly: true } : request,
      );
      if (result.kind === "extension-command-failed") {
        setFailure(result.failure);
        return;
      }
      props.onAdded(
        result.kind === "extension-state-updated" ? result.addedPackage : undefined,
        offer,
      );
    } catch (error) {
      setFailure({
        category: "unavailable",
        message:
          error instanceof Error
            ? error.message
            : "Extensions could not be reached. Restart Octant and try again.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const valuesLabel = kind === "stdio" ? "Environment variables" : "Headers";
  return (
    <form
      aria-label="Add an MCP server"
      className="endpoint-flow__form"
      noValidate
      onSubmit={(event) => void submit(event)}
    >
      <p className="endpoint-flow__detail">
        A command Octant starts on this computer, or an address it connects to. Add server also
        trusts it and turns it on; Add only leaves both to you. One sign-in here reaches every agent
        that can carry Octant's tools, and no token is written into those agents' own files. Its
        tools ask for your approval the first time one is used.
      </p>
      <div className="endpoint-flow__field">
        <label htmlFor={`${ids}-name`}>Name</label>
        <OctantInput
          className="settings-view__text-input"
          id={`${ids}-name`}
          {...display.field(name, setName, "host")}
        />
      </div>
      <div className="endpoint-flow__field">
        <span id={`${ids}-kind`}>How Octant reaches it</span>
        <OctantToggleGroup<ServerKind>
          aria-labelledby={`${ids}-kind`}
          onValueChange={(next) => {
            const selected = next[0];
            if (selected !== undefined) setKind(selected);
          }}
          value={[kind]}
        >
          <OctantToggleGroupItem value="stdio">Command</OctantToggleGroupItem>
          <OctantToggleGroupItem value="streamable-http">Address</OctantToggleGroupItem>
        </OctantToggleGroup>
      </div>
      {kind === "stdio" ? (
        <>
          <div className="endpoint-flow__field">
            <label htmlFor={`${ids}-command`}>Command</label>
            <OctantInput
              aria-describedby={`${ids}-command-hint`}
              className="settings-view__text-input"
              id={`${ids}-command`}
              placeholder="npx"
              spellCheck={false}
              {...display.field(command, setCommand, "secret")}
            />
            <span className="endpoint-flow__hint" id={`${ids}-command-hint`}>
              Enter a program name or full path. Strict runs supported commands offline. On macOS,
              Strict blocks launchers such as npx and uvx.
            </span>
          </div>
          <div className="endpoint-flow__field">
            <label htmlFor={`${ids}-args`}>Arguments</label>
            <OctantTextarea
              aria-describedby={`${ids}-args-hint`}
              className="settings-view__text-input"
              id={`${ids}-args`}
              rows={3}
              spellCheck={false}
              {...display.field(args, setArgs, "secret")}
            />
            <span className="endpoint-flow__hint" id={`${ids}-args-hint`}>
              One per line.
            </span>
          </div>
          <div className="endpoint-flow__field">
            <label className="mcp-server-values__secret" htmlFor={`${ids}-allow-network`}>
              <OctantCheckbox
                aria-describedby={`${ids}-allow-network-hint`}
                checked={allowNetwork}
                id={`${ids}-allow-network`}
                onChange={(event) => setAllowNetwork(event.currentTarget.checked)}
              />
              <span>Allow outbound network access outside Strict</span>
            </label>
            <span className="endpoint-flow__hint" id={`${ids}-allow-network-hint`}>
              Off by default. Turn on for downloads or remote services. With network access, tool
              results count as outside content. Strict ignores this setting.
            </span>
          </div>
        </>
      ) : (
        <div className="endpoint-flow__field">
          <label htmlFor={`${ids}-url`}>Address</label>
          <OctantInput
            aria-describedby={`${ids}-url-hint`}
            className="settings-view__text-input"
            id={`${ids}-url`}
            inputMode="url"
            placeholder={display.enabled ? undefined : "https://host.example/mcp"}
            spellCheck={false}
            type="url"
            {...display.field(url, setUrl, "host")}
          />
          <span className="endpoint-flow__hint" id={`${ids}-url-hint`}>
            Needs https unless it is on this computer.
          </span>
        </div>
      )}
      <fieldset className="endpoint-flow__field">
        <legend>{valuesLabel}</legend>
        {rows.length === 0 ? null : (
          <ul aria-label={valuesLabel} className="mcp-server-values">
            {rows.map((row) => (
              <li className="mcp-server-values__row" key={row.id}>
                <OctantInput
                  aria-label={kind === "stdio" ? "Variable name" : "Header name"}
                  className="settings-view__text-input"
                  placeholder={kind === "stdio" ? "API_KEY" : "Authorization"}
                  spellCheck={false}
                  {...display.field(row.name, (name) => changeRow(row.id, { name }))}
                />
                <OctantInput
                  aria-label={row.fromStore ? "Item reference" : "Value"}
                  autoComplete="off"
                  className="settings-view__text-input"
                  placeholder={
                    row.fromStore && !display.enabled ? "op://Vault/Item/field" : undefined
                  }
                  spellCheck={false}
                  type={row.secret && !row.fromStore ? "password" : "text"}
                  {...display.field(row.value, (value) => changeRow(row.id, { value }), "secret")}
                />
                <label className="mcp-server-values__secret">
                  <OctantCheckbox
                    checked={row.secret}
                    disabled={!props.secretsAvailable}
                    onChange={(event) =>
                      changeRow(row.id, {
                        secret: event.currentTarget.checked,
                        ...(event.currentTarget.checked ? {} : { fromStore: false }),
                      })
                    }
                  />
                  <span>Secret</span>
                </label>
                {linkedStore !== undefined && row.secret ? (
                  <label className="mcp-server-values__secret">
                    <OctantCheckbox
                      checked={row.fromStore}
                      onChange={(event) =>
                        changeRow(row.id, { fromStore: event.currentTarget.checked, value: "" })
                      }
                    />
                    <span>From {display.text(linkedStore.label, "account")}</span>
                  </label>
                ) : null}
                <OctantIconButton
                  label="Remove"
                  onClick={() => removeRow(row.id)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <X size={16} />
                </OctantIconButton>
              </li>
            ))}
          </ul>
        )}
        <OctantButton onClick={addRow} size="sm" type="button" variant="secondary">
          <Plus aria-hidden="true" size={16} />
          {kind === "stdio" ? "Add variable" : "Add header"}
        </OctantButton>
        <span className="endpoint-flow__hint">
          {props.secretsAvailable
            ? `A secret value is kept in ${thisComputerName(hostPlatform)}'s credential store, never in the package, and Octant can't show it again.`
            : "This browser can't keep secrets. Add secret values from the Octant window on that computer."}
        </span>
      </fieldset>
      {props.canOffer === true ? (
        <div className="endpoint-flow__field">
          <label className="mcp-server-values__secret" htmlFor={`${ids}-offer`}>
            <OctantCheckbox
              aria-describedby={`${ids}-offer-hint`}
              checked={offer}
              id={`${ids}-offer`}
              onChange={(event) => setOffer(event.currentTarget.checked)}
            />
            <span>Offer in every new thread</span>
          </label>
          <span className="endpoint-flow__hint" id={`${ids}-offer-hint`}>
            {NEW_THREAD_OFFER_OTHERWISE}
          </span>
        </div>
      ) : null}
      {problem === undefined ? null : (
        <OctantAlert className="provider-settings__alert" tone="warning">
          {problem}
        </OctantAlert>
      )}
      {failure === undefined ? null : (
        <OctantAlert className="provider-settings__alert" tone="warning">
          {display.enabled ? "Could not add the server." : failure.message}
        </OctantAlert>
      )}
      <div className="octant-dialog__actions">
        <OctantButton onClick={props.onClose} type="button" variant="secondary">
          Cancel
        </OctantButton>
        <OctantButton
          disabled={submitting}
          onClick={() => {
            installOnly.current = true;
          }}
          type="submit"
          variant="secondary"
        >
          Add only
        </OctantButton>
        <OctantButton
          disabled={submitting}
          onClick={() => {
            installOnly.current = false;
          }}
          type="submit"
        >
          {submitting ? "Adding…" : "Add server"}
        </OctantButton>
      </div>
    </form>
  );
}
