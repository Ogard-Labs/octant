import type { NavigatorAssistantSettings } from "@octant/contracts";
import { createContext, useContext, type ComponentProps } from "react";
import { lazyOr } from "../lib/lazyOr";
import { BotSparkle, type IconComponent } from "../ui/icons";
import type { AvatarArtProps } from "./BotAvatarArt";

type AvatarChoice = Pick<NavigatorAssistantSettings, "avatar" | "avatarColor">;

export const NavigatorAvatarContext = createContext<AvatarChoice | undefined>(undefined);

// The default Robot needs no artwork download. Settings loads the whole
// collection together so the picker can show every face immediately.
const LazyAvatarArt = lazyOr<AvatarArtProps>(
  async () => (await import("./BotAvatarArt")).BotAvatarArt,
  ({ avatar: _avatar, large: _large, ...props }) => <BotSparkle {...props} />,
);

export const NavigatorAvatar: IconComponent = (props) => {
  const { avatar, avatarColor } = useContext(NavigatorAvatarContext) ?? {};
  return <BotAvatar {...props} avatar={avatar} avatarColor={avatarColor} />;
};

type BotAvatarProps = ComponentProps<typeof BotSparkle> &
  AvatarChoice & {
    readonly large?: boolean;
    readonly artwork?: typeof LazyAvatarArt;
  };

export function BotAvatar({
  avatar,
  avatarColor,
  large,
  artwork: Artwork = LazyAvatarArt,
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
  if (avatar != null) return <Artwork {...faceProps} avatar={avatar} large={large === true} />;
  if (!large) return <BotSparkle {...faceProps} />;
  return (
    <svg
      aria-hidden="true"
      {...faceProps}
      width={32}
      height={32}
      viewBox="0 0 16 16"
      focusable="false"
    >
      <BotSparkle />
    </svg>
  );
}
