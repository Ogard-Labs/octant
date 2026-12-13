import { browserProfileChoiceOf } from "@octant/domain";
import { decodeBrowserProfileChoice } from "@octant/contracts/project-browser";
import type { BrowserProfileSummary } from "@octant/contracts/browser-profiles";
import type { StoredBrowserProfile } from "@octant/contracts/browser-profiles";
import type { BrowserProfileChoice } from "@octant/contracts/project-browser";
import { browserDownloadQuestion, browserProfileKey } from "@octant/domain";

/** The file a download approval names; see the Browser approval contract. */
interface BrowserDownloadRequest {
  readonly name: string;
  readonly sizeBytes: number;
  readonly mediaType: string;
}

/** The files an upload approval names; see the Browser approval contract. */
interface BrowserUploadRequest {
  readonly files: ReadonlyArray<{ readonly name: string; readonly sizeBytes: number }>;
}

/** The words a person sees for a profile choice. */
export const BROWSER_PROFILE_LABELS: Readonly<Record<"private" | "project" | "personal", string>> =
  {
    private: "Private",
    project: "Project",
    personal: "Personal",
  };

export const BROWSER_PROFILE_DESCRIPTIONS: Readonly<
  Record<"private" | "project" | "personal", string>
> = {
  private: "Forgotten when the page closes. Nothing is signed in.",
  project: "Shared by every page of this Project. Sign in once.",
  personal: "Shared by every Project that chooses it. Kept on this Mac.",
};

export function profileChoiceOf(profile: StoredBrowserProfile | undefined): BrowserProfileChoice {
  return browserProfileChoiceOf(profile);
}

export function browserProfileLabel(
  choice: BrowserProfileChoice,
  accounts: ReadonlyArray<BrowserProfileSummary> = [],
): string {
  if (choice === "private" || choice === "project" || choice === "personal")
    return BROWSER_PROFILE_LABELS[choice];
  return (
    accounts.find((entry) => profileChoiceOf(entry.profile) === choice)?.label ??
    `Account ${choice.slice("account:".length, "account:".length + 8)}`
  );
}

/**
 * The question a signed-in page raises. It names the site and the profile,
 * because the page acts as the person's account there.
 */
export function browserApprovalSummary(approval: {
  readonly origin: string;
  readonly profile?: StoredBrowserProfile | undefined;
  readonly profileLabel?: string | undefined;
  readonly upload?: BrowserUploadRequest | undefined;
  readonly download?: BrowserDownloadRequest | undefined;
  readonly signIn?: { readonly reason?: string | undefined } | undefined;
  readonly script?: { readonly source: string } | undefined;
  readonly pageTool?: { readonly name: string; readonly arguments: string } | undefined;
  readonly secretInput?: { readonly label: string } | undefined;
}): string {
  if (approval.secretInput !== undefined) {
    return `Let the agent fill “${approval.secretInput.label}” on ${approval.origin} once?`;
  }
  if (approval.script !== undefined) return `Run this script once on ${approval.origin}?`;
  if (approval.pageTool !== undefined) {
    return `Let the agent call ${approval.origin}'s tool “${approval.pageTool.name}” once?`;
  }
  const profile =
    approval.profile === undefined
      ? undefined
      : approval.profile.kind === "account"
        ? `${approval.profileLabel ?? "Account"} (${String(approval.profile.profileId).slice(0, 8)})`
        : BROWSER_PROFILE_LABELS[approval.profile.kind];
  if (approval.signIn !== undefined) {
    return `The agent asks you to sign in on ${approval.origin}${profile === undefined ? "" : ` using the ${profile} profile`}`;
  }
  if (approval.download !== undefined) {
    return browserDownloadQuestion(approval.origin, approval.download);
  }
  if (approval.upload !== undefined) {
    const named = approval.upload.files
      .map((file) => `${file.name} (${formatProfileSize(file.sizeBytes)})`)
      .join(", ");
    return `Let the agent upload ${named} to ${approval.origin}?`;
  }
  if (profile === undefined) return `Allow Browser to open ${approval.origin}?`;
  return `Let the agent use ${approval.origin} in the ${profile} profile?`;
}

