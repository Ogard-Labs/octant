import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  describePushTestResult,
  pushFailureAdvice,
} from "@octant/client-runtime/push-failure-advice";
import { decodeRemotePushTestResultV1, type RemotePushTestResultV1 } from "@octant/contracts";
import { failureMessage } from "../lib/failureMessage";
import { DeviceRow, DeviceRows } from "../remote/DeviceRows";
import { SettingRow, SettingsSection, SettingsState } from "../settings/primitives";
import { SettingsFormDialog } from "../settings/SettingsFormDialog";
import type { HubAdministrationBridge, HubAdministrationOperation } from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantField, OctantFieldError, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantTextarea } from "../ui/base/OctantTextarea";

export interface PhoneNotificationSettingsProps {
  /** Local desktop host bridge for managing this computer's direct push sender. */
  readonly hub?: HubAdministrationBridge | undefined;
  readonly focusedSetting?: string | undefined;
  /**
   * Opens the hub's own Push sender. It stays with the hub it belongs to;
   * people look for it here, so this section names it in one row.
   */
  readonly onOpenPushSender?: () => void;
}

/**
 * What the switch means: this computer sends directly to Apple and Google. It
 * carries the section's introduction, which stood loose above the group.
 */
export const PHONE_NOTIFICATIONS_FACT =
  "Sent straight from this computer to Apple and Google with your own push keys.";

const PHONE_NOTIFICATIONS_MORE =
  "Covers threads and automations. Every label is checked for secrets on this computer before it leaves.";

/** The published app's own Bundle ID, which Apple takes as the topic of every notification. */
const APP_BUNDLE_ID = "app.octant.mobile";

/** The app's extensions have their own IDs; a notification sent to one is refused. A hint, not a refusal, so a fork may use another ID. */
const EXTENSION_BUNDLE_ID = /\.(notification-service|status-widget|share)$/;

const REFUSAL_COPY: Readonly<Record<string, string>> = {
  "invalid-credential":
    "That is not a key Apple or Google issues. Check the file and try again; nothing was stored.",
  "credential-store-unavailable": "The credential store on this computer is unavailable.",
};

interface PushSenderView {
  readonly enabled: boolean;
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

// The sender switch and credentials say nothing about the audience. Older
// hosts omit readiness, and a missing receiver list is different from zero.
function audienceSummary(readiness: unknown): string {
  const unavailable = "Phone audience unavailable.";
  const mode = field(readiness, "audience");
  const required = field(readiness, "pilotRequired");
  const size = field(readiness, "pilotSize");
  if (typeof required !== "boolean" || (mode !== "pilot" && size !== null)) return unavailable;

  let audience: string;
  switch (mode) {
    case "off":
      audience = "Phone audience off.";
      break;
    case "invalid":
      audience = "Invalid phone audience. Delivery blocked.";
      break;
    case "on":
      if (required) return unavailable;
      audience = "Phone audience unrestricted.";
      break;
    case "pilot":
      if (!required || !isCount(size) || size === 0) return unavailable;
      audience = `Trial group of ${size} ${size === 1 ? "phone" : "phones"}.`;
      break;
    default:
      return unavailable;
  }

  // Whether the host requires a trial group, in plain words ("pilot" is the
  // host's own term). A trial group's audience and an unrestricted one already
  // say it, so only an audience that is off or invalid adds the sentence.
  const guard =
    mode === "pilot" || mode === "on"
      ? undefined
      : required
        ? "A trial group is required."
        : "No trial group is required.";
  const lead = guard === undefined ? audience : `${audience} ${guard}`;
  const registrations = field(readiness, "registrations");
  const ios = field(registrations, "ios");
  const android = field(registrations, "android");
  const failed = field(registrations, "lastFailed");
  if (!isCount(ios) || !isCount(android) || !isCount(failed) || failed > ios + android) {
    return `${lead} Registration counts unavailable.`;
  }
  const total = ios + android;
  if ((mode === "off" || mode === "invalid") && total !== 0) return unavailable;
  if (isCount(size) && total > size) return unavailable;
  const summary = `${lead} Registered in this audience · ${ios} iOS · ${android} Android.`;
  if (total === 0) return summary;
  if (failed === 0) return `${summary} No failures recorded on the latest attempts.`;
  return `${summary} Last delivery failed on ${failed} ${failed === 1 ? "phone" : "phones"}.`;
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
  return {
    enabled,
    development: environment === "development",
    ios: ios === "stored",
    android: android === "stored",
    audienceSummary: audienceSummary(field(body, "readiness")),
  };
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
 * Settings › Notifications: lets any computer send phone notifications directly to
 * Apple and Google with the person's own push credentials. Present only on a
 * local desktop window; paired browsers and phones see a read-only note.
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
  const appleKeyIdId = useId();
  const appleTeamIdId = useId();
  const appleBundleIdId = useId();
  const applePrivateKeyId = useId();
  const googleAccountId = useId();
  // Each key's form waits behind its row, in the shared Settings form dialog.
  const [keyForm, setKeyForm] = useState<"ios" | "android">();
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
    if (ok) {
      setMessage(
        on
          ? "Phone notifications are on. This computer sends directly to Apple and Google with your own credentials."
          : "Phone notifications are off.",
      );
    }
    await refresh();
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
      setKeyForm(undefined);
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
      setKeyForm(undefined);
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
        description="A hub can send its other computers' notifications with this computer's keys."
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
            Phones and push keys are set up on the computer running Octant.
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
    body = (
      <>
        <div className="setgroup">
          <SettingRow
            description={PHONE_NOTIFICATIONS_FACT}
            more={PHONE_NOTIFICATIONS_MORE}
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
                  setKeyForm("ios");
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
                  setKeyForm("android");
                }}
                ref={googleOpener}
                size="sm"
                variant="secondary"
              >
                {status.android ? "Replace account…" : "Add account…"}
              </OctantButton>
            </span>
          </SettingRow>
          {pushSenderRow}
          {/* Who receives them is the group's last row in the shared notice,
              as Automation notifications ends its group: a grey box under the
              group was a second notice look on the page. */}
          <OctantAlert layout="row" role="status">
            {status.audienceSummary}
          </OctantAlert>
        </div>
        <SettingsFormDialog
          description="The .p8 key from your Apple Developer account. It goes to this computer's credential store and is never shown again."
          onClose={() => setKeyForm(undefined)}
          onSubmit={() => void storeAppleKey()}
          open={keyForm === "ios"}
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
          onClose={() => setKeyForm(undefined)}
          onSubmit={() => void storeGoogleAccount()}
          open={keyForm === "android"}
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
      {problem === undefined || keyForm !== undefined ? null : (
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
