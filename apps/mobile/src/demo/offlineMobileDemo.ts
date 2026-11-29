import { createMobileMockScenario, type MobileMockScenario } from "../dev/mobileMockScenario";

/**
 * A fresh sample workspace per visit, placed at the device's time; no stored
 * host or credential is passed in.
 */
export function createOfflineMobileDemo(): MobileMockScenario {
  return {
    ...createMobileMockScenario("full", { clock: () => new Date() }),
    label: "Offline demo",
    offlineDemo: true,
  };
}