export function browserApprovalDetail(approval: {
  readonly profile?: StoredBrowserProfile | undefined;
  readonly profileLabel?: string | undefined;
  readonly extensionCount?: number | undefined;
  readonly upload?: BrowserUploadRequest | undefined;
  readonly download?: BrowserDownloadRequest | undefined;
  readonly signIn?: { readonly reason?: string | undefined } | undefined;
  readonly script?: { readonly source: string } | undefined;
  readonly pageTool?: { readonly name: string; readonly arguments: string } | undefined;
  readonly secretInput?: { readonly label: string } | undefined;
}): string {
  if (approval.secretInput !== undefined) {
    return "Octant types the secret directly into the page field. The agent never sees the value, and this answer covers this field once";
  }
  if (approval.pageTool !== undefined) {
    return `The page declared this tool itself. It fills the page's form with ${approval.pageTool.arguments} and may submit it. This answer covers this call once`;
  }
  if (approval.script !== undefined) {
    const fallback =
      approval.profile === undefined
        ? "Private"
        : approval.profile.kind === "personal" || approval.profile.kind === "project"
          ? BROWSER_PROFILE_LABELS[approval.profile.kind]
          : "Selected profile";
    const key = browserProfileKey(approval.profile);
    const identity = key.includes(":")
      ? key.slice(key.indexOf(":") + 1, key.indexOf(":") + 9)
      : key;
    const label =
      approval.profileLabel === undefined ? fallback : `${approval.profileLabel} (${identity})`;
    return `Profile: ${label}. This script can read and change the page using its signed-in account authority, even in Private. This permission covers this exact source once in this thread and profile. Shell and file access stay unchanged.`;
  }
  if (approval.download !== undefined) {
    return "The file comes from the page and is checked here first. This answer covers this file once";
  }
  if (approval.signIn !== undefined) {
    const reason = approval.signIn.reason === undefined ? "" : `“${approval.signIn.reason}” `;
    return `${reason}When you finish signing in, press Continue. The agent waits and never sees what you type`;
  }
  if (approval.upload !== undefined) {
    return "The files leave this computer for that site. This answer covers these files once";
  }
  if (approval.profile === undefined) return "Shell and file access stay unchanged";
  const extensions =
    approval.extensionCount === undefined || approval.extensionCount < 1
      ? ""
      : `${
          approval.extensionCount === 1
            ? "1 extension is"
            : `${String(approval.extensionCount)} extensions are`
        } on in this profile and can read what the agent reads. `;
  return `This page may be signed in as you. Reading it reads your account. ${extensions}Shell and file access stay unchanged`;
}

const STORAGE_PREFIX = "octant.browser.profile.";

/** The person's last choice for a Project's new pages, kept in this renderer only. */
export function readRememberedProfileChoice(projectKey: string): BrowserProfileChoice {
  try {
    const stored = globalThis.localStorage?.getItem(`${STORAGE_PREFIX}${projectKey}`);
    return stored === null || stored === undefined ? "private" : decodeBrowserProfileChoice(stored);
  } catch {
    return "private";
  }
}

export function writeRememberedProfileChoice(
  projectKey: string,
  choice: BrowserProfileChoice,
): void {
  try {
    globalThis.localStorage?.setItem(`${STORAGE_PREFIX}${projectKey}`, choice);
  } catch {
    // Remembering is a convenience; the page still opens in the chosen profile.
  }
}

export function formatProfileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"] as const;
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** The hostname of an open HTTP(S) page, used to pre-fill one-site cookie import. */
export function webHostnameOf(address: string | undefined): string | undefined {
  if (address === undefined) return undefined;
  try {
    const parsed = new URL(address);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return parsed.hostname === "" ? undefined : parsed.hostname.toLowerCase();
  } catch {
    return undefined;
  }
}
