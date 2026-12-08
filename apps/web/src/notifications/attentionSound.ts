import type { AttentionSoundKind } from "./desktopNotificationMode";

/**
 * Octant's own two notification sounds, shipped in the app's folder and played
 * by the renderer. Never the system alert sound: a banner shown with them is
 * shown silent.
 */
const SOUND_FILES: Readonly<Record<AttentionSoundKind, string>> = {
  finished: "sounds/turn-finished.ogg",
  "needs-you": "sounds/needs-you.ogg",
};

const players = new Map<AttentionSoundKind, HTMLAudioElement>();

function player(kind: AttentionSoundKind): HTMLAudioElement | undefined {
  const existing = players.get(kind);
  if (existing !== undefined) return existing;
  if (typeof Audio === "undefined" || typeof document === "undefined") return undefined;
  const audio = new Audio(new URL(SOUND_FILES[kind], document.baseURI).href);
  audio.preload = "auto";
  players.set(kind, audio);
  return audio;
}

/**
 * Plays one of Octant's sounds. A sound still playing is not restarted, and a
 * play the browser refuses (no gesture yet) or that fails breaks nothing: the
 * sound is best-effort, as a banner is.
 */
export function playAttentionSound(kind: AttentionSoundKind): void {
  try {
    const audio = player(kind);
    if (audio === undefined) return;
    if (!audio.paused && !audio.ended) return;
    audio.currentTime = 0;
    void audio.play()?.catch(() => undefined);
  } catch {
    // A sound that cannot play is not worth an error in the workspace.
  }
}

/**
 * A browser plays sound only after the person has interacted with the page.
 * The first pointer or key press loads both sounds and plays them muted once,
 * so a later notification may play aloud. Returns the cleanup.
 */
export function primeAttentionSound(): () => void {
  if (typeof window === "undefined") return () => undefined;
  const prime = () => {
    stop();
    for (const kind of Object.keys(SOUND_FILES) as AttentionSoundKind[]) {
      try {
        const audio = player(kind);
        if (audio === undefined || !audio.paused) continue;
        audio.muted = true;
        void audio
          .play()
          ?.then(() => {
            audio.pause();
            audio.currentTime = 0;
          })
          .catch(() => undefined)
          .finally(() => {
            audio.muted = false;
          });
      } catch {
        // Priming is best-effort; a later play may still be refused.
      }
    }
  };
  const stop = () => {
    window.removeEventListener("pointerdown", prime, true);
    window.removeEventListener("keydown", prime, true);
  };
  window.addEventListener("pointerdown", prime, true);
  window.addEventListener("keydown", prime, true);
  return stop;
}

/** Forgets the loaded players; for tests only. */
export function resetAttentionSoundsForTest(): void {
  players.clear();
}
