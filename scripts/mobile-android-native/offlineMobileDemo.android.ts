// Only the rehearsal APK resolves this file. Keep the public entry path and
// explicitly load its base factory so Metro cannot resolve this override again.
import { withHostUpdates } from "./fixtures/hostUpdates";

export function createOfflineMobileDemo() {
  const original: typeof import("./offlineMobileDemo") = require("./offlineMobileDemo.ts");
  return withHostUpdates(original.createOfflineMobileDemo());
}
