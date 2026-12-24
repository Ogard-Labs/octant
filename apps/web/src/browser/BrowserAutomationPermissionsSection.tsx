import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { BrowserProfileSummary } from "@octant/contracts/browser-profiles";
import { useCallback, useState } from "react";
import {
  SettingAnchor,
  SettingsAddRow,
  SettingsEmptyRow,
  SettingsSection,
  SettingsState,
} from "../settings/primitives";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { BrowserDownloadPermissionsSection } from "./BrowserDownloadPermissionsSection";
import { BrowserSessionGrantsSection } from "./BrowserSessionGrantsSection";
import { BrowserUploadPermissionsSection } from "./BrowserUploadPermissionsSection";

/** What a list of one kind tells the section it belongs to. */
export interface AutomationPermissionsStatus {
  readonly loaded: boolean;
  readonly count: number;
  /** Why no new permission of this kind can be made yet; absent when one can. */
  readonly blockedReason: string | undefined;
  /** The list could not be read; it says why in its own notice. */
  readonly failed: boolean;
  /** A grant or a revoke of this kind is under way. */
  readonly pending: boolean;
}

/**
 * The part a list of one kind plays inside Automation permissions: its review
 * opens from the section's menu, its list reloads with the section's Refresh,
 * and it reports what the section's menu and empty line need.
 */
export interface AutomationPermissionsPart {
  readonly editing: boolean;
  readonly onEditingChange: (editing: boolean) => void;
  /** Bumped by the section's Refresh; 0 until the first press. */
  readonly refreshKey: number;
  readonly onStatus: (status: AutomationPermissionsStatus) => void;
}

type AutomationPermissionKind = "session" | "download" | "upload";

const KINDS: ReadonlyArray<{
  readonly kind: AutomationPermissionKind;
  readonly label: string;
  readonly description: string;
}> = [
  { kind: "session", label: "Session permission…", description: "Use a sign-in on exact sites" },
  {
    kind: "download",
    label: "Download permission…",
    description: "Save files from a site into a folder",
  },
  {
    kind: "upload",
    label: "Upload permission…",
    description: "Send files from a folder to a site",
  },
];

/** Search and deep links name the three lists; each lands on the section's one row. */
const SETTING_IDS: ReadonlyArray<string> = [
  "browser-session-permissions",
  "browser-download-permissions",
  "browser-upload-permissions",
];

/**
 * Settings › Browser › Automation permissions: what an automation or managed
 * child may do in the Browser as you, in one section. Session permissions,
 * recurring downloads and recurring uploads were three sections of the same
 * shape (a sentence, a held button, Refresh, an empty line) and read as one
 * list split in three; they are one list of every kind, with Refresh at its
 * head and one New permission… menu in the empty line or the last row.
 */
