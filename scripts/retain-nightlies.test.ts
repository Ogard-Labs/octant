import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { canonicalReleaseBytesWithoutProduct } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { createFeedVerifier } from "../apps/desktop/src/appUpdateFeed";
import { retainNightlies } from "./retain-nightlies";
import {
  buildHeadlessRelease,
  buildRelease,
  generateFeedKeyPair,
  sha256Hex,
  signFeed,
  signHeadlessFeed,
} from "./sign-update-feed";

const keys = generateFeedKeyPair();
const verifier = createFeedVerifier({
  preview: [keys.publicKey],
  candidate: [keys.publicKey],
  stable: [keys.publicKey],
});
const now = Date.parse("2027-03-10T12:00:00Z");
const day = 86_400_000;
const repo = "Ogard-Labs/octant";
const bot = { login: "github-actions[bot]" };
const timestamp = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
function firstOf<T>(items: ReadonlyArray<T>) {
  const first = items[0];
  if (!first) throw Error("Expected a fixture item.");
  return first;
}
const machines = ["darwin-arm64", "linux-x64", "win32-x64", "linux-arm64"];
const suffixes = [
  "darwin-arm64.zip",
  "linux-x64.AppImage",
  "win32-x64-setup.exe",
  "linux-arm64.AppImage",
];

