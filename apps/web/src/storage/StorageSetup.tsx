import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderCandidate } from "@octant/contracts/folder-browse";
import type { StorageOnlineSetup } from "@octant/contracts/storage-online";
import { useEffect, useRef, useState } from "react";
import { FolderPicker } from "../projects/FolderPicker";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { SettingsFormDialog } from "../settings/SettingsFormDialog";
import { StorageDialog, StorageLocation } from "./StorageDialog";
import { storageMessage, useStorageHost, useStorageRequest } from "./storageHost";

type Provider = StorageOnlineSetup["provider"];
const providers: ReadonlyArray<{ readonly id: Provider; readonly label: string }> = [
  { id: "jottacloud", label: "Jottacloud online" },
  { id: "google-drive", label: "Google Drive" },
  { id: "onedrive", label: "OneDrive or SharePoint" },
  { id: "dropbox", label: "Dropbox" },
  { id: "webdav", label: "Nextcloud, kDrive or WebDAV" },
  { id: "s3", label: "S3-compatible archive" },
];

function approvedSignIn(provider: Provider, address: string) {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  if (url.username || url.password || url.hash) return false;
  switch (provider) {
    case "google-drive":
      return url.origin === "https://accounts.google.com" && url.pathname === "/o/oauth2/v2/auth";
    case "onedrive":
      return (
        url.origin === "https://login.microsoftonline.com" &&
        /^\/[a-zA-Z0-9.-]+\/oauth2\/v2\.0\/authorize$/.test(url.pathname)
      );
    case "dropbox":
      return url.origin === "https://www.dropbox.com" && url.pathname === "/oauth2/authorize";
    default:
      return false;
  }
}

function accountSetup(provider: Provider, form: FormData): StorageOnlineSetup {
  const value = (key: string) => String(form.get(key) ?? "");
  const write = form.has("write");
  const clientId = value("clientId").trim();
  const endpoint = value("endpoint").trim();
  switch (provider) {
    case "google-drive":
      return { provider, clientId, write, browse: form.has("browse") };
    case "dropbox":
      return {
        provider,
        clientId,
        write,
        remember: form.has("remember"),
        fullDropbox: form.has("full"),
        audience: form.has("audience"),
      };
    case "onedrive":
      return {
        provider,
        clientId,
        write,
        ...(value("tenant") ? { tenant: value("tenant").trim() } : {}),
        ...(value("library") ? { libraryId: value("library").trim() } : {}),
      };
    case "jottacloud":
      return {
        provider,
        token: value("token"),
        mount: form.has("archive") ? "Archive" : "Sync",
        root: value("root").trim(),
      };
    case "webdav":
      return {
        provider,
        endpoint,
        username: value("username").trim(),
        password: value("password"),
        write,
      };
    case "s3":
      return {
        provider,
        endpoint,
        region: value("region").trim(),
        bucket: value("bucket").trim(),
        prefix: value("prefix").trim(),
        accessKey: value("accessKey"),
        secretKey: value("secretKey"),
      };
  }
}

