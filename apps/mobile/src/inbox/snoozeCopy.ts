import { t } from "../language/translate";
/** The words of choosing a snooze's own time, as the computer says them. */
export const SNOOZE_COPY = {
  indefinitely: t("Indefinitely"),
  custom: t("Custom…"),
  until: t("Snooze until"),
  date: t("Date"),
  time: t("Time"),
  notATime: t("Choose a valid local date and time."),
  notInFuture: t("Choose a time in the future."),
  cancel: t("Cancel"),
  back: t("Back"),
  snooze: t("Snooze"),
  /** Said with the chosen moment, so a screen reader hears what the two fields came to. */
  wakes: (moment: string): string => t`Wakes ${moment}`,
} as const;
