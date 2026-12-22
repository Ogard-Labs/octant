import { describe, expect, it } from "vitest";
import { formatAgentMention } from "@octant/domain/agent-mentions";
import { agentMentionDraft, agentMentionLabel } from "./agentMentionDraft";

const destination = {
  member: "12345678-0000-4000-8000-123456789abc",
  projectId: "87654321-0000-4000-8000-123456789abc",
};
const providerInstanceId = "22222222-2222-4222-8222-222222222222";
const model = {
  kind: "model",
  providerInstanceId,
  modelId: "small-3",
  reasoning: "high",
  destination,
} as const;
const route = formatAgentMention(model);
const account = formatAgentMention({ kind: "provider", providerInstanceId });
const computer = formatAgentMention({ kind: "computer", destination });
const title = agentMentionLabel(model, {
  model: "Small",
  provider: "Personal",
  computer: "Cabin",
  project: "Reports",
});
const labels = new Map([[route, title]]);

describe("the phone's editable agent references", () => {
  it("keeps identifiers in the saved message, outside the field, including after restoring offline", () => {
    const draft = `Hello 👋 ${route} and ${account} on ${computer}`;
    const view = agentMentionDraft(draft, labels);
    expect(view.shown).toContain("@[Small · Personal · high · Cabin / Reports]");
    for (const projection of [view, agentMentionDraft(draft)]) {
      expect(projection.shown).not.toContain(providerInstanceId);
      expect(projection.shown).not.toContain(destination.member);
      expect(projection.shown).not.toContain(destination.projectId);
      expect(projection.input(projection.shown + "!").value).toBe(draft + "!");
      expect(projection.input("Go " + projection.shown).value).toBe("Go " + draft);
    }
  });

  it("maps the caret and selection offsets in both directions, treating a tag as one unit", () => {
    const before = "Check 🎯 ";
    const view = agentMentionDraft(before + route + " then @app", labels);
    const source = { start: before.length, end: before.length + route.length };
    const shown = { start: before.length, end: before.length + title.length };
    expect(view.toShown(source)).toEqual(shown);
    expect(view.fromShown(shown)).toEqual(source);
    expect(view.fromShown({ start: shown.start + 2, end: shown.end - 1 })).toEqual(source);
    const caret = before.length + route.length + 10;
    expect(view.fromShown({ start: view.shown.length, end: view.shown.length })).toEqual({
      start: caret,
      end: caret,
    });
    expect(view.touchesTag(source.end)).toBe(true);
    expect(view.touchesTag(caret)).toBe(false);
  });

  it("deletes a reference in one backspace and removes the full binding on replacement", () => {
    const view = agentMentionDraft("Try " + route + " now", labels);
    expect(view.input("Try " + title.slice(0, -1) + " now")).toEqual({
      value: "Try  now",
      caret: 4,
    });
    expect(view.input(view.shown.replace("Small", "Large")).value).toBe("Try Large now");
    expect(view.input("Try another now").value).toBe("Try another now");
    // Don't expose the long ID by joining the reference to the preceding word.
    expect(view.input("Try" + title + " now").value).toBe("Try " + route + " now");
  });

  it("keeps the correct binding when equal-looking tags are cut from different positions", () => {
    const second = route.replace(providerInstanceId, "33333333-3333-4333-8333-333333333333");
    const view = agentMentionDraft(
      `${route} ${second}`,
      new Map([
        [route, title],
        [second, title],
      ]),
    );
    expect(view.input(title, { start: 0, end: route.length + 1 }).value).toBe(second);
    expect(
      view.input(title, { start: route.length, end: route.length + 1 + second.length }).value,
    ).toBe(route);
  });

  it("resolves restored names from the right computer without looking up any peers", () => {
    expect(agentMentionLabel({ ...model, modelId: providerInstanceId })).not.toContain(
      providerInstanceId,
    );
    const directory = [
      {
        providerInstanceId,
        displayName: "Office",
        driverKind: "codex",
        models: [{ modelId: model.modelId, displayName: "Mini" }],
      },
    ];
    const local = formatAgentMention({ kind: "model", providerInstanceId, modelId: model.modelId });
    expect(agentMentionDraft(local + " " + account, undefined, directory).shown).toBe(
      "@[Mini · Office] @[Office]",
    );
    expect(agentMentionDraft(route, undefined, directory).shown).toBe(
      agentMentionDraft(route).shown,
    );
  });

  it("copies complete bindings, accepts canonical paste and leaves pasted display names as plain text", () => {
    const view = agentMentionDraft(route + " then " + account, labels);
    expect(view.copySelection(view.fromShown({ start: 4, end: 4 }))).toBe(route);
    expect(view.copySelection(view.fromShown({ start: 1, end: view.shown.length - 1 }))).toBe(
      route + " then " + account,
    );
    const caret = route.length + 2;
    expect(view.copySelection({ start: caret, end: caret })).toBeUndefined();
    expect(agentMentionDraft("Ask  now").input("Ask " + route + " now")).toEqual({
      value: "Ask " + route + " now",
      caret: route.length + 4,
    });
    expect(view.input(view.shown + " " + title).value).toBe(
      route + " then " + account + " " + title,
    );
  });
});
