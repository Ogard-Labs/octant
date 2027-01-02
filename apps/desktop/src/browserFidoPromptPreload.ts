/**
 * Sandboxed preload for Octant's native FIDO security-key prompt window.
 *
 * Requires only `electron`. Every text update uses `textContent`, PIN inputs
 * are cleared immediately on submission or state change, and Escape cancels.
 */
import { ipcRenderer } from "electron";
import {
  decodeFidoPromptState,
  FIDO_PROMPT_CHANNELS,
  type FidoPromptAction,
  type FidoPromptState,
} from "./browserFidoPromptProtocol";

const token = process.argv
  .find((argument) => argument.startsWith("--octant-fido-prompt-token="))
  ?.slice("--octant-fido-prompt-token=".length);

let currentState: FidoPromptState | undefined;

function el(id: string): HTMLElement | undefined {
  const node = document.getElementById(id);
  return node instanceof HTMLElement ? node : undefined;
}

function inputEl(id: string): HTMLInputElement | undefined {
  const node = document.getElementById(id);
  return node instanceof HTMLInputElement ? node : undefined;
}

function buttonEl(id: string): HTMLButtonElement | undefined {
  const node = document.getElementById(id);
  return node instanceof HTMLButtonElement ? node : undefined;
}

function sendAction(action: FidoPromptAction): void {
  if (token === undefined) return;
  void ipcRenderer.invoke(FIDO_PROMPT_CHANNELS.action, { token, action });
}

function clearPinInputs(): void {
  const pin = inputEl("pin-input");
  const confirm = inputEl("pin-confirm");
  if (pin !== undefined) pin.value = "";
  if (confirm !== undefined) confirm.value = "";
}

function showSection(visibleId: string): void {
  for (const id of [
    "section-waiting",
    "section-touch",
    "section-pin",
    "section-accounts",
    "section-error",
  ]) {
    const node = el(id);
    if (node !== undefined) node.hidden = id !== visibleId;
  }
  // The answer to the PIN stands on the dialog's bar, outside its form.
  const submit = buttonEl("pin-submit");
  if (submit !== undefined) submit.hidden = visibleId !== "section-pin";
}

function render(state: FidoPromptState): void {
  currentState = state;
  clearPinInputs();

  const title = el("title");
  const subtitle = el("subtitle");
  const deviceBadge = el("device-badge");
  const touchIdButton = buttonEl("use-touch-id");
  const retryButton = buttonEl("retry");
  const cancelButton = buttonEl("cancel");

  if (subtitle !== undefined) subtitle.textContent = state.rpId;
  if (deviceBadge !== undefined) {
    const name = "deviceName" in state ? state.deviceName : undefined;
    deviceBadge.textContent = name ?? "";
    deviceBadge.hidden = name === undefined || name === "";
  }
  if (touchIdButton !== undefined) {
    touchIdButton.hidden = !("allowTouchIdFallback" in state && state.allowTouchIdFallback);
  }
  if (retryButton !== undefined) {
    retryButton.hidden = !(state.kind === "error" && state.retryable);
  }
  if (cancelButton !== undefined) {
    cancelButton.textContent = state.kind === "error" && !state.retryable ? "Close" : "Cancel";
  }

  if (state.kind === "waiting-for-key") {
    showSection("section-waiting");
    if (title !== undefined) {
      title.textContent =
        state.mode === "register" ? "Save passkey to security key" : "Sign in with security key";
    }
    const copy = el("waiting-copy");
    if (copy !== undefined) {
      copy.textContent =
        state.deviceName !== undefined
          ? "Connecting to your security key…"
          : "Insert your USB security key and touch it when prompted.";
    }
    cancelButton?.focus();
    return;
  }

  if (state.kind === "touch-key") {
    showSection("section-touch");
    if (title !== undefined) {
      title.textContent =
        state.reason === "fingerprint" ? "Verify your fingerprint" : "Touch your security key";
    }
    const copy = el("touch-copy");
    if (copy !== undefined) {
      if (state.reason === "fingerprint") {
        copy.textContent = "Touch the fingerprint sensor on your security key.";
        copy.hidden = false;
      } else {
        copy.textContent = "";
        copy.hidden = true;
      }
    }
    cancelButton?.focus();
    return;
  }

  if (state.kind === "enter-pin" || state.kind === "set-pin") {
    showSection("section-pin");
    const isSet = state.kind === "set-pin";
    if (title !== undefined) {
      title.textContent = isSet ? "Create a security key PIN" : "Enter your security key PIN";
    }
    const confirmGroup = el("pin-confirm-group");
    if (confirmGroup !== undefined) confirmGroup.hidden = !isSet;
    const errorEl = el("pin-error");
    if (errorEl !== undefined) {
      if (state.kind === "enter-pin" && state.error === "invalid-pin") {
        const retries = state.retriesRemaining;
        errorEl.textContent =
          retries === undefined
            ? "Incorrect PIN. Try again."
            : retries === 1
              ? "Incorrect PIN. 1 attempt remaining before the key locks."
              : `Incorrect PIN. ${String(retries)} attempts remaining.`;
        errorEl.hidden = false;
      } else if (state.error === "pin-policy") {
        errorEl.textContent = `PIN must be at least ${String(state.minLength)} characters (max 63 bytes).`;
        errorEl.hidden = false;
      } else if (state.kind === "set-pin" && state.error === "mismatch") {
        errorEl.textContent = "PINs do not match.";
        errorEl.hidden = false;
      } else {
        errorEl.textContent = "";
        errorEl.hidden = true;
      }
    }
    const pinInput = inputEl("pin-input");
    if (pinInput !== undefined) {
      pinInput.placeholder = isSet
        ? `At least ${String(state.minLength)} characters`
        : "Security key PIN";
      pinInput.focus();
    }
    updatePinSubmitState();
    return;
  }

  if (state.kind === "select-account") {
    showSection("section-accounts");
    if (title !== undefined) title.textContent = "Choose a passkey";
    const list = el("account-list");
    if (list !== undefined) {
      while (list.firstChild !== null) list.removeChild(list.firstChild);
      state.accounts.forEach((account, index) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "account-item";
        btn.textContent = account.label;
        btn.addEventListener("click", () => sendAction({ type: "select-account", index }));
        list.appendChild(btn);
        if (index === 0) btn.focus();
      });
    }
    return;
  }

  if (state.kind === "error") {
    showSection("section-error");
    if (title !== undefined) title.textContent = "Security key sign-in";
    const msg = el("error-message");
    if (msg !== undefined) msg.textContent = state.message;
    (state.retryable ? retryButton : cancelButton)?.focus();
  }
}

