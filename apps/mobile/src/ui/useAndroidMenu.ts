import { useEffect, useState } from "react";
import type { ImageSourcePropType } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { androidMenuActions, type AndroidMenuItem } from "./androidMenu";
import type { MobileIconName } from "./symbols";

// Compose tints the alpha mask in the current scheme. Share one render across
// every thread row and message, including rows mounted while it is pending.
const sources = new Map<MobileIconName, Promise<ImageSourcePropType | null>>();

function source(name: MobileIconName): Promise<ImageSourcePropType | null> {
  const cached = sources.get(name);
  if (cached !== undefined) return cached;
  const image = Ionicons.getImageSource(name, 20, "black").catch(() => null);
  sources.set(name, image);
  return image;
}

function icons(entries: ReadonlyArray<AndroidMenuItem>): MobileIconName[] {
  return entries.flatMap((entry) => [
    ...(entry.icon === undefined ? [] : [entry.icon]),
    ...(entry.items === undefined ? [] : icons(entry.items)),
  ]);
}

export function useAndroidMenu(entries: ReadonlyArray<AndroidMenuItem>) {
  const [images, setImages] = useState<ReadonlyMap<MobileIconName, ImageSourcePropType | null>>(
    () => new Map(),
  );
  useEffect(() => {
    const missing = [...new Set(icons(entries))].filter((name) => !images.has(name));
    if (missing.length === 0) return;
    let active = true;
    void Promise.all(missing.map(async (name) => [name, await source(name)] as const)).then(
      (loaded) => {
        if (active) setImages(new Map([...images, ...loaded]));
      },
    );
    return () => {
      active = false;
    };
  }, [entries, images]);
  return androidMenuActions(entries, images);
}
