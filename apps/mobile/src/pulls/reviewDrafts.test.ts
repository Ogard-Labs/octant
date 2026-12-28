import { pullRequestRef } from "../inbox/keptPages";
import { describe, expect, it } from "vitest";
import { KEPT_DRAFT_MAX_AGE_MS, KEPT_DRAFT_MAX_BYTES } from "../inbox/keptDrafts";
import { createReviewDrafts, emptyReview, reviewScope, reviewOnHead } from "./reviewDrafts";

const pairing = { hostId: "studio", hostKeyFingerprint: "computer", keyId: "phone" };
const target = { projectId: "project", repositoryOwner: "org", repositoryName: "repo", number: 4 };
const scope = reviewScope(pairing, { hostId: pairing.hostId, target });
const head = "a".repeat(40);
const review = {
  ...emptyReview(head, 12),
  tab: "changes" as const,
  path: "src/main.ts",
  reviewed: ["a.ts", "b.ts"],
  hideReviewed: true,
  replies: [
    { id: "thread-1", body: "First" },
    { id: "thread-2", body: "Second" },
  ],
  comment: "Comment",
  note: { headSha: head, body: "Review" },
  editor: {
    path: "src/main.ts",
    side: "RIGHT" as const,
    line: 47,
    text: "+one",
    body: "Half written",
    headSha: head,
  },
};

function phone() {
  let text: string | undefined;
  let time = 1000;
  const sealed = {
    load: async () => text ?? null,
    keep: async (next: string | undefined) => {
      text = next;
    },
  };
  return {
    open: async () => {
      const store = createReviewDrafts(sealed, () => time);
      await store.setPairings([pairing]);
      return store;
    },
    advance: () => {
      time += KEPT_DRAFT_MAX_AGE_MS + 1;
    },
    text: () => text,
  };
}

describe("unfinished pull request reviews", () => {
  it("reopens the right revision and line with all unsent words, exposing only routing and counts to search", async () => {
    const device = phone();
    const first = await device.open();
    first.save(scope, review);
    const scroll = { offset: 405, anchor: { key: "43", offset: 7 } };
    first.fileScroll(scope, head, review.path).keep({ scroll });
    await first.flush();

    const restored = await device.open();
    expect(restored.read(scope)).toMatchObject(review);
    expect(restored.fileScroll(scope, head, review.path).read().scroll).toEqual(scroll);
    expect(restored.fileScroll(scope, "other", review.path).read().scroll).toEqual({ offset: 0 });
    expect(restored.resumes()).toMatchObject([
      { pullRequest: { hostId: "studio", target }, reviewed: 2, total: 12, drafts: 5 },
    ]);
    expect(JSON.stringify(restored.resumes())).not.toContain("Half written");
    for (const other of [{ number: 5 }, { repositoryName: "another" }, { projectId: "other" }]) {
      expect(
        restored.read(reviewScope(pairing, { hostId: "studio", target: { ...target, ...other } })),
      ).toBeUndefined();
    }
    expect(
      restored.read(reviewScope(pairing, { hostId: "studio", target, forgeHost: "other.example" })),
    ).toBeUndefined();
  });

  it("drops the old revision's reading position and checks while keeping words anchored to the old commit", () => {
    const next = reviewOnHead(review, "new", [{ path: review.path }]);
    expect(next).toMatchObject({
      headSha: "new",
      previousHead: head,
      total: 1,
      reviewed: [],
      hideReviewed: false,
      scrolls: {},
      note: review.note,
      replies: review.replies,
    });
    expect(next.lines).toEqual([]);
    expect(next.editor).toEqual(review.editor);
    expect(reviewOnHead(review, "new", []).path).toBeUndefined();
  });

  it("forgets rejected, replaced or expired pairings, including an old screen still trying to write", async () => {
    for (const hosts of [
      [],
      [{ ...pairing, hostKeyFingerprint: "other" }],
      [{ ...pairing, keyId: "other" }],
    ]) {
      const device = phone();
      const store = await device.open();
      store.save(scope, review);
      await store.flush();
      await store.setPairings(hosts);
      store.save(scope, review);
      await store.flush();
      expect(store.resumes()).toEqual([]);
      expect(device.text()).toBeUndefined();
    }
    const device = phone();
    const store = await device.open();
    store.save(scope, review);
    await store.flush();
    device.advance();
    expect((await device.open()).resumes()).toEqual([]);
    expect(device.text()).toBeUndefined();
  });

  it("honours a refusal that reaches the screen before the locked phone's file opens", async () => {
    const device = phone();
    const store = await device.open();
    store.save(scope, review);
    await store.flush();
    const pending = Promise.withResolvers<string | null>();
    const restarted = createReviewDrafts(
      { load: () => pending.promise, keep: async () => undefined },
      () => 1000,
    );
    const loaded = restarted.setPairings([pairing]);
    restarted.forget(scope);
    pending.resolve(device.text() ?? null);
    await loaded;
    expect(restarted.resumes()).toEqual([]);
  });

  it("keeps oversized or secret-shaped drafts only in memory and removes the older saved copy", async () => {
    for (const comment of [
      "x".repeat(KEPT_DRAFT_MAX_BYTES),
      "use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCD",
    ]) {
      const device = phone();
      const store = await device.open();
      store.save(scope, review);
      await store.flush();
      store.save(scope, { ...review, comment });
      await store.flush();
      expect(store.read(scope)?.comment).toBe(comment);
      expect(device.text()).toBeUndefined();
    }
  });
});

it("restores GitLab draft routes separately from a pull request with the same coordinates", async () => {
  const device = phone();
  const first = await device.open();
  const gitlab = reviewScope(pairing, {
    hostId: pairing.hostId,
    forgeHost: "gitlab.example.org",
    target: { ...target, forge: "gitlab" },
  });
  first.save(gitlab, review);
  await first.flush();
  const restored = await device.open();
  expect(restored.read({ ...gitlab, target })).toBeUndefined();
  expect(restored.resumes()[0]?.pullRequest.target.forge).toBe("gitlab");
  expect(pullRequestRef(gitlab.target)).not.toBe(pullRequestRef(target));
});
