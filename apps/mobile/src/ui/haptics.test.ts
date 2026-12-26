import { expect, it, vi } from "vitest";

const play = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("expo-haptics", () => ({
  impactAsync: play,
  notificationAsync: play,
  selectionAsync: play,
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success", Error: "error" },
}));

import {
  allowVibration,
  hapticFailure,
  hapticSelect,
  hapticSend,
  hapticSuccess,
} from "./haptics.native";

const all = () => {
  for (const tap of [hapticSend, hapticSuccess, hapticFailure, hapticSelect]) tap();
};

it("stays still while Vibration is off", () => {
  all();
  expect(play).toHaveBeenCalledTimes(4);
  allowVibration(false);
  all();
  expect(play).toHaveBeenCalledTimes(4);
  allowVibration(true);
  hapticSend();
  expect(play).toHaveBeenCalledTimes(5);
});
