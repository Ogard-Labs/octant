export interface UnlockAttemptGuard {
  readonly begin: () => number;
  readonly invalidate: () => void;
  readonly isCurrent: (attempt: number) => boolean;
}

/** React Native types its state as a plain string; null means it is not known. */
export type UnlockAppState = string | null;

export function resolveUnlockCompletion(input: {
  readonly appState: UnlockAppState;
  readonly attemptCurrent: boolean;
  readonly resultStatus: "unlocked" | "locked";
}): "unlock" | "lock" | "ignore" | "defer" {
  if (!input.attemptCurrent) return "ignore";
  if (input.appState === "inactive") return "defer";
  if (input.appState === null) return "lock";
  if (input.appState !== "active") return "ignore";
  return input.resultStatus === "unlocked" ? "unlock" : "lock";
}

export function createUnlockAttemptGuard(): UnlockAttemptGuard {
  let generation = 0;

  return {
    begin: () => {
      generation += 1;
      return generation;
    },
    invalidate: () => {
      generation += 1;
    },
    isCurrent: (attempt) => attempt === generation,
  };
}
