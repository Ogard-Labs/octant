import { MAX_TRACKER_REFERENCES_PER_RESOLUTION, type TrackerReference } from "@octant/contracts";

/**
 * One recognized span inside a text run. `start`/`end` are string offsets so a
 * renderer can replace exactly the typed token without re-scanning.
 */
export interface TrackerReferenceSpan {
  readonly start: number;
  readonly end: number;
  readonly reference: TrackerReference;
}

// Keep these aligned with `GithubRepositoryOwner` / `GithubRepositoryName`.
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const NAME_PATTERN = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;
const TRACKER_KEY_IDENTITY = /^[A-Z][A-Z0-9]{1,9}-[0-9]+$/;

// GitHub form requires owner/name#number. A leading path separator is refused
// so a github.com URL fragment is not mistaken for a shorthand.
const GITHUB_CANDIDATE =
  /(?<![A-Za-z0-9_.\-/])([A-Za-z0-9-]{1,39})\/([A-Za-z0-9_.-]{1,100})#([1-9][0-9]{0,8})(?![A-Za-z0-9_])/g;

// Tracker-key form is `#?[A-Z][A-Z0-9]{1,9}-[0-9]+`. Bare `#123` is excluded
// because it is already the `#thread` mention token: unmatched `#text` stays
// ordinary text, and stealing `#123` would reopen or suppress that typeahead.
const TRACKER_KEY_CANDIDATE =
  /(?<![A-Za-z0-9._#/[\]-])(#?[A-Z][A-Z0-9]{1,9}-[0-9]+)(?![A-Za-z0-9_])/g;

/**
 * Scan a text run for tracker-reference spans. The grammar is conservative on
 * purpose: `#thread` mentions already own unmatched `#text`, so this recognizer
 * never claims a bare `#123` or a `#word` without a team-prefix form.
 */
export function recognizeTrackerReferences(text: string): ReadonlyArray<TrackerReferenceSpan> {
  if (text.length === 0) return [];
  const spans: TrackerReferenceSpan[] = [];
  collectGithubSpans(text, spans);
  collectTrackerKeySpans(text, spans);
  spans.sort((left, right) => left.start - right.start);
  return spans.slice(0, MAX_TRACKER_REFERENCES_PER_RESOLUTION);
}

function collectGithubSpans(text: string, spans: TrackerReferenceSpan[]): void {
  for (const match of text.matchAll(GITHUB_CANDIDATE)) {
    const raw = match[0];
    const owner = match[1];
    const name = match[2];
    const numberText = match[3];
    const start = match.index;
    if (
      owner === undefined ||
      name === undefined ||
      numberText === undefined ||
      start === undefined
    ) {
      continue;
    }
    if (!OWNER_PATTERN.test(owner) || !NAME_PATTERN.test(name)) continue;
    const number = Number.parseInt(numberText, 10);
    if (!Number.isSafeInteger(number) || number < 1) continue;
    const reference: TrackerReference = {
      patternKind: "github-issue-or-pull",
      raw,
      owner,
      name,
      number,
    };
    spans.push({ start, end: start + raw.length, reference });
  }
}

function collectTrackerKeySpans(text: string, spans: TrackerReferenceSpan[]): void {
  for (const match of text.matchAll(TRACKER_KEY_CANDIDATE)) {
    const raw = match[0];
    const start = match.index;
    if (start === undefined) continue;
    const end = start + raw.length;
    if (overlaps(spans, start, end)) continue;
    const key = raw.startsWith("#") ? raw.slice(1) : raw;
    if (!TRACKER_KEY_IDENTITY.test(key)) continue;
    const reference: TrackerReference = {
      patternKind: "tracker-key",
      raw,
      key,
    };
    spans.push({ start, end, reference });
  }
}

function overlaps(spans: ReadonlyArray<TrackerReferenceSpan>, start: number, end: number): boolean {
  return spans.some((span) => start < span.end && end > span.start);
}

export interface PullRequestUrlMatch {
  readonly owner: string;
  readonly name: string;
  readonly number: number;
}

export type PullRequestTextReference =
  | {
      readonly kind: "url";
      readonly start: number;
      readonly end: number;
      readonly raw: string;
      readonly owner: string;
      readonly name: string;
      readonly number: number;
    }
  | {
      readonly kind: "qualified";
      readonly start: number;
      readonly end: number;
      readonly raw: string;
      readonly owner: string;
      readonly name: string;
      readonly number: number;
    }
  | {
      readonly kind: "number";
      readonly start: number;
      readonly end: number;
      readonly raw: string;
      readonly number: number;
    };

export interface KnownPullRequestTextScope {
  /** Lowercase `owner/name` repositories connected to active checkout Projects. */
  readonly connectedRepositories: ReadonlySet<string>;
  /** Pull request numbers Octant already holds locally for the thread's Project. */
  readonly knownNumbers: ReadonlySet<number>;
  /** Lowercase `owner/name#number` pull requests Octant already holds locally. */
  readonly knownQualified?: ReadonlySet<string>;
}

const PR_URL_CANDIDATE =
  /https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9_.-]{1,100})\/pull\/([1-9][0-9]{0,8})(?:\/[^\s)>\]"']*)?(?:\?[^\s)>\]"']*)?(?:#[^\s)>\]"']*)?/gi;

