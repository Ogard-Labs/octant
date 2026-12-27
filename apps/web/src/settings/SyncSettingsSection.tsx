import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { ReplicaMembershipClient } from "@octant/client-runtime/replica-membership-client";
import type { ReplicaSyncStatusClient } from "@octant/client-runtime/replica-sync-status-client";
import type { ReplicaStoreSettingsClient } from "@octant/client-runtime/replica-store-settings-client";
import {
  ReplicaStoreS3Endpoint,
  decodeReplicaStoreS3Settings,
  type ReplicaStoreS3Addressing,
  type ReplicaStoreS3Settings,
  type ReplicaStoreSettingsCommand,
  type ReplicaStoreSettingsResult,
  type ReplicaStoreSettingsView,
} from "@octant/contracts/replica-store-settings";
import { Schema } from "effect";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ConnectLibraryNews, ConnectLibrarySection } from "../connect/ConnectLibrarySection";
import { useConnectLibrary } from "../connect/useConnectLibrary";
import { FolderPicker } from "../projects/FolderPicker";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingAnchor, SettingRow, SettingsSection, SettingsState } from "./primitives";
import { SyncMembershipSections, SyncStatusReadOnly } from "./SyncMembershipSections";

type StoreKind = ReplicaStoreSettingsView["store"]["kind"];

const isHttpsEndpoint = Schema.is(ReplicaStoreS3Endpoint);

/**
 * The fact the sync guide requires Settings to state before the switch can be
 * turned on. It sits above the switch and describes it.
 */
export const SYNC_PROVIDER_FACT =
  "Your storage provider can read the synced files: they are signed but not encrypted.";

/** Why the store controls are off on a computer that belongs to a replica. */
export const REPLICA_MEMBER_LOCK =
  "This computer belongs to a replica in this store. Leave the replica below to choose another store.";

const STORE_OPTIONS: ReadonlyArray<{ readonly id: StoreKind; readonly label: string }> = [
  { id: "none", label: "None" },
  { id: "synced-folder", label: "Synced folder" },
  { id: "s3", label: "S3 bucket" },
];
const CONNECT_OPTION = { id: "connect", label: "Octant Connect" } as const;
const OPTIONS_WITH_CONNECT = [
  ...STORE_OPTIONS.slice(0, 1),
  CONNECT_OPTION,
  ...STORE_OPTIONS.slice(1),
];

/** What turning on sync through Octant Connect stops, in the words of its question. */
const INSTEAD: Readonly<Record<StoreKind, string | undefined>> = {
  none: undefined,
  "synced-folder": "your folder",
  s3: "your bucket",
};

/** A command's answer as the page needs it: taken, or the host's reason why not. */
type CommandOutcome =
  | { readonly status: "accepted" }
  | { readonly status: "refused"; readonly message: string };

export interface SyncSettingsSectionProps {
  /** Absent off this host: store setup is host authority. */
  readonly client: ReplicaStoreSettingsClient | undefined;
  /** The host's folder browser, for choosing a synced folder. */
  readonly folderBrowse: Pick<FolderBrowseClient, "browse"> | undefined;
  readonly focusedSetting?: string | undefined;
  /** Absent off this host: setting up, joining, and revoking are host authority. */
  readonly membership?: ReplicaMembershipClient | undefined;
  /** Read-only status, shown when this client is not on the host. */
  readonly status?: ReplicaSyncStatusClient | undefined;
  /** This computer's own Octant Connect, as a place to sync through. Only a window on it has that. */
  readonly connect?: HubAdministrationBridge | undefined;
  /** Shows where a person signs in to Octant Connect. */
  readonly onOpenConnect?: (() => void) | undefined;
}

/** The rows of the first step, which show while no store is chosen. */
const FIRST_STEP_SETTINGS: ReadonlySet<string> = new Set([
  "sync-store",
  "sync-folder",
  "sync-bucket",
]);

/**
 * Settings › Computers & devices › Sync: the store and the switch, then this computer's replica -
 * set up, join, approve, the computers in it, revoke - and status. Off the
 * host it shows status only.
 */