function Input(props: {
  readonly name: string;
  readonly label: string;
  readonly secret?: boolean;
  readonly optional?: boolean;
}) {
  return (
    <label>
      {props.label}
      <OctantInput
        autoComplete="off"
        spellCheck={false}
        name={props.name}
        type={props.secret ? "password" : "text"}
        required={!props.optional}
        maxLength={props.secret ? 16384 : 2048}
      />
    </label>
  );
}
function Check(props: { readonly name: string; readonly label: string }) {
  return (
    <label>
      <OctantCheckbox name={props.name} />
      {props.label}
    </label>
  );
}
function Fields({ provider }: { readonly provider: Provider }) {
  const { openExternal } = useStorageHost();
  const [manual, setManual] = useState(false);
  const tokenPage = "https://www.jottacloud.com/web/secure";
  switch (provider) {
    case "jottacloud":
      return (
        <>
          <p>
            This unofficial interface uses a one-time token with account-wide reach. Octant reads
            only the folder you choose. To edit, choose a local Jottacloud Sync folder instead.
          </p>
          {openExternal && !manual ? (
            <OctantButton
              type="button"
              variant="secondary"
              onClick={() => void openExternal(tokenPage).catch(() => setManual(true))}
            >
              Get a one-time token from Jottacloud
            </OctantButton>
          ) : (
            <p>In your browser, get a one-time token at {tokenPage}.</p>
          )}
          <Input name="token" label="One-time token" secret />
          <Check name="archive" label="Use Archive instead of Sync" />
          <Input name="root" label="Folder within Sync or Archive" optional />
        </>
      );
    case "webdav":
      return (
        <>
          <p>
            Use the exact HTTPS folder address and an app password. Writes require verified
            conditional saves.
          </p>
          <Input name="endpoint" label="HTTPS folder address" />
          <Input name="username" label="Username" />
          <Input name="password" label="App password" secret />
          <Check name="write" label="Allow supported writes" />
        </>
      );
    case "s3":
      return (
        <>
          <p>
            Only versioned artifact copies can go here. Use a key restricted to this bucket and
            prefix. Octant must be able to read a bucket policy with only Deny statements and a
            bucket access control list (ACL) that grants access only to the owner.
          </p>
          <Input name="endpoint" label="HTTPS endpoint" />
          <Input name="region" label="Region" />
          <Input name="bucket" label="Bucket" />
          <Input name="prefix" label="Prefix" optional />
          <Input name="accessKey" label="Access key" secret />
          <Input name="secretKey" label="Secret key" secret />
        </>
      );
    case "google-drive":
    case "onedrive":
    case "dropbox":
      return (
        <>
          <p>
            Sign in through your browser. Use the public client ID for your desktop app
            registration, or choose a synced folder without registration.
          </p>
          <Input name="clientId" label={provider === "dropbox" ? "App key" : "Desktop client ID"} />
          {provider === "google-drive" ? (
            <>
              <p>
                Google Picker requests read and write access to files authorized for this app,
                including previous selections. Octant only reads your selection unless you allow
                broader access or turn on supported writes.
              </p>
              <Check name="browse" label="Also read all of My Drive" />
            </>
          ) : provider === "onedrive" ? (
            <>
              <p>
                Microsoft can grant access to all your files beyond this library. Use a tenant and
                library ID for SharePoint.
              </p>
              <Input name="tenant" label="Tenant ID (optional)" optional />
              <Input name="library" label="Library ID (optional)" optional />
            </>
          ) : (
            <>
              <p>
                Octant reads your account identity, file names and file contents in the app folder.
              </p>
              <Check name="full" label="Use Full Dropbox instead of the app folder" />
              <Check name="audience" label="Read sharing details to verify who can see files" />
            </>
          )}
          <Check
            name="write"
            label={
              provider === "onedrive"
                ? "Allow read and write access to create copies"
                : "Allow supported writes"
            }
          />
        </>
      );
  }
}

interface SetupProps {
  readonly onClose: () => void;
  readonly onConnected: () => void;
  readonly folder?: boolean;
}
type FolderChoice = FolderCandidate | { readonly receiptId: string; readonly displayName: string };

