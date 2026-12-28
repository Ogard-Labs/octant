import { Fragment, useRef, useState } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { SettingRow, SettingsFactList, SettingsState } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantSwitch } from "../ui/base/OctantSwitch";

/** An owner as this host lists it: names and fingerprints, never keys. */
export interface OwnerRow {
  readonly memberId: string;
  readonly name: string;
  readonly identityKeyFingerprint: string;
  readonly unlockKeyFingerprint: string;
  /** Whether this computer asks the device to unlock for each action; off, it acts here as you. */
  readonly requiresUnlock: boolean;
  /** Whether this owner is a computer whose desktop window acts here as you too. */
  readonly windowActsAsPerson: boolean;
}

/** A roster member that lists an unlock key and is not on this host's owner list yet. */
export interface OwnerCandidateRow {
  readonly memberId: string;
  readonly name: string;
  readonly identityKeyFingerprint: string;
  readonly unlockKeyFingerprint: string;
}

/** An owner whose roster entry now lists a different unlock key than the one this host confirmed. */
export interface OwnerKeyMismatchRow {
  readonly memberId: string;
  readonly name: string;
  readonly heldUnlockKeyFingerprint: string;
  readonly rosterUnlockKeyFingerprint: string;
}

/** A member this host holds status-only under Confirm new members. */
export interface HeldMemberRow {
  readonly memberId: string;
  readonly name: string;
  readonly identityKeyFingerprint: string;
}

export interface NewMemberAlertRow {
  readonly alertId: string;
  readonly memberId: string;
  readonly name: string;
  readonly role: string;
  readonly identityKeyFingerprint: string;
  /** Its address on the private network, once the spoke knows one. */
  readonly privateAddress?: string;
}

const fingerprint = (value: string) => <code className="oct-meta--mono">{value}</code>;

/**
 * This host's own owner list. Adding an owner is the person's act at this
 * window: the signed roster lists the device's unlock key, and the person
 * compares the device's name and both fingerprints with the ones on the device,
 * then confirms. The roster alone adds nobody, and a key that changed after the
 * person confirmed is only shown, never applied. An owner acts here as the
 * person; Require an unlock puts one device back under the unlock for each
 * action, for a phone that could be picked up by someone else.
 */
