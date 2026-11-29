import { File, Paths } from "expo-file-system";

// Filter views live on this phone alone and hold no credentials or secrets.
const kept = () => new File(Paths.document, "pull-request-saved-views.v1.json");

export function loadSavedPullRequestViewsText(): string | null {
  try {
    const file = kept();
    return file.exists ? file.textSync() : null;
  } catch {
    return null;
  }
}

export function saveSavedPullRequestViewsText(text: string): void {
  try {
    const file = kept();
    if (!file.exists) file.create();
    file.writeSync(text);
  } catch {
    // Saved views stay in memory when the file cannot be written.
  }
}
