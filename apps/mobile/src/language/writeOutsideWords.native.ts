import { requireOptionalNativeModule } from "expo";
import { outsideWords } from "./outsideWords";

interface OutsideWordsModule {
  readonly setOutsideWords?: (json: string) => Promise<boolean>;
}

/**
 * Hands the app's words to the widgets, notifications and share sheet, which
 * run without it. Each start writes them, so a change of language, which starts
 * the app again, reaches them too. Without them they speak English.
 */
export async function writeOutsideWords(): Promise<void> {
  const words = outsideWords();
  await Promise.allSettled(
    ["OctantPush", "OctantShare"].map((name) =>
      requireOptionalNativeModule<OutsideWordsModule>(name)?.setOutsideWords?.(words),
    ),
  );
}
