import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  describePushTestResult,
  pushFailureAdvice,
} from "@octant/client-runtime/push-failure-advice";
import {
  decodeRemotePushTestResultV1,
  type PushSenderRouteRequest,
  type RemotePushTestResultV1,
} from "@octant/contracts";
import { isConnectAddress } from "@octant/contracts/octant-connect";
import { failureMessage } from "../lib/failureMessage";
import { DeviceRow, DeviceRows } from "../remote/DeviceRows";
import { SettingRow, SettingsFold, SettingsSection, SettingsState } from "../settings/primitives";
import { SettingsFormDialog } from "../settings/SettingsFormDialog";
import type { HubAdministrationBridge, HubAdministrationOperation } from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantField, OctantFieldError, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantTextarea } from "../ui/base/OctantTextarea";

export interface PhoneNotificationSettingsProps {
  /** Local desktop host bridge for managing how this computer sends to phones. */
  readonly hub?: HubAdministrationBridge | undefined;
  readonly focusedSetting?: string | undefined;
  /**
   * Opens the hub's own Push sender. It stays with the hub it belongs to;
   * people look for it here, so this section names it in one row.
   */
  readonly onOpenPushSender?: () => void;
  /** Says whether "Send to paired phones" stands: not before it is read, nor where that failed. */
  readonly onRowShownChange?: (shown: boolean) => void;
}

const PHONE_NOTIFICATIONS_FACT =
  "Tells your phone when a thread or automation finishes, fails or needs you.";

const PHONE_NOTIFICATIONS_MORE =
  "Each phone turns notifications on for itself. Every text is checked for secrets on this computer before it is sent.";

/** What each way out means for the person's words, beside the choice between them. */
const ROUTE_COPY = {
  service: {
    fact: "Alert text is encrypted for your phone, so the service can't read it.",
    more: "The service holds the app's Apple and Google keys. It sees which phone a notification goes to and when, and the status and counts on a lock screen card. It sees names on the card only while that phone has Show thread names on.",
  },
  "own-key": {
    fact: "Notifications go straight from this computer to Apple and Google.",
    more: "For an app you built and signed yourself: Apple and Google take keys only from the app's own developer. They can read the text.",
  },
} as const;

const ONLY_YOUR_APP =
  "Another server or your own keys reach only an app you built and signed yourself.";

/** The published app's own Bundle ID, which Apple takes as the topic of every notification. */
const APP_BUNDLE_ID = "app.octant.mobile";

/** The app's extensions have their own IDs; a notification sent to one is refused. A hint, not a refusal, so a fork may use another ID. */
const EXTENSION_BUNDLE_ID = /\.(notification-service|status-widget|share)$/;

const REFUSAL_COPY: Readonly<Record<string, string>> = {
  "invalid-credential":
    "That is not a key Apple or Google issues. Check the file and try again; nothing was stored.",
  "credential-store-unavailable": "The credential store on this computer is unavailable.",
  "service-unreachable":
    "No notification service answered at that address. Check the address, and that the server has phone notifications set up.",
};