export function OwnerDevices(props: {
  readonly owners: ReadonlyArray<OwnerRow>;
  readonly candidates: ReadonlyArray<OwnerCandidateRow>;
  readonly mismatches: ReadonlyArray<OwnerKeyMismatchRow>;
  readonly busy: boolean;
  readonly onAdd: (candidate: OwnerCandidateRow) => Promise<void>;
  readonly onRemove: (owner: OwnerRow) => Promise<void>;
  readonly onRequireUnlock: (owner: OwnerRow, required: boolean) => void;
}) {
  const [reviewing, setReviewing] = useState<OwnerCandidateRow>();
  const [removing, setRemoving] = useState<OwnerRow>();
  const reviewOpener = useRef<HTMLButtonElement>(null);
  const removeOpener = useRef<HTMLButtonElement>(null);

  return (
    <div className="settings-panel__stack">
      {props.owners.length === 0 ? (
        <SettingsState kind="empty">No device is an owner of this computer yet.</SettingsState>
      ) : (
        <ul aria-label="Owner devices" className="setgroup">
          {props.owners.map((owner) => (
            <Fragment key={owner.memberId}>
              <li className="setrow">
                <span className="setrow-label">{owner.name}</span>
                <p className="setrow-hint">
                  Device key {fingerprint(owner.identityKeyFingerprint)} · unlock key{" "}
                  {fingerprint(owner.unlockKeyFingerprint)}
                </p>
                <div className="setrow-control">
                  <OctantButton
                    aria-label={`Remove ${owner.name} as an owner`}
                    disabled={props.busy}
                    onClick={() => setRemoving(owner)}
                    ref={removing?.memberId === owner.memberId ? removeOpener : undefined}
                    size="sm"
                    type="button"
                    variant="destructive"
                  >
                    Remove…
                  </OctantButton>
                </div>
              </li>
              <li className="setrow">
                <span className="setrow-label">Require an unlock on {owner.name}</span>
                <p className="setrow-hint">
                  {owner.requiresUnlock
                    ? `${owner.name} unlocks for each action here, and works only where the hub grant allows.`
                    : `${owner.name} acts as you on this computer, with no unlock.${owner.windowActsAsPerson ? " So does its desktop window." : ""} Turn this on to ask for Face ID, Touch ID, a passcode or a passkey before each action.`}
                </p>
                <div className="setrow-control">
                  <OctantSwitch
                    checked={owner.requiresUnlock}
                    disabled={props.busy}
                    label={`Require an unlock on ${owner.name}`}
                    onCheckedChange={(required) => props.onRequireUnlock(owner, required)}
                  />
                </div>
              </li>
            </Fragment>
          ))}
        </ul>
      )}
      {props.mismatches.length === 0 ? null : (
        <ul aria-label="Owners whose unlock key changed" className="setgroup">
          {props.mismatches.map((mismatch) => (
            <li className="setrow" key={mismatch.memberId}>
              <span className="setrow-label">{mismatch.name}'s unlock key changed</span>
              <p className="setrow-hint">
                The roster now lists unlock key {fingerprint(mismatch.rosterUnlockKeyFingerprint)}.
                This computer keeps the key you confirmed,{" "}
                {fingerprint(mismatch.heldUnlockKeyFingerprint)}. If the change is yours, remove{" "}
                {mismatch.name} as an owner and confirm it again.
              </p>
            </li>
          ))}
        </ul>
      )}
      {props.candidates.length === 0 ? null : (
        <>
          <p className="settings-section-line">
            The hub's roster lists these devices with an unlock key. Check that the name and both
            fingerprints match what the device shows, then add it.
          </p>
          <ul aria-label="Devices that could be owners" className="setgroup">
            {props.candidates.map((candidate) => (
              <li className="setrow" key={candidate.memberId}>
                <span className="setrow-label">{candidate.name}</span>
                <p className="setrow-hint">
                  Device key {fingerprint(candidate.identityKeyFingerprint)} · unlock key{" "}
                  {fingerprint(candidate.unlockKeyFingerprint)}
                </p>
                <div className="setrow-control">
                  <OctantButton
                    aria-label={`Add ${candidate.name} as an owner`}
                    disabled={props.busy}
                    onClick={() => setReviewing(candidate)}
                    ref={reviewing?.memberId === candidate.memberId ? reviewOpener : undefined}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Add…
                  </OctantButton>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <OctantDialogPresence>
        {reviewing === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel={`Add ${reviewing.name}`}
            details={
              <SettingsFactList
                facts={[
                  { label: "Device", value: reviewing.name },
                  { label: "Device key", value: fingerprint(reviewing.identityKeyFingerprint) },
                  { label: "Unlock key", value: fingerprint(reviewing.unlockKeyFingerprint) },
                ]}
              />
            }
            onCancel={() => setReviewing(undefined)}
            onConfirm={() => {
              const candidate = reviewing;
              setReviewing(undefined);
              void props.onAdd(candidate);
            }}
            restoreFocus={reviewOpener}
            title={`Add ${reviewing.name} as an owner of this computer?`}
          >
            An owner device can do here what you could do at this window, with no unlock unless you
            require one. Changing the owners or the hub always needs one. Add it only if both
            fingerprints match the ones on the device.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {removing === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel={`Remove ${removing.name}`}
            destructive
            onCancel={() => setRemoving(undefined)}
            onConfirm={() => {
              const owner = removing;
              setRemoving(undefined);
              void props.onRemove(owner);
            }}
            restoreFocus={removeOpener}
            title={`Remove ${removing.name} as an owner of this computer?`}
          >
            It stays a member of the hub but can no longer act here as an owner.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </div>
  );
}

/**
 * Whether a merge from a device that only the hub introduced needs a fresh
 * unlock on one of this computer's owner devices first. The host refuses such a
 * device's merge before it reads this switch, so for now it decides nothing and
 * its sentences say so. Only this window sets it.
 */
export function PairedMergeUnlockSwitch(props: {
  readonly enabled: boolean;
  readonly busy: boolean;
  readonly onChange: (enabled: boolean) => void;
}) {
  return (
    <div className="setgroup">
      <SettingRow
        description="A device that only the hub introduced can't merge here yet, so this changes nothing."
        more="This window, a device you paired here at Full access and an owner device you don't require an unlock of merge without one. No other device can merge here."
        label="Owner unlock before a phone or browser merges"
        scope="host"
        settingId="hub-paired-merge-unlock"
      >
        <OctantSwitch
          checked={props.enabled}
          disabled={props.busy}
          label="Owner unlock before a phone or browser merges"
          onCheckedChange={props.onChange}
        />
      </SettingRow>
    </div>
  );
}

/**
 * Whether each runtime approval answer from an owner device needs its own
 * unlock here, instead of riding the
 * device's open five-minute session. Only this window sets it.
 */
export function OwnerApprovalAnswerUnlockSwitch(props: {
  readonly enabled: boolean;
  readonly busy: boolean;
  readonly onChange: (enabled: boolean) => void;
}) {
  return (
    <div className="setgroup">
      <SettingRow
        description="Asks an owner device you require an unlock of to unlock for each Allow once or Deny."
        more="Off, one unlock covers the file and Shell approvals it answers here for five minutes. An owner device you don't require an unlock of can answer without one either way, and so can any device that may answer in the thread itself."
        label="Owner unlock for each approval answer"
        scope="host"
        settingId="hub-owner-approval-answer-unlock"
      >
        <OctantSwitch
          checked={props.enabled}
          disabled={props.busy}
          label="Owner unlock for each approval answer"
          onCheckedChange={props.onChange}
        />
      </SettingRow>
    </div>
  );
}

/** Unsettled new-member alerts shown in a hub or spoke window, with Remove and Dismiss. */
export function NewMemberAlertsList(props: {
  readonly alerts: ReadonlyArray<NewMemberAlertRow>;
  readonly memberName: (member: Pick<NewMemberAlertRow, "memberId" | "name">) => string;
  readonly scope: "hub" | "spoke";
  readonly awaitingIds?: ReadonlySet<string>;
  readonly busy: boolean;
  readonly onConfirm?: (memberId: string, name: string) => void;
  readonly onDismiss: (alert: NewMemberAlertRow) => void;
  readonly onRemove: (alert: NewMemberAlertRow) => void;
}) {
  const display = useSettingsDisplay();
  if (props.alerts.length === 0) return null;
  return (
    <ul aria-label="New member alerts" className="setgroup">
      {props.alerts.map((alert) => (
        <li className="setrow" key={alert.alertId}>
          <span className="setrow-label">{props.memberName(alert)} joined the hub</span>
          <p className="setrow-hint">
            {alert.privateAddress === undefined
              ? null
              : `${display.text(alert.privateAddress, "host")} · `}
            {alert.role} · device key{" "}
            {fingerprint(display.text(alert.identityKeyFingerprint, "secret"))}.{" "}
            {props.scope === "hub"
              ? "If you did not add it, choose Remove."
              : "If you did not add it, choose Remove, then check the hub."}
          </p>
          <div className="setrow-control">
            <OctantButton
              aria-label={
                props.scope === "hub"
                  ? `Remove ${props.memberName(alert)} from this hub`
                  : `Remove ${props.memberName(alert)} from this computer`
              }
              disabled={props.busy}
              onClick={() => props.onRemove(alert)}
              size="sm"
              type="button"
              variant="destructive"
            >
              Remove
            </OctantButton>
            {props.onConfirm !== undefined && props.awaitingIds?.has(alert.memberId) ? (
              <OctantButton
                aria-label={`Confirm ${props.memberName(alert)} from the alert`}
                disabled={props.busy}
                onClick={() => props.onConfirm?.(alert.memberId, alert.name)}
                size="sm"
                type="button"
                variant="default"
              >
                Confirm
              </OctantButton>
            ) : null}
            <OctantButton
              aria-label={`Dismiss the alert about ${props.memberName(alert)}`}
              disabled={props.busy}
              onClick={() => props.onDismiss(alert)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Dismiss
            </OctantButton>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Confirm new members, the members held for it, and the alerts newer rosters raised. */
export function NewMemberChecks(props: {
  readonly confirmNewMembers: boolean;
  /** The members this host holds under Confirm new members; Confirm shows for these and no others. */
  readonly awaiting: ReadonlyArray<HeldMemberRow>;
  readonly alerts: ReadonlyArray<NewMemberAlertRow>;
  readonly memberName: (member: Pick<NewMemberAlertRow, "memberId" | "name">) => string;
  readonly busy: boolean;
  readonly onSetConfirmNewMembers: (enabled: boolean) => void;
  readonly onConfirm: (memberId: string, name: string) => void;
  readonly onDismiss: (alert: NewMemberAlertRow) => void;
  readonly onRemove: (alert: NewMemberAlertRow) => void;
}) {
  const display = useSettingsDisplay();
  const awaitingIds = new Set(props.awaiting.map((member) => member.memberId));
  return (
    <div className="settings-panel__stack">
      <div className="setgroup">
        <SettingRow
          description="Lets a new member see only status until you confirm it."
          more="Off, a member the hub introduces here is a full member at once. You get an alert about every new member either way."
          label="Confirm new members"
          scope="host"
          settingId="hub-confirm-new-members"
        >
          <OctantSwitch
            checked={props.confirmNewMembers}
            disabled={props.busy}
            label="Confirm new members"
            onCheckedChange={props.onSetConfirmNewMembers}
          />
        </SettingRow>
      </div>
      {props.awaiting.length === 0 ? null : (
        <ul aria-label="Members waiting for confirmation" className="setgroup">
          {props.awaiting.map((member) => (
            <li className="setrow" key={member.memberId}>
              <span className="setrow-label">{props.memberName(member)}</span>
              <p className="setrow-hint">
                Waiting for confirmation · device key{" "}
                {fingerprint(display.text(member.identityKeyFingerprint, "secret"))}
              </p>
              <div className="setrow-control">
                <OctantButton
                  aria-label={`Confirm ${props.memberName(member)}`}
                  disabled={props.busy}
                  onClick={() => props.onConfirm(member.memberId, member.name)}
                  size="sm"
                  type="button"
                  variant="default"
                >
                  Confirm
                </OctantButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      <NewMemberAlertsList
        alerts={props.alerts}
        awaitingIds={awaitingIds}
        memberName={props.memberName}
        busy={props.busy}
        onConfirm={props.onConfirm}
        onDismiss={props.onDismiss}
        onRemove={props.onRemove}
        scope="spoke"
      />
    </div>
  );
}
