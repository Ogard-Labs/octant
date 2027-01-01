/**
 * What one run of the visual check found, told to a person twice: as Markdown
 * for the job summary, and as a page that shows each picture's before, after
 * and difference beside each other. The page names its pictures by file, so it
 * opens from the unpacked artifact with nothing else installed.
 */

/** A picture that is not the same on both sides. */
export interface PictureChange {
  readonly name: string;
  /** `new`: only this change draws it. `removed`: only the base draws it. */
  readonly kind: "changed" | "new" | "removed";
  readonly detail: string;
}

export interface PictureReport {
  /** Which of the run's parts this is, "1 of 3", when it has more than one. */
  readonly part?: string;
  /** What the pictures were compared with and whether any changed, or why nothing was compared. */
  readonly comparison: string;
  /** Faults: a screen that did not draw, or a measured one. Only these fail the run. */
  readonly broken: ReadonlyArray<string>;
  readonly changes: ReadonlyArray<PictureChange>;
}

const SIDES = {
  changed: ["before", "after", "difference"],
  new: ["after"],
  removed: ["before"],
} as const;

/** The file one side of a changed picture is kept in. */
export function pictureFile(name: string, side: "before" | "after" | "difference"): string {
  return `${name}.${side}.png`;
}

/** Why the run fails, or nothing. A picture that looks different is for a person to judge. */
export function failureOf(report: PictureReport): string | undefined {
  return report.broken.length === 0
    ? undefined
    : `These screens are broken:\n  ${report.broken.join("\n  ")}`;
}

export function reportMarkdown(report: PictureReport): string {
  const { broken, changes } = report;
  return [
    titleOf(report, "## "),
    report.comparison,
    ...(broken.length === 0
      ? []
      : [
          "### Broken screens",
          "These stop the pull request.",
          broken.map((fault) => `- ${fault.replaceAll("\n", " ")}`).join("\n"),
        ]),
    ...(changes.length === 0
      ? []
      : [
          "### Pictures that changed",
          "They stop nothing. Open `index.html` in the `visual-check` artifact to see each one before and after, and what differs.",
          [
            "| Picture | | What differs |",
            "| --- | --- | --- |",
            ...changes.map(
              ({ name, kind, detail }) =>
                `| \`${name}\` | ${kind} | ${detail.replaceAll("|", "\\|")} |`,
            ),
          ].join("\n"),
        ]),
    "",
  ].join("\n\n");
}

export function reportPage(report: PictureReport): string {
  const pictures = report.changes.map(
    (change) =>
      `<section>\n<h2>${escaped(lineOf(change))}</h2>\n<div>\n${SIDES[change.kind]
        .map((side) => {
          const file = escaped(pictureFile(change.name, side));
          return `<figure><figcaption>${side}</figcaption><a href="${file}"><img src="${file}" alt="${side}" loading="lazy"></a></figure>`;
        })
        .join("\n")}\n</div>\n</section>`,
  );
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Visual check</title>
<style>
body { font: 14px/1.5 system-ui, sans-serif; margin: 24px; }
div { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
figure { margin: 0; }
img { width: 100%; border: 1px solid; }
</style>
<h1>${escaped(titleOf(report, ""))}</h1>
<p>${escaped(report.comparison)}</p>
${pictures.join("\n")}
</html>
`;
}

function titleOf(report: PictureReport, mark: string): string {
  return `${mark}Visual check${report.part === undefined ? "" : `, part ${report.part}`}`;
}

function lineOf({ name, kind, detail }: PictureChange): string {
  return `${name} (${kind}: ${detail})`;
}

function escaped(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
