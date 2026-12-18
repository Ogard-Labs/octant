/**
 * bun scripts/retain-nightlies.ts              # read-only, with gh authenticated
 * bun scripts/retain-nightlies.ts --apply      # scheduled publication only
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { decodeAppUpdateFeed, decodeHeadlessBuildFeed } from "@octant/contracts/app-updates";
import {
  canonicalHeadlessReleaseBytes,
  canonicalReleaseBytes,
  canonicalReleaseBytesWithoutProduct,
} from "@octant/domain";
import { createFeedVerifier, type FeedVerifier } from "../apps/desktop/src/appUpdateFeed";

const repository = "Ogard-Labs/octant";
const workflow = ".github/workflows/release-nightly.yml";
const day = 86_400_000;
const tagPattern = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)-preview\.(\d{8})\.([1-9]\d*)$/;
const platforms = [
  ["darwin-arm64", "darwin-arm64.zip"],
  ["linux-x64", "linux-x64.AppImage"],
  ["win32-x64", "win32-x64-setup.exe"],
  ["linux-arm64", "linux-arm64.AppImage"],
] as const;
const headlessTargets = ["darwin-arm64", "linux-x64", "linux-arm64"] as const;
const optionalHeadlessTargets = ["win32-x64"] as const;

type Api = (path: string, mode?: "pages" | "asset" | "DELETE") => Buffer;
interface Input {
  readonly env: NodeJS.ProcessEnv;
  readonly now: number;
  readonly verifier: FeedVerifier;
  readonly api: Api;
  readonly apply?: boolean;
}

type Row = Readonly<Record<string, unknown>>;
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function row(value: unknown): Row {
  check(
    value !== null && typeof value === "object" && !Array.isArray(value),
    "Expected a GitHub object.",
  );
  return value as Row;
}

function rows(value: unknown): ReadonlyArray<Row> {
  check(Array.isArray(value), "Expected a GitHub list.");
  return value.map(row);
}

function pages(api: Api, path: string): ReadonlyArray<Row> {
  const list: unknown = JSON.parse(api(path + "?per_page=100", "pages").toString());
  check(Array.isArray(list) && list.length, "Missing GitHub pages.");
  return list.flatMap(rows);
}

function id(value: unknown): number {
  check(
    typeof value === "number" && Number.isSafeInteger(value) && value > 0,
    "Invalid GitHub ID.",
  );
  return value;
}

function time(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return NaN;
  const t = Date.parse(value);
  return Number.isFinite(t) && new Date(t).toISOString() === value.replace("Z", ".000Z") ? t : NaN;
}

function uploaded(asset: Row) {
  return (
    asset.state === "uploaded" &&
    typeof asset.size === "number" &&
    Number.isSafeInteger(asset.size) &&
    asset.size > 0 &&
    typeof asset.digest === "string" &&
    /^sha256:[a-f0-9]{64}$/.test(asset.digest)
  );
}

function verifyFeed(input: Input, asset: Row, mailbox: string) {
  const name = asset.name;
  check(
    typeof name === "string" &&
      /^[a-z0-9.-]+\.json$/.test(name) &&
      uploaded(asset) &&
      Number(asset.size) <= 65536,
    "Unexpected, incomplete or staged feed asset.",
  );
  const bytes = input.api("releases/assets/" + id(asset.id), "asset");
  check(
    bytes.length === asset.size &&
      "sha256:" + createHash("sha256").update(bytes).digest("hex") === asset.digest,
    "Feed bytes changed.",
  );
  const doc = row(JSON.parse(bytes.toString()));
  const unsigned = row(doc.release);
  if ("target" in unsigned) {
    const { release, signature } = decodeHeadlessBuildFeed(doc);
    check(
      mailbox === "feed-" + release.ring &&
        name === release.target + ".octant-headless.json" &&
        input.verifier.verify(canonicalHeadlessReleaseBytes(release), signature, release.ring),
      "Invalid headless feed.",
    );
    return release;
  }
  // Pre-product bridge and preview feeds sign exactly the old field set.
  const legacy = !("product" in unsigned);
  const { release, signature } = decodeAppUpdateFeed(
    legacy ? { ...doc, release: { ...unsigned, product: "octant" } } : doc,
  );
  const canonical = legacy
    ? canonicalReleaseBytesWithoutProduct(release)
    : canonicalReleaseBytes(release);
  const machine = release.platform + "-" + release.arch;
  const suffix = release.ring === "stable" ? ".json" : "." + release.product + ".json";
  check(
    mailbox === "feed-" + release.ring &&
      (legacy
        ? name === machine + ".json" || name === machine + ".preview-key.json"
        : name === machine + suffix) &&
      input.verifier.verify(canonical, signature, release.ring),
    "Invalid desktop feed.",
  );
  return release;
}

function inventory(input: Input) {
  const releases = new Map<string, Row>();
  const ids = new Set<number>();
  for (const release of pages(input.api, "releases")) {
    const tag = release.tag_name;
    check(
      typeof tag === "string" && tag && !releases.has(tag) && !ids.has(id(release.id)),
      "Ambiguous release inventory.",
    );
    releases.set(tag, release);
    ids.add(id(release.id));
  }
  const feeds = new Map<string, string>();
  const stamps: string[] = [];
  for (const [mailbox, box] of releases) {
    if (!mailbox.startsWith("feed-")) continue;
    check(
      box.draft === false && box.prerelease === true && Number.isFinite(time(box.published_at)),
      "Invalid feed mailbox.",
    );
    const files = pages(input.api, "releases/" + id(box.id) + "/assets");
    const listed = rows(box.assets);
    check(
      files.length > 0 &&
        files.length === listed.length &&
        files.every((file) =>
          listed.some((a) => a.id === file.id && a.name === file.name && a.digest === file.digest),
        ),
      "Empty or changing feed mailbox.",
    );
    for (const file of files) {
      const release = verifyFeed(input, file, mailbox);
      const tag = "v" + release.version;
      const target = releases.get(tag);
      const key = mailbox + "/" + file.name;
      check(
        !feeds.has(key) && target?.draft === false && Number.isFinite(time(target.published_at)),
        "Missing or ambiguous feed target.",
      );
      const base = "https://github.com/" + repository + "/releases/download/" + tag + "/";
      const match = rows(target.assets).filter(
        (a) =>
          typeof a.name === "string" &&
          /^[a-zA-Z0-9_.-]+$/.test(a.name) &&
          base + a.name === release.url &&
          uploaded(a) &&
          a.digest === "sha256:" + release.sha256,
      );
      check(match.length === 1, "Feed target URL or digest mismatch.");
      if ("platform" in release && release.product === "octant-nightly") {
        const platform = platforms.find(
          ([machine]) => machine === release.platform + "-" + release.arch,
        );
        check(
          release.ring === "preview" &&
            platform &&
            match[0]?.name === "Octant-Nightly-" + release.version + "-" + platform[1],
          "Wrong Nightly feed artifact.",
        );
      }
      feeds.set(key, tag);
      stamps.push([key, box.id, file.id, file.digest, tag, target.id, id(match[0]?.id)].join("/"));
    }
  }
  // The existing legacy files are permanent. A missing mailbox or file must
  // never silently narrow protection, including during a publisher's swap.
  for (const [machine] of platforms.slice(0, 2)) {
    for (const path of [
      "feed-preview/" + machine + ".json",
      "feed-preview/" + machine + ".preview-key.json",
      "feed-candidate/" + machine + ".octant.json",
      "feed-candidate/" + machine + ".preview-key.json",
    ])
      check(feeds.has(path), "Missing " + path);
  }
  if ([...releases.keys()].some((tag) => /^v\d+\.\d+\.\d+$/.test(tag)))
    check(
      platforms.every(([machine]) => feeds.has(`feed-stable/${machine}.json`)),
      "Missing stable feeds.",
    );
  const current = feeds.get("feed-preview/darwin-arm64.octant-nightly.json");
  check(
    current &&
      platforms.every(
        ([machine]) => feeds.get("feed-preview/" + machine + ".octant-nightly.json") === current,
      ),
    "Nightly platform feeds are incomplete or disagree.",
  );
  const headlessPreviewKeys = headlessTargets.map(
    (target) => `feed-preview/${target}.octant-headless.json`,
  );
  if (headlessPreviewKeys.some((key) => feeds.has(key))) {
    check(
      headlessPreviewKeys.every((key) => feeds.get(key) === current),
      "Nightly headless feeds are incomplete or disagree.",
    );
    for (const target of optionalHeadlessTargets) {
      const key = `feed-preview/${target}.octant-headless.json`;
      if (feeds.has(key)) {
        check(feeds.get(key) === current, "Nightly headless feeds are incomplete or disagree.");
      }
    }
  }
  return { releases, current, protectedTags: new Set(feeds.values()), feeds: stamps.sort() };
}

function scheduledRun(input: Input) {
  const e = input.env;
  check(
    e.GITHUB_ACTIONS === "true" &&
      e.GITHUB_REPOSITORY === repository &&
      e.GITHUB_REF === "refs/heads/main" &&
      e.GITHUB_EVENT_NAME === "schedule" &&
      e.GITHUB_WORKFLOW_REF === repository + "/" + workflow + "@refs/heads/main" &&
      e.GITHUB_JOB === "retention" &&
      e.GITHUB_RUN_ATTEMPT === "1" &&
      e.NIGHTLY_VERSION &&
      e.GITHUB_SHA &&
      e.GITHUB_RUN_ID &&
      e.GITHUB_RUN_NUMBER,
    "Apply requires the first attempt of the scheduled Nightly publication on main.",
  );
}

// Include every field that can change eligibility. Download counters can
// move between reads without changing the identity of an archive.
function identity(release: Row) {
  return JSON.stringify(release, [
    "id",
    "name",
    "tag_name",
    "body",
    "target_commitish",
    "draft",
    "prerelease",
    "immutable",
    "published_at",
    "updated_at",
    "author",
    "login",
    "assets",
    "size",
    "state",
    "digest",
    "uploader",
  ]);
}

function publishedNightly(release: Row, run: Row, tag: string, end: number) {
  const published = time(release.published_at);
  const updated = time(release.updated_at);
  const sha = release.target_commitish;
  const version = tag.slice(1);
  const started = time(run.created_at);
  if (
    run.path !== workflow ||
    run.event !== "schedule" ||
    run.head_branch !== "main" ||
    run.run_attempt !== 1 ||
    typeof sha !== "string" ||
    !/^[0-9a-f]{40}$/.test(sha) ||
    run.head_sha !== sha ||
    !(started <= published && published <= updated && updated <= end) ||
    new Date(published).toISOString().slice(0, 10).replaceAll("-", "") !== tagPattern.exec(tag)?.[1]
  )
    return false;

  if (
    release.draft !== false ||
    release.immutable !== false ||
    release.prerelease !== true ||
    release.name !== `Octant Nightly ${version} (preview)` ||
    row(release.author).login !== "github-actions[bot]" ||
    typeof release.body !== "string" ||
    !release.body.trimEnd().endsWith(`preview build of main at ${sha}. Not a stable release.`)
  )
    return false;
  const assets = rows(release.assets);
  const desktopNames = platforms.map(([, suffix]) => `Octant-Nightly-${version}-${suffix}`);
  const headlessNames = [
    ...headlessTargets.map((target) => `octant-${version}-${target}.tar.gz`),
    ...headlessTargets.map((target) => `octant-${version}-${target}.octant-headless.json`),
    `octant-${version}-install.sh`,
    `octant-${version}-install.sh.sha256`,
  ];
  const debNames = [
    `octant-headless_${version}_amd64.deb`,
    `octant-headless_${version}_amd64.deb.sha256`,
    `octant-headless_${version}_arm64.deb`,
    `octant-headless_${version}_arm64.deb.sha256`,
  ];
  const winHeadlessNames = [
    `octant-${version}-win32-x64.tar.gz`,
    `octant-${version}-win32-x64.octant-headless.json`,
    `octant-${version}-install.ps1`,
    `octant-${version}-install.ps1.sha256`,
  ];
  const expectedSets: ReadonlyArray<ReadonlyArray<string>> = [
    desktopNames,
    [...desktopNames, ...headlessNames],
    [...desktopNames, ...headlessNames, ...debNames],
    [...desktopNames, ...headlessNames, ...debNames, ...winHeadlessNames],
  ];
  const uniqueIds = new Set(assets.map((a) => id(a.id))).size;
  return expectedSets.some(
    (expected) =>
      assets.length === expected.length &&
      uniqueIds === expected.length &&
      expected.every((expectedName) =>
        assets.some(
          (a) =>
            a.name === expectedName &&
            uploaded(a) &&
            row(a.uploader).login === "github-actions[bot]" &&
            started <= time(a.updated_at) &&
            time(a.updated_at) <= end,
        ),
      ),
  );
}

function plan(input: Input) {
  const { api, env, now, apply } = input;
  const { releases, current, protectedTags, feeds } = inventory(input);
  // Only positive evidence from recent runs can qualify a build. Anything
  // older than this window, including expired Actions history, stays put.
  const runs = rows(
    row(JSON.parse(api("actions/workflows/release-nightly.yml/runs?per_page=100").toString()))
      .workflow_runs,
  );
  const pending = runs.some(
    (run) => run.status !== "completed" && (!apply || String(run.id) !== env.GITHUB_RUN_ID),
  );
  const rollbacks: string[] = [];
  let superseded = false;
  let remove: { readonly tag: string; readonly id: number; readonly identity: string } | undefined;
  let healthy = false;
  const ordered = [...releases]
    .filter(([tag, release]) => tagPattern.test(tag) && Number.isFinite(time(release.published_at)))
    .sort(([, a], [, b]) => time(b.published_at) - time(a.published_at));
  // A manual rollback or a pre-policy build can be live during a dry run.
  // Only a verified live publication can start a chain of successors.
  const unverified = () => ({
    current,
    rollbacks,
    feeds,
    remove: undefined,
    skip: "The live Nightly has no retention evidence.",
  });
  for (const [tag, release] of ordered) {
    if (!apply && !healthy && tag !== current) return unverified();
    const number = tagPattern.exec(tag)?.[2];
    const sha = release.target_commitish;
    const version = tag.slice(1);
    const run = runs.find((r) => String(r.run_number) === number);
    const active = apply && tag === current;
    const end = active ? now : time(run?.updated_at);
    if (!run || end > now || !publishedNightly(release, run, tag, end)) continue;
    if (active) {
      check(
        run.status === "in_progress" &&
          String(id(run.id)) === env.GITHUB_RUN_ID &&
          number === env.GITHUB_RUN_NUMBER &&
          version === env.NIGHTLY_VERSION &&
          sha === env.GITHUB_SHA &&
          now - time(run.created_at) < day,
        "Stale or mismatched publication.",
      );
    } else {
      if (run.status !== "completed" || run.conclusion !== "success") continue;
      if (tag !== current && rollbacks.length === 3 && now - end < 30 * day) continue;
      const jobs = rows(
        row(JSON.parse(api("actions/runs/" + id(run.id) + "/jobs?per_page=100").toString())).jobs,
      );
      // This successful job is the opt-in. A tag, a date, or a previously
      // successful release workflow alone cannot opt older releases in.
      if (
        !jobs.some(
          (j) => j.name === "Verify Nightly retention for " + tag && j.conclusion === "success",
        )
      )
        continue;
    }
    const ref = row(JSON.parse(api("git/ref/tags/" + tag).toString()));
    check(row(ref.object).type === "commit" && row(ref.object).sha === sha, "Nightly tag moved.");
    if (tag === current) {
      healthy = true;
      // The publication itself verified successfully. Give a queued rollback
      // priority over cleanup, including if it arrived during the recheck.
      if (pending)
        return {
          current,
          rollbacks,
          feeds,
          remove: undefined,
          skip: "Another Nightly or rollback is pending.",
        };
      continue;
    }
    check(healthy, "Live Nightly is older than another verified publication.");
    const keep = rollbacks.length < 3;
    if (keep) rollbacks.push(tag);
    // Keep a full grace period after a newer verified publication as well as
    // after upload. An extended publishing gap must not age out a live offer.
    if (
      !keep &&
      now - end >= 30 * day &&
      superseded &&
      !protectedTags.has(tag) &&
      ![...releases.values()].some((r) => typeof r.body === "string" && r.body.includes(tag))
    ) {
      remove = { tag, id: id(release.id), identity: identity(release) };
    }
    if (now - end >= 30 * day) superseded = true;
  }
  if (!apply && !healthy) return unverified();
  check(healthy, "The live Nightly lacks verified publication evidence.");
  return { current, rollbacks, feeds, remove, skip: undefined };
}

export function retainNightlies(input: Input) {
  if (input.apply) scheduledRun(input);
  const result = plan(input);
  if (input.apply && result.remove) {
    const checked = plan(input);
    if (checked.skip) return checked;
    check(JSON.stringify(checked) === JSON.stringify(result), "Retention evidence changed.");
    const path = "releases/" + result.remove.id;
    const last = row(JSON.parse(input.api(path).toString()));
    check(identity(last) === result.remove.identity, "Release changed.");
    input.api(path, "DELETE");
  }
  return result;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  check(
    args.length === 0 || (args.length === 1 && (args[0] === "--apply" || args[0] === "--dry-run")),
    "Usage: retain-nightlies.ts [--dry-run | --apply]",
  );
  const apply = args[0] === "--apply";
  if (apply) check(process.env.GH_TOKEN, "The scheduled job token is missing.");
  const result = retainNightlies({
    env: process.env,
    now: Date.now(),
    verifier: createFeedVerifier(),
    apply,
    api(path, mode) {
      const extra =
        mode === "pages"
          ? ["--paginate", "--slurp"]
          : mode === "asset"
            ? ["-H", "Accept: application/octet-stream"]
            : mode === "DELETE"
              ? ["--method", "DELETE"]
              : [];
      return execFileSync(
        "gh",
        ["api", "--hostname", "github.com", "repos/" + repository + "/" + path, ...extra],
        { timeout: 30000, maxBuffer: 32 * 1024 * 1024 },
      );
    },
  });
  const { current, feeds, rollbacks, remove, skip } = result;
  console.log(
    `Live ${current}, verified ${feeds.length} feeds, rollback releases ${rollbacks.join(", ") || "none yet"}.`,
  );
  console.log(
    remove
      ? `${apply ? "Removed" : "Would remove"} ${remove.tag} (release ${remove.id}).`
      : (skip ?? "No eligible release."),
  );
}
