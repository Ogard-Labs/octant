import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const NUMBER = "(-?[\\d.]+)";

function numbersOf(match: RegExpMatchArray | null | undefined): ReadonlyArray<number> {
  return (match ?? []).slice(1).map(Number);
}

it("draws the compact Island and share receipt mark from the blade, rounding, slant and turns of the app's own mark", () => {
  const sprite = readFileSync(join(repoRoot, "apps/web/public/icons.svg"), "utf8");
  const widget = readFileSync(
    join(repoRoot, "apps/mobile/modules/octant-push/status-widget/OctantMark.swift"),
    "utf8",
  );
  const symbol = /<symbol id="aperture"[\s\S]*?<\/symbol>/.exec(sprite)?.[0] ?? "";
  const blade = /<path id="blade" d="([^"]*)"/.exec(symbol)?.[1] ?? "";

  // Each straight edge runs from where one rounding ends to where the next begins.
  const spriteEdges = [
    ...blade.matchAll(new RegExp(`${NUMBER} ${NUMBER} L ${NUMBER} ${NUMBER}`, "g")),
  ].map(numbersOf);
  const widgetEdges = [
    ...widget.matchAll(
      new RegExp(
        `\\(CGPoint\\(x: ${NUMBER}, y: ${NUMBER}\\), CGPoint\\(x: ${NUMBER}, y: ${NUMBER}\\)\\)`,
        "g",
      ),
    ),
  ].map(numbersOf);
  expect(spriteEdges).toHaveLength(3);
  expect(widgetEdges).toEqual(spriteEdges);

  const spriteRadii = [...blade.matchAll(new RegExp(`A ${NUMBER} ${NUMBER} 0 0 0`, "g"))].flatMap(
    numbersOf,
  );
  const widgetRadius = numbersOf(
    new RegExp(`static let cornerRadius: CGFloat = ${NUMBER}`).exec(widget),
  );
  expect(spriteRadii).toHaveLength(6);
  expect(widgetRadius).toHaveLength(1);
  expect(new Set(spriteRadii)).toEqual(new Set(widgetRadius));

  const spriteSlant = numbersOf(
    new RegExp(
      `transform="matrix\\(${NUMBER} ${NUMBER} ${NUMBER} ${NUMBER} ${NUMBER} ${NUMBER}\\)"`,
    ).exec(symbol),
  );
  const widgetSlant = numbersOf(
    new RegExp(
      `CGAffineTransform\\(\\s*a: ${NUMBER}, b: ${NUMBER}, c: ${NUMBER}, d: ${NUMBER}, tx: ${NUMBER}, ty: ${NUMBER}\\)`,
    ).exec(widget),
  );
  expect(spriteSlant).toHaveLength(6);
  expect(widgetSlant).toEqual(spriteSlant);

  // The sprite draws the blade once and turns it seven more times by 45 degrees.
  const turns = [...symbol.matchAll(/<use href="#blade" transform="rotate\((\d+)\)"/g)].map(
    (match) => Number(match[1]),
  );
  expect(turns).toEqual([45, 90, 135, 180, 225, 270, 315]);
  expect(widget).toContain("for turn in 0..<8 {");
  expect(widget).toContain("CGAffineTransform(rotationAngle: CGFloat(turn) * .pi / 4)");
});