export function SyncSettingsSection(props: SyncSettingsSectionProps) {
  const [storeReady, setStoreReady] = useState(false);
  // With no store chosen the page is one step: choose a store. The rest of the
  // page waits until there is one, unless a link points at a row in it.
  const [storeSetUp, setStoreSetUp] = useState<StoreSetUp | "reading">("reading");
  const showRest =
    storeSetUp === "set-up" ||
    (storeSetUp !== "connect" &&
      props.focusedSetting?.startsWith("sync-") === true &&
      !props.focusedSetting.startsWith("sync-connect") &&
      !FIRST_STEP_SETTINGS.has(props.focusedSetting));
  // Bumped when membership changes, so the store section re-reads its lock.
  const [membershipRevision, setMembershipRevision] = useState(0);
  const onMembershipChange = useCallback(() => setMembershipRevision((value) => value + 1), []);
  return (
    <div className="settings-section-stack" id="settings-sync">
      <SyncStoreSections
        {...props}
        membershipRevision={membershipRevision}
        onStoreReady={setStoreReady}
        onStoreSetUp={setStoreSetUp}
        showRest={showRest}
      />
      {props.client !== undefined && props.membership !== undefined ? (
        showRest ? (
          <SyncMembershipSections
            client={props.membership}
            onMembershipChange={onMembershipChange}
            storeReady={storeReady}
          />
        ) : null
      ) : props.client === undefined && props.status !== undefined ? (
        <SyncStatusReadOnly client={props.status} />
      ) : null}
    </div>
  );
}

/** On Octant Connect nothing below is asked: the person's own computers are known there. */
type StoreSetUp = "nothing" | "set-up" | "connect";

/**
 * Which store artifact versions go to, and the switch.
 *
 * The host owns the choice and its version. This reads them, sends back a
 * folder only as a candidate the host's browser listed, and sends a bucket's
 * key pair once, inside the command that saves it; the fields are emptied as
 * soon as the host answers, so the secret does not stay in the page.
 */
