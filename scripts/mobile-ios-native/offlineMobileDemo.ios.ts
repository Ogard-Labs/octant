// Staged beside the real factory only while bundling the Simulator test app.
// The explicit extension keeps Metro from resolving this override again.
import { Settings } from "react-native";
import { withHostUpdates } from "./fixtures/hostUpdates";

export function createOfflineMobileDemo() {
  const original: typeof import("./offlineMobileDemo") = require("./offlineMobileDemo.ts");
  const demo = original.createOfflineMobileDemo();
  return Settings.get("OctantHostUpdates") === "linux" ? withHostUpdates(demo) : demo;
}
