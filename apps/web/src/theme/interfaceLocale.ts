/**
 * The locale for a date that spells a weekday or a month. The interface is in
 * English, so its dates are too: on a computer set to Norwegian, "Wakes lør.
 * 27. des." stood in an English sentence. An English system keeps its own
 * locale. Any other keeps its clock and gets English with the day before the
 * month, or its own region's English where the engine has one.
 */
export function englishLocaleFor(system: string): string | undefined {
  const own = new Intl.Locale(system);
  if (own.language === "en") return undefined;
  const { region } = own.maximize();
  const regional = region === undefined ? "en-GB" : `en-${region}`;
  const known = new Intl.DateTimeFormat(regional).resolvedOptions().locale === regional;
  const { hourCycle } = new Intl.DateTimeFormat(system, { hour: "numeric" }).resolvedOptions();
  return `${known ? regional : "en-GB"}${hourCycle === undefined ? "" : `-u-hc-${hourCycle}`}`;
}

/** Pass it to `Intl` where `undefined` would take the system's language. */
export const interfaceLocale: string | undefined = englishLocaleFor(
  new Intl.DateTimeFormat().resolvedOptions().locale,
);
