import { AUTOMATION_WEBHOOK_INTEGRATION_ID } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  changeWebhookCondition,
  EMPTY_WEBHOOK_CONDITION,
  isWebhookConditionField,
  nextWebhookConditionId,
  removeWebhookCondition,
  webhookCommonFields,
  webhookConditionFromText,
  webhookConditionHint,
  webhookConditionIssues,
  webhookConditionProblem,
  webhookConditionRows,
  webhookConditionText,
  webhookFieldsSeen,
  webhookFieldHoldsSpace,
  withoutUnfinishedWebhookConditions,
  withWebhookConditionEdits,
  type WebhookComparison,
  type WebhookConditionEdit,
  type WebhookConditionForm,
} from "./webhookConditionForm";
import {
  readWebhookCondition,
  readWebhookExpression,
  webhookExpressionNeverPresent,
} from "./webhookRoutineRules";

function parts(
  field: string,
  comparison: WebhookComparison = "is",
  value = "",
): Extract<WebhookConditionEdit, { kind: "parts" }> {
  return { kind: "parts", field, comparison, value };
}

function form(
  eventFilters: Readonly<Record<string, string>>,
  conditionEdits: WebhookConditionForm["conditionEdits"] = {},
): WebhookConditionForm {
  return {
    kind: "integration-event",
    integrationId: AUTOMATION_WEBHOOK_INTEGRATION_ID,
    eventFilters,
    conditionEdits,
  };
}

const offered = (count: number) => Array.from({ length: count }, (_, index) => `when-${index + 1}`);

describe("a webhook condition as a row", () => {
  it.each([
    ["body.action is opened, reopened", parts("body.action", "is", "opened, reopened")],
    ["body.labels[].name is-not docs", parts("body.labels[].name", "is-not", "docs")],
    ["body.ref starts-with refs/heads/", parts("body.ref", "starts-with", "refs/heads/")],
    ["headers.x-github-event exists", parts("headers.x-github-event", "exists")],
  ])("reads %s into its parts and writes the same text back", (text, edit) => {
    expect(webhookConditionFromText(text)).toEqual(edit);
    expect(webhookConditionText(edit)).toBe(text);
  });

  it("keeps what this version cannot read whole", () => {
    for (const text of ["body.labels[0].name contains bug", "body.action", "something is x"]) {
      expect(webhookConditionFromText(text)).toEqual({ kind: "written", text });
      expect(webhookConditionProblem({ kind: "written", text })).toBeUndefined();
    }
  });

  it("keeps spaces, quotes and commas inside a value, and reads them as the rules do", () => {
    const spaced = webhookConditionText(parts(" body.title ", "is", "  Add a  theme , “x” "));
    expect(spaced).toBe("body.title is Add a  theme , “x”");
    expect(readWebhookCondition(spaced)?.test).toEqual({
      kind: "is",
      values: ["Add a  theme", "“x”"],
    });
    const comma = webhookConditionText(parts("body.title", "starts-with", "one, two"));
    expect(readWebhookCondition(comma)?.test).toEqual({ kind: "starts-with", text: "one, two" });
  });

  it("lists the conditions by number, the person's own change first, and no other key", () => {
    const rows = webhookConditionRows(
      form(
        { endpoint: "a", "when-10": "body.b exists", "when-2": "body.a exists", "when-3": " " },
        { "when-2": parts("body.changed"), "when-11": EMPTY_WEBHOOK_CONDITION },
      ),
    );
    expect(rows.map((row) => row.id)).toEqual(["when-2", "when-10", "when-11"]);
    expect(rows[0]?.edit).toEqual(parts("body.changed"));
  });

  it("tells a condition from the Webhook source's other keys, and from another source's", () => {
    expect(isWebhookConditionField(AUTOMATION_WEBHOOK_INTEGRATION_ID, "when-12")).toBe(true);
    expect(isWebhookConditionField(AUTOMATION_WEBHOOK_INTEGRATION_ID, "replay-key")).toBe(false);
    expect(isWebhookConditionField("another", "when-1")).toBe(false);
  });
});

