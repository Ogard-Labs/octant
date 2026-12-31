import type { ShellSettings } from "@octant/contracts/shell";
import type { UserProfile } from "@octant/contracts/user-profile";
import { useId, useState } from "react";
import { thisComputerName, useHostPlatform } from "../platform";
import { useSettingsDisplay } from "../privacy/displayMask";
import { useHideAccountIdentities } from "../privacy/hideAccountIdentities";
import { MaskedIdentity } from "../privacy/MaskedIdentity";
import { SettingRow } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { ProfileEditor } from "./ProfileEditor";
import { faceProfile, UserAvatar } from "./UserAvatar";

export interface UserProfileSettingsViewProps {
  readonly profile: UserProfile;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
  /** A link or a search result named the profile, so its fields open. */
  readonly focused?: boolean;
}

/**
 * Who you are, as one row: the face, the name and what they are for. Edit
 * unfolds the fields under it, as rows of the same list.
 *
 * The draft is local and only written when an edit settles, because the shell
 * settings write is a journaled replacement: committing per keystroke would
 * record one settings event per character typed into the name field.
 */
export function UserProfileSettingsView(props: UserProfileSettingsViewProps) {
  // The profile is saved on the host, so the host names its computer.
  const computer = thisComputerName(useHostPlatform());
  const display = useSettingsDisplay();
  const namesHidden = useHideAccountIdentities();
  const fieldsId = useId();
  const linked = props.focused === true;
  const [open, setOpen] = useState(linked);
  const [seenLink, setSeenLink] = useState(linked);
  const [draft, setDraft] = useState<UserProfile>(props.profile);
  const [synced, setSynced] = useState<UserProfile>(props.profile);
  const [editing, setEditing] = useState(false);

  if (seenLink !== linked) {
    setSeenLink(linked);
    if (linked) setOpen(true);
  }

  // Settings can stay mounted while the host's own profile changes underneath
  // it — another window wrote one, or a conflict forced a reload. Holding the
  // draft from before would let the next settled edit put the old values back.
  if (synced !== props.profile) {
    setSynced(props.profile);
    if (!editing) setDraft(props.profile);
  }

  return (
    <>
      <SettingRow
        accessibleLabel="Your profile"
        description={`Kept on ${computer}, and used as the author of commits when Git has none.`}
        focused={linked}
        label={
          draft.displayName === undefined ? (
            "Your profile"
          ) : (
            <MaskedIdentity kind="name" value={display.text(draft.displayName, "account")} />
          )
        }
        lead={<UserAvatar profile={faceProfile(draft, namesHidden || display.enabled)} size={38} />}
        scope="app"
        settingId="user-profile"
      >
        <OctantButton
          aria-controls={open ? fieldsId : undefined}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          type="button"
          variant="secondary"
        >
          {open ? "Done" : "Edit"}
        </OctantButton>
      </SettingRow>
      {open ? (
        <ProfileEditor
          id={fieldsId}
          onChange={(next) => {
            setEditing(true);
            setDraft(next);
          }}
          onCommit={(profile) => {
            setEditing(false);
            props.onSettingsChange({ userProfile: profile });
          }}
          profile={draft}
        />
      ) : null}
    </>
  );
}
