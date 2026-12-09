import { describe, expect, it } from "vitest";
import {
  foldWebhookDeliveries,
  webhookReplayKey,
  readWebhookExpression,
  readWebhookRoutineRules,
  webhookDeliveryMatches,
  webhookFoldKey,
  WEBHOOK_BODY_MAX_NESTING,
  type WebhookRequest,
} from "./webhookRoutineRules";

const pullRequest: WebhookRequest = {
  contentType: "application/json",
  headers: { "x-github-event": "pull_request" },
  query: {},
  body: JSON.stringify({
    action: "opened",
    pull_request: { title: "Add a theme", draft: false, number: 7 },
    labels: [{ name: "bug" }, { name: "ui" }],
  }),
};

function matches(conditions: ReadonlyArray<string>, request: WebhookRequest = pullRequest) {
  const reading = readWebhookRoutineRules(
    Object.fromEntries(conditions.map((condition, index) => [`when-${index + 1}`, condition])),
  );
  if (reading.status !== "read") throw new Error(reading.kind);
  return webhookDeliveryMatches(reading.rules, request);
}

describe("webhook routine conditions", () => {
  it("matches a header, a body path and a path through an array, and fails a missing path", () => {
    expect(matches(["headers.x-github-event is pull_request, push"])).toBe(true);
    expect(matches(["headers.X-GitHub-Event is pull_request"])).toBe(true);
    expect(matches(["body.action is opened", "body.pull_request.draft is false"])).toBe(true);
    expect(matches(["body.pull_request.number is 7"])).toBe(true);
    expect(matches(["body.pull_request.title starts-with Add"])).toBe(true);
    expect(matches(["body.labels[].name is ui"])).toBe(true);
    expect(matches(["body.labels[].name is-not docs"])).toBe(true);
    expect(matches(["body.labels[].name is-not bug"])).toBe(false);
    expect(matches(["body.pull_request exists"])).toBe(true);
    // Every condition must hold, and comparison is exact and case-sensitive.
    expect(matches(["body.action is opened", "body.action is closed"])).toBe(false);
    expect(matches(["body.action is Opened"])).toBe(false);
    // An object passes only `exists`.
    expect(matches(["body.pull_request is x"])).toBe(false);
    // A missing path fails `is`, `starts-with` and `exists`, and passes `is-not`.
    expect(matches(["body.merged is true"])).toBe(false);
    expect(matches(["body.merged starts-with t"])).toBe(false);
    expect(matches(["body.merged exists"])).toBe(false);
    expect(matches(["body.merged is-not true"])).toBe(true);
    // A body that is neither JSON nor form fields has no paths.
    expect(matches(["body.action exists"], { ...pullRequest, body: "action=opened" })).toBe(false);
    expect(
      matches(["body.action is opened"], {
        ...pullRequest,
        contentType: "application/x-www-form-urlencoded",
        body: "action=opened&action=closed",
      }),
    ).toBe(true);
    // JSON is read whatever the content type says.
    expect(matches(["body.action is opened"], { ...pullRequest, contentType: "text/plain" })).toBe(
      true,
    );
    const { body: _body, ...binary } = pullRequest;
    expect(matches(["body.action is-not opened"], binary)).toBe(true);
    // A key inherited from the prototype is never a path.
    expect(matches(["body.constructor exists"])).toBe(false);
  });

  it("refuses an unknown key and a condition it cannot read", () => {
    expect(readWebhookRoutineRules({ endpoint: "abc", "when-1": "" })).toEqual({
      status: "read",
      rules: { conditions: [] },
    });
    expect(readWebhookRoutineRules({ "pass-1": "body.action" })).toEqual({
      status: "refused",
      kind: "unknown-key",
      key: "pass-1",
    });
    expect(readWebhookRoutineRules({ "when-32": "body.action exists" })).toMatchObject({
      status: "read",
    });
    expect(readWebhookRoutineRules({ "when-33": "body.action exists" })).toMatchObject({
      status: "refused",
      kind: "unknown-key",
    });
    for (const unreadable of [
      "body.action",
      "body.action equals opened",
      "body.action is",
      "body.action exists now",
      "body. is x",
      "payload.action is opened",
      "headers. exists",
      "body.action starts-with",
    ]) {
      expect(readWebhookRoutineRules({ "when-1": unreadable })).toEqual({
        status: "refused",
        kind: "unreadable-value",
        key: "when-1",
      });
    }
    expect(readWebhookExpression("body.items[].id")).toEqual({
      kind: "body",
      path: [
        { name: "items", each: true },
        { name: "id", each: false },
      ],
    });
    expect(readWebhookExpression("query.ref")).toEqual({ kind: "query", name: "ref" });
  });

  it("refuses a condition, fold key or replay key on a value no delivery carries to a routine, and names it", () => {
    for (const [filters, key, why] of [
      [{ "when-1": "query.ref is main" }, "when-1", "query.ref"],
      [{ "when-1": "headers.authorization exists" }, "when-1", "not authorization"],
      [{ "when-2": "headers.x-custom is-not a" }, "when-2", "not x-custom"],
      [{ "when-1": "headers.webhook-signature exists" }, "when-1", "only proves a delivery"],
      [{ "fold-by": "headers.host" }, "fold-by", "not host"],
      [{ "fold-by": "query.ref" }, "fold-by", "query.ref"],
      [{ "replay-key": "pr-{{query.id}}" }, "replay-key", "query.id"],
      [{ "replay-key": "{{headers.x-github-delivery}}" }, "replay-key", "only proves a delivery"],
    ] as const) {
      expect(readWebhookRoutineRules(filters), JSON.stringify(filters)).toMatchObject({
        status: "refused",
        kind: "never-present",
        key,
        reason: expect.stringContaining(why),
      });
    }
    expect(
      readWebhookRoutineRules({
        "when-1": "headers.x-github-event is push",
        "fold-by": "headers.content-type",
        "replay-key": "{{body.id}}",
      }).status,
    ).toBe("read");
  });
});