function fixture(nextAge = 32) {
  let id = 100;
  const documents = new Map<number, Buffer>();
  const asset = (name: string, time: string, data = Buffer.from(name)) => ({
    id: ++id,
    name,
    size: data.length,
    state: "uploaded",
    digest: "sha256:" + sha256Hex(data),
    uploader: bot,
    updated_at: time,
  });
  function nightly(n: number, age: number) {
    const published = timestamp(now - age * day - 3600000);
    const sha = String(n).padStart(40, "0");
    const version = "1.0.0-preview." + published.slice(0, 10).replaceAll("-", "") + "." + n;
    return {
      id: n,
      name: "Octant Nightly " + version + " (preview)",
      tag_name: "v" + version,
      body: "preview build of main at " + sha + ". Not a stable release.",
      author: bot,
      prerelease: true,
      draft: false,
      immutable: false,
      published_at: published,
      updated_at: published,
      target_commitish: sha,
      assets: suffixes.map((suffix) =>
        asset("Octant-Nightly-" + version + "-" + suffix, published),
      ),
    };
  }
  const old = nightly(1, 45);
  const next = nightly(2, nextAge);
  const first = nightly(3, 24);
  const second = nightly(4, 20);
  const third = nightly(5, 10);
  const current = nightly(6, 0);
  const history = [current, third, second, first, next, old];
  const evidence = new Set(history.map((r) => r.id));
  const runs = history.map((r) => ({
    id: r.id + 1000,
    run_number: r.id,
    event: "schedule",
    head_branch: "main",
    run_attempt: 1,
    status: r === current ? "in_progress" : "completed",
    conclusion: r === current ? null : "success",
    head_sha: r.target_commitish,
    path: ".github/workflows/release-nightly.yml",
    created_at: timestamp(Date.parse(r.published_at) - 60000),
    updated_at: timestamp(Date.parse(r.published_at) + 60000),
  }));
  const mailbox = (ring: string) => ({
    ...nightly(++id, 80),
    tag_name: "feed-" + ring,
    assets: Array<ReturnType<typeof asset>>(),
  });
  const preview = mailbox("preview");
  const candidate = mailbox("candidate");
  const legacy = nightly(88, 80);
  legacy.name = legacy.name.replace(" Nightly", "");
  legacy.assets = legacy.assets.map((a) => ({ ...a, name: a.name.replace("-Nightly", "") }));
  const octant = nightly(89, 75);
  octant.tag_name = octant.tag_name.replace("preview", "candidate");
  octant.name = octant.name.replace(" Nightly", "").replaceAll("preview", "candidate");
  octant.assets = octant.assets.map((a) => ({
    ...a,
    name: a.name.replace("-Nightly", "").replace("preview", "candidate"),
  }));
  const releases = [...history, legacy, octant, candidate, preview];
  function add(box: typeof preview, name: string, doc: unknown) {
    const bytes = Buffer.from(JSON.stringify(doc));
    const feed = asset(name, current.published_at, bytes);
    box.assets.push(feed);
    documents.set(feed.id, bytes);
    return feed;
  }
  function feed(
    box: typeof preview,
    name: string,
    target: typeof old,
    index: number,
    legacyShape = false,
  ) {
    const file = target.assets.at(index);
    const [platform, arch] = (machines.at(index) ?? "").split("-");
    if (!file || !platform || !arch) throw Error("unknown machine");
    const ring = box === preview ? "preview" : "candidate";
    const input = {
      version: target.tag_name.slice(1),
      ring,
      flavor: target.name.startsWith("Octant Nightly") ? "nightly" : "stable",
      platform,
      arch,
      sha256: file.digest.slice(7),
      releasedAt: new Date(Date.parse(target.published_at)).toISOString(),
      url: "https://github.com/" + repo + "/releases/download/" + target.tag_name + "/" + file.name,
    } as const;
    if (!legacyShape) return add(box, name, signFeed(buildRelease(input), keys.privateKey));
    // Legacy preview feeds predate the app field and the candidate-only signer.
    const { product: _product, ...unnamed } = buildRelease({
      ...input,
      ring: "candidate",
      flavor: "stable",
    });
    const release = { ...unnamed, ring: input.ring };
    const key = createPrivateKey({
      key: Buffer.from(keys.privateKey, "base64"),
      format: "der",
      type: "pkcs8",
    });
    return add(box, name, {
      schemaVersion: 1,
      release,
      signature: sign(null, canonicalReleaseBytesWithoutProduct(release), key).toString("base64"),
    });
  }
  for (const [i, machine] of machines.entries()) {
    feed(preview, machine + ".octant-nightly.json", current, i);
    if (i < 2) {
      feed(preview, machine + ".json", legacy, i, true);
      feed(preview, machine + ".preview-key.json", legacy, i, true);
      feed(candidate, machine + ".octant.json", octant, i);
      feed(candidate, machine + ".preview-key.json", octant, i, true);
    }
  }
  function headless() {
    const version = octant.tag_name.slice(1);
    const file = asset("octant-" + version + "-linux-arm64.tar.gz", octant.published_at);
    octant.assets.push(file);
    add(
      candidate,
      "linux-arm64.octant-headless.json",
      signHeadlessFeed(
        buildHeadlessRelease({
          version,
          target: "linux-arm64",
          ring: "candidate",
          sha256: file.digest.slice(7),
          releasedAt: new Date(now).toISOString(),
          url: `https://github.com/${repo}/releases/download/${octant.tag_name}/${file.name}`,
        }),
        keys.privateKey,
      ),
    );
  }
  function addNightlyHeadless(target: typeof current, publishFeeds = false) {
    const version = target.tag_name.slice(1);
    const targets = ["darwin-arm64", "linux-x64", "linux-arm64"] as const;
    for (const t of targets) {
      const file = asset(`octant-${version}-${t}.tar.gz`, target.published_at);
      target.assets.push(file);
      const listingDoc = signHeadlessFeed(
        buildHeadlessRelease({
          version,
          target: t,
          ring: "preview",
          sha256: file.digest.slice(7),
          releasedAt: new Date(now).toISOString(),
          url: `https://github.com/${repo}/releases/download/${target.tag_name}/${file.name}`,
        }),
        keys.privateKey,
      );
      target.assets.push(
        asset(
          `octant-${version}-${t}.octant-headless.json`,
          target.published_at,
          Buffer.from(JSON.stringify(listingDoc)),
        ),
      );
      if (publishFeeds) add(preview, `${t}.octant-headless.json`, listingDoc);
    }
    target.assets.push(asset(`octant-${version}-install.sh`, target.published_at));
    target.assets.push(asset(`octant-${version}-install.sh.sha256`, target.published_at));
  }
  const env: NodeJS.ProcessEnv = {
    GITHUB_ACTIONS: "true",
    GITHUB_REPOSITORY: repo,
    GITHUB_REF: "refs/heads/main",
    GITHUB_EVENT_NAME: "schedule",
    GITHUB_WORKFLOW_REF: repo + "/.github/workflows/release-nightly.yml@refs/heads/main",
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_JOB: "retention",
    GITHUB_SHA: current.target_commitish,
    GITHUB_RUN_NUMBER: String(current.id),
    GITHUB_RUN_ID: String(current.id + 1000),
    NIGHTLY_VERSION: current.tag_name.slice(1),
  };
  let reads = 0;
  const deletes: string[] = [];
  const json = (data: unknown) => Buffer.from(JSON.stringify(data));
  function run(apply = false, onRecheck = () => {}, onFinal = () => {}) {
    return retainNightlies({
      now,
      verifier,
      env,
      ...(apply ? { apply } : {}),
      api(path, mode) {
        if (mode === "DELETE") {
          deletes.push(path);
          return Buffer.alloc(0);
        }
        if (path === "releases?per_page=100") {
          if (++reads === 2) onRecheck();
          return json([releases.slice(0, 6), releases.slice(6)]);
        }
        if (path === "actions/workflows/release-nightly.yml/runs?per_page=100")
          return json({
            workflow_runs: apply
              ? runs
              : runs.map((r) => ({ ...r, status: "completed", conclusion: "success" })),
          });
        for (const release of releases) {
          if (path === "releases/" + release.id + "/assets?per_page=100")
            return json([release.assets]);
          if (path === "releases/" + release.id) {
            onFinal();
            return json(release);
          }
          if (path === "git/ref/tags/" + release.tag_name)
            return json({ object: { type: "commit", sha: release.target_commitish } });
          if (path === "actions/runs/" + (release.id + 1000) + "/jobs?per_page=100")
            return json({
              jobs: evidence.has(release.id)
                ? [
                    {
                      name: "Verify Nightly retention for " + release.tag_name,
                      conclusion: "success",
                    },
                  ]
                : [],
            });
        }
        for (const [id, doc] of documents) if (path === "releases/assets/" + id) return doc;
        throw new Error("Unexpected request " + path);
      },
    });
  }
  return {
    run,
    old,
    first,
    second,
    third,
    current,
    preview,
    candidate,
    legacy,
    octant,
    env,
    deletes,
    documents,
    feed,
    headless,
    addNightlyHeadless,
    activeRun: firstOf(runs),
    oldRun: firstOf(runs.slice(-1)),
    evidence,
  };
}

