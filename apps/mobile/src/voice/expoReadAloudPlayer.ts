import { useMemo } from "react";
import { Platform } from "react-native";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { File, Paths } from "expo-file-system";
import {
  createUnavailableReadAloudPlayerPort,
  type ReadAloudPlayback,
  type ReadAloudPlayerPort,
} from "./readAloudPlayerPort";

const READ_ALOUD_FILE_PREFIX = "octant-read-aloud-";

/**
 * Deletes read-aloud audio left in the cache if the system closed the app
 * while a reply was playing.
 */
export function reclaimReadAloudCache(): void {
  try {
    for (const entry of Paths.cache.list()) {
      if (!(entry instanceof File) || !entry.name.startsWith(READ_ALOUD_FILE_PREFIX)) continue;
      try {
        entry.delete();
      } catch {
        // Left for the next launch; the rest are still reclaimed.
      }
    }
  } catch {
    // Web or an unreadable cache directory must not stop app launch.
  }
}

/**
 * The speaker through expo-audio. The audio exists on the phone only as a cache
 * file while it plays: the file is written just before and deleted whether the
 * piece ends, is stopped or fails. Unavailable outside iOS and Android.
 */
export function useExpoReadAloudPlayer(): ReadAloudPlayerPort {
  return useMemo<ReadAloudPlayerPort>(() => {
    if (Platform.OS !== "ios" && Platform.OS !== "android") {
      return createUnavailableReadAloudPlayerPort();
    }
    let current: { readonly player: AudioPlayer; readonly settle: () => void } | undefined;
    // Bumped by every stop. A play that was still preparing its player (the
    // audio mode is awaited first) sees the change and never starts, since
    // `current` is not yet there for stop to reach.
    let stops = 0;
    return {
      available: true,
      async play(audio, _mediaType, onStarted, speed) {
        const file = new File(
          Paths.cache,
          `${READ_ALOUD_FILE_PREFIX}${globalThis.crypto.randomUUID()}.mp3`,
        );
        const stopsAtStart = stops;
        let player: AudioPlayer | undefined;
        try {
          file.create();
          const handle = file.open();
          try {
            handle.writeBytesSync(audio);
          } finally {
            handle.close();
          }
          await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
          if (stops !== stopsAtStart) return "stopped";
          const created = createAudioPlayer({ uri: file.uri });
          player = created;
          return await new Promise<ReadAloudPlayback>((resolve) => {
            let started = false;
            current = { player: created, settle: () => resolve("stopped") };
            created.addListener("playbackStatusUpdate", (status) => {
              if (status.playing && !started) {
                started = true;
                onStarted();
              }
              if (status.didJustFinish) resolve("ended");
            });
            if (speed !== 1) {
              created.shouldCorrectPitch = true;
              created.setPlaybackRate(speed, "high");
            }
            created.play();
          });
        } catch {
          return "failed";
        } finally {
          current = undefined;
          try {
            player?.remove();
          } catch {
            // The player is gone with the file either way.
          }
          try {
            if (file.exists) file.delete();
          } catch {
            // reclaimReadAloudCache deletes a leftover at the next launch.
          }
        }
      },
      async stop() {
        stops += 1;
        current?.settle();
        try {
          current?.player.pause();
        } catch {
          // Already removed.
        }
      },
    };
  }, []);
}
