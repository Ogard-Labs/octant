import { t, withinSentence } from "../language/translate";
/** Every word of the text size settings. */
export const TEXT_SIZE_COPY = {
  title: t("Text size"),
  help: t(
    "On this device only, on top of your system text size. Menus and bars the system draws keep the system’s size.",
  ),
  interface: t("Interface text"),
  code: "Code",
  terminal: t("Terminal"),
  smaller: (kind: string): string => t`Smaller ${withinSentence(kind)}`,
  larger: (kind: string): string => t`Larger ${withinSentence(kind)}`,
  reset: t("Reset"),
  resetKind: (kind: string): string => t`Reset ${withinSentence(kind)}`,
  value: (size: number): string => `${Math.round(size * 100)}%`,
  interfaceSample: t("Replies, thread names and settings are this size."),
  codeSample: 'const greeting = "Hello";\nshow(greeting);',
  terminalSample: "$ ls\nREADME.md  notes  src",
} as const;
