import { useSyncExternalStore } from "react";
import type { ExpoSecureStringStorage } from "@octant/client-runtime";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";

/** One question at a time with Back and Next, or every question stacked. */
export type QuestionnaireLayout = "paged" | "all";

const STORE_KEY = "questionnaire.layout.v1";

type LayoutStorage = Pick<ExpoSecureStringStorage, "getItem" | "setItem">;

/**
 * How this phone answers a question set, as the person last chose it. Kept in
 * the app's own preference storage, as the appearance choices are, so the
 * choice outlives the app run. Nothing is chosen until the person switches:
 * a phone then shows one question at a time.
 */
export function createQuestionnaireLayoutPreference(storage: () => LayoutStorage) {
  let chosen: QuestionnaireLayout | undefined;
  let loading: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const load = () => {
    loading ??= storage()
      .getItem(STORE_KEY)
      .then(
        (value) => {
          // A choice made while the stored one was still being read wins.
          if (chosen === undefined && (value === "paged" || value === "all")) {
            chosen = value;
            notify();
          }
        },
        // Unreadable storage only means the phone's default.
        () => undefined,
      );
    return loading;
  };
  return {
    read: (): QuestionnaireLayout | undefined => chosen,
    load,
    choose(layout: QuestionnaireLayout) {
      chosen = layout;
      notify();
      // Not remembered: the next app run starts one at a time again.
      void storage()
        .setItem(STORE_KEY, layout)
        .catch(() => undefined);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      void load();
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

let defaultStorage: LayoutStorage | undefined;
const preference = createQuestionnaireLayoutPreference(
  () => (defaultStorage ??= createExpoSecureStringStorage({ persistWeb: true })),
);

/** The layout the person chose on this phone, and the way to choose another. */
export function useQuestionnaireLayout(): readonly [
  QuestionnaireLayout | undefined,
  (layout: QuestionnaireLayout) => void,
] {
  const chosen = useSyncExternalStore(preference.subscribe, preference.read, preference.read);
  return [chosen, preference.choose];
}
