import { Platform } from "react-native";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { File, Paths } from "expo-file-system";
import { READ_ALOUD_COPY } from "./readAloudCopy";
import {
  createUnavailableReadAloudPlayerPort,
  type ReadAloudPlayback,
  type ReadAloudPlayerPort,
} from "./readAloudPlayerPort";
import { t } from "../language/translate";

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

/** Ends the reading that has the audio session, if any. */
let quiet: (() => Promise<void>) | undefined;

/**
 * Gives the audio session back before something else takes it. The microphone
 * waits for this, since a reading that ends later would reset the session it
 * records with.
 */
export async function quietReadAloud(): Promise<void> {
  await quiet?.();
}

/** What the phone's own controls show. Never a word of the reply. */
function lockScreen(title: string) {
  return { title, artist: t("Octant") };
}

/**
 * The speaker through expo-audio. A piece exists on the phone only as a cache
 * file while it plays: the file is written just before and deleted whether the
 * piece ends, is stopped or fails. One player reads all of a reply, and it is
 * the phone's current audio meanwhile: it plays on behind other apps and with
 * the screen locked, and the lock screen, Control Center and a headset pause
 * and resume it. `stop` gives all of that back. Unavailable outside iOS and
 * Android.
 */
export function createExpoReadAloudPlayer(): ReadAloudPlayerPort {
  if (Platform.OS !== "ios" && Platform.OS !== "android") {
    return createUnavailableReadAloudPlayerPort();
  }
  let player: AudioPlayer | undefined;
  let current:
    | { readonly settle: () => void; readonly onPaused: (paused: boolean) => void }
    | undefined;
  let title: string = READ_ALOUD_COPY.lockScreenReply;
  // Bumped by every stop. A play that was still preparing its player (the
  // audio mode is awaited first) sees the change and never starts, since
  // `current` is not yet there for stop to reach.
  let stops = 0;
  let engaged = false;

  const release = async () => {
    const used = player;
    player = undefined;
    try {
      used?.pause();
      used?.clearLockScreenControls();
    } catch {
      // The controls go with the player.
    }
    try {
      used?.remove();
    } catch {
      // Already removed.
    }
    if (!engaged) return;
    engaged = false;
    if (quiet === stop) quiet = undefined;
    await setAudioModeAsync({ shouldPlayInBackground: false, interruptionMode: "mixWithOthers" });
  };

  const stop = async () => {
    stops += 1;
    current?.settle();
    await release();
  };

  return {
    available: true,
    async play(audio, _mediaType, onStarted, speed, onPaused) {
      const file = new File(
        Paths.cache,
        `${READ_ALOUD_FILE_PREFIX}${globalThis.crypto.randomUUID()}.mp3`,
      );
      const stopsAtStart = stops;
      let listening: { readonly remove: () => void } | undefined;
      try {
        file.create();
        const handle = file.open();
        try {
          handle.writeBytesSync(audio);
        } finally {
          handle.close();
        }
        if (player === undefined) {
          await quietReadAloud();
          if (stops !== stopsAtStart) return "stopped";
          engaged = true;
          quiet = stop;
          await setAudioModeAsync({
            allowsRecording: false,
            playsInSilentMode: true,
            shouldPlayInBackground: true,
            // The phone's controls belong to audio that does not mix.
            interruptionMode: "doNotMix",
          });
          if (stops !== stopsAtStart) return "stopped";
          player = createAudioPlayer({ uri: file.uri }, { keepAudioSessionActive: true });
        } else {
          player.replace({ uri: file.uri });
        }
        const speaker = player;
        return await new Promise<ReadAloudPlayback>((resolve) => {
          let started = false;
          current = { settle: () => resolve("stopped"), onPaused };
          listening = speaker.addListener("playbackStatusUpdate", (status) => {
            if (status.didJustFinish) {
              resolve("ended");
              return;
            }
            if (status.error !== null && status.error !== undefined) {
              resolve("failed");
              return;
            }
            if (status.playing && !started) {
              started = true;
              onStarted();
              return;
            }
            // The lock screen, a headset and a phone call act on the player
            // itself, and this is where the app hears of it.
            if (started && !status.isBuffering) onPaused(!status.playing);
          });
          // A piece put in place of the last one takes the pace again.
          speaker.shouldCorrectPitch = true;
          speaker.setPlaybackRate(speed, "high");
          speaker.play();
          speaker.setActiveForLockScreen(true, lockScreen(title), {
            showSeekForward: false,
            showSeekBackward: false,
          });
        });
      } catch {
        return "failed";
      } finally {
        current = undefined;
        listening?.remove();
        try {
          if (file.exists) file.delete();
        } catch {
          // reclaimReadAloudCache deletes a leftover at the next launch.
        }
      }
    },
    pause() {
      player?.pause();
      current?.onPaused(true);
    },
    resume() {
      player?.play();
      current?.onPaused(false);
    },
    name(next) {
      title = next;
      try {
        if (current !== undefined) player?.updateLockScreenMetadata(lockScreen(next));
      } catch {
        // The generic name stays.
      }
    },
    stop,
  };
}
