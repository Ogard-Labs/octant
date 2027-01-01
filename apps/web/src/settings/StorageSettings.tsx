import type { StorageProfile } from "@octant/contracts/storage";
import { useEffect, useState } from "react";
import { ArtifactRoutingSettings } from "../artifacts/ArtifactRoutingSettings";
import { StorageSetup } from "../storage/StorageSetup";
import { StorageLocation } from "../storage/StorageDialog";
import { StoragePicker } from "../storage/StoragePicker";
import { storageMessage, useStorageRequest } from "../storage/storageHost";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { SettingRow, SettingsSection, SettingsState } from "./primitives";

export function StorageSettings() {
  const { host, run, busy, message, setMessage } = useStorageRequest();
  const [profiles, setProfiles] = useState<ReadonlyArray<StorageProfile>>([]);
  const [revision, setRevision] = useState(0);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<StorageProfile>();
  const [disconnect, setDisconnect] = useState<{
    readonly profile: StorageProfile;
    readonly reconnect: boolean;
  }>();
  useEffect(() => {
    void run({ kind: "profiles" }).then((result) => {
      if (result?.outcome === "profiles") setProfiles(result.profiles);
      else if (result) setMessage(storageMessage(result));
    });
  }, [revision, run, setMessage]);
  async function remove() {
    if (!disconnect || busy) return;
    const profileId = disconnect.profile.id;
    const result = await run({ kind: "disconnect", profileId });
    if (!result) return;
    setDisconnect(undefined);
    if (result.outcome !== "ok") {
      setMessage(storageMessage(result));
      return;
    }
    host.recents.delete(profileId);
    host.pins.delete(profileId);
    host.changes.dispatchEvent(new Event("profiles"));
    setAdding(disconnect.reconnect);
    setRevision((n) => n + 1);
  }
  return (
    <div className="settings-section-stack" id="settings-storage">
      <SettingsSection
        title="Storage locations"
        description="Choose a folder or account to browse on this computer. Sharing with a model needs separate permission."
      >
        <div className="setgroup">
          {profiles.map((p, index) => (
            <SettingRow
              key={p.id}
              settingId={`storage-location-${index}`}
              label={<StorageLocation provider={p.provider} name={p.name} />}
              accessibleLabel={`Storage location ${index + 1}`}
              scope="host"
              description={
                p.provider === "s3"
                  ? "Versioned artifact copies only"
                  : p.writable
                    ? "Read and save where supported"
                    : "Read only"
              }
            >
              <div className="storage-actions">
                {p.provider === "s3" ? null : (
                  <OctantButton variant="secondary" disabled={busy} onClick={() => setSelected(p)}>
                    Browse
                  </OctantButton>
                )}
                {p.online ? (
                  <OctantButton
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setDisconnect({ profile: p, reconnect: true })}
                  >
                    Reconnect
                  </OctantButton>
                ) : null}
                <OctantButton
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setDisconnect({ profile: p, reconnect: false })}
                >
                  Disconnect
                </OctantButton>
              </div>
            </SettingRow>
          ))}
          <SettingRow
            settingId="storage-add"
            scope="host"
            label="Add storage"
            description="A synced folder works without a new sign-in."
          >
            <OctantButton variant="secondary" onClick={() => setAdding(true)} disabled={busy}>
              Add storage
            </OctantButton>
          </SettingRow>
          {message ? (
            <SettingsState kind="error">
              {message}{" "}
              <OctantButton variant="ghost" onClick={() => setRevision((n) => n + 1)}>
                Refresh
              </OctantButton>
            </SettingsState>
          ) : null}
        </div>
      </SettingsSection>
      <ArtifactRoutingSettings
        key={revision}
        serverUrl={host.serverUrl}
        windowCapability={host.windowCapability}
      />
      <OctantDialogPresence>
        {selected ? (
          <StoragePicker
            initial={selected}
            onClose={() => {
              setSelected(undefined);
              setRevision((n) => n + 1);
            }}
          />
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {adding ? (
          <StorageSetup
            onClose={() => setAdding(false)}
            onConnected={() => {
              setAdding(false);
              setRevision((n) => n + 1);
            }}
          />
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {disconnect ? (
          <OctantConfirmDialog
            title={disconnect.reconnect ? "Disconnect and set up again?" : "Disconnect storage?"}
            confirmLabel={disconnect.reconnect ? "Disconnect and reconnect" : "Disconnect"}
            pending={busy}
            onCancel={() => setDisconnect(undefined)}
            onConfirm={() => void remove()}
          >
            Access to{" "}
            <StorageLocation
              provider={disconnect.profile.provider}
              name={disconnect.profile.name}
            />{" "}
            will end, including linked files and automatic saves. Your files stay in place.{" "}
            {disconnect.reconnect ? "You’ll need to grant access again." : ""}
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </div>
  );
}
