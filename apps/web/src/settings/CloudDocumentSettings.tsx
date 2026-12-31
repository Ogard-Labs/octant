import type { CloudDocumentSetupClient } from "@octant/client-runtime/cloud-documents";
import type {
  CloudDocumentConnect,
  CloudDocumentConnection,
} from "@octant/contracts/cloud-documents";
import { useEffect, useEffectEvent, useState } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { MaskedIdentity } from "../privacy/MaskedIdentity";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import {
  CloudDocumentConnectDialog,
  documentPermission,
  type DocumentSetup,
} from "./CloudDocumentConnectDialog";
import { SettingRow, SettingsSection, SettingsSkeletonRows } from "./primitives";

interface Props {
  readonly client: CloudDocumentSetupClient;
  readonly openBrowserExternal: (url: string) => Promise<void>;
  readonly focused?: boolean;
  readonly pollIntervalMs?: number;
}

const providers = [
  {
    service: "drive",
    picker: true,
    label: "Google Drive",
    description: "Open selected files with your own Google Desktop client.",
    action: "Choose files…",
  },
  {
    service: "drive",
    picker: false,
    label: "Browse Drive",
    description: "Request separate access to read across Drive, with optional edits.",
    action: "Connect Drive…",
  },
  {
    service: "onedrive",
    picker: false,
    label: "OneDrive",
    description: "Use personal or work files, or an authorized SharePoint library.",
    action: "Connect OneDrive…",
  },
  {
    service: "outlook",
    picker: false,
    label: "Outlook Mail",
    description: "Read messages and attachments in your primary mailbox.",
    action: "Connect Outlook…",
  },
] as const;

function consentUrl(input: CloudDocumentConnect, value: string) {
  const endpoint =
    input.route === "personal"
      ? "https://accounts.google.com/o/oauth2/v2/auth"
      : "https://login.microsoftonline.com/" + input.tenant + "/oauth2/v2.0/authorize";
  return value.startsWith(endpoint + "?") && !value.includes("#");
}

function serviceName(service: CloudDocumentConnection["service"]) {
  if (service === "outlook") return "Outlook Mail";
  return service === "onedrive" ? "OneDrive" : "Google Drive";
}

const CANCELLED = "Sign-in was cancelled.";

type Dialog =
  | { readonly kind: "connect"; readonly setup: DocumentSetup }
  | { readonly kind: "disconnect"; readonly connection: CloudDocumentConnection };

export function CloudDocumentSettings(props: Props) {
  // A setup client belongs to one thread and checkout. Retire its entire
  // selection and any pending browser attempt when that binding changes.
  const [scope, setScope] = useState({ client: props.client, key: 0 });
  if (scope.client !== props.client) {
    setScope({ client: props.client, key: scope.key + 1 });
    return null;
  }
  return <DocumentAccounts key={scope.key} {...props} />;
}