export function StorageSetup(props: SetupProps) {
  const { host, run, busy, message, setMessage, stop } = useStorageRequest();
  const [step, setStep] = useState<"start" | "folder" | "account">(
    props.folder && !host.selectStorageFolder ? "folder" : "start",
  );
  const [folder, setFolder] = useState<FolderChoice>();
  const [picking, setPicking] = useState(false);
  const [provider, setProvider] = useState<Provider>("jottacloud");
  const [waiting, setWaiting] = useState(false);
  const attempt = useRef<string | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (attempt.current) void host.request({ kind: "cancel", attemptId: attempt.current });
    },
    [host],
  );
  async function chooseFolder() {
    if (busy || waiting || picking) return;
    setMessage(undefined);
    if (!host.selectStorageFolder) {
      setStep("folder");
      return;
    }
    setPicking(true);
    try {
      const selection = await host.selectStorageFolder();
      if (selection.kind === "selected") setFolder(selection);
    } catch {
      setMessage("Choose an accessible folder on this computer.");
    } finally {
      setPicking(false);
    }
  }
  function failed(reason: string) {
    clearTimeout(timer.current);
    if (attempt.current) void host.request({ kind: "cancel", attemptId: attempt.current });
    attempt.current = undefined;
    setWaiting(false);
    setMessage(reason);
  }
  async function finish(attemptId: string) {
    const result = await run({ kind: "finish", attemptId });
    if (!result || attempt.current !== attemptId) return;
    if (result.outcome === "pending") {
      timer.current = setTimeout(() => void finish(attemptId), 1200);
      return;
    }
    if (result.outcome === "ok") {
      attempt.current = undefined;
      props.onConnected();
    } else failed(storageMessage(result));
  }
  async function connect(form: HTMLFormElement) {
    if (busy || waiting || picking) return;
    if (!form.checkValidity()) {
      setMessage("Complete the required fields.");
      return;
    }
    const data = new FormData(form);
    const result = await run(
      !folder
        ? { kind: "connect", setup: accountSetup(provider, data), remember: data.has("remember") }
        : "receiptId" in folder
          ? {
              kind: "add-picked-folder",
              receiptId: folder.receiptId,
              label: folder.displayName,
              writable: data.has("write"),
            }
          : {
              kind: "add-folder",
              candidate: {
                hostId: LOCAL_HOST_ID,
                mode: THREAD_ROUTE.folder,
                candidateId: folder.candidateId,
              },
              label: folder.displayName,
              writable: data.has("write"),
            },
    );
    if (!result) return;
    if (result.outcome === "ok") {
      props.onConnected();
      return;
    }
    if (result.outcome !== "authorizing") {
      failed(storageMessage(result));
      return;
    }
    attempt.current = result.attemptId;
    setWaiting(true);
    if (!host.openExternal || !approvedSignIn(provider, result.authorizationUrl)) {
      failed("Unable to open this sign-in address. Check the registration.");
      return;
    }
    try {
      await host.openExternal(result.authorizationUrl);
      if (attempt.current === result.attemptId) void finish(result.attemptId);
    } catch {
      failed("Could not open the sign-in window.");
    }
  }
  if (step === "folder" && !folder)
    return (
      <FolderPicker
        client={host.browse}
        hostId={LOCAL_HOST_ID}
        mode={THREAD_ROUTE.folder}
        showGitInit={false}
        showMode={false}
        title="Choose a folder"
        hint="Choose a local or mounted folder. This gives no Project access."
        onCancel={props.onClose}
        onSelectCandidate={setFolder}
      />
    );
  if (step === "start" && !folder)
    return (
      <StorageDialog
        title={props.folder ? "Choose a sync folder" : "Add storage"}
        onClose={props.onClose}
        message={message}
        busy={picking}
      >
        <p>
          Adding storage lets you browse files in Octant. Sharing a file with a model or saving
          artifacts needs separate permission.
        </p>
        <p>Use a local folder, mounted drive or a folder your sync app manages.</p>
        <OctantButton variant="secondary" disabled={picking} onClick={() => void chooseFolder()}>
          Choose a folder
        </OctantButton>
        {host.selectStorageFolder ? (
          <OctantButton variant="ghost" disabled={picking} onClick={() => setStep("folder")}>
            Browse home folder
          </OctantButton>
        ) : null}
        {!props.folder ? (
          <OctantButton
            variant="secondary"
            disabled={picking}
            onClick={() => {
              setMessage(undefined);
              setStep("account");
            }}
          >
            Connect account
          </OctantButton>
        ) : null}
      </StorageDialog>
    );
  return (
    <SettingsFormDialog
      open
      title={folder ? "Add local folder" : "Connect account"}
      submitLabel={folder ? "Add folder" : "Connect"}
      submitDisabled={busy || waiting || picking}
      onSubmit={(event) => void connect(event.currentTarget)}
      onClose={() => {
        stop();
        props.onClose();
      }}
      problem={waiting ? "Finish signing in through your browser." : message}
    >
      {folder ? (
        <>
          <p>
            <StorageLocation provider="local" name={folder.displayName} />
          </p>
          <p>
            Octant can browse and read this folder. Others may have access, and your sync app
            controls uploads. This grants no Project or agent access.
          </p>
          <Check name="write" label="Allow reviewed edits and new files" />
          <OctantButton
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setMessage(undefined);
              setFolder(undefined);
              setStep(host.selectStorageFolder ? "start" : "folder");
            }}
          >
            Choose again
          </OctantButton>
        </>
      ) : (
        <>
          <OctantSelectField
            aria-label="Provider"
            options={providers}
            value={provider}
            disabled={busy || waiting}
            onValueChange={(id) => {
              const selected = providers.find((p) => p.id === id);
              if (selected) {
                setProvider(selected.id);
                setMessage(undefined);
              }
            }}
          />
          <fieldset disabled={busy || waiting} key={provider} className="storage-stack">
            <Fields provider={provider} />
            {provider === "webdav" ||
            provider === "s3" ||
            provider === "jottacloud" ||
            provider === "dropbox" ? (
              <>
                <Check name="remember" label="Remember this account" />
                <p>
                  By default, access lasts for this session. Remembering uses protected storage on
                  this computer.
                </p>
              </>
            ) : (
              <p>Access lasts for this session.</p>
            )}
          </fieldset>
          <OctantButton
            type="button"
            variant="ghost"
            disabled={busy || waiting || picking}
            onClick={() => void chooseFolder()}
          >
            Choose a folder
          </OctantButton>
        </>
      )}
    </SettingsFormDialog>
  );
}