describe("Nightly retention", () => {
  it("plans without writing and can remove only the oldest verified release by ID", () => {
    const f = fixture();
    f.headless();
    f.feed(f.candidate, "darwin-arm64.json", f.octant, 0, true);
    const plan = f.run();
    expect(plan.feeds).toHaveLength(14);
    expect(plan.rollbacks).toEqual([f.third.tag_name, f.second.tag_name, f.first.tag_name]);
    expect(plan.remove?.tag).toBe(f.old.tag_name);
    expect(f.deletes).toEqual([]);
    f.run(true);
    expect(f.deletes).toEqual(["releases/" + f.old.id]);
  });

  it("protects live releases that predate the first scheduled verification in a dry run", () => {
    const f = fixture();
    f.evidence.delete(f.current.id);
    expect(f.run()).toMatchObject({ current: f.current.tag_name, remove: undefined });
    expect(f.deletes).toEqual([]);
  });

  it("skips cleanup when a rollback queues before either inventory", () => {
    for (const beforeFirst of [true, false]) {
      const f = fixture();
      const queue = () => {
        f.oldRun.status = "queued";
        f.oldRun.event = "workflow_dispatch";
      };
      if (beforeFirst) queue();
      expect(f.run(true, queue).remove).toBeUndefined();
      expect(f.deletes).toEqual([]);
    }
  });

  it("waits a full 30 days after a verified successor even when an old build was live for weeks", () => {
    const f = fixture(29);
    expect(f.run(true).remove).toBeUndefined();
    expect(f.deletes).toEqual([]);
  });

  it("keeps the three last verified rollbacks even across a long publication gap", () => {
    const f = fixture();
    f.evidence.delete(f.first.id);
    f.evidence.delete(f.second.id);
    expect(f.run(true).remove).toBeUndefined();
    expect(f.deletes).toEqual([]);
  });

  type Fixture = ReturnType<typeof fixture>;
  const protectedCases: Record<string, (f: Fixture) => void> = {
    draft: (f) => {
      f.old.draft = true;
    },
    immutable: (f) => {
      f.old.immutable = true;
    },
    stable: (f) => {
      f.old.prerelease = false;
    },
    foreign: (f) => {
      f.old.author = { login: "another" };
    },
    "public download": (f) => {
      f.old.assets.push({ ...firstOf(f.legacy.assets), name: "Octant-darwin-arm64.dmg" });
    },
    partial: (f) => {
      f.old.assets.pop();
    },
    legacy: (f) => {
      f.old.assets = f.legacy.assets;
    },
    "pre-policy": (f) => {
      f.evidence.delete(f.old.id);
    },
    failed: (f) => {
      f.oldRun.conclusion = "failure";
    },
    edited: (f) => {
      f.old.updated_at = timestamp(now);
    },
    "rollback source": (f) => {
      f.first.body = `preview build of ${f.old.tag_name} at ${f.old.target_commitish}. Not a stable release.`;
    },
    "bad date": (f) => {
      f.old.tag_name = "v1.0.0-preview.20270230.1";
    },
    "wrong SHA": (f) => {
      f.old.target_commitish = f.current.target_commitish;
    },
    "missing digest": (f) => {
      firstOf(f.old.assets).digest = "";
    },
  };
  it.each(Object.entries(protectedCases))("never removes a %s release", (_, change) => {
    const f = fixture();
    change(f);
    f.run(true);
    expect(f.deletes).toEqual([]);
  });

  it("protects an older signed feed target even outside the current platform set", () => {
    const f = fixture();
    f.feed(f.preview, "win32-x64.preview-key.json", f.old, 2, true);
    f.run(true);
    expect(f.deletes).not.toContain("releases/" + f.old.id);
  });

  const refusals: Record<string, (f: Fixture) => void> = {
    "partial feed": (f) => {
      f.preview.assets.pop();
    },
    "missing mailbox": (f) => {
      f.candidate.tag_name = "missing";
    },
    "invalid signature": (f) => {
      const file = firstOf(f.preview.assets);
      const doc = JSON.parse(String(f.documents.get(file.id)));
      doc.signature = "A".repeat(86) + "==";
      const bytes = Buffer.from(JSON.stringify(doc));
      f.documents.set(file.id, bytes);
      file.digest = "sha256:" + sha256Hex(bytes);
    },
    "wrong digest": (f) => {
      firstOf(f.legacy.assets).digest = "sha256:" + "b".repeat(64);
    },
    "staged asset": (f) => {
      firstOf(f.preview.assets).name += ".next-1";
    },
    "stale publication": (f) => {
      f.activeRun.created_at = timestamp(now - 2 * day);
    },
    rerun: (f) => {
      f.env.GITHUB_RUN_ATTEMPT = "2";
    },
    "manual dispatch": (f) => {
      f.env.GITHUB_EVENT_NAME = "workflow_dispatch";
    },
    "wrong repository": (f) => {
      f.env.GITHUB_REPOSITORY = "someone/fork";
    },
    "wrong version": (f) => {
      f.env.NIGHTLY_VERSION = f.old.tag_name.slice(1);
    },
    "unreadable feed": (f) => {
      f.documents.clear();
    },
  };
  it.each(Object.entries(refusals))("refuses cleanup for %s", (_, change) => {
    const f = fixture();
    change(f);
    expect(() => f.run(true)).toThrow();
    expect(f.deletes).toEqual([]);
  });

  it("aborts when a release or mailbox changes before deletion", () => {
    for (const change of ["feed", "release", "rollback"]) {
      const f = fixture();
      expect(() =>
        f.run(true, () => {
          if (change === "feed") f.feed(f.preview, "win32-x64.preview-key.json", f.old, 2, true);
          if (change === "release") f.old.id = 999;
          if (change === "rollback") f.evidence.delete(f.third.id);
        }),
      ).toThrow();
      expect(f.deletes).toEqual([]);
    }
  });

  it("refuses a new public asset added after the last inventory", () => {
    const f = fixture();
    expect(() =>
      f.run(true, undefined, () => {
        f.old.assets.push({ ...firstOf(f.old.assets), name: "Octant-darwin-arm64.dmg" });
      }),
    ).toThrow(/Release changed/);
    expect(f.deletes).toEqual([]);
  });

  it("follows successful scheduled main publication in the same concurrency group", () => {
    const workflow = readFileSync(
      new URL("../.github/workflows/release-nightly.yml", import.meta.url),
      "utf8",
    );
    const job = workflow.split("\n  retention:\n")[1];
    expect(workflow).toContain("group: release-preview");
    expect(job).toContain("needs: [decide, release]");
    expect(job).toContain("needs.release.result == 'success'");
    expect(job).toContain("github.event_name == 'schedule'");
    expect(job).toContain("github.ref == 'refs/heads/main'");
    expect(job).toContain("Verify Nightly retention for v${{ needs.decide.outputs.version }}");
    expect(job).toContain("persist-credentials: false");
    expect(job).not.toMatch(/secrets\.|source_commit|rollback_ref|environment:/);
    expect(job).toContain("bun scripts/retain-nightlies.ts --apply");
  });

  it("retains and expires Nightly releases that carry headless archives, per-version listings and installer assets", () => {
    const f = fixture();
    f.addNightlyHeadless(f.current, true);
    f.addNightlyHeadless(f.old, false);
    const plan = f.run();
    expect(plan.remove?.tag).toBe(f.old.tag_name);
    expect(
      plan.feeds.some((stamp) => stamp.startsWith("feed-preview/linux-x64.octant-headless.json/")),
    ).toBe(true);
  });

  it("refuses cleanup when Nightly headless feeds are incomplete or point to an older tag", () => {
    const f = fixture();
    f.addNightlyHeadless(f.current, true);
    f.preview.assets = f.preview.assets.filter(
      (a) => a.name !== "linux-arm64.octant-headless.json",
    );
    expect(() => f.run()).toThrow(/Nightly headless feeds are incomplete or disagree/);
  });
});
