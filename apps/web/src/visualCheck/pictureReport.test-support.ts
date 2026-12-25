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
  /** Faults no label accepts. */
  readonly broken: ReadonlyArray<string>;
  readonly changes: ReadonlyArray<PictureChange>;
  /** The pull request carries the `design change` label. */
  readonly accepted: boolean;
}

/** What a person does on the pull request about a visible difference. */
const CHANGE_STEPS = `1. Download the \`visual-check\` artifact from this run's summary page and open \`index.html\` in it. It shows before, after and difference for each picture.
2. Intended? Add the \`design change\` label to the pull request. The check runs again and accepts the pictures. There is nothing to commit.
3. Not intended? Fix the change and push.`;

const SIDES = {
  changed: ["before", "after", "difference"],
  new: ["after"],
  removed: ["before"],
} as const;

/** The file one side of a changed picture is kept in. */
export function pictureFile(name: string, side: "before" | "after" | "difference"): string {
  return `${name}.${side}.png`;
}

/** Why the run fails, or nothing: a fault always does, a difference until it is accepted. */
export function failureOf(report: PictureReport): string | undefined {
  const problems = [
    ...(report.broken.length === 0
      ? []
      : [`These screens are broken, and no label accepts that:\n  ${report.broken.join("\n  ")}`]),
    ...(report.changes.length === 0 || report.accepted
      ? []
      : [
          `Pictures that changed visibly: ${String(report.changes.length)}.\n${CHANGE_STEPS}\n\n  ${report.changes.map(lineOf).join("\n  ")}`,
        ]),
  ];
  return problems.length === 0 ? undefined : problems.join("\n\n");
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
          "These block the pull request with or without a label.",
          broken.map((fault) => `- ${fault.replaceAll("\n", " ")}`).join("\n"),
        ]),
    ...(changes.length === 0
      ? []
      : [
          "### Pictures that changed",
          report.accepted
            ? "The `design change` label accepts these. Look at them in the `visual-check` artifact."
            : CHANGE_STEPS,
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
