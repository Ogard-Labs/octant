import { BOT_AVATAR_IDS, type NavigatorAssistantSettings } from "@octant/contracts";
import { createContext, useContext, type ComponentProps } from "react";
import { BotSparkle, type IconComponent } from "../ui/icons";

export const BOT_AVATARS = BOT_AVATAR_IDS.map((id) => ({
  id,
  name: id.charAt(0).toUpperCase() + id.slice(1),
}));

type AvatarChoice = Pick<NavigatorAssistantSettings, "avatar" | "avatarColor">;

export const NavigatorAvatarContext = createContext<AvatarChoice | undefined>(undefined);

/** Menus, the conversation and the rail all follow the same host setting. */
export const NavigatorAvatar: IconComponent = (props) => {
  const { avatar, avatarColor } = useContext(NavigatorAvatarContext) ?? {};
  return <BotAvatar {...props} avatar={avatar} avatarColor={avatarColor} />;
};

type BotAvatarProps = ComponentProps<typeof BotSparkle> &
  AvatarChoice & {
    /** The picker shows the full artwork. Controls use the drawing fitted to 16px. */
    readonly large?: boolean;
  };

export function BotAvatar({
  avatar,
  avatarColor,
  large,
  size: _size,
  weight: _weight,
  ...props
}: BotAvatarProps) {
  // A chosen hue belongs to the face alone, even in Mono. Automatic follows
  // the surrounding control's ink as it changes on hover and selection.
  const faceProps =
    avatarColor == null
      ? props
      : {
          ...props,
          "data-avatar-color": avatarColor,
          style: { ...props.style, color: `var(--octant-palette-${avatarColor}, currentColor)` },
        };
  if (avatar == null && !large) return <BotSparkle {...faceProps} />;
  const edge = large ? 32 : 16;
  return (
    <svg
      aria-hidden={props["aria-label"] === undefined && props["aria-labelledby"] === undefined}
      {...faceProps}
      width={edge}
      height={edge}
      viewBox="0 0 16 16"
      focusable="false"
    >
      {avatar == null ? (
        <BotSparkle />
      ) : (
        <use href={`./bot-avatars.svg#${avatar}${large ? "" : "-16"}`} />
      )}
    </svg>
  );
}