interface PushSenderView {
  readonly enabled: boolean;
  readonly route: keyof typeof ROUTE_COPY;
  /** The address of the service in use, unless it is the one Octant comes with. */
  readonly otherService: string | undefined;
  /** The address of the service Octant comes with; absent when it comes with none. */
  readonly builtInService: string | undefined;
  readonly development: boolean;
  readonly ios: boolean;
  readonly android: boolean;
  readonly audienceSummary: string;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function readPushTestResult(body: unknown): RemotePushTestResultV1 | undefined {
  try {
    return decodeRemotePushTestResultV1(body);
  } catch {
    return undefined;
  }
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

type PushSenderKeys = Pick<PushSenderView, "enabled" | "route" | "ios" | "android">;

/**
 * Why no notification leaves this computer now; undefined while one can. It
 * speaks of this computer, since a computer that sends for it may still send.
 */
function sendsNothing(sender: PushSenderKeys): string | undefined {
  if (!sender.enabled) return "This computer sends nothing while Send to paired phones is off.";
  return sender.route === "service" || sender.ios || sender.android
    ? undefined
    : "This computer sends nothing until you add an Apple push key or a Google service account.";
}

/** The phones it can send to: with one key of the person's own, only that key's. */
function reachedPhones(sender: PushSenderKeys): string {
  if (sender.route === "service" || sender.ios === sender.android) return "phone";
  return sender.ios ? "iPhone" : "Android phone";
}

// Who receives them is said only while this computer can send; the counts of
// phones set up to receive them stand either way. Older hosts omit readiness,
// and a missing receiver list is different from zero.
function audienceSummary(readiness: unknown, sender: PushSenderKeys): string {
  const silent = sendsNothing(sender);
  const unavailable = silent ?? "Octant cannot tell which phones get them right now.";
  const mode = field(readiness, "audience");
  const required = field(readiness, "pilotRequired");
  const size = field(readiness, "pilotSize");
  if (typeof required !== "boolean" || (mode !== "pilot" && size !== null)) return unavailable;

  let audience: string;
  switch (mode) {
    case "off":
      audience = "Octant sends to no phones right now.";
      break;
    case "invalid":
      audience = "The list of phones to send to is not valid, so nothing is sent.";
      break;
    case "on":
      if (required) return unavailable;
      audience = silent ?? `Every ${reachedPhones(sender)} you pair can get them.`;
      break;
    case "pilot":
      if (!required || !isCount(size) || size === 0) return unavailable;
      audience = silent ?? `Trial group of ${size} ${size === 1 ? "phone" : "phones"}.`;
      break;
    default:
      return unavailable;
  }

  // Whether the host requires a trial group, in plain words ("pilot" is the
  // host's own term). A trial group's audience and an unrestricted one already
  // say it, so only an audience that is off or invalid adds the sentence.
  const guard =
    mode === "pilot" || mode === "on" || !required
      ? undefined
      : "Only a trial group of phones may get them.";
  const lead = guard === undefined ? audience : `${audience} ${guard}`;
  const registrations = field(readiness, "registrations");
  const ios = field(registrations, "ios");
  const android = field(registrations, "android");
  const failed = field(registrations, "lastFailed");
  if (!isCount(ios) || !isCount(android) || !isCount(failed) || failed > ios + android) {
    return `${lead} How many are set up to receive them is not known.`;
  }
  const total = ios + android;
  if ((mode === "off" || mode === "invalid") && total !== 0) return unavailable;
  if (isCount(size) && total > size) return unavailable;
  const summary = `${lead} Set up to receive them: ${ios} iOS, ${android} Android.`;
  if (total === 0) return summary;
  if (failed === 0) return `${summary} None failed at the last try.`;
  return `${summary} The last try failed on ${failed} ${failed === 1 ? "phone" : "phones"}.`;
}

function readPushSenderStatus(body: unknown): PushSenderView | undefined {
  const pushSender = field(body, "pushSender");
  const enabled = field(pushSender, "enabled");
  const environment = field(pushSender, "environment");
  const ios = field(pushSender, "ios");
  const android = field(pushSender, "android");
  if (
    typeof enabled !== "boolean" ||
    (environment !== "production" && environment !== "development") ||
    (ios !== "stored" && ios !== "not-stored") ||
    (android !== "stored" && android !== "not-stored")
  ) {
    return undefined;
  }
  const service = field(pushSender, "service");
  const builtIn = field(pushSender, "builtInService");
  const sender = {
    enabled,
    // A host from before there was a choice sends with its own keys.
    route: field(pushSender, "route") === "service" ? "service" : "own-key",
    ios: ios === "stored",
    android: android === "stored",
  } as const;
  return {
    ...sender,
    otherService: typeof service === "string" && service !== builtIn ? service : undefined,
    builtInService: typeof builtIn === "string" ? builtIn : undefined,
    development: environment === "development",
    audienceSummary: audienceSummary(field(body, "readiness"), sender),
  };
}

/** The address as a person types or pastes it: with or without https, or a slash at the end. */
function connectAddressFrom(typed: string): string | undefined {
  const text = typed.trim();
  const address = (/^https?:\/\//i.test(text) ? text : `https://${text}`).replace(/\/+$/, "");
  return isConnectAddress(address) ? address : undefined;
}

function refusalCopy(body: unknown, fallback: string): string {
  const reason = field(body, "reason") ?? field(body, "kind");
  if (typeof reason === "string" && reason in REFUSAL_COPY) {
    return REFUSAL_COPY[reason] ?? fallback;
  }
  const detail = field(body, "error") ?? field(body, "message");
  return typeof detail === "string" && detail !== "" ? detail : fallback;
}

/**
 * Settings › Notifications: whether this computer sends phone notifications, and
 * whether they go through a notification service or straight to Apple and
 * Google with the person's own push credentials. Present only on a local
 * desktop window; paired browsers and phones see a read-only note.
 */
export function PhoneNotificationSettings(props: PhoneNotificationSettingsProps) {
  const { hub, focusedSetting } = props;
  const [status, setStatus] = useState<PushSenderView | undefined>(undefined);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [appleDraft, setAppleDraft] = useState({
    keyId: "",
    teamId: "",
    bundleId: APP_BUNDLE_ID,
    privateKey: "",
  });
  const [googleDraft, setGoogleDraft] = useState("");
  const [addressDraft, setAddressDraft] = useState("");
  const appleKeyIdId = useId();
  const appleTeamIdId = useId();
  const appleBundleIdId = useId();
  const applePrivateKeyId = useId();
  const googleAccountId = useId();
  const serviceAddressId = useId();
  // Each key's form, and the address's, waits behind its row in the shared Settings form dialog.
  const [openForm, setOpenForm] = useState<"ios" | "android" | "address">();
  const routeOpener = useRef<HTMLButtonElement>(null);
  const appleOpener = useRef<HTMLButtonElement>(null);
  const googleOpener = useRef<HTMLButtonElement>(null);

  const request = useCallback(
    async (operation: HubAdministrationOperation, body?: unknown) => {
      if (hub === undefined) return undefined;
      return body === undefined
        ? await hub.hubAdministrationRequest(operation)
        : await hub.hubAdministrationRequest(operation, body);
    },
    [hub],
  );

  const refresh = useCallback(async () => {
    if (hub === undefined) return;
    try {
      const reply = await request("push-sender-status");
      const next = reply?.status === 200 ? readPushSenderStatus(reply.body) : undefined;
      if (next === undefined) {
        setLoadFailed(true);
      } else {
        setStatus(next);
        setLoadFailed(false);
      }
    } catch {
      setLoadFailed(true);
    }
  }, [hub, request]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const { onRowShownChange } = props;
  const rowShown = hub !== undefined && status !== undefined && !loadFailed;
  useLayoutEffect(() => {
    onRowShownChange?.(rowShown);
    return () => onRowShownChange?.(false);
  }, [onRowShownChange, rowShown]);

  async function act(
    operation: HubAdministrationOperation,
    body: unknown,
    fallback: string,
  ): Promise<boolean> {
    if (hub === undefined) return false;
    setBusy(true);
    setProblem(undefined);
    setMessage(undefined);
    try {
      const reply = await request(operation, body);
      if (
        reply !== undefined &&
        reply.status === 200 &&
        field(reply.body, "status") === "changed"
      ) {
        return true;
      }
      setProblem(refusalCopy(reply?.body, fallback));
      return false;
    } catch (error) {
      setProblem(failureMessage(error, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const setEnabled = async (on: boolean) => {
    const ok = await act(
      "direct-push",
      { enabled: on },
      on
        ? "Octant could not turn on phone notifications."
        : "Octant could not turn off phone notifications.",
    );
    if (ok) setMessage(on ? "Phone notifications are on." : "Phone notifications are off.");
    await refresh();
  };

  const setRoute = async (route: PushSenderRouteRequest) => {
    const ok = await act(
      "push-sender-route",
      route,
      "Octant could not change how phone notifications are sent.",
    );
    if (ok) {
      setMessage(
        route.route === "own-key"
          ? "This computer now sends with your own keys."
          : `Notifications now go through ${
              route.address === undefined ? "Octant's service" : new URL(route.address).host
            }.`,
      );
      setOpenForm(undefined);
    }
    await refresh();
  };

  // Whoever runs their own Octant Connect is most often signed in to it here,
  // so its address stands ready in the form.
  const openAddressForm = async (current: string | undefined) => {
    setProblem(undefined);
    setAddressDraft(current ?? "");
    setOpenForm("address");
    if (current !== undefined) return;
    try {
      const reply = await request("connect-status");
      const signedInTo = field(reply?.body, "address");
      if (reply?.status === 200 && typeof signedInTo === "string") {
        setAddressDraft((typed) => (typed === "" ? signedInTo : typed));
      }
    } catch {
      // The person types it.
    }
  };

  const setDevelopment = async (development: boolean) => {
    const ok = await act(
      "direct-push-environment",
      { environment: development ? "development" : "production" },
      "Octant could not change the Apple environment.",
    );
    if (ok) {
      setMessage(
        development
          ? "Apple notifications go to the development service."
          : "Apple notifications go to the production service.",
      );
    }
    await refresh();
  };

  const storeAppleKey = async () => {
    const draft = appleDraft;
    // Cleared before the answer, so the key never waits in this window's memory for a reply.
    setAppleDraft({ keyId: "", teamId: "", bundleId: APP_BUNDLE_ID, privateKey: "" });
    const ok = await act(
      "direct-push-credential",
      {
        platform: "ios",
        keyId: draft.keyId.trim().toUpperCase(),
        teamId: draft.teamId.trim().toUpperCase(),
        bundleId: draft.bundleId.trim(),
        privateKey: draft.privateKey,
      },
      "Octant could not store the Apple key. Check the key ID, team ID and bundle ID.",
    );
    if (ok) {
      setMessage("Apple key stored.");
      setOpenForm(undefined);
    }
    await refresh();
  };

  const storeGoogleAccount = async () => {
    const draft = googleDraft;
    setGoogleDraft("");
    const ok = await act(
      "direct-push-credential",
      { platform: "android", serviceAccount: draft },
      "Octant could not store the service account.",
    );
    if (ok) {
      setMessage("Google service account stored.");
      setOpenForm(undefined);
    }
    await refresh();
  };

  const removeCredential = async (platform: "ios" | "android") => {
    const ok = await act(
      "direct-push-credential-remove",
      { platform },
      "Octant could not remove the credential.",
    );
    if (ok) {
      setMessage(platform === "ios" ? "Apple key removed." : "Google service account removed.");
    }
    await refresh();
  };

  const { onOpenPushSender } = props;
  const pushSenderRow =
    onOpenPushSender === undefined ? null : (
      <SettingRow
        description="This computer can also send phone notifications for your other computers."
        label="Push for other computers"
        scope="host"
        settingId="notifications-push-sender"
      >
        <OctantButton onClick={onOpenPushSender} size="sm" type="button" variant="secondary">
          Open Computers & devices
        </OctantButton>
      </SettingRow>
    );

  if (hub === undefined) {
    return (
      <SettingsSection title="Phone notifications">
        <div className="setgroup">
          <SettingsState kind="empty">
            To set up phone notifications, open this page in the Octant app on the computer that
            runs your threads.
          </SettingsState>
          {pushSenderRow}
        </div>
      </SettingsSection>
    );
  }

  let body;
  if (status === undefined || loadFailed) {
    body = (
      <div className="setgroup">
        <SettingsState kind={loadFailed ? "error" : "loading"}>
          {loadFailed
            ? "Phone notification settings could not be read from this computer."
            : "Reading phone notification settings…"}
        </SettingsState>
        {pushSenderRow}
      </div>
    );
  } else {
    // The service Octant comes with holds the published app's keys, so nobody
    // with that app has a choice to make here.
    const usesBuiltIn =
      status.builtInService !== undefined &&
      status.route === "service" &&
      status.otherService === undefined;
    const waysOut = (
      <>
        <SettingRow
          description={
            status.builtInService === undefined
              ? ROUTE_COPY[status.route].fact
              : `${ROUTE_COPY[status.route].fact} ${ONLY_YOUR_APP}`
          }
          more={ROUTE_COPY[status.route].more}
          label="Send through"
          scope="host"
          settingId="host-push-route"
        >
          <span className="host-settings__controls" data-inline="true">
            {status.otherService === undefined ? null : (
              <OctantButton
                disabled={busy}
                onClick={() => void openAddressForm(status.otherService)}
                size="sm"
                variant="secondary"
              >
                Change address…
              </OctantButton>
            )}
            <OctantSelectField
              aria-label="Send through"
              disabled={busy}
              onValueChange={(next) => {
                if (next === "address") void openAddressForm(undefined);
                else void setRoute({ route: next === "own-key" ? "own-key" : "service" });
              }}
              options={[
                ...(status.builtInService !== undefined
                  ? [{ id: "built-in", label: "Octant's service" }]
                  : []),
                {
                  id: "address",
                  label:
                    status.otherService === undefined
                      ? "Octant Connect server…"
                      : new URL(status.otherService).host,
                },
                { id: "own-key", label: "Your own keys" },
              ]}
              popupAlign="end"
              triggerRef={routeOpener}
              value={
                status.route === "own-key"
                  ? "own-key"
                  : status.otherService === undefined
                    ? "built-in"
                    : "address"
              }
            />
          </span>
        </SettingRow>
        {status.route === "service" ? null : (
          <>
            <SettingRow
              description="For a build installed straight from Xcode, not from TestFlight or the App Store."
              label="Development build"
              scope="host"
              settingId="host-push-development"
            >
              <OctantSwitch
                checked={status.development}
                disabled={busy}
                label="Development build"
                onCheckedChange={(development) => void setDevelopment(development)}
              />
            </SettingRow>
            <SettingRow
              description={`${status.ios ? "Stored" : "Not stored"}: the .p8 key from your Apple Developer account.`}
              label="Apple push key"
              scope="host"
              settingId="host-push-apple"
            >
              <span className="host-settings__controls">
                {status.ios ? (
                  <OctantButton
                    disabled={busy}
                    onClick={() => void removeCredential("ios")}
                    size="sm"
                    variant="secondary"
                  >
                    Remove
                  </OctantButton>
                ) : null}
                <OctantButton
                  disabled={busy}
                  onClick={() => {
                    setProblem(undefined);
                    setOpenForm("ios");
                  }}
                  ref={appleOpener}
                  size="sm"
                  variant="secondary"
                >
                  {status.ios ? "Replace key…" : "Add key…"}
                </OctantButton>
              </span>
            </SettingRow>
            <SettingRow
              description={`${status.android ? "Stored" : "Not stored"}: the service-account JSON file from your Firebase project.`}
              label="Google service account"
              scope="host"
              settingId="host-push-google"
            >
              <span className="host-settings__controls">
                {status.android ? (
                  <OctantButton
                    disabled={busy}
                    onClick={() => void removeCredential("android")}
                    size="sm"
                    variant="secondary"
                  >
                    Remove
                  </OctantButton>
                ) : null}
                <OctantButton
                  disabled={busy}
                  onClick={() => {
                    setProblem(undefined);
                    setOpenForm("android");
                  }}
                  ref={googleOpener}
                  size="sm"
                  variant="secondary"
                >
                  {status.android ? "Replace account…" : "Add account…"}
                </OctantButton>
              </span>
            </SettingRow>
          </>
        )}
      </>
    );
    body = (
      <>
        <div className="setgroup">
          <SettingRow
            description={
              usesBuiltIn
                ? `${PHONE_NOTIFICATIONS_FACT} Notifications go through ${new URL(status.builtInService).host}, which can't read the text.`
                : PHONE_NOTIFICATIONS_FACT
            }
            more={
              usesBuiltIn
                ? `${PHONE_NOTIFICATIONS_MORE} ${ROUTE_COPY.service.more}`
                : PHONE_NOTIFICATIONS_MORE
            }
            focused={focusedSetting === "host-phone-notifications"}
            label="Send to paired phones"
            scope="host"
            settingId="host-phone-notifications"
          >
            <OctantSwitch
              checked={status.enabled}
              disabled={busy}
              label="Phone notifications"
              onCheckedChange={(enabled) => void setEnabled(enabled)}
            />
          </SettingRow>
          {status.builtInService === undefined ? (
            waysOut
          ) : (
            <SettingsFold
              title="Advanced"
              {...(status.route === "own-key"
                ? { state: "Sent with your own keys" }
                : status.otherService === undefined
                  ? {}
                  : { state: `Sent through ${new URL(status.otherService).host}` })}
            >
              {waysOut}
            </SettingsFold>
          )}
          {pushSenderRow}
          {/* Who receives them is the group's last row in the shared notice,
              as Automation notifications ends its group: a grey box under the
              group was a second notice look on the page. */}
          <OctantAlert layout="row" role="status">
            {status.audienceSummary}
          </OctantAlert>
        </div>
        <SettingsFormDialog
          description="A server that runs Octant Connect with phone notifications set up."
          onClose={() => setOpenForm(undefined)}
          onSubmit={() => {
            const address = connectAddressFrom(addressDraft);
            if (address !== undefined) void setRoute({ route: "service", address });
          }}
          open={openForm === "address"}
          pending={busy}
          problem={
            problem === undefined ? undefined : <OctantFieldError>{problem}</OctantFieldError>
          }
          reason="Enter an address such as https://connect.example.com."
          restoreFocus={routeOpener}
          submitDisabled={connectAddressFrom(addressDraft) === undefined}
          submitLabel="Use this server"
          title="Octant Connect server"
        >
          <OctantField>
            <OctantFieldLabel htmlFor={serviceAddressId}>Address</OctantFieldLabel>
            <OctantInput
              autoComplete="off"
              id={serviceAddressId}
              onChange={(event) => setAddressDraft(event.target.value)}
              placeholder="https://connect.example.com"
              spellCheck={false}
              type="url"
              value={addressDraft}
            />
          </OctantField>
        </SettingsFormDialog>
        <SettingsFormDialog
          description="The .p8 key from your Apple Developer account. It goes to this computer's credential store and is never shown again."
          onClose={() => setOpenForm(undefined)}
          onSubmit={() => void storeAppleKey()}
          open={openForm === "ios"}
          pending={busy}
          problem={
            problem === undefined ? undefined : <OctantFieldError>{problem}</OctantFieldError>
          }
          reason="Fill in all four fields."
          restoreFocus={appleOpener}
          submitDisabled={
            appleDraft.keyId.trim() === "" ||
            appleDraft.teamId.trim() === "" ||
            appleDraft.bundleId.trim() === "" ||
            appleDraft.privateKey.trim() === ""
          }
          submitLabel={status.ios ? "Replace Apple key" : "Store Apple key"}
          title="Apple push key"
        >
          <OctantField>
            <OctantFieldLabel htmlFor={appleKeyIdId}>Key ID</OctantFieldLabel>
            <OctantInput
              autoComplete="off"
              id={appleKeyIdId}
              onChange={(event) => setAppleDraft({ ...appleDraft, keyId: event.target.value })}
              placeholder="ABCDE12345"
              spellCheck={false}
              value={appleDraft.keyId}
            />
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={appleTeamIdId}>Team ID</OctantFieldLabel>
            <OctantInput
              autoComplete="off"
              id={appleTeamIdId}
              onChange={(event) => setAppleDraft({ ...appleDraft, teamId: event.target.value })}
              placeholder="TEAM123456"
              spellCheck={false}
              value={appleDraft.teamId}
            />
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={appleBundleIdId}>Bundle ID</OctantFieldLabel>
            <OctantInput
              autoComplete="off"
              id={appleBundleIdId}
              onChange={(event) => setAppleDraft({ ...appleDraft, bundleId: event.target.value })}
              placeholder={APP_BUNDLE_ID}
              spellCheck={false}
              value={appleDraft.bundleId}
            />
            {EXTENSION_BUNDLE_ID.test(appleDraft.bundleId.trim()) ? (
              <p className="oct-meta">
                Use the app's own Bundle ID, not an extension's. Apple refuses every notification
                sent to an extension's ID.
              </p>
            ) : null}
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={applePrivateKeyId}>Private key (.p8 file)</OctantFieldLabel>
            <OctantTextarea
              autoComplete="off"
              data-secret=""
              id={applePrivateKeyId}
              onChange={(event) => setAppleDraft({ ...appleDraft, privateKey: event.target.value })}
              rows={4}
              spellCheck={false}
              value={appleDraft.privateKey}
            />
          </OctantField>
        </SettingsFormDialog>
        <SettingsFormDialog
          description="The service-account JSON file from your Firebase project. It goes to this computer's credential store and is never shown again."
          onClose={() => setOpenForm(undefined)}
          onSubmit={() => void storeGoogleAccount()}
          open={openForm === "android"}
          pending={busy}
          problem={
            problem === undefined ? undefined : <OctantFieldError>{problem}</OctantFieldError>
          }
          reason="Paste the service account's JSON."
          restoreFocus={googleOpener}
          submitDisabled={googleDraft.trim() === ""}
          submitLabel={status.android ? "Replace service account" : "Store service account"}
          title="Google service account"
        >
          <OctantField>
            <OctantFieldLabel htmlFor={googleAccountId}>Service account (JSON)</OctantFieldLabel>
            <OctantTextarea
              autoComplete="off"
              data-secret=""
              id={googleAccountId}
              onChange={(event) => setGoogleDraft(event.target.value)}
              rows={4}
              spellCheck={false}
              value={googleDraft}
            />
          </OctantField>
        </SettingsFormDialog>
      </>
    );
  }
  return (
    <SettingsSection title="Phone notifications">
      {body}
      {message === undefined ? null : <SettingsState kind="success">{message}</SettingsState>}
      {problem === undefined || openForm !== undefined ? null : (
        <SettingsState kind="error">{problem}</SettingsState>
      )}
    </SettingsSection>
  );
}

interface ReceivingDeviceView {
  readonly deviceId: string;
  readonly label: string;
  readonly lastOutcome?: string;
  readonly lastFailureCategory?: string;
}

function readReceivingDevices(body: unknown): ReadonlyArray<ReceivingDeviceView> | undefined {
  const devices = field(body, "devices");
  if (!Array.isArray(devices)) return undefined;
  const views: ReceivingDeviceView[] = [];
  for (const entry of devices) {
    const deviceId = field(entry, "deviceId");
    const label = field(entry, "label");
    if (typeof deviceId !== "string" || typeof label !== "string") return undefined;
    const outcome = field(entry, "lastOutcome");
    const category = field(entry, "lastFailureCategory");
    views.push({
      deviceId,
      label,
      ...(typeof outcome === "string" ? { lastOutcome: outcome } : {}),
      ...(typeof category === "string" ? { lastFailureCategory: category } : {}),
    });
  }
  return views;
}

/**
 * Settings › Computers & devices: each phone that receives this computer's
 * notifications, how its last one ended, what to change when it failed, and a
 * way to stop one or send it a test. Present only in a local desktop window.
 */
export function PhoneNotificationDevices(props: {
  readonly hub?: HubAdministrationBridge | undefined;
}) {
  const { hub } = props;
  const [devices, setDevices] = useState<ReadonlyArray<ReceivingDeviceView> | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<
    Readonly<Record<string, { readonly label: string; readonly text: string }>>
  >({});

  const refresh = useCallback(async () => {
    if (hub === undefined) return;
    try {
      const reply = await hub.hubAdministrationRequest("push-sender-deliveries");
      setDevices(reply?.status === 200 ? readReceivingDevices(reply.body) : undefined);
    } catch {
      setDevices(undefined);
    }
  }, [hub]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (hub === undefined || devices === undefined) return null;

  const note = (device: ReceivingDeviceView, text: string) =>
    setNotes((current) => ({ ...current, [device.deviceId]: { label: device.label, text } }));
  // The host drops a registration it finds gone before it answers the test, so
  // that phone leaves the list on the refresh after it and its row's line goes
  // with it. What was said about a phone no longer listed is said under the
  // list instead, with the phone's name.
  const departed = Object.entries(notes).flatMap(([deviceId, entry]) =>
    devices.some((device) => device.deviceId === deviceId) ? [] : [`${entry.label}: ${entry.text}`],
  );

  const sendTest = async (device: ReceivingDeviceView) => {
    setBusy(true);
    try {
      const reply = await hub.hubAdministrationRequest("push-sender-test", {
        deviceId: device.deviceId,
      });
      const result = reply?.status === 200 ? readPushTestResult(reply.body) : undefined;
      note(
        device,
        result === undefined
          ? "Octant could not send the test notification."
          : describePushTestResult(result, "computer"),
      );
    } catch (error) {
      note(device, failureMessage(error, "Octant could not send the test notification."));
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const stop = async (device: ReceivingDeviceView) => {
    setBusy(true);
    try {
      const reply = await hub.hubAdministrationRequest("push-sender-device-stop", {
        deviceId: device.deviceId,
      });
      if (reply?.status !== 200)
        note(device, "Octant could not stop notifications for this device.");
    } catch (error) {
      note(device, failureMessage(error, "Octant could not stop notifications for this device."));
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  return (
    <SettingsSection
      description="The phones that receive this computer's notifications, and how the last one ended."
      title="Phones receiving notifications"
    >
      {devices.length === 0 ? (
        <SettingsState kind="empty">
          No phone receives notifications from this computer. A phone turns them on for itself.
        </SettingsState>
      ) : (
        <DeviceRows label="Phones receiving notifications">
          {devices.map((device) => (
            <DeviceRow
              detail={
                <>
                  {lastOutcomeSentence(device)}{" "}
                  {/* Always present, so a screen reader announces the first
                      answer as well as later ones. It sits in the row's own
                      line, so a long answer wraps there instead of pushing
                      the controls. */}
                  <span role="status">{notes[device.deviceId]?.text ?? ""}</span>
                </>
              }
              key={device.deviceId}
              name={device.label}
            >
              <OctantButton
                aria-label={`Send test notification to ${device.label}`}
                disabled={busy}
                onClick={() => void sendTest(device)}
                variant="secondary"
              >
                {/* Short like Paired devices' buttons, so both lists keep their
                    buttons beside the name at the same widths; the spoken name
                    says the whole action. */}
                Send test
              </OctantButton>
              <OctantButton
                aria-label={`Stop notifications for ${device.label}`}
                disabled={busy}
                onClick={() => void stop(device)}
                variant="secondary"
              >
                Stop
              </OctantButton>
            </DeviceRow>
          ))}
        </DeviceRows>
      )}
      {/* Always present, like each row's own line, so a screen reader announces
          the first answer it holds; while empty it takes no room. */}
      <p className="settings-state settings-state--live" role="status">
        {departed.length === 0 ? null : departed.join(" ")}
      </p>
    </SettingsSection>
  );
}

function lastOutcomeSentence(device: ReceivingDeviceView): string {
  switch (device.lastOutcome) {
    case undefined:
      return "No notification sent yet.";
    case "failed":
      return pushFailureAdvice(device.lastFailureCategory);
    case "delivered":
      return "The last notification was delivered.";
    default:
      return "The last notification was held back by the rate limit.";
  }
}
