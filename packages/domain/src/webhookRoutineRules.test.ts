import { describe, expect, it } from "vitest";
import {
  readWebhookExpression,
  readWebhookRoutineRules,
  webhookDeliveryMatches,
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
    expect(matches(["query.ref exists"])).toBe(false);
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
    expect(readWebhookRoutineRules({ "when-17": "body.action exists" })).toMatchObject({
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
});
