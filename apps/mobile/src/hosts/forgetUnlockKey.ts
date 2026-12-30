import { createExpoSecureStringStorage } from "./expoSecureStorage";

/**
 * Deletes the unlock key an older version of this app made when it joined a
 * group of computers. Deleting never asks the person to unlock.
 */
export async function forgetUnlockKey(): Promise<void> {
  if (typeof document !== "undefined") return;
  const SecureStore = require("expo-secure-store") as typeof import("expo-secure-store");
  await SecureStore.deleteItemAsync("octant.owner-unlock.private.v1", {
    keychainService: "octant.owner-unlock",
  });
  await createExpoSecureStringStorage().deleteItem("octant.owner-unlock.public.v1");
}