describe("storing the rows", () => {
  const stored = {
    endpoint: "a",
    "when-1": "  body.action   is opened,reopened ",
    "when-2": "body.labels[0].name contains bug",
    "when-3": "body.ref exists",
  };

  it("hands back the stored keys themselves when nothing changed", () => {
    expect(withWebhookConditionEdits(stored, {})).toBe(stored);
  });

  it("writes only the row that changed, and keeps the text of one that says the same", () => {
    expect(
      withWebhookConditionEdits(stored, {
        "when-1": parts("body.action", "is", "opened,reopened"),
        "when-3": parts("body.ref", "starts-with", "refs/heads/"),
      }),
    ).toEqual({ ...stored, "when-3": "body.ref starts-with refs/heads/" });
  });

  it("leaves out a row with nothing in it", () => {
    expect(
      withWebhookConditionEdits(stored, {
        "when-3": { kind: "written", text: "  " },
        "when-4": EMPTY_WEBHOOK_CONDITION,
      }),
    ).toEqual({ endpoint: "a", "when-1": stored["when-1"], "when-2": stored["when-2"] });
  });

  it("removes one condition and numbers none of the others again", () => {
    const next = removeWebhookCondition(
      form(stored, { "when-1": parts("body.x"), "when-3": parts("body.ref", "exists") }),
      "when-1",
    );
    expect(webhookConditionRows(next).map((row) => row.id)).toEqual(["when-2", "when-3"]);
    expect(withWebhookConditionEdits(next.eventFilters, next.conditionEdits)).toEqual({
      endpoint: "a",
      "when-2": stored["when-2"],
      "when-3": stored["when-3"],
    });
  });

  it("adds after the last one in use, then in a gap, and never past what the computer offers", () => {
    expect(nextWebhookConditionId(form({}), offered(16))).toBe("when-1");
    expect(nextWebhookConditionId(form(stored), offered(16))).toBe("when-4");
    const last = form({ "when-1": "body.a exists", "when-16": "body.b exists" });
    expect(nextWebhookConditionId(last, offered(16))).toBe("when-2");
    expect(nextWebhookConditionId(last, offered(32))).toBe("when-17");
    const full = form(Object.fromEntries(offered(16).map((id) => [id, "body.a exists"])));
    expect(nextWebhookConditionId(full, offered(16))).toBeUndefined();
    expect(nextWebhookConditionId(form({ "when-1": " " }), offered(16))).toBe("when-1");
  });
});