export function BrowserAutomationPermissionsSection(props: {
  readonly client: Pick<
    BrowserAutomationClient,
    "manageSessionGrants" | "manageDownloadPermissions" | "manageUploadPermissions"
  >;
  readonly profiles: ReadonlyArray<BrowserProfileSummary>;
  readonly focusedSetting?: string | undefined;
}) {
  const [editing, setEditing] = useState<AutomationPermissionKind>();
  const [refreshKey, setRefreshKey] = useState(0);
  const [statuses, setStatuses] = useState<
    Readonly<Partial<Record<AutomationPermissionKind, AutomationPermissionsStatus>>>
  >({});
  const report = useCallback(
    (kind: AutomationPermissionKind) => (status: AutomationPermissionsStatus) =>
      setStatuses((current) => {
        const previous = current[kind];
        return previous !== undefined &&
          previous.loaded === status.loaded &&
          previous.count === status.count &&
          previous.blockedReason === status.blockedReason &&
          previous.failed === status.failed &&
          previous.pending === status.pending
          ? current
          : { ...current, [kind]: status };
      }),
    [],
  );
  const offered = KINDS.filter(({ kind }) =>
    kind === "session"
      ? props.client.manageSessionGrants !== undefined
      : kind === "download"
        ? props.client.manageDownloadPermissions !== undefined
        : props.client.manageUploadPermissions !== undefined,
  );
  if (offered.length === 0) return null;
  const known = offered.map(({ kind }) => statuses[kind]);
  const loading = known.some(
    (status) => status === undefined || (!status.loaded && !status.failed),
  );
  const loaded = known.every((status) => status?.loaded === true);
  const count = known.reduce((sum, status) => sum + (status?.count ?? 0), 0);
  const blocked = (kind: AutomationPermissionKind) => {
    const status = statuses[kind];
    return status?.loaded !== true || status.blockedReason !== undefined;
  };
  const noneOffered = loaded && offered.every(({ kind }) => blocked(kind));
  // One list that cannot be read holds back its own kind, not the other two.
  const anyOpen = offered.some(({ kind }) => !blocked(kind));
  const busy = known.some((status) => status?.pending === true);
  const heldBecause = (kind: AutomationPermissionKind) => {
    const status = statuses[kind];
    if (status?.failed === true) return "Could not be read. Refresh to try again.";
    if (status?.loaded !== true) return "Reading…";
    return props.profiles.length === 0
      ? "No Browser profile on this computer yet"
      : "Nothing here can take one yet";
  };
  // Why New permission… stays off, said in the empty row beside it.
  const blockedReason = !noneOffered
    ? undefined
    : props.profiles.length === 0
      ? "This computer has no Browser profile to grant one in."
      : "Nothing in this Project can take one yet.";
  const part = (kind: AutomationPermissionKind): AutomationPermissionsPart => ({
    editing: editing === kind,
    onEditingChange: (next) =>
      setEditing((current) => (next ? kind : current === kind ? undefined : current)),
    refreshKey,
    onStatus: report(kind),
  });
  const add = (
    <OctantMenu
      items={offered.map(({ kind, label, description }) => ({
        value: kind,
        label,
        description: blocked(kind) ? heldBecause(kind) : description,
        disabled: blocked(kind),
      }))}
      onValueChange={(value) => {
        const chosen = offered.find(({ kind }) => kind === value);
        if (chosen !== undefined) setEditing(chosen.kind);
      }}
      selectionMode="action"
      trigger="New permission…"
      triggerClassName={octantButtonClassName({ variant: "secondary" })}
      triggerDisabled={!anyOpen || busy}
      triggerLabel="New permission…"
      value=""
    />
  );
  const empty = loaded && count === 0;
  return (
    <SettingsSection
      actions={
        <OctantButton
          aria-label="Refresh automation permissions"
          disabled={busy}
          onClick={() => setRefreshKey((key) => key + 1)}
          size="sm"
          type="button"
          variant="ghost"
        >
          Refresh
        </OctantButton>
      }
      description="Lets an automation use your sign-ins, or move files, on sites you approve. Each permission expires, and grants nothing but what it names."
      title="Automation permissions"
    >
      <SettingAnchor
        className="setgroup"
        focused={props.focusedSetting !== undefined && SETTING_IDS.includes(props.focusedSetting)}
        settingId="browser-session-permissions"
      >
        {loading ? (
          <SettingsState kind="loading">Loading automation permissions…</SettingsState>
        ) : empty ? (
          <SettingsEmptyRow action={add}>
            {blockedReason === undefined ? "None given." : `None given. ${blockedReason}`}
          </SettingsEmptyRow>
        ) : null}
        {props.client.manageSessionGrants === undefined ? null : (
          <BrowserSessionGrantsSection
            client={props.client}
            part={part("session")}
            profiles={props.profiles}
          />
        )}
        {props.client.manageDownloadPermissions === undefined ? null : (
          <BrowserDownloadPermissionsSection
            client={props.client}
            part={part("download")}
            profiles={props.profiles}
          />
        )}
        {props.client.manageUploadPermissions === undefined ? null : (
          <BrowserUploadPermissionsSection
            client={props.client}
            part={part("upload")}
            profiles={props.profiles}
          />
        )}
        {loading || empty ? null : <SettingsAddRow>{add}</SettingsAddRow>}
      </SettingAnchor>
    </SettingsSection>
  );
}
