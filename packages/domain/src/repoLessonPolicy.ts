import { MAX_REPO_LESSON_RULE } from "@octant/contracts";

const LESSONS = "Lessons";

interface MarkdownLine {
  readonly text: string;
  readonly offset: number;
  readonly heading?: { readonly level: number; readonly name: string };
  readonly prose: boolean;
  readonly fencedAfter?: true;
}

function parseAtxHeading(
  text: string,
): { readonly level: number; readonly name: string } | undefined {
  let index = 0;
  while (index < text.length && text.charCodeAt(index) === 0x20) {
    index += 1;
    if (index > 3) return undefined;
  }
  const hashStart = index;
  while (index < text.length && text.charCodeAt(index) === 0x23) {
    index += 1;
  }
  const level = index - hashStart;
  if (level < 1 || level > 6) return undefined;
  const separatorStart = index;
  while (
    index < text.length &&
    (text.charCodeAt(index) === 0x20 || text.charCodeAt(index) === 0x09)
  ) {
    index += 1;
  }
  const separatorLength = index - separatorStart;
  if (separatorLength === 0) return undefined;
  if (index === text.length) {
    return separatorLength >= 2 ? { level, name: "" } : undefined;
  }
  const rest = text.slice(index).trimEnd();
  if (rest.includes("\u2028") || rest.includes("\u2029")) return undefined;
  let hashEnd = rest.length;
  while (hashEnd > 0 && rest.charCodeAt(hashEnd - 1) === 0x23) {
    hashEnd -= 1;
  }
  let trimmed = rest;
  if (hashEnd < rest.length && hashEnd > 0) {
    let spaceEnd = hashEnd;
    while (
      spaceEnd > 0 &&
      (rest.charCodeAt(spaceEnd - 1) === 0x20 || rest.charCodeAt(spaceEnd - 1) === 0x09)
    ) {
      spaceEnd -= 1;
    }
    if (spaceEnd < hashEnd) {
      trimmed = rest.slice(0, spaceEnd);
    }
  }
  return { level, name: trimmed.trim() };
}

function markdownLines(markdown: string): ReadonlyArray<MarkdownLine> {
  let fence: string | undefined;
  return [...markdown.matchAll(/([^\r\n]*)(?:\r\n|\n|\r|$)/gu)].flatMap<MarkdownLine>((match) => {
    if (match[0] === "") return [];
    const text = (match[1] ?? "").replace(/^\uFEFF/u, "");
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(text);
    if (fence !== undefined) {
      if (marker?.[1]?.startsWith(fence) === true && (marker[2] ?? "").trim() === "") {
        fence = undefined;
      }
      return [
        {
          text,
          offset: match.index,
          prose: false,
          ...(fence === undefined ? {} : { fencedAfter: true }),
        },
      ];
    }
    if (marker?.[1] !== undefined) {
      fence = marker[1];
      return [{ text, offset: match.index, prose: false, fencedAfter: true }];
    }
    const heading = parseAtxHeading(text);
    return [
      {
        text,
        offset: match.index,
        prose: true,
        ...(heading === undefined ? {} : { heading }),
      },
    ];
  });
}

export function repoLessonHeadings(markdown: string): ReadonlyArray<string> {
  return markdownLines(markdown).flatMap(({ heading }) =>
    heading?.level === 2 && heading.name.length <= 200 ? [heading.name] : [],
  );
}

export function repoLessonRule(value: string): string | undefined {
  const rule = value.trim();
  return rule.length > 0 &&
    rule.length <= MAX_REPO_LESSON_RULE &&
    !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(rule) &&
    !/^(?:[-+*]\s|\d+[.)]\s|#{1,6}\s)/u.test(rule)
    ? rule
    : undefined;
}

export function parseRepoLesson(
  output: string | undefined,
  headings: ReadonlyArray<string>,
): { readonly rule: string; readonly section: string } | undefined {
  if (output === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(output);
    if (
      typeof value !== "object" ||
      value === null ||
      Object.keys(value).length !== 2 ||
      !("rule" in value) ||
      typeof value.rule !== "string" ||
      !("section" in value) ||
      typeof value.section !== "string"
    )
      return undefined;
    const rule = repoLessonRule(value.rule);
    const section = value.section.trim();
    return rule === undefined || (section !== LESSONS && !headings.includes(section))
      ? undefined
      : { rule, section };
  } catch {
    return undefined;
  }
}

function trimTrailingSentencePunctuation(value: string): string {
  let end = value.length;
  while (end > 0) {
    const code = value.charCodeAt(end - 1);
    if (code !== 0x2e && code !== 0x21 && code !== 0x3f) break;
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

function normalized(value: string): string {
  return trimTrailingSentencePunctuation(
    value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase(),
  );
}

/** A single insertion, keeping every original byte in place. */
export function repoLessonInsertion(
  markdown: string | undefined,
  requestedSection: string,
  rule: string,
):
  | { readonly kind: "duplicate" }
  | { readonly kind: "unclosed-fence" }
  | {
      readonly kind: "insert";
      readonly section: string;
      readonly offset: number;
      readonly text: string;
    } {
  if (markdown === undefined) {
    return {
      kind: "insert",
      section: LESSONS,
      offset: 0,
      text: `# Agent instructions\n\n## Lessons\n- ${rule}\n`,
    };
  }
  const lines = markdownLines(markdown);
  const needle = normalized(rule);
  if (
    lines.some(
      (line) =>
        line.prose &&
        normalized(line.text.replace(/^\s*(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/u, "")) === needle,
    )
  )
    return { kind: "duplicate" };

  const eol = /\r\n|\n|\r/u.exec(markdown)?.[0] ?? "\n";
  const selected = (name: string) =>
    lines.findIndex((line) => line.heading?.level === 2 && line.heading.name === name);
  const requestedIndex = selected(requestedSection);
  const index = requestedIndex < 0 ? selected(LESSONS) : requestedIndex;
  if (index >= 0) {
    const section = requestedIndex < 0 ? LESSONS : requestedSection;
    const contained = lines.slice(index + 1);
    const nextHeading = contained.findIndex((line) => line.heading !== undefined);
    const sectionLines = nextHeading < 0 ? contained : contained.slice(0, nextHeading);
    const last = sectionLines.findLast((line) => line.text.trim() !== "");
    const next = lines[(last === undefined ? index : lines.indexOf(last)) + 1];
    const offset = next?.offset ?? markdown.length;
    if (last?.fencedAfter === true) {
      return { kind: "unclosed-fence" };
    }
    const prefix = offset === 0 || /[\r\n]$/u.test(markdown.slice(0, offset)) ? "" : eol;
    return { kind: "insert", section, offset, text: `${prefix}- ${rule}${eol}` };
  }

  const last = lines.at(-1);
  if (last?.fencedAfter === true) {
    return { kind: "unclosed-fence" };
  }
  const prefix = markdown === "" ? "" : /[\r\n]$/u.test(markdown) ? eol : eol + eol;
  return {
    kind: "insert",
    section: LESSONS,
    offset: markdown.length,
    text: `${prefix}## Lessons${eol}- ${rule}${eol}`,
  };
}
