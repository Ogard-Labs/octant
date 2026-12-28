import type { ComponentProps } from "react";
import { t } from "../language/translate";
import { EmptyPlace } from "../ui/EmptyPlace";
import type { LibraryVideo as NativeVideo } from "./LibraryVideo.native";

export function LibraryVideo(_props: ComponentProps<typeof NativeVideo>) {
  return (
    <EmptyPlace
      icon="videocam-outline"
      text={t("Open this video in the mobile app or on your computer.")}
    />
  );
}
