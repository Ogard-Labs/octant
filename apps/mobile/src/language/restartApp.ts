/** Starts the app again so every word is read in the new language (web stand-in). */
export async function restartApp(): Promise<void> {
  globalThis.location?.reload();
}