function updatePinSubmitState(): void {
  const submit = buttonEl("pin-submit");
  const pinInput = inputEl("pin-input");
  const confirmInput = inputEl("pin-confirm");
  if (submit === undefined || pinInput === undefined) return;
  if (currentState?.kind === "enter-pin") {
    submit.disabled = pinInput.value.length < currentState.minLength;
  } else if (currentState?.kind === "set-pin") {
    submit.disabled =
      pinInput.value.length < currentState.minLength ||
      (confirmInput?.value ?? "").length < currentState.minLength;
  }
}

function handlePinSubmit(event: Event): void {
  event.preventDefault();
  const pinInput = inputEl("pin-input");
  const confirmInput = inputEl("pin-confirm");
  if (pinInput === undefined || currentState === undefined) return;
  const pin = pinInput.value;
  if (currentState.kind === "set-pin") {
    const confirm = confirmInput?.value ?? "";
    if (pin !== confirm) {
      render({ ...currentState, error: "mismatch" });
      return;
    }
  }
  clearPinInputs();
  const submit = buttonEl("pin-submit");
  if (submit !== undefined) submit.disabled = true;
  sendAction({ type: "submit-pin", pin });
}

ipcRenderer.on(FIDO_PROMPT_CHANNELS.state, (_event, raw: unknown) => {
  const next = decodeFidoPromptState(raw);
  if (next !== undefined) render(next);
});

window.addEventListener("DOMContentLoaded", () => {
  el("pin-form")?.addEventListener("submit", handlePinSubmit);
  inputEl("pin-input")?.addEventListener("input", updatePinSubmitState);
  inputEl("pin-confirm")?.addEventListener("input", updatePinSubmitState);
  buttonEl("use-touch-id")?.addEventListener("click", () => sendAction({ type: "use-touch-id" }));
  buttonEl("retry")?.addEventListener("click", () => sendAction({ type: "retry" }));
  buttonEl("cancel")?.addEventListener("click", () => sendAction({ type: "cancel" }));
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") sendAction({ type: "cancel" });
  });
  if (token !== undefined) {
    ipcRenderer.send(FIDO_PROMPT_CHANNELS.ready, { token });
  }
});
