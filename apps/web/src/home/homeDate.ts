import { interfaceLocale } from "../theme/interfaceLocale";

const dateFormat = new Intl.DateTimeFormat(interfaceLocale, {
  weekday: "long",
  month: "long",
  day: "numeric",
});

/** Today as Home's header names it: "Friday, December 4". */
export function homeDateLabel(now: number): string {
  return dateFormat.format(new Date(now));
}