function DocumentAccounts({ client, openBrowserExternal, focused, pollIntervalMs = 2000 }: Props) {
  const display = useSettingsDisplay();
  const [connections, setConnections] = useState<readonly CloudDocumentConnection[]>();
  const [readFailed, setReadFailed] = useState(false);
  const [revision, refresh] = useState(0);
  const [dialog, setDialog] = useState<Dialog>();
  const [problem, setProblem] = useState<string>();
  const [signIn, setSignIn] = useState<CloudDocumentConnect>();
  const [disconnecting, setDisconnecting] = useState(false);
  const busy = signIn !== undefined || disconnecting;
  useEffect(() => {
    let disposed = false;
    void client.list().then(
      (list) => {
        if (disposed) return;
        setConnections(list);
        setReadFailed(list === undefined);
      },
      () => {
        if (!disposed) setReadFailed(true);
      },
    );
    return () => {
      disposed = true;
    };
  }, [client, revision]);

  // A refreshed shell callback or polling interval must never start a second consent.
  const launch = useEffectEvent(openBrowserExternal);
  const delay = useEffectEvent(() => pollIntervalMs);
  useEffect(() => {
    if (!signIn) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: string | undefined;
    const finish = (message?: string) => {
      if (disposed) return;
      setSignIn(undefined);
      setProblem(message);
      refresh((n) => n + 1);
    };
    const poll = async (attemptId: string) => {
      try {
        const { status } = await client.status(attemptId);
        if (disposed) return;
        if (status === "pending") {
          timer = setTimeout(() => void poll(attemptId), delay());
          return;
        }
        pending = undefined;
        finish(
          status === "connected"
            ? undefined
            : status === "cancelled"
              ? CANCELLED
              : "Access was refused. Check your account and the requested permissions.",
        );
      } catch {
        finish(
          "Couldn't confirm sign-in. Check the connections on this computer before trying again.",
        );
      }
    };
    const begin = async (input: CloudDocumentConnect) => {
      try {
        const attempt = await client.start(input);
        if (!attempt) {
          finish("Couldn't start sign-in. Check your desktop registration and thread access.");
          return;
        }
        if (disposed) {
          await client.cancel(attempt.attemptId);
          return;
        }
        pending = attempt.attemptId;
        if (!consentUrl(input, attempt.authorizationUrl)) {
          finish("Couldn't open sign-in. Its address didn't match this service.");
          return;
        }
        await launch(attempt.authorizationUrl);
        if (!disposed) void poll(attempt.attemptId);
      } catch {
        finish("Couldn't open sign-in. Check your system browser and try again.");
      }
    };
    void begin(signIn);
    return () => {
      disposed = true;
      clearTimeout(timer);
      if (pending !== undefined) void client.cancel(pending).catch(() => undefined);
    };
  }, [signIn, client]);

  const disconnect = async (connection: CloudDocumentConnection) => {
    setDisconnecting(true);
    setProblem(undefined);
    const removed = await client.disconnect(connection.connectionId).catch(() => false);
    if (!removed)
      setProblem(
        "Couldn't confirm the disconnection. Check the current account before trying again.",
      );
    setDialog(undefined);
    setDisconnecting(false);
    refresh((n) => n + 1);
  };
  return (
    <SettingsSection
      title="Cloud documents"
      description="Connect accounts for this thread. Plan can use only approved read-only access."
    >
      {(signIn || problem !== undefined) && (
        <div className="setgroup">
          {signIn && (
            <OctantAlert
              layout="row"
              action={
                <OctantButton
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setSignIn(undefined)}
                >
                  Cancel sign-in
                </OctantButton>
              }
            >
              Complete sign-in in your system browser.
            </OctantAlert>
          )}
          {problem !== undefined && (
            <OctantAlert layout="row" tone={problem === CANCELLED ? "neutral" : "danger"}>
              {problem}
            </OctantAlert>
          )}
        </div>
      )}
      {readFailed ? (
        <div className="setgroup">
          <OctantAlert layout="row" tone="danger" onRetry={() => refresh((n) => n + 1)}>
            Couldn't confirm document access on this computer.
          </OctantAlert>
        </div>
      ) : connections === undefined ? (
        <SettingsSkeletonRows label="Checking document connections…" rows={4} />
      ) : (
        <div className="setgroup">
          {providers.map(({ service, picker, label, description, action }, index) => (
            <SettingRow
              key={label}
              label={label}
              description={description}
              scope="thread"
              focused={index === 0 && focused === true}
              settingId={index === 0 ? "cloud-documents" : "cloud-documents-" + service}
            >
              <OctantButton
                size="sm"
                variant="secondary"
                disabled={busy}
                type="button"
                aria-label={action}
                onClick={() => setDialog({ kind: "connect", setup: { service, picker } })}
              >
                {picker ? action : "Connect…"}
              </OctantButton>
            </SettingRow>
          ))}

          {connections.map((connection) => {
            const { service, picker, permission, account, libraryId, offline } = connection;
            if (service !== "drive" && service !== "onedrive" && service !== "outlook") return null;
            const label = serviceName(service);
            return (
              <SettingRow
                key={connection.connectionId}
                settingId={"cloud-account-" + connection.connectionId}
                scope="thread"
                label={
                  label +
                  (service === "drive" ? " · Your Google sign-in" : " · Your Microsoft sign-in")
                }
                description={
                  <>
                    <MaskedIdentity
                      className="wrap-anywhere"
                      kind="account"
                      value={display.text(account, "account")}
                    />{" "}
                    ·{" "}
                    {picker
                      ? "Read and write selected files"
                      : permission === "read-write"
                        ? "Read and write"
                        : "Read only"}{" "}
                    · {documentPermission(service, picker, permission === "read-write")} ·{" "}
                    {offline ? "Remembered" : "This session"}
                    {libraryId && (
                      <>
                        {" "}
                        · Library{" "}
                        <MaskedIdentity
                          className="wrap-anywhere"
                          kind="account"
                          value={display.text(libraryId, "account")}
                        />
                      </>
                    )}
                  </>
                }
              >
                <div className="row">
                  <OctantButton
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    aria-describedby={"cloud-account-" + connection.connectionId + "-description"}
                    aria-label={"Manage " + label}
                    onClick={() =>
                      setDialog({
                        kind: "connect",
                        setup: { service, picker, current: connection },
                      })
                    }
                  >
                    Manage
                  </OctantButton>
                  <OctantButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-describedby={"cloud-account-" + connection.connectionId + "-description"}
                    aria-label={"Disconnect " + label + "…"}
                    onClick={() => setDialog({ kind: "disconnect", connection })}
                  >
                    Disconnect…
                  </OctantButton>
                </div>
              </SettingRow>
            );
          })}
        </div>
      )}
      <p className="settings-section-line">
        Docs, Sheets, Slides and Composio below are separate agent connectors. Composio stores
        vendor credentials and processes content in its US cloud under its own retention policy.
        Octant keeps only the Composio sign-in.
      </p>
      <OctantDialogPresence>
        {dialog?.kind === "connect" && (
          <CloudDocumentConnectDialog
            setup={dialog.setup}
            onClose={() => setDialog(undefined)}
            onStart={(input) => {
              setDialog(undefined);
              setProblem(undefined);
              setSignIn(input);
            }}
          />
        )}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {dialog?.kind === "disconnect" && (
          <OctantConfirmDialog
            title={`Disconnect ${serviceName(dialog.connection.service)}?`}
            confirmLabel={`Disconnect ${serviceName(dialog.connection.service)}`}
            destructive
            pending={disconnecting}
            onConfirm={() => void disconnect(dialog.connection)}
            onCancel={() => setDialog(undefined)}
          >
            Forget this local connection for{" "}
            <MaskedIdentity
              className="wrap-anywhere"
              kind="account"
              value={display.text(dialog.connection.account, "account")}
            />
            . To revoke provider access, remove the app in your{" "}
            {dialog.connection.route === "personal" ? "Google" : "Microsoft"} account settings. This
            can also affect other connections to that app.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </SettingsSection>
  );
}
