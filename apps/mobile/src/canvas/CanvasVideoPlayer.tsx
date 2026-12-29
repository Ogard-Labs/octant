import type { ComponentProps } from "react";
import { t } from "../language/translate";
import { EmptyPlace } from "../ui/EmptyPlace";
import type { CanvasVideoPlayer as NativePlayer } from "./CanvasVideoPlayer.native";

export const canPlayCanvasVideo = false;
export function CanvasVideoPlayer(_props: ComponentProps<typeof NativePlayer>) {
  return (
    <EmptyPlace
      icon="videocam-outline"
      text={t("Open this video in the mobile app or on your computer.")}
    />
  );
}
