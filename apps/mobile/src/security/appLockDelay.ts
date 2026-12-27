import { createContext, useEffect, useMemo, useRef, useState } from "react";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import { t } from "../language/translate";

const STORAGE_KEY = "vault.lock-delay-seconds.v1";

export const APP_LOCK_DELAYS = [
  { id: "0", label: t("Immediately") },
  { id: "15", label: "15 seconds" },
  { id: "30", label: "30 seconds" },
  { id: "60", label: "1 minute" },
  { id: "300", label: "5 minutes" },
] as const;

export type AppLockDelaySeconds = (typeof APP_LOCK_DELAYS)[number]["id"];

interface LockSetting {
  readonly selected: AppLockDelaySeconds;
  readonly message?: string;
}

export const AppLockDelayContext = createContext<
  (LockSetting & { readonly choose: (delay: AppLockDelaySeconds) => void }) | undefined
>(undefined);

/** The vault outlives Settings, including when a write finishes while the app is away. */
export function useAppLockDelay() {
  const storage = useMemo(() => createExpoSecureStringStorage(), []);
  const [setting, setSetting] = useState<LockSetting>();
  // The lifecycle listener must see changes immediately without re-subscribing
  // and prompting again. No grace while the preference is being read or saved.
  const active = useRef<AppLockDelaySeconds | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await storage.getItem(STORAGE_KEY).catch(() => undefined);
      if (cancelled) return;
      const delay = stored === null ? "30" : APP_LOCK_DELAYS.find(({ id }) => id === stored)?.id;
      active.current = delay ?? "0";
      setSetting(
        delay === undefined
          ? {
              selected: "0",
              message: t("Could not read the lock delay. Octant will lock immediately."),
            }
          : { selected: delay },
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [storage]);

  const choose = async (delay: AppLockDelaySeconds) => {
    const previous = active.current;
    if (previous === undefined || (previous === delay && !setting?.message)) return;
    active.current = undefined;
    try {
      await storage.setItem(STORAGE_KEY, delay);
      active.current = delay;
      setSetting({ selected: delay });
    } catch {
      active.current = previous;
      setSetting({ selected: previous, message: t("Could not save the lock delay. Try again.") });
    }
  };

  return { active, setting: setting && { ...setting, choose } };
}