describe("folding a burst of webhook deliveries", () => {
  it("folds three deliveries inside the window into the latest, and keeps two keys apart", () => {
    const reading = readWebhookRoutineRules({ "fold-seconds": "60", "fold-by": "body.pr" });
    expect(reading).toMatchObject({
      status: "read",
      rules: { fold: { seconds: 60, by: { kind: "body" } } },
    });
    expect(readWebhookRoutineRules({ "fold-by": "body.pr" })).toMatchObject({
      rules: { fold: { seconds: 120 } },
    });
    expect(readWebhookRoutineRules({ "fold-seconds": "604800" })).toMatchObject({
      rules: { fold: { seconds: 604_800 } },
    });
    for (const seconds of ["0", "604801", "1.5", "soon"])
      expect(readWebhookRoutineRules({ "fold-seconds": seconds })).toMatchObject({
        status: "refused",
        kind: "unreadable-value",
        key: "fold-seconds",
      });
    const member = (id: string, receivedAt: number, key: string, unread = true) => ({
      id,
      receivedAt,
      key,
      unread,
    });
    const members = [
      member("a-1", 0, "a"),
      member("b-1", 5_000, "b"),
      member("a-2", 10_000, "a"),
      member("a-3", 50_000, "a"),
      // Outside the window of a-1, so it starts a second group of key a.
      member("a-4", 61_000, "a"),
    ];
    // While the first group is open, its latest is withheld and the earlier ones are let go.
    expect(foldWebhookDeliveries({ seconds: 60, members, nowMs: 55_000 })).toEqual({
      shown: [],
      left: ["a-1", "a-2"],
    });
    // Once its window passed, the group shows as its latest, with how many it holds.
    expect(foldWebhookDeliveries({ seconds: 60, members, nowMs: 66_000 })).toEqual({
      shown: [
        { id: "b-1", count: 1 },
        { id: "a-3", count: 3 },
      ],
      left: ["a-1", "a-2"],
    });
    // Members already read still count, and are not let go again.
    expect(
      foldWebhookDeliveries({
        seconds: 60,
        members: [member("a-1", 0, "a", false), member("a-2", 10_000, "a")],
        nowMs: 61_000,
      }),
    ).toEqual({ shown: [{ id: "a-2", count: 2 }], left: [] });
  });
});