const BARE_NUMBER_CANDIDATE = /(?<![A-Za-z0-9_./#[\]-])#([1-9][0-9]{0,8})(?![A-Za-z0-9_-])/g;

/**
 * Parses a GitHub pull request URL (including sub-pages such as `/files`,
 * query strings, and fragments) on github.com, or on the one other host given.
 * Rejects every other host, issue URLs, and invalid repository names.
 */
export function parseGithubPullRequestUrl(
  href: string,
  expectedHost = "github.com",
): PullRequestUrlMatch | undefined {
  let parsed: URL;
  try {
    parsed = new URL(href);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
  const expected = expectedHost.toLowerCase();
  const host = expected === "github.com" ? parsed.hostname.toLowerCase() : parsed.host;
  if (host !== expected && !(expected === "github.com" && host === "www.github.com")) {
    return undefined;
  }
  const segments = parsed.pathname.split("/").filter((segment) => segment.length > 0);
  const [owner, name, kind, numberText] = segments;
  if (
    owner === undefined ||
    name === undefined ||
    kind !== "pull" ||
    numberText === undefined ||
    !/^[1-9][0-9]{0,8}$/.test(numberText)
  ) {
    return undefined;
  }
  if (!OWNER_PATTERN.test(owner) || !NAME_PATTERN.test(name)) return undefined;
  const number = Number.parseInt(numberText, 10);
  if (!Number.isSafeInteger(number) || number < 1) return undefined;
  return { owner, name, number };
}

/**
 * Recognises a GitHub pull request URL only when its repository belongs to a
 * connected Project. Any other GitHub URL stays an ordinary link.
 */
export function parseConnectedGithubPullRequestUrl(
  href: string,
  connectedRepositories: ReadonlySet<string>,
): PullRequestUrlMatch | undefined {
  const match = parseGithubPullRequestUrl(href);
  if (match === undefined) return undefined;
  const key = `${match.owner}/${match.name}`.toLowerCase();
  return connectedRepositories.has(key) ? match : undefined;
}

/**
 * Recognises pull request mentions in rendered thread text strictly from what
 * Octant already holds locally:
 * - A GitHub pull request URL whose repository is connected to a Project.
 * - `owner/name#number` when Octant already holds that pull request.
 * - Bare `#number` only when Octant already holds that number for the thread's
 *   Project; unknown numbers and `#thread` tokens stay ordinary text.
 */
export function recognizePullRequestTextReferences(
  text: string,
  known: KnownPullRequestTextScope,
): ReadonlyArray<PullRequestTextReference> {
  if (text.length === 0) return [];
  const spans: PullRequestTextReference[] = [];
  const overlapsAny = (start: number, end: number) =>
    spans.some((span) => start < span.end && end > span.start);

  for (const match of text.matchAll(PR_URL_CANDIDATE)) {
    const raw = stripTrailingSentencePunctuation(match[0]);
    const start = match.index;
    if (start === undefined || raw.length === 0) continue;
    const parsed = parseConnectedGithubPullRequestUrl(raw, known.connectedRepositories);
    if (parsed === undefined) continue;
    const end = start + raw.length;
    if (overlapsAny(start, end)) continue;
    spans.push({
      kind: "url",
      start,
      end,
      raw,
      owner: parsed.owner,
      name: parsed.name,
      number: parsed.number,
    });
  }

  for (const match of text.matchAll(GITHUB_CANDIDATE)) {
    const raw = match[0];
    const owner = match[1];
    const name = match[2];
    const numberText = match[3];
    const start = match.index;
    if (
      owner === undefined ||
      name === undefined ||
      numberText === undefined ||
      start === undefined
    ) {
      continue;
    }
    if (!OWNER_PATTERN.test(owner) || !NAME_PATTERN.test(name)) continue;
    const number = Number.parseInt(numberText, 10);
    if (!Number.isSafeInteger(number) || number < 1) continue;
    const repoKey = `${owner}/${name}`.toLowerCase();
    const prKey = `${repoKey}#${String(number)}`;
    const isKnown =
      known.knownQualified !== undefined
        ? known.knownQualified.has(prKey)
        : known.connectedRepositories.has(repoKey) && known.knownNumbers.has(number);
    if (!isKnown) continue;
    const end = start + raw.length;
    if (overlapsAny(start, end)) continue;
    spans.push({ kind: "qualified", start, end, raw, owner, name, number });
  }

  if (known.knownNumbers.size > 0) {
    for (const match of text.matchAll(BARE_NUMBER_CANDIDATE)) {
      const raw = match[0];
      const numberText = match[1];
      const start = match.index;
      if (numberText === undefined || start === undefined) continue;
      const number = Number.parseInt(numberText, 10);
      if (!Number.isSafeInteger(number) || !known.knownNumbers.has(number)) continue;
      const end = start + raw.length;
      if (overlapsAny(start, end)) continue;
      spans.push({ kind: "number", start, end, raw, number });
    }
  }

  spans.sort((left, right) => left.start - right.start);
  return spans.slice(0, MAX_TRACKER_REFERENCES_PER_RESOLUTION);
}

const TRAILING_SENTENCE_PUNCTUATION = new Set([".", ",", ";", ":", "!", "?"]);

function stripTrailingSentencePunctuation(raw: string): string {
  let end = raw.length;
  while (end > 0 && TRAILING_SENTENCE_PUNCTUATION.has(raw[end - 1] ?? "")) {
    end -= 1;
  }
  return end === raw.length ? raw : raw.slice(0, end);
}
