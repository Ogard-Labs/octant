import { reloadAppAsync } from "expo";

/** Starts the app again so every word is read in the new language. */
export async function restartApp(): Promise<void> {
  await reloadAppAsync("language");
}