describe("a webhook routine's replay key", () => {
  it("fills a replay key from the delivery and gives no key when a placeholder is missing", () => {
    expect(
      readWebhookRoutineRules({
        "replay-key": "{{body.pull_request.number}}-{{headers.x-github-event}}",
      }),
    ).toMatchObject({
      status: "read",
      rules: { replayKey: "{{body.pull_request.number}}-{{headers.x-github-event}}" },
    });
    expect(
      webhookReplayKey("{{body.pull_request.number}}-{{headers.x-github-event}}", pullRequest),
    ).toBe("7-pull_request");
    expect(webhookReplayKey("pr {{ body.labels[].name }}", pullRequest)).toBe('pr ["bug","ui"]');
    expect(webhookReplayKey("{{body.pull_request}}", pullRequest)).toBe(
      JSON.stringify({ title: "Add a theme", draft: false, number: 7 }),
    );
    // A missing value, or an empty key, is never a replay.
    expect(webhookReplayKey("{{body.merged}}", pullRequest)).toBeUndefined();
    expect(
      webhookReplayKey("{{query.ref}}", { ...pullRequest, query: { ref: "" } }),
    ).toBeUndefined();
    for (const unreadable of ["no placeholder", "{{payload.id}}", "{{body.id", "{{}}"])
      expect(readWebhookRoutineRules({ "replay-key": unreadable })).toEqual({
        status: "refused",
        kind: "unreadable-value",
        key: "replay-key",
      });
  });
});

describe("a webhook body nested past the bound", () => {
  const depth = 20_000;
  const deep: WebhookRequest = {
    ...pullRequest,
    body: `{"id":5,"deep":${"[".repeat(depth)}${"]".repeat(depth)}}`,
  };

  it("reads as text with no fields, so no condition, fold key or replay key reaches into it", () => {
    expect(depth).toBeGreaterThan(WEBHOOK_BODY_MAX_NESTING);
    expect(matches(["body.id is 5"], deep)).toBe(false);
    expect(matches(["body.id exists"], deep)).toBe(false);
    expect(matches(["headers.x-github-event is pull_request"], deep)).toBe(true);
    const fold = readWebhookRoutineRules({ "fold-seconds": "60", "fold-by": "body.deep" });
    if (fold.status !== "read" || fold.rules.fold === undefined) throw new Error("fold");
    expect(() => webhookFoldKey(fold.rules.fold ?? { seconds: 60 }, deep)).not.toThrow();
    expect(webhookFoldKey(fold.rules.fold, deep)).toBeUndefined();
    expect(webhookReplayKey("{{body.deep}}", deep)).toBeUndefined();
    expect(webhookReplayKey("{{body.id}}", deep)).toBeUndefined();
  });

  it("keeps reading a body exactly at the bound", () => {
    const atBound: WebhookRequest = {
      ...pullRequest,
      body: `{"id":5,"deep":${"[".repeat(WEBHOOK_BODY_MAX_NESTING - 1)}${"]".repeat(WEBHOOK_BODY_MAX_NESTING - 1)}}`,
    };
    expect(matches(["body.id is 5"], atBound)).toBe(true);
  });

  it("does not count brackets in a form body, which is read as fields", () => {
    const form: WebhookRequest = {
      ...pullRequest,
      contentType: "application/x-www-form-urlencoded",
      body: `note=${"[".repeat(depth)}&action=opened`,
    };
    expect(matches(["body.action is opened"], form)).toBe(true);
  });
});