describe("what a row lacks", () => {
  const list = "Write [] after a list's name, like body.labels[].name.";
  const name =
    "Write a field as body., headers. or query. and a name without spaces, like body.action.";
  const value = "Enter a value, or choose “is present”.";
  it.each([
    [parts("", "is", "opened"), "field", "Enter a field, like body.action."],
    [parts("", "exists"), "field", "Enter a field, like body.action."],
    [parts("body.labels[0].name", "is", "bug"), "field", list],
    [parts("action", "is", "opened"), "field", name],
    [parts("body.my action", "is", "opened"), "field", name],
    [parts("query.a b"), "field", name],
    [
      parts("headers.authorization"),
      "field",
      "Octant never keeps this value, so a condition cannot use it. Choose another field.",
    ],
    [parts("body.action"), "value", value],
    [parts("body.action", "is-not", " , "), "value", value],
    [
      parts("body.action", "is", "x".repeat(256)),
      "value",
      "This condition is too long. Keep it to 256 characters.",
    ],
  ] as const)("%o", (edit, control, text) => {
    expect(webhookConditionProblem(edit)).toEqual({ control, text });
  });

  it("asks nothing of an empty row or a finished one", () => {
    expect(webhookConditionProblem(EMPTY_WEBHOOK_CONDITION)).toBeUndefined();
    expect(webhookConditionProblem(parts("body.action", "is", "opened"))).toBeUndefined();
    expect(webhookConditionProblem(parts("body.action", "exists", "kept"))).toBeUndefined();
    expect(webhookConditionProblem(parts("body.title", "starts-with", ","))).toBeUndefined();
  });

  it("knows a space in a field at once, but not one after it", () => {
    expect(webhookFieldHoldsSpace(parts("body.my action"))).toBe(true);
    expect(webhookFieldHoldsSpace(parts("body.action "))).toBe(false);
  });

  it("names each unfinished row the person changed by where it stands", () => {
    const changed = form(
      { "when-2": "body.labels[0].name contains bug", "when-5": "body.a exists" },
      { "when-5": parts("body.a"), "when-6": EMPTY_WEBHOOK_CONDITION },
    );
    expect(webhookConditionIssues(changed)).toEqual([`Condition 2: ${value}`]);
    // What is left holds only the rows that can be judged with the rest of the form.
    const rest = withoutUnfinishedWebhookConditions(changed);
    expect(webhookConditionRows(rest).map((row) => row.id)).toEqual(["when-2", "when-6"]);
    expect(withoutUnfinishedWebhookConditions(rest)).toBe(rest);
    expect(webhookConditionIssues({ ...changed, kind: "once" })).toEqual([]);
    expect(webhookConditionIssues({ ...changed, integrationId: "another" })).toEqual([]);
    expect(
      webhookConditionIssues(changeWebhookCondition(changed, "when-5", parts("body.a", "exists"))),
    ).toEqual([]);
  });

  it("says when quotes or a comma belong to the value", () => {
    const quotes = "Quotes are part of the value. Leave them out unless the sender writes them.";
    expect(webhookConditionHint(parts("body.a", "is", '"opened"'))).toBe(quotes);
    expect(webhookConditionHint(parts("body.a", "is", "one, “two”"))).toBe(quotes);
    expect(webhookConditionHint(parts("body.a", "is", ' "opened, reopened" '))).toBe(quotes);
    expect(webhookConditionHint(parts("body.a", "is", '6" pipe, 8" pipe'))).toBeUndefined();
    expect(webhookConditionHint(parts("body.a", "starts-with", "one, two"))).toBe(
      "“starts with” takes one value, so the comma is part of it.",
    );
    expect(webhookConditionHint(parts("body.a", "is", "one, two"))).toBeUndefined();
    expect(webhookConditionHint(parts("body.a", "exists", '"kept"'))).toBeUndefined();
  });
});

describe("the fields a row suggests", () => {
  it("offers only common fields a condition can use", () => {
    for (const { field } of webhookCommonFields()) {
      const expression = readWebhookExpression(field);
      if (expression === undefined) throw new Error(field);
      expect(webhookExpressionNeverPresent(expression)).toBeUndefined();
    }
  });

  it("lists what a delivery held, with its value, headers first and outer names before inner ones", () => {
    const fields = webhookFieldsSeen([
      {
        headers: { "x-github-event": "pull_request", "x-hub-signature-256": "no" },
        query: { ref: "main" },
        contentType: "application/json",
        body: JSON.stringify({
          pull_request: { number: 7, title: "x".repeat(60) },
          action: "opened",
          labels: [{ name: "bug" }, { name: "ui" }],
          tags: ["a"],
          grid: [["a"]],
          "a.b": "a name a path would read as two",
          "with space": 1,
          api_key: "hidden",
          empty: "",
        }),
      },
      { headers: { "x-github-event": "push" }, query: {}, body: "not data" },
    ]);
    expect(fields).toEqual([
      { field: "headers.x-github-event", label: "pull_request" },
      { field: "query.ref", label: "main" },
      { field: "body.action", label: "opened" },
      { field: "body.api_key" },
      { field: "body.empty" },
      { field: "body.pull_request.number", label: "7" },
      { field: "body.pull_request.title", label: `${"x".repeat(39)}…` },
      { field: "body.tags[]", label: "a" },
      { field: "body.labels[].name", label: "bug" },
    ]);
  });

  it("stops at a hundred", () => {
    const body = JSON.stringify(
      Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`f${index}`, index])),
    );
    expect(webhookFieldsSeen([{ headers: {}, query: {}, body }])).toHaveLength(100);
  });
});
