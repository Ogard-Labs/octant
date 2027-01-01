import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { BrowserProfileSummary } from "@octant/contracts/browser-profiles";
import type {
  BrowserSessionGrant,
  BrowserSessionGrantsCommand,
  BrowserSessionGrantsResult,
  BrowserSessionTarget,
} from "@octant/contracts/browser-session-grants";
import { browserProfileKey } from "@octant/domain";
import { useCallback, useEffect, useId, useState } from "react";
import { SettingRow, SettingsSection, SettingsState } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFormDialog } from "../ui/base/OctantFormDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantAlert } from "../ui/base/OctantAlert";
import type { AutomationPermissionsPart } from "./BrowserAutomationPermissionsSection";
import { absoluteTimeFormatter, exactTime } from "../lib/relativeTime";

export function BrowserSessionGrantsSection(props: {
  readonly client: Pick<BrowserAutomationClient, "manageSessionGrants">;
  readonly profiles: ReadonlyArray<BrowserProfileSummary>;
  readonly focusedSetting?: string | undefined;
  /** Set on the Browser page, where this list is part of Automation permissions. */
  readonly part?: AutomationPermissionsPart | undefined;
}) {
  const manage = props.client.manageSessionGrants;
  const [targets, setTargets] = useState<ReadonlyArray<BrowserSessionTarget>>([]);
  const [grants, setGrants] = useState<ReadonlyArray<BrowserSessionGrant>>([]);
  const [loaded, setLoaded] = useState(false);
  const [ownEditing, setOwnEditing] = useState(false);
  const editing = props.part?.editing ?? ownEditing;
  const setEditing = (next: boolean) => {
    if (props.part === undefined) setOwnEditing(next);
    else props.part.onEditingChange(next);
  };
  const [targetId, setTargetId] = useState("");
  const [profileId, setProfileId] = useState("");
  const [origins, setOrigins] = useState("");
  const [duration, setDuration] = useState(15);
  const [review, setReview] =
    useState<Extract<BrowserSessionGrantsResult, { readonly kind: "browser-session-review" }>>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const errorId = useId();
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      if (manage === undefined) return;
      try {
        const [targetResult, grantResult] = await Promise.all([
          manage({ kind: "targets" }, signal),
          manage({ kind: "list" }, signal),
        ]);
        if (signal?.aborted) return;
        if (
          targetResult.kind !== "browser-session-targets" ||
          grantResult.kind !== "browser-session-grants"
        ) {
          setError(
            targetResult.kind === "browser-session-refused"
              ? targetResult.message
              : grantResult.kind === "browser-session-refused"
                ? grantResult.message
                : "Session permissions are unavailable.",
          );
          return;
        }
        setTargets(targetResult.targets);
        setGrants(grantResult.grants);
        setLoaded(true);
      } catch {
        if (!signal?.aborted)
          setError("Session permissions could not be loaded. Refresh to try again.");
      }
    },
    [manage],
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoaded(false);
    setError(undefined);
    setGrants([]);
    setTargets([]);
    setEditing(false);
    setReview(undefined);
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  // Why New … stays off, said in the row's own sentence beside it: a
  // disabled button with its reason only in the empty line under the group
  // read as dead (review, 2026-12-18).
  const purpose =
    "Lets an automation or an agent act as you on the sites you list, in a profile you choose.";
  const blockedReason = !loaded
    ? undefined
    : props.profiles.length === 0
      ? "This computer has no Browser profile to grant one in."
      : targets.length === 0
        ? "No automation or agent in this Project can take one yet."
        : undefined;
  // Opened from the section's menu, a review starts as the row's button started it.
  const partEditing = props.part?.editing === true;
  useEffect(() => {
    if (!partEditing) return;
    setReview(undefined);
    setError(undefined);
  }, [partEditing]);
  const refreshKey = props.part?.refreshKey ?? 0;
  useEffect(() => {
    if (refreshKey === 0) return;
    setError(undefined);
    void refresh();
  }, [refresh, refreshKey]);
  const count = grants.length;
  const failed = !loaded && error !== undefined;
  useEffect(() => {
    props.part?.onStatus({ loaded, count, blockedReason, failed, pending });
  }, [loaded, count, blockedReason, failed, pending]);
  if (manage === undefined) return null;
  const chosenTarget = targets.find((target) => JSON.stringify(target.grantee) === targetId);
  const recurring = chosenTarget?.grantee.kind === "routine";
  const durationChoices = recurring
    ? [
        { id: "10080", label: "7 days" },
        { id: "43200", label: "30 days" },
      ]
    : [
        { id: "15", label: "15 minutes" },
        { id: "60", label: "1 hour" },
        { id: "480", label: "8 hours" },
      ];
  const selectedDuration = durationChoices.some((choice) => choice.id === String(duration))
    ? duration
    : recurring
      ? 10080
      : 15;
  const chosenProfile = props.profiles.find(
    (profile) => browserProfileKey(profile.profile) === profileId,
  );
  const act = async (command: BrowserSessionGrantsCommand) => {
    if (pending) return;
    setPending(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await manage(command);
      if (result.kind === "browser-session-refused") {
        setError(result.message);
        if (command.kind === "grant") setReview(undefined);
        if (command.kind === "revoke") await refresh();
        return;
      }
      if (result.kind === "browser-session-review") {
        setReview(result);
        return;
      }
      if (result.kind === "browser-session-granted") {
        setEditing(false);
        setReview(undefined);
        setNotice("Session permission granted. It ends at the displayed expiry or when revoked.");
      }
      if (result.kind === "browser-session-revoked")
        setNotice("Session permission revoked. Its Browser context closes.");
      await refresh();
    } catch {
      setError(
        "The result could not be confirmed. Refresh the permission list before trying again.",
      );
      if (command.kind === "grant") {
        setReview(undefined);
        await refresh();
      }
    } finally {
      setPending(false);
    }
  };

  const rows = grants.map((grant) => (
    <SettingRow
      settingId="browser-session-permissions"
      key={grant.grantId}
      label={`${grant.target.label} · ${grant.profileLabel}`}
      description={`${grant.origins.join(", ")} · Expires ${absoluteTimeFormatter.format(grant.expiresAt)} · ${grant.target.modelId}${grant.continuesWithoutWindow === true ? " · Continues when windows close" : grant.target.grantee.kind === "terminal" ? " · Ends when the terminal closes, or the window where you let it use the Browser" : " · Needs a window on this computer with this Project open"}${grant.survivesRestart === true ? " · Kept across restarts" : " · Ends when Octant restarts"}`}
      scope="host"
    >
      <OctantButton
        aria-label={`Revoke permission for ${grant.target.label}`}
        size="sm"
        variant="secondary"
        disabled={pending}
        onClick={() => void act({ kind: "revoke", grantId: grant.grantId })}
      >
        Revoke
      </OctantButton>
    </SettingRow>
  ));
  const dialog = (
    <OctantDialogPresence>
      {!editing ? null : (
        <OctantFormDialog
          title={
            review === undefined
              ? "Review Browser session permission"
              : "Grant Browser session permission?"
          }
          confirmLabel={review === undefined ? "Review permission" : "Grant session permission"}
          pending={pending}
          confirmDisabled={
            review === undefined &&
            (chosenTarget === undefined || chosenProfile === undefined || origins.trim() === "")
          }
          onCancel={() => {
            if (!pending) {
              setEditing(false);
              setReview(undefined);
            }
          }}
          onConfirm={() => {
            if (review !== undefined) {
              void act({ kind: "grant", reviewId: review.reviewId });
              return;
            }
            if (chosenTarget !== undefined && chosenProfile !== undefined)
              void act({
                kind: "review",
                grantee: chosenTarget.grantee,
                profile: chosenProfile.profile,
                origins: origins.split(/[\s,]+/).filter(Boolean),
                durationMinutes: selectedDuration,
              });
          }}
          details={
            <>
              <p>
                Permissions end at the displayed expiry or on revocation. Granting starts no thread
                or automation.
              </p>
              {review === undefined ? null : (
                <p>
                  {review.grant.survivesRestart === true
                    ? "This permission survives an Octant restart and an app update. A changed definition, model, authority or Project binding ends it, and so does an Octant session that did not close normally."
                    : "This permission ends when Octant restarts."}
                </p>
              )}
              {review === undefined ? null : (
                <p>
                  {review.grant.continuesWithoutWindow === true
                    ? "This permission keeps working after the last window closes. Turning off Keep Browser available without windows ends it."
                    : review.grant.target.grantee.kind === "terminal"
                      ? "This permission ends when the terminal closes, or the window where you let it use the Browser."
                      : "This permission needs a window on this computer with this Project open. Turning on Keep Browser available without windows later does not change that."}
                </p>
              )}
              {review === undefined ? (
                <div className="flex flex-col gap-2">
                  <label className="field">
                    <span className="field__label">Caller</span>
                    <OctantSelectField
                      aria-label="Caller"
                      value={targetId}
                      placeholder="Choose a caller"
                      onValueChange={setTargetId}
                      options={targets.map((target) => ({
                        id: JSON.stringify(target.grantee),
                        label: `${target.grantee.kind === "child" ? "Agent" : target.grantee.kind === "routine" ? "Automation" : "Terminal"} · ${target.label}`,
                      }))}
                    />
                  </label>
                  <label className="field">
                    <span className="field__label">Profile</span>
                    <OctantSelectField
                      aria-label="Profile"
                      value={profileId}
                      placeholder="Choose a profile"
                      onValueChange={setProfileId}
                      options={props.profiles.map((profile) => ({
                        id: browserProfileKey(profile.profile),
                        label: profile.label,
                      }))}
                    />
                  </label>
                  <label className="field">
                    <span className="field__label">HTTPS origins</span>
                    <OctantInput
                      aria-label="HTTPS origins"
                      aria-describedby={error === undefined ? undefined : errorId}
                      value={origins}
                      maxLength={32_768}
                      placeholder="https://example.com"
                      onChange={(event) => setOrigins(event.target.value)}
                    />
                  </label>
                  <p>
                    Exact HTTPS origins, separated by spaces or commas. Include a port when needed;
                    omit paths and query values.
                  </p>
                  <label className="field">
                    <span className="field__label">Expires after</span>
                    <OctantSelectField
                      aria-label="Permission duration"
                      value={String(selectedDuration)}
                      onValueChange={(value) => setDuration(Number(value))}
                      options={durationChoices}
                    />
                  </label>
                </div>
              ) : (
                <dl className="grid gap-2">
                  <dt>Caller</dt>
                  <dd>{review.grant.target.label}</dd>
                  <dt>Profile</dt>
                  <dd>{review.grant.profileLabel}</dd>
                  <dt>Sites</dt>
                  <dd className="break-all">{review.grant.origins.join(", ")}</dd>
                  <dt>Model</dt>
                  <dd>{review.grant.target.modelId}</dd>
                  <dt>Computer</dt>
                  <dd>This computer</dd>
                  <dt>Expires</dt>
                  <dd>{exactTime(review.grant.expiresAt)}</dd>
                </dl>
              )}
              {error === undefined ? null : (
                <div id={errorId}>
                  <OctantAlert tone="danger">{error}</OctantAlert>
                </div>
              )}
            </>
          }
        >
          This caller can act as the account already signed in to this profile on the listed sites.
          Grant only the intended thread. Other sites, callers, login actions and file transfers are
          not authorized.
        </OctantFormDialog>
      )}
    </OctantDialogPresence>
  );
  // On the Browser page the list's rows, answers and review belong to the
  // one Automation permissions section, which draws the row that starts one.
  if (props.part !== undefined) {
    return (
      <>
        {rows}
        {notice === undefined ? null : <OctantAlert layout="row">{notice}</OctantAlert>}
        {!editing && error !== undefined ? (
          <OctantAlert layout="row" tone="danger">
            {error}
          </OctantAlert>
        ) : null}
        {dialog}
      </>
    );
  }
  return (
    <SettingsSection title="Session permissions">
      <div className="setgroup">
        <SettingRow
          label="Use a sign-in for exact sites"
          scope="host"
          settingId="browser-session-permissions"
          focused={props.focusedSetting === "browser-session-permissions"}
          description={blockedReason === undefined ? purpose : `${purpose} ${blockedReason}`}
          more="An automation's or agent's permission is kept across a restart until it expires, is revoked or its caller changes; a terminal's ends when Octant stops. File transfers and login or script permissions stay separate. Reviewing a permission starts nothing."
        >
          <div className="host-settings__controls">
            <OctantButton
              size="sm"
              variant="secondary"
              disabled={!loaded || blockedReason !== undefined || pending}
              onClick={() => {
                setEditing(true);
                setReview(undefined);
                setError(undefined);
              }}
            >
              New session permission…
            </OctantButton>
            <OctantButton
              aria-label="Refresh session permissions"
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                setError(undefined);
                void refresh();
              }}
            >
              Refresh
            </OctantButton>
          </div>
        </SettingRow>
        {!loaded && error === undefined ? (
          <SettingsState kind="loading">Loading session permissions…</SettingsState>
        ) : null}
        {loaded && grants.length === 0 ? (
          <SettingsState kind="empty">No session permissions.</SettingsState>
        ) : null}
        {rows}
      </div>
      {notice === undefined ? null : <p role="status">{notice}</p>}
      {!editing && error !== undefined ? <OctantAlert tone="danger">{error}</OctantAlert> : null}
      {dialog}
    </SettingsSection>
  );
}
