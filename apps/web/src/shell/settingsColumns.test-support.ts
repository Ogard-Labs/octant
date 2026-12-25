import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ONE_COLUMN = "@container settings-frame (max-width: 919px) {";

/** The rules Settings takes when its area has no room for two columns. */
export function oneColumnRules(): string {
  const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");
  const start = styles.indexOf(ONE_COLUMN);
  if (start < 0) throw new Error("settings.css has no one-column rules.");
  let depth = 1;
  let end = start + ONE_COLUMN.length;
  while (depth > 0) {
    if (styles[end] === "{") depth += 1;
    if (styles[end] === "}") depth -= 1;
    end += 1;
  }
  return styles.slice(start + ONE_COLUMN.length, end - 1);
}

/**
 * Draws Settings as it is where its area has no room for two columns. The test
 * DOM has no layout and so no container, so the stylesheet's own rules for that
 * width are put on the page as they stand. Returns what takes them off again.
 */
export function drawSettingsInOneColumn(): () => void {
  const style = document.createElement("style");
  // The way back is out of sight in two columns; the narrow rules bring it in.
  style.textContent = `.settings-view .settings-view__back { display: none }\n${oneColumnRules()}`;
  document.head.append(style);
  return () => style.remove();
}
