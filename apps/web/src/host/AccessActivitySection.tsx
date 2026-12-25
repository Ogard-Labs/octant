import {
  createAccessActivityClient,
  type AccessActivityPort,
} from "@octant/client-runtime/access-activity-client";
import { useMemo } from "react";
import { SettingAnchor, SettingsSection } from "../settings/primitives";
import { AccessActivityList } from "./AccessActivityList";
import { ChangeNotices, type ChangeNoticeLocalActions } from "./ChangeNotices";

/** Settings' access activity and change notices, refreshed when the change feed moves. */
export interface AccessActivitySettings {
  readonly port: AccessActivityPort;
  readonly activityRevision: number;
  readonly noticesRevision: number;
  /** A desktop window's own controls for a notice's key Undo and revoke. */
  readonly localActions?: ChangeNoticeLocalActions;
}

/**
 * The access activity list and change notices, on their own so a window
 * without the desktop bridge — a local browser Review opens — shows them too.
 * Without a bridge secret the notice's key Undo and revoke stay refused, which
 * the buttons say.
 */
export function AccessActivitySection({
  accessActivity,
}: {
  readonly accessActivity: AccessActivitySettings | undefined;
}) {
  const accessActivityPort = accessActivity?.port;
  const accessActivityClient = useMemo(
    () =>
      accessActivityPort === undefined ? undefined : createAccessActivityClient(accessActivityPort),
    [accessActivityPort],
  );
  if (accessActivityClient === undefined || accessActivity === undefined) return null;
  return (
    <SettingsSection
      description="Devices added, removed or given another level, newest first, and who did it. Changes a paired device or an agent made to a thread's level or a provider key are listed above it, with Undo."
      title="Access activity"
    >
      <SettingAnchor landsOn="section" settingId="access-activity">
        <ChangeNotices
          changeRevision={accessActivity.noticesRevision}
          client={accessActivityClient}
          {...(accessActivity.localActions === undefined
            ? {}
            : { localActions: accessActivity.localActions })}
        />
        <AccessActivityList
          changeRevision={accessActivity.activityRevision}
          client={accessActivityClient}
        />
      </SettingAnchor>
    </SettingsSection>
  );
}
