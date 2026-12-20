/**
 * IPC protocol shared between the main process FIDO ceremony controller and
 * the sandboxed native FIDO prompt window preload.
 *
 * Kept pure with zero Node imports so the sandboxed preload bundles cleanly.
 */

export const FIDO_PROMPT_CHANNELS = {
  state: "octant:fido-prompt:state",
  action: "octant:fido-prompt:action",
  ready: "octant:fido-prompt:ready",
} as const;

export type FidoCeremonyMode = "register" | "sign-in";

export interface FidoPromptAccountItem {
  readonly label: string;
}

export type FidoPromptState =
  | {
      readonly kind: "waiting-for-key";
      readonly mode: FidoCeremonyMode;
      readonly rpId: string;
      readonly deviceName?: string;
      readonly allowTouchIdFallback: boolean;
    }
  | {
      readonly kind: "touch-key";
      readonly mode: FidoCeremonyMode;
      readonly rpId: string;
      readonly deviceName?: string;
      readonly reason: "touch" | "fingerprint";
    }
  | {
      readonly kind: "enter-pin";
      readonly mode: FidoCeremonyMode;
      readonly rpId: string;
      readonly deviceName?: string;
      readonly minLength: number;
      readonly retriesRemaining?: number;
      readonly error?: "invalid-pin" | "pin-policy";
    }
  | {
      readonly kind: "set-pin";
      readonly mode: FidoCeremonyMode;
      readonly rpId: string;
      readonly deviceName?: string;
      readonly minLength: number;
      readonly error?: "pin-policy" | "mismatch";
    }
  | {
      readonly kind: "select-account";
      readonly rpId: string;
      readonly accounts: ReadonlyArray<FidoPromptAccountItem>;
    }
  | {
      readonly kind: "error";
      readonly rpId: string;
      readonly message: string;
      readonly retryable: boolean;
      readonly allowTouchIdFallback: boolean;
    };

export type FidoPromptAction =
  | { readonly type: "submit-pin"; readonly pin: string }
  | { readonly type: "select-account"; readonly index: number }
  | { readonly type: "use-touch-id" }
  | { readonly type: "retry" }
  | { readonly type: "cancel" };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function decodeFidoPromptState(value: unknown): FidoPromptState | undefined {
  if (!isRecord(value)) return undefined;
  const kind = value.kind;
  const rpId = typeof value.rpId === "string" ? value.rpId : undefined;
  if (rpId === undefined) return undefined;
  const deviceName = typeof value.deviceName === "string" ? value.deviceName : undefined;
  const mode = value.mode === "register" || value.mode === "sign-in" ? value.mode : undefined;

  if (kind === "waiting-for-key" && mode !== undefined) {
    return {
      kind,
      mode,
      rpId,
      ...(deviceName === undefined ? {} : { deviceName }),
      allowTouchIdFallback: value.allowTouchIdFallback === true,
    };
  }
  if (kind === "touch-key" && mode !== undefined) {
    const reason = value.reason === "fingerprint" ? "fingerprint" : "touch";
    return {
      kind,
      mode,
      rpId,
      ...(deviceName === undefined ? {} : { deviceName }),
      reason,
    };
  }
  if (kind === "enter-pin" && mode !== undefined && typeof value.minLength === "number") {
    const retries = typeof value.retriesRemaining === "number" ? value.retriesRemaining : undefined;
    const error =
      value.error === "invalid-pin" || value.error === "pin-policy" ? value.error : undefined;
    return {
      kind,
      mode,
      rpId,
      ...(deviceName === undefined ? {} : { deviceName }),
      minLength: value.minLength,
      ...(retries === undefined ? {} : { retriesRemaining: retries }),
      ...(error === undefined ? {} : { error }),
    };
  }
  if (kind === "set-pin" && mode !== undefined && typeof value.minLength === "number") {
    const error =
      value.error === "pin-policy" || value.error === "mismatch" ? value.error : undefined;
    return {
      kind,
      mode,
      rpId,
      ...(deviceName === undefined ? {} : { deviceName }),
      minLength: value.minLength,
      ...(error === undefined ? {} : { error }),
    };
  }
  if (kind === "select-account" && Array.isArray(value.accounts)) {
    const accounts: Array<FidoPromptAccountItem> = [];
    for (const entry of value.accounts) {
      if (isRecord(entry) && typeof entry.label === "string") {
        accounts.push({ label: entry.label });
      }
    }
    return { kind, rpId, accounts };
  }
  if (kind === "error" && typeof value.message === "string") {
    return {
      kind,
      rpId,
      message: value.message,
      retryable: value.retryable === true,
      allowTouchIdFallback: value.allowTouchIdFallback === true,
    };
  }
  return undefined;
}
