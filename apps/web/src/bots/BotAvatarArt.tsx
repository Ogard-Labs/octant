import type { BotAvatarId } from "@octant/contracts";
import type { ComponentProps } from "react";
import type { BotSparkle } from "../ui/icons";
import { avatarDrawings, largeAvatarDrawings } from "./botAvatarDrawings";

export type AvatarArtProps = ComponentProps<typeof BotSparkle> & {
  readonly avatar: BotAvatarId;
  readonly large?: boolean;
};

export function BotAvatarArt({
  avatar,
  large,
  size: _size,
  weight: _weight,
  ...props
}: AvatarArtProps) {
  const detail = large ? largeAvatarDrawings[avatar] : undefined;
  const edge = large ? 32 : 16;
  return (
    <svg
      aria-hidden={props["aria-label"] === undefined && props["aria-labelledby"] === undefined}
      {...props}
      data-bot-avatar={avatar}
      fill="currentColor"
      width={edge}
      height={edge}
      viewBox={detail ? "0 0 96 96" : "0 0 16 16"}
      focusable="false"
    >
      {detail ?? avatarDrawings[avatar]}
    </svg>
  );
}
