/** The words of choosing a snooze's own time, as the computer says them. */
export const SNOOZE_COPY = {
  indefinitely: "Indefinitely",
  custom: "Custom…",
  until: "Snooze until",
  date: "Date",
  time: "Time",
  notATime: "Choose a valid local date and time.",
  notInFuture: "Choose a time in the future.",
  cancel: "Cancel",
  back: "Back",
  snooze: "Snooze",
  /** Said with the chosen moment, so a screen reader hears what the two fields came to. */
  wakes: (moment: string): string => `Wakes ${moment}`,
} as const;
