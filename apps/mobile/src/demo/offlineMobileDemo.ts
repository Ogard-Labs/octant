import { createMobileMockScenario, type MobileMockScenario } from "../dev/mobileMockScenario";
import { t } from "../language/translate";

/**
 * A fresh sample workspace per visit, placed at the device's time; no stored
 * host or credential is passed in.
 */
export function createOfflineMobileDemo(): MobileMockScenario {
  return {
    ...createMobileMockScenario("full", { clock: () => new Date() }),
    label: t("Offline demo"),
    offlineDemo: true,
  };
}
