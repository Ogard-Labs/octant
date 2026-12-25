import {
  admitRemotePushByRate,
  REMOTE_PUSH_RATE_LIMITS,
  remotePushRateBucket,
  type RemotePushRateState,
} from "@octant/domain/push-notification-policy";
import type { RemotePushAlertKind } from "@octant/contracts";

/** Completions and failures are what the normal budget turns away and a summary counts. */
function countsWhenHeld(kind: RemotePushAlertKind): boolean {
  return kind === "completion" || kind === "failure";
}

/**
 * One device's send windows, shared by thread and automation alerts so the
 * spec's per-device budgets hold across both (they used to keep separate
 * windows, so a device could receive twice the budget). It also counts what the
 * normal budget held back until the summary that stands for it is sent.
 * In memory, so the windows and counts reset when the host restarts.
 */
export class RemotePushRateWindows {
  readonly #recent = new Map<string, RemotePushRateState>();
  readonly #held = new Map<string, number>();
  readonly #holdListeners: Array<(deviceKey: string) => void> = [];

  /** Admits the alert and counts it in the device's window, or refuses it. */
  admit(deviceKey: string, kind: RemotePushAlertKind, now: number): "admit" | "rate-limited" {
    const admission = admitRemotePushByRate({
      recent: this.#recent.get(deviceKey) ?? { urgent: [], normal: [] },
      kind,
      now,
    });
    this.#recent.set(deviceKey, admission.recent);
    if (admission.kind === "rate-limited" && countsWhenHeld(kind)) this.#hold(deviceKey);
    return admission.kind;
  }

  /** Counts the send immediately. Release it only when dispatch was definitively cancelled. */
  reserve(
    deviceKey: string,
    kind: RemotePushAlertKind,
    now: number,
  ): "rate-limited" | (() => void) {
    if (this.admit(deviceKey, kind, now) === "rate-limited") return "rate-limited";
    const bucket = remotePushRateBucket(kind);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      // Another sender can share this millisecond. Remove just one slot from
      // the live window, leaving later admissions and the other bucket alone.
      const recent = this.#recent.get(deviceKey);
      if (!recent) return;
      const times = [...recent[bucket]];
      const index = times.indexOf(now);
      if (index < 0) return;
      times.splice(index, 1);
      this.#recent.set(deviceKey, { ...recent, [bucket]: times });
    };
  }

  /** Whether a slot is free for the alert, without taking it. */
  wouldAdmit(deviceKey: string, kind: RemotePushAlertKind, now: number): boolean {
    return (
      admitRemotePushByRate({
        recent: this.#recent.get(deviceKey) ?? { urgent: [], normal: [] },
        kind,
        now,
      }).kind === "admit"
    );
  }

  /** The earliest time a normal alert would be admitted to this device again. */
  nextNormalSlotAt(deviceKey: string, now: number): number {
    const state = this.#recent.get(deviceKey) ?? { urgent: [], normal: [] };
    const candidates = [...state.urgent, ...state.normal]
      .map((sentAt) => sentAt + REMOTE_PUSH_RATE_LIMITS.normal.windowMs + 1)
      .filter((at) => at > now)
      .sort((a, b) => a - b);
    for (const at of candidates) {
      if (wouldAdmitAt(state, at)) return at;
    }
    return now + REMOTE_PUSH_RATE_LIMITS.normal.windowMs + 1;
  }

  heldCount(deviceKey: string): number {
    return this.#held.get(deviceKey) ?? 0;
  }

  /** Returns and clears what was held for the device. */
  takeHeld(deviceKey: string): number {
    const count = this.#held.get(deviceKey) ?? 0;
    this.#held.delete(deviceKey);
    return count;
  }

  /** Told when a device's first alert is held, so one summary can be scheduled for it. */
  onFirstHold(listener: (deviceKey: string) => void): void {
    this.#holdListeners.push(listener);
  }

  #hold(deviceKey: string): void {
    const before = this.#held.get(deviceKey) ?? 0;
    this.#held.set(deviceKey, before + 1);
    if (before === 0) for (const listener of this.#holdListeners) listener(deviceKey);
  }
}

function wouldAdmitAt(state: RemotePushRateState, at: number): boolean {
  return admitRemotePushByRate({ recent: state, kind: "completion", now: at }).kind === "admit";
}
