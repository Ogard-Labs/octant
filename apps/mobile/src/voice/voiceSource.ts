import type { SpeechCapabilityStatus } from "@octant/contracts";
import { t, tShared } from "../language/translate";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";

/** A computer can use a local engine or the model chosen in its settings. */
export function voiceSource(status: Extract<SpeechCapabilityStatus, { status: "ready" }>): string {
  if ("engine" in status) return t("Apple Speech");
  const model = formatScreenshotSafeLabel(status.modelId, 48);
  return status.voice ? `${model} · ${formatScreenshotSafeLabel(status.voice, 32)}` : model;
}

export function voiceProblem(
  status: Exclude<SpeechCapabilityStatus, { status: "ready" }> | undefined,
): string {
  if (!status) return t("Check the connection and voice access.");
  if (status.status === "unconfigured") return t("Set up Voice on this computer.");
  return formatScreenshotSafeLabel(tShared(status.reason), 180);
}
