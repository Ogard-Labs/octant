/** Read aloud's own words, on the reply and on the lock screen. */
export const READ_ALOUD_COPY = {
  pause: "Pause reading",
  resume: "Resume reading",
  /** The lock screen, where the thread's name is not to be shown. */
  lockScreenReply: "Reading a reply",
  notPlayed: "The audio could not be played.",
  failed: "The reply could not be read aloud.",
  interrupted: "Reading was interrupted.",
  ranOut:
    "Reading stopped while Octant was closed. The rest of the reply had not reached this phone.",
  /** The offline demo keeps the time a voice would take. */
  demoSilent: "The demo has no voice. Your own computer reads replies out loud.",
  noComputer: "No computer is connected to read the reply aloud.",
} as const;
