import { t } from "../language/translate";
/** Read aloud's own words, on the reply and on the lock screen. */
export const READ_ALOUD_COPY = {
  pause: t("Pause reading"),
  resume: t("Resume reading"),
  /** The lock screen, where the thread's name is not to be shown. */
  lockScreenReply: t("Reading a reply"),
  notPlayed: t("The audio could not be played."),
  failed: t("The reply could not be read aloud."),
  interrupted: t("Reading was interrupted."),
  ranOut: t(
    "Reading stopped while Octant was closed. The rest of the reply had not reached this phone.",
  ),
  /** The offline demo keeps the time a voice would take. */
  demoSilent: t("The demo has no voice. Your own computer reads replies out loud."),
  noComputer: t("No computer is connected to read the reply aloud."),
} as const;
