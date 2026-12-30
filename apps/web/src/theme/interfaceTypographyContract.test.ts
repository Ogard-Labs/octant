import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const cssRoot = resolve(process.cwd(), "src/styles");
const shippedCssRoot = resolve(process.cwd(), "src");

describe("interface typography contract", () => {
  it("keeps every shipped CSS surface on canonical typography projections", () => {
    for (const file of collectCssFiles(shippedCssRoot)) {
      const source = readFileSync(file, "utf8");
      expect(source, `${file} must not use legacy mono token aliases`).not.toMatch(
        /--octant-(?:mono|font-mono)\b/,
      );
      expect(source, `${file} must not use obsolete interface aliases`).not.toMatch(
        /--oct-font-(?:ui|sans)\b/,
      );
      for (const block of cssBlocks(source)) {
        if (block.selector.trim().startsWith("@font-face")) continue;
        const family = block.declarations
          .match(/(?:^|[;\n])\s*font-family\s*:\s*([^;]+)/)?.[1]
          ?.trim();
        if (family === undefined || family === "inherit") continue;
        expect(
          family,
          `${file} ${block.selector.trim()} must use an app-controlled typography projection`,
        ).toMatch(
          /var\(--oct-font-(?:display|body|transcript|mono)\)|var\(--octant-(?:ui|editor|terminal)-font-family\)/,
        );
      }
    }
  });

  it("derives every step of the interface scale from the size the person chose", () => {
    // Appearance's interface font size reaches the text through this ladder, so
    // a step with a size of its own is text the setting cannot reach.
    const octant = readFileSync(resolve(cssRoot, "octant.css"), "utf8");
    const surface = readFileSync(resolve(cssRoot, "surface.css"), "utf8");
    const steps = [...`${octant}\n${surface}`.matchAll(/--oct-text-([a-z0-9-]+):\s*([^;]+);/g)]
      .map((match) => ({ step: match[1] ?? "", value: match[2] ?? "" }))
      // The step itself reads the setting, and code in a reply follows the
      // transcript's own size setting.
      .filter(({ step }) => step !== "step" && step !== "transcript-code");
    expect(steps.length).toBeGreaterThan(0);
    for (const { step, value } of steps) {
      expect(value, `--oct-text-${step} must follow the interface size`).toContain(
        "var(--oct-text-step)",
      );
    }
    expect(octant.match(/--oct-text-step:\s*([^;]+)/)?.[1]).toContain("--octant-ui-font-size");
  });

  it("puts Tailwind's type and family utilities on the same projection", () => {
    // A component reaching for `text-sm` must land on the same size a
    // stylesheet does; Tailwind's own ramp is frozen and cannot hear the
    // setting.
    const tailwind = readFileSync(resolve(cssRoot, "tailwind.css"), "utf8");
    for (const step of ["xs", "sm", "base", "lg", "xl", "2xl"]) {
      expect(tailwind, `Tailwind --text-${step} must point at the Octant token`).toMatch(
        new RegExp(`--text-${step}:\\s*var\\(--oct-text-${step}\\)`),
      );
    }
    expect(tailwind).toMatch(/--font-sans:\s*var\(--oct-font-body\)/);
    expect(tailwind).toMatch(/--font-mono:\s*var\(--oct-font-mono\)/);
  });

  it("leaves no interface text frozen at a pixel size the setting cannot reach", () => {
    // The `--oct-text-*` ladder moving with the setting only helps the rules
    // that use it. Hundreds of rules named a pixel size directly, which is
    // most of what a user actually reads, so Appearance's interface font size
    // still looked ignored. Each remaining literal below is a size that must
    // NOT follow that setting, and says why.
    const allowed = new Map<string, ReadonlyArray<string>>([
      // These declare the settings themselves.
      [
        "styles.css",
        ["--octant-ui-font-size", "--octant-editor-font-size", "--octant-terminal-font-size"],
      ],
      [
        "styles/octant.css",
        [
          // The transcript carries its own size setting.
          "--oct-transcript-font-size",
          // A decorative glyph, sized to the panel it sits in.
          ".quote-mark",
          // Monospace surfaces follow the code and terminal typography settings.
          ".codeblock",
          ".runpanel-body",
          ".runline .k",
          ".diff",
          ".term",
        ],
      ],
    ]);

    for (const file of collectCssFiles(shippedCssRoot)) {
      const relative = file.slice(shippedCssRoot.length + 1);
      const source = readFileSync(file, "utf8");
      for (const block of cssBlocks(source)) {
        if (!/font-size:\s*\d+px/.test(block.declarations)) continue;
        const selector = block.selector.trim();
        const reasons = allowed.get(relative) ?? [];
        expect(
          reasons.some(
            (reason) => selector.startsWith(reason) || block.declarations.includes(reason),
          ),
          `${relative} ${selector} freezes a font size the interface setting cannot reach`,
        ).toBe(true);
      }
    }
  });
});

function cssBlocks(
  source: string,
): ReadonlyArray<{ readonly selector: string; readonly declarations: string }> {
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/gs)].map((match) => ({
    selector: (match[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim(),
    declarations: match[2] ?? "",
  }));
}

function collectCssFiles(root: string): ReadonlyArray<string> {
  const files: Array<string> = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) files.push(...collectCssFiles(path));
    else if (entry.isFile() && entry.name.endsWith(".css")) files.push(path);
  }
  return files;
}
