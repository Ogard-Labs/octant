/** Every word of the text size settings. */
export const TEXT_SIZE_COPY = {
  title: "Text size",
  help: "On this device only, on top of your system text size. Menus and bars the system draws keep the system’s size.",
  interface: "Interface text",
  code: "Code",
  terminal: "Terminal",
  smaller: (kind: string): string => `Smaller ${kind.toLowerCase()}`,
  larger: (kind: string): string => `Larger ${kind.toLowerCase()}`,
  reset: "Reset",
  resetKind: (kind: string): string => `Reset ${kind.toLowerCase()}`,
  value: (size: number): string => `${Math.round(size * 100)}%`,
  interfaceSample: "Replies, thread names and settings are this size.",
  codeSample: 'const greeting = "Hello";\nshow(greeting);',
  terminalSample: "$ ls\nREADME.md  notes  src",
} as const;
