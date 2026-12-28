import { Platform } from "react-native";

export type NativeFilePreviewOutcome = "presented" | "unsupported" | "invalid" | "unavailable";

export type MobileKeyboardShortcutId =
  | "new-thread"
  | "search"
  | "quick-open"
  | "tab-home"
  | "tab-threads"
  | "tab-prs"
  | "tab-inbox"
  | "stop-turn"
  | "toggle-inspector"
  | "next-waiting-thread"
  | "send"
  | "return";

interface OctantNativeUiModuleShape {
  previewFile(fileUri: string, mimeType?: string | null, title?: string | null): Promise<string>;
}

function loadNativeUiModule(): OctantNativeUiModuleShape | undefined {
  if (Platform.OS === "web") return undefined;
  try {
    const core = require("expo-modules-core") as {
      requireOptionalNativeModule?: <T>(name: string) => T | null;
    };
    const mod = core.requireOptionalNativeModule?.<OctantNativeUiModuleShape>("OctantNativeUi");
    return mod ?? undefined;
  } catch {
    return undefined;
  }
}

function parseOutcome(raw: unknown): NativeFilePreviewOutcome {
  if (raw === "presented" || raw === "unsupported" || raw === "invalid") return raw;
  return "unavailable";
}

export function supportsNativeFilePreview(): boolean {
  return typeof loadNativeUiModule()?.previewFile === "function";
}

/**
 * Opens a cached preview file (`file://.../octant-preview-*`) with the system's
 * native viewer: Quick Look (`QLPreviewController`) on iOS, or `ACTION_VIEW`
 * through a private `FileProvider` on Android. Fails closed on web or builds
 * without the native module.
 */
export async function presentNativeFilePreview(input: {
  readonly fileUri: string;
  readonly title?: string | undefined;
  readonly mimeType?: string | undefined;
}): Promise<NativeFilePreviewOutcome> {
  const mod = loadNativeUiModule();
  if (mod === undefined) return "unavailable";
  try {
    const raw = await mod.previewFile(input.fileUri, input.mimeType ?? null, input.title ?? null);
    return parseOutcome(raw);
  } catch {
    return "unavailable";
  }
}

export function isMobileKeyboardShortcutId(value: unknown): value is MobileKeyboardShortcutId {
  return (
    value === "new-thread" ||
    value === "search" ||
    value === "quick-open" ||
    value === "tab-home" ||
    value === "tab-threads" ||
    value === "tab-prs" ||
    value === "tab-inbox" ||
    value === "stop-turn" ||
    value === "toggle-inspector" ||
    value === "next-waiting-thread" ||
    value === "send" ||
    value === "return"
  );
}