function SyncStoreSections(
  props: SyncSettingsSectionProps & {
    readonly membershipRevision: number;
    readonly onStoreReady: (ready: boolean) => void;
    readonly onStoreSetUp: (state: StoreSetUp) => void;
    readonly showRest: boolean;
  },
) {
  const { client, membershipRevision, onStoreReady, onStoreSetUp, showRest } = props;
  const factId = useId();
  const testReasonId = useId();
  const [view, setView] = useState<ReplicaStoreSettingsView>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [draftKind, setDraftKind] = useState<StoreKind>("none");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [connection, setConnection] = useState<
    Extract<ReplicaStoreSettingsResult, { kind: "replica-store-connection-tested" }> | undefined
  >();
  const [pickingFolder, setPickingFolder] = useState(false);
  const [confirmingNone, setConfirmingNone] = useState(false);
  // Kept here, not in the bucket form: the form is rebuilt from the host's
  // view after a reload, and the reason a save was refused must outlive that.
  const [bucketProblem, setBucketProblem] = useState<string>();
  const library = useConnectLibrary(props.connect);
  const libraryStatus = library?.status;
  const libraryOn = libraryStatus !== undefined && libraryStatus.standing !== "off";
  // Undefined until the person chose; until then a page with nothing else to
  // show opens on what Octant Connect has to say.
  const [connectChosen, setConnectChosen] = useState<boolean>();
  // Turned off, here or by whoever deleted it all, it stays the place that is
  // shown: what became of it is said there.
  if (libraryOn && connectChosen !== true) setConnectChosen(true);
  const connectHasNews =
    view?.store.kind === "none" &&
    (libraryStatus?.deleted !== undefined || libraryStatus?.goesAt !== undefined);
  const onConnect =
    libraryStatus !== undefined &&
    (libraryOn ||
      (connectChosen ??
        (connectHasNews ||
          // A replica of the person's own goes before it, and is what the page has to show.
          (props.focusedSetting?.startsWith("sync-connect") === true &&
            view?.replicaMember !== true))));
  /** Where the person goes once sync through Octant Connect is off. */
  const [leavingConnect, setLeavingConnect] = useState<StoreKind>();

  const load = useCallback(
    async (options: { readonly keepsChoice?: true } = {}) => {
      if (client === undefined) return;
      try {
        const next = await client.read();
        setView(next);
        if (options.keepsChoice === undefined) setDraftKind(next.store.kind);
        setLoadFailed(false);
      } catch {
        setLoadFailed(true);
      }
    },
    [client],
  );

  useEffect(() => {
    void load();
  }, [load, membershipRevision]);
  // Turning sync on through Octant Connect turns a folder or a bucket off. A
  // person who leaves it for a folder has that chosen already, and keeps it.
  useEffect(() => {
    if (libraryStatus !== undefined) void load({ keepsChoice: true });
  }, [libraryOn, load]);

  const ready = view !== undefined && view.store.kind !== "none" && view.syncOn;
  useEffect(() => onStoreReady(ready), [onStoreReady, ready]);
  const nothingSetUp =
    view !== undefined &&
    view.store.kind === "none" &&
    draftKind === "none" &&
    !view.syncOn &&
    !view.replicaMember;
  useEffect(() => {
    if (view === undefined && !loadFailed) return;
    onStoreSetUp(onConnect ? "connect" : nothingSetUp ? "nothing" : "set-up");
  }, [loadFailed, nothingSetUp, onConnect, onStoreSetUp, view]);

  /**
   * Runs one command. A refusal is shown in the section's feedback slot
   * unless the caller shows it where the person acted.
   */
  const run = useCallback(
    async (
      command: ReplicaStoreSettingsCommand,
      report: (message: string) => void = setProblem,
    ): Promise<CommandOutcome> => {
      if (client === undefined)
        return {
          status: "refused",
          message: "Sync settings are available on the computer running Octant only.",
        };
      setBusy(true);
      setProblem(undefined);
      // A bucket refusal belongs to the save that caused it, not to whatever
      // the person does next.
      setBucketProblem(undefined);
      let outcome: CommandOutcome;
      try {
        const result = await client.execute(command);
        if (result.kind === "replica-store-refused") {
          outcome = { status: "refused", message: result.message };
          // A stale version means another window moved the settings on; a
          // member lock means this page's view is out of date too.
          if (result.reason === "stale-version" || result.reason === "member-of-replica") {
            await load();
          }
          // It was turned on through Octant Connect in another window.
          if (result.reason === "connect-library-on") setConnectChosen(true);
        } else if (result.kind === "replica-store-connection-tested") {
          setConnection(result);
          outcome = { status: "accepted" };
        } else {
          setView(result);
          setDraftKind(result.store.kind);
          setConnection(undefined);
          outcome = { status: "accepted" };
        }
      } catch (error) {
        outcome = {
          status: "refused",
          message: error instanceof Error ? error.message : "Sync settings are unavailable.",
        };
      } finally {
        setBusy(false);
      }
      if (outcome.status === "refused") report(outcome.message);
      return outcome;
    },
    [client, load],
  );

  if (client === undefined) {
    return (
      <SettingAnchor settingId="sync-store">
        <SettingsSection
          description="Choose a store and turn sync on in the Octant app on the computer running Octant."
          title="Sync"
        />
      </SettingAnchor>
    );
  }
  const isReadingConnect = library !== undefined && libraryStatus === undefined && !library.unread;
  if (view === undefined || isReadingConnect) {
    return (
      <SettingsSection title="Sync">
        <SettingsState kind={loadFailed ? "error" : "loading"}>
          {loadFailed
            ? "Sync settings could not be read from this computer."
            : "Reading sync settings…"}
        </SettingsState>
      </SettingsSection>
    );
  }

  const store = view.store;
  const canTurnOn =
    store.kind === "synced-folder" || (store.kind === "s3" && store.credentials === "saved");
  const switchDisabled = busy || (!view.syncOn && !canTurnOn);
  const locked = view.replicaMember;
  const testDisabledReason = view.syncOn ? undefined : "Turn sync on to test the connection.";
  const connectOffered = libraryStatus !== undefined;
  const chooseStore = (kind: StoreKind) => {
    setProblem(undefined);
    setBucketProblem(undefined);
    setConnectChosen(false);
    // Choosing no store stops sync and forgets a bucket's key pair, so it
    // waits for a confirmation; until then the current store stays selected.
    if (kind === "none" && view.store.kind !== "none") {
      setConfirmingNone(true);
      return;
    }
    setDraftKind(kind);
  };

  return (
    <>
      {/* One sentence for the section whatever is chosen: what the store is
          for. A heading sentence that changed with the choice moved the page
          under it; that Octant runs no store of its own is the row's More. */}
      <SettingsSection
        description="Keep artifact versions and comments the same on your computers."
        title="Sync"
      >
        <div className="setgroup">
          <SettingRow
            description={
              locked
                ? REPLICA_MEMBER_LOCK
                : connectOffered
                  ? "Octant Connect, a folder your sync client watches, or a bucket you own. Changing it turns sync off."
                  : "A folder your sync client watches, or an S3-compatible bucket you own. Changing it turns sync off."
            }
            focused={props.focusedSetting === "sync-store"}
            more={
              connectOffered
                ? "On Octant Connect everything is locked on your computers first. In a folder or a bucket, whoever provides it can read the files."
                : "Octant runs no store of its own."
            }
            label="Where synced files go"
            scope="host"
            settingId="sync-store"
          >
            <OctantSelectField
              aria-label="Store"
              disabled={busy || locked}
              onValueChange={(value) => {
                if (value === CONNECT_OPTION.id) {
                  setProblem(undefined);
                  setConnectChosen(true);
                  return;
                }
                const kind = STORE_OPTIONS.find((option) => option.id === value)?.id;
                if (kind === undefined) return;
                if (libraryOn) setLeavingConnect(kind);
                else chooseStore(kind);
              }}
              options={connectOffered ? OPTIONS_WITH_CONNECT : STORE_OPTIONS}
              value={onConnect ? CONNECT_OPTION.id : draftKind}
            />
          </SettingRow>
          {!onConnect && draftKind === "synced-folder" ? (
            <SettingRow
              description="Octant writes only inside an Octant Sync folder in it."
              label="Folder"
              scope="host"
              settingId="sync-folder"
            >
              <div className="sync-settings__folder">
                {store.kind === "synced-folder" ? (
                  <code className="sync-settings__path" title={store.folder}>
                    {homeRelativePath(store.folder)}
                  </code>
                ) : (
                  <span className="sync-settings__path">No folder chosen</span>
                )}
                <OctantButton
                  disabled={busy || locked || props.folderBrowse === undefined}
                  onClick={() => setPickingFolder(true)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Choose folder…
                </OctantButton>
              </div>
            </SettingRow>
          ) : null}
        </div>
      </SettingsSection>

      {onConnect && library !== undefined && props.connect !== undefined ? (
        <ConnectLibrarySection
          focusedSetting={props.focusedSetting}
          hub={props.connect}
          instead={view.syncOn ? INSTEAD[store.kind] : undefined}
          library={library}
          onOpenConnect={props.onOpenConnect}
        />
      ) : library !== undefined && props.connect !== undefined ? (
        <ConnectLibraryNews
          focusedSetting={props.focusedSetting}
          hub={props.connect}
          library={library}
        />
      ) : null}

      {!onConnect && draftKind === "s3" ? (
        <SettingsSection
          description="An S3-compatible bucket you own. Its keys are kept in Keychain or Secret Service, never in a file."
          title="Sync bucket"
        >
          <BucketForm
            busy={busy}
            credentialStoreAvailable={view.credentialStore === "available"}
            hostProblem={bucketProblem}
            // Rebuilt from the host's view whenever it moves, so a reload
            // after a refusal shows what the host holds, not a stale draft.
            key={view.version}
            locked={locked}
            onSave={async (settings, credentials) => {
              await run(
                {
                  schemaVersion: 1,
                  kind: "configure-s3",
                  settings,
                  ...(credentials === undefined ? {} : { credentials }),
                  expectedVersion: view.version,
                },
                setBucketProblem,
              );
            }}
            saved={store.kind === "s3" ? store : undefined}
            syncOn={view.syncOn}
          />
        </SettingsSection>
      ) : null}

      {onConnect || (nothingSetUp && !showRest) ? null : (
        <SettingsSection
          description={<span id={factId}>{SYNC_PROVIDER_FACT}</span>}
          title="Syncing"
        >
          <div className="setgroup">
            <SettingRow
              description="Once joined, copies artifact versions and comments between your computers."
              focused={props.focusedSetting === "sync-enabled"}
              label="Sync artifacts"
              scope="host"
              settingId="sync-enabled"
            >
              <OctantSwitch
                checked={view.syncOn}
                describedBy={factId}
                disabled={switchDisabled}
                disabledReason={
                  draftKind === "s3"
                    ? "Save the bucket and its access key first."
                    : draftKind === "synced-folder"
                      ? "Choose a folder first."
                      : "Choose a store first."
                }
                label="Sync artifacts"
                onCheckedChange={(syncOn) =>
                  void run({
                    schemaVersion: 1,
                    kind: "set-sync",
                    syncOn,
                    expectedVersion: view.version,
                  })
                }
              />
            </SettingRow>
            <SettingRow
              description="Writes one small probe file to the store and deletes nothing."
              focused={props.focusedSetting === "sync-test-connection"}
              label="Test connection"
              scope="host"
              settingId="sync-test-connection"
            >
              {/* Focusable while off, so its reason reaches keyboard and screen
                reader users the way the switch's does. */}
              <OctantButton
                aria-describedby={testDisabledReason === undefined ? undefined : testReasonId}
                className="aria-disabled:cursor-default aria-disabled:opacity-50"
                disabled={busy || !view.syncOn}
                focusableWhenDisabled
                onClick={() => void run({ schemaVersion: 1, kind: "test-connection" })}
                size="sm"
                title={testDisabledReason}
                type="button"
                variant="secondary"
              >
                Test connection
              </OctantButton>
              {testDisabledReason === undefined ? null : (
                <span className="sr-only" id={testReasonId}>
                  {testDisabledReason}
                </span>
              )}
            </SettingRow>
          </div>
          <div aria-live="polite" className="settings-feedback-slot">
            {connection === undefined ? null : (
              <SettingsState kind={connection.outcome === "reachable" ? "success" : "error"}>
                {connection.message}
              </SettingsState>
            )}
            {problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>}
          </div>
        </SettingsSection>
      )}

      <OctantDialogPresence>
        {leavingConnect === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel="Stop syncing"
            onCancel={() => setLeavingConnect(undefined)}
            onConfirm={() => {
              setLeavingConnect(undefined);
              void library?.run({ kind: "turn-off" }).then(({ refused }) => {
                if (refused === undefined) chooseStore(leavingConnect);
                else setProblem(refused);
              });
            }}
            title="Stop syncing through Octant Connect?"
          >
            This computer sends and gets nothing more there. Nothing on Octant Connect is deleted.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {confirmingNone ? (
          <OctantConfirmDialog
            confirmLabel="Stop syncing"
            destructive
            onCancel={() => setConfirmingNone(false)}
            onConfirm={() => {
              setConfirmingNone(false);
              const current = view.store.kind;
              setDraftKind("none");
              void run({
                schemaVersion: 1,
                kind: "clear-store",
                expectedVersion: view.version,
              }).then((outcome) => {
                if (outcome.status === "refused") setDraftKind(current);
              });
            }}
            pending={busy}
            title="Stop syncing?"
          >
            {view.store.kind === "s3"
              ? "Sync stops, and this bucket's saved access key and secret are removed from this computer. Nothing in the bucket is deleted."
              : "Sync stops, and Octant stops using this folder. Nothing in the folder is deleted."}
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>

      <OctantDialogPresence>
        {pickingFolder && props.folderBrowse !== undefined ? (
          <FolderPicker
            client={props.folderBrowse}
            hint="Pick a folder your sync app watches. Octant writes to an Octant Sync folder inside it."
            hostId={view.hostId}
            mode={view.mode}
            onCancel={() => setPickingFolder(false)}
            onSelectCandidate={(candidate) => {
              setPickingFolder(false);
              void run({
                schemaVersion: 1,
                kind: "choose-synced-folder",
                mode: view.mode,
                candidateId: candidate.candidateId,
                expectedVersion: view.version,
              });
            }}
            showGitInit={false}
            showMode={false}
            title="Sync folder"
          />
        ) : null}
      </OctantDialogPresence>
    </>
  );
}

function BucketForm(props: {
  readonly busy: boolean;
  readonly credentialStoreAvailable: boolean;
  /** The host's reason the last save was refused. */
  readonly hostProblem: string | undefined;
  /** This computer belongs to a replica: only the key pair and region can change. */
  readonly locked: boolean;
  readonly saved: Extract<ReplicaStoreSettingsView["store"], { readonly kind: "s3" }> | undefined;
  readonly syncOn: boolean;
  readonly onSave: (
    settings: ReplicaStoreS3Settings,
    credentials: { readonly accessKeyId: string; readonly secretAccessKey: string } | undefined,
  ) => Promise<void>;
}) {
  const saved = props.saved?.settings;
  const [endpoint, setEndpoint] = useState(saved?.endpoint ?? "");
  const [region, setRegion] = useState(saved?.region ?? "");
  const [bucket, setBucket] = useState(saved?.bucket ?? "");
  const [prefix, setPrefix] = useState(saved?.prefix ?? "");
  const [addressing, setAddressing] = useState<ReplicaStoreS3Addressing>(
    saved?.addressing ?? "path",
  );
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [problem, setProblem] = useState<BucketProblem>();
  const hostProblemRef = useRef<HTMLParagraphElement>(null);
  const formId = useId();
  // The saved key pair belongs to one server: a different endpoint, bucket,
  // or addressing is a different server, and the host asks for a new pair.
  const sameServer =
    saved !== undefined &&
    endpoint.trim() === saved.endpoint &&
    bucket.trim() === saved.bucket &&
    addressing === saved.addressing;
  const keyKept = props.saved?.credentials === "saved" && sameServer;
  const unchanged =
    sameServer && region.trim() === saved.region && (prefix.trim() || undefined) === saved.prefix;
  const fieldsOff = !props.credentialStoreAvailable;
  const locationOff = fieldsOff || props.locked;

  // A refusal from the host is said under Save, where the person acted, and
  // takes focus so it is heard; a field's own problem focuses that field.
  useEffect(() => {
    if (props.hostProblem !== undefined) hostProblemRef.current?.focus();
  }, [props.hostProblem]);
  useEffect(() => {
    if (problem === undefined) return;
    document.getElementById(`${formId}-${problem.field}`)?.focus();
  }, [formId, problem]);

  const submit = async () => {
    if (!isHttpsEndpoint(endpoint.trim())) {
      setProblem({
        field: "endpoint",
        message: "The endpoint must be an https address with no path.",
      });
      return;
    }
    let settings: ReplicaStoreS3Settings;
    try {
      settings = decodeReplicaStoreS3Settings({
        endpoint: endpoint.trim(),
        region: region.trim(),
        bucket: bucket.trim(),
        ...(prefix.trim() === "" ? {} : { prefix: prefix.trim() }),
        addressing,
      });
    } catch {
      setProblem({
        field: "bucket",
        message:
          "Check the region, bucket, and prefix. Virtual-host addressing needs a lowercase bucket name and an endpoint with a DNS name, not an IP address.",
      });
      return;
    }
    const typedKey = accessKeyId.trim() !== "" || secretAccessKey !== "";
    if (typedKey && (accessKeyId.trim() === "" || secretAccessKey === "")) {
      setProblem({
        field: accessKeyId.trim() === "" ? "access-key" : "secret",
        message: "Enter both the access key and the secret.",
      });
      return;
    }
    if (!typedKey && !keyKept) {
      setProblem({
        field: "access-key",
        message:
          props.saved === undefined
            ? "Enter the access key and secret for this bucket."
            : "A different endpoint, bucket, or addressing needs its own access key and secret.",
      });
      return;
    }
    setProblem(undefined);
    await props.onSave(
      settings,
      typedKey ? { accessKeyId: accessKeyId.trim(), secretAccessKey } : undefined,
    );
    // The host has the key pair now, or refused it; either way the page lets
    // go of the secret rather than holding it for a retry.
    setAccessKeyId("");
    setSecretAccessKey("");
  };

  /** One text field of the bucket as a row: its name, and the field at the row's end. */
  const field = (row: {
    readonly id: BucketField;
    readonly label: string;
    readonly description?: string;
    readonly value: string;
    readonly onChange: (value: string) => void;
    readonly disabled: boolean;
    readonly placeholder?: string | undefined;
    readonly secret?: boolean;
  }) => {
    const fieldId = `${formId}-${row.id}`;
    const wrong = problem?.field === row.id ? problem.message : undefined;
    return (
      <SettingRow
        description={row.description}
        htmlFor={fieldId}
        label={row.label}
        scope="host"
        settingId={`sync-bucket-${row.id}`}
      >
        <OctantInput
          aria-describedby={wrong === undefined ? undefined : `${fieldId}-error`}
          aria-invalid={wrong === undefined ? undefined : true}
          autoComplete={row.secret === true ? "new-password" : "off"}
          className="settings-view__text-input sync-settings__field"
          disabled={row.disabled}
          id={fieldId}
          onChange={(event) => {
            row.onChange(event.currentTarget.value);
            if (problem !== undefined) setProblem(undefined);
          }}
          placeholder={row.placeholder}
          spellCheck={false}
          type={row.secret === true ? "password" : "text"}
          value={row.value}
        />
        {wrong === undefined ? null : (
          <OctantFieldError id={`${fieldId}-error`}>{wrong}</OctantFieldError>
        )}
      </SettingRow>
    );
  };

  // What saving will take, each sentence on its own so both can be said.
  const needsKey = props.saved?.credentials === "saved" && !sameServer;
  const turnsOff = props.syncOn && !unchanged;
  const saveNote =
    needsKey || turnsOff ? (
      <>
        {needsKey ? (
          <span>
            A different endpoint, bucket, or addressing needs its own access key and secret.
          </span>
        ) : null}
        {needsKey && turnsOff ? " " : null}
        {turnsOff ? <span>Saving turns sync off.</span> : null}
      </>
    ) : (
      "Sync can be turned on below once the bucket is saved."
    );

  return (
    <>
      {props.credentialStoreAvailable ? null : (
        <OctantAlert tone="warning">
          Octant cannot reach a Keychain or Secret Service on this computer to keep a bucket&apos;s
          access key in, so a bucket cannot be saved here. A synced folder still works.
        </OctantAlert>
      )}
      <form
        aria-label="Bucket connection"
        className="setgroup sync-settings__bucket-form"
        data-text-saved={unchanged && accessKeyId === ""}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {field({
          id: "endpoint",
          label: "Endpoint",
          description: "An https address with no path.",
          value: endpoint,
          onChange: setEndpoint,
          disabled: locationOff,
          placeholder: "https://s3.eu-north-1.amazonaws.com",
        })}
        {field({
          id: "region",
          label: "Region",
          value: region,
          onChange: setRegion,
          disabled: fieldsOff,
          placeholder: "eu-north-1",
        })}
        {field({
          id: "bucket",
          label: "Bucket",
          value: bucket,
          onChange: setBucket,
          disabled: locationOff,
        })}
        {field({
          id: "prefix",
          label: "Prefix",
          description: "Optional. The folder in the bucket Octant writes under.",
          value: prefix,
          onChange: setPrefix,
          disabled: locationOff,
          placeholder: "octant",
        })}
        <SettingRow
          description="How the bucket's name is put in its address."
          label="Addressing"
          scope="host"
          settingId="sync-bucket-addressing"
        >
          <OctantSelectField
            aria-label="Addressing"
            className="settings-view__select"
            disabled={locationOff}
            onValueChange={(value) => {
              if (value === "path" || value === "virtual-host") setAddressing(value);
            }}
            options={[
              { id: "path", label: "Path-style" },
              { id: "virtual-host", label: "Virtual-host" },
            ]}
            value={addressing}
          />
        </SettingRow>
        {field({
          id: "access-key",
          label: "Access key ID",
          value: accessKeyId,
          onChange: setAccessKeyId,
          disabled: fieldsOff,
          placeholder: keyKept ? "Saved — leave blank to keep" : undefined,
        })}
        {field({
          id: "secret",
          label: "Secret access key",
          value: secretAccessKey,
          onChange: setSecretAccessKey,
          disabled: fieldsOff,
          placeholder: keyKept ? "Saved — leave blank to keep" : undefined,
          secret: true,
        })}
        <SettingRow
          description={saveNote}
          label="Save the bucket"
          scope="host"
          settingId="sync-bucket"
        >
          <OctantButton disabled={props.busy || fieldsOff} type="submit" variant="secondary">
            Save
          </OctantButton>
          {props.hostProblem === undefined ? null : (
            <OctantFieldError ref={hostProblemRef} tabIndex={-1}>
              {props.hostProblem}
            </OctantFieldError>
          )}
        </SettingRow>
      </form>
    </>
  );
}

type BucketField = "endpoint" | "region" | "bucket" | "prefix" | "access-key" | "secret";

/** What is wrong with the bucket before anything is sent, and the field it is about. */
interface BucketProblem {
  readonly field: BucketField;
  readonly message: string;
}

/** The folder sits inside home; the home prefix is what the ellipsis would eat. */
function homeRelativePath(folder: string): string {
  return folder.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}
