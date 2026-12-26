import * as Haptics from "expo-haptics";

let allowed = true;

/** Settings, General, Vibration. */
export function allowVibration(next: boolean): void {
  allowed = next;
}

// A phone without a haptic motor refuses; nothing the person did depends on it.
const ignore = () => undefined;
const feel = (play: () => Promise<void>) => {
  if (allowed) play().catch(ignore);
};

export function hapticSend(): void {
  feel(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
}
export function hapticSuccess(): void {
  feel(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
}
export function hapticFailure(): void {
  feel(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error));
}
export function hapticSelect(): void {
  feel(() => Haptics.selectionAsync());
}
