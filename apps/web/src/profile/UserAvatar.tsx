import type { UserProfile } from "@octant/contracts/user-profile";
import { avatarInitials } from "@octant/domain";
import { User } from "../ui/icons";
import "./profile.css";

export interface UserAvatarProps {
  readonly profile: UserProfile;
  /** Rendered square, in pixels. */
  readonly size?: number;
  /**
   * Name this avatar for assistive technology. Omit when the profile's name is
   * already shown next to it: repeating it would announce the person twice.
   */
  readonly label?: string;
}

/**
 * The glyph sits on the icon scale at a step the person glyph is drawn at: 24
 * in an avatar from 36px up (the 56px profile avatar), 16 below that. Half the
 * avatar drew a 28px glyph in the profile and a 10px one in the sidebar,
 * neither a size the family draws.
 */
function glyphSize(avatar: number): 16 | 24 {
  return avatar >= 36 ? 24 : 16;
}

/**
 * The profile a face is drawn from. Initials are the name, drawn, so while names
 * are hidden the face is the person glyph and no letter stands beside a masked
 * name. A picture the person imported stays: it is no email, username or
 * signed-in name.
 */
export function faceProfile(profile: UserProfile, namesHidden: boolean): UserProfile {
  if (!namesHidden) return profile;
  const { displayName: _hidden, ...rest } = profile;
  return rest;
}

/**
 * The person using this host, drawn.
 *
 * Three honest states, in order: the picture they imported, the initials of
 * the name they gave, and — when they gave neither — a neutral person glyph.
 * The glyph is deliberate. Inventing a letter from the OS account name would
 * show the user something they never told Octant.
 */
export function UserAvatar(props: UserAvatarProps) {
  const size = props.size ?? 40;
  const initials = avatarInitials(props.profile.displayName);
  const accessibility =
    props.label === undefined
      ? ({ "aria-hidden": true } as const)
      : ({ role: "img", "aria-label": props.label } as const);

  if (props.profile.avatar.kind === "image") {
    return (
      <img
        alt=""
        className="user-avatar user-avatar--image"
        height={size}
        src={props.profile.avatar.dataUrl}
        style={{ inlineSize: `${String(size)}px`, blockSize: `${String(size)}px` }}
        width={size}
        {...accessibility}
      />
    );
  }

  return (
    <span
      className="user-avatar"
      data-accent={props.profile.accent}
      style={{
        inlineSize: `${String(size)}px`,
        blockSize: `${String(size)}px`,
        // Initials scale with the mark but never below what a person can read:
        // the 20px sidebar avatar drew them at 8px.
        fontSize: `${String(Math.max(11, Math.round(size * 0.4)))}px`,
      }}
      {...accessibility}
    >
      {initials === "" ? <User size={glyphSize(size)} /> : initials}
    </span>
  );
}
