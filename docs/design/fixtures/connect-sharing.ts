// Offline examples for octant-connect.md. Only the private Canvas draft uses Octant code.
// Everything after it checks the proposed walkthrough with invented data and a fixed clock.
import assert from "node:assert/strict";
import { buildThreadSnapshot } from "../../../apps/server/src/threadShareSnapshot";

const source = {
  title: "Staff only",
  entries: [
    { role: "user", text: "Budget 40." },
    { role: "user", text: "Which gate for Pine?" },
    { role: "assistant", text: "Use the east gate." },
  ],
  changes: "+staff only",
  attachment: "roster.csv",
  toolOutput: "12 staff",
} as const;
const draft = buildThreadSnapshot({
  title: source.title,
  entries: source.entries,
  changes: source.changes,
});
assert.equal(draft.title, "Staff only");
assert.deepEqual(
  draft.blocks.map((block) => block.text),
  [
    "You\nBudget 40.\n\nYou\nWhich gate for Pine?\n\nAssistant\nUse the east gate.",
    "Changes\n\n+staff only",
  ],
);

// Four independent Share decisions. The guest link and the named snapshot use the same preview.
const [, question, answer] = source.entries;
const frozen = [question.text.replace("Pine", "[group]"), answer.text];
const card = { title: "Gate card", revision: 7, gate: answer.text, badge: "Bring a badge." };
const links = [
  { name: "snapshot", audience: "B", hours: 168, preview: frozen },
  { name: "live", audience: "B", hours: 168, preview: frozen },
  { name: "artifact", audience: "B", hours: 168, preview: card },
  { name: "guest", audience: "anyone", hours: 24, preview: frozen },
] as const;
const later = "Use the west gate instead.";
const nextCard = { ...card, revision: 8, gate: "Use the west gate." };

function screens(
  hour: number,
  viewer: string,
  options: {
    readonly revoked?: (typeof links)[number]["name"];
    readonly offline?: boolean;
  } = {},
) {
  return links.map(({ name, audience, hours, preview }) => {
    if (audience !== "anyone" && viewer !== audience) return "denied";
    if (options.offline) return "offline";
    if (name === options.revoked || hour >= hours) return "ended";
    return name === "live" && hour >= 1 ? [...preview, later] : preview;
  });
}

const messages = ["Which gate for [group]?", "Use the east gate."];
const revision7 = {
  title: "Gate card",
  revision: 7,
  gate: "Use the east gate.",
  badge: "Bring a badge.",
};
const followed = [...messages, "Use the west gate instead."];
assert.deepEqual(screens(0, "B"), [messages, messages, revision7, messages]);
const updated = [messages, followed, revision7, messages];
assert.deepEqual(screens(1, "B"), updated);
for (const viewer of ["C", "signed out"]) {
  assert.deepEqual(screens(23, viewer), ["denied", "denied", "denied", messages]);
  assert.deepEqual(screens(24, viewer), ["denied", "denied", "denied", "ended"]);
  assert.deepEqual(screens(2, viewer, { revoked: "guest" }), [
    "denied",
    "denied",
    "denied",
    "ended",
  ]);
}
assert.deepEqual(screens(2, "B", { offline: true }), Array(4).fill("offline"));
assert.deepEqual(screens(23, "B"), updated);
assert.deepEqual(screens(24, "B"), [messages, followed, revision7, "ended"]);
assert.deepEqual(screens(167, "B"), [messages, followed, revision7, "ended"]);
assert.deepEqual(screens(168, "B"), Array(4).fill("ended"));
for (const [index, link] of links.entries()) {
  const expected = updated.map((screen, i) => (i === index ? "ended" : screen));
  assert.deepEqual(screens(2, "B", { revoked: link.name }), expected);
}
console.log("Private draft and four views checked.");

// A separate invitation. B receives a copy of one revision, edits offline and previews one call.
const invitation = {
  document: "A/gate",
  editor: "B",
  base: structuredClone(card),
  provider: "Blue",
  field: "badge",
} as const;
const editor = { ...invitation.base, badge: "Carry a badge." };
assert.notEqual(invitation.base, card);
assert.deepEqual(card, revision7);
const request = {
  provider: "Blue",
  payer: "B",
  text: invitation.base.badge,
  prompt: "Use a verb for presenting it.",
};
const calls = [
  { confirmed: false, revision: 7, call: request },
  { confirmed: true, revision: 7, call: { ...request, provider: "Green" } },
  { confirmed: true, revision: 7, call: { ...request, text: card.gate + " " + card.badge } },
  { confirmed: true, revision: 8, call: request },
  { confirmed: true, revision: 7, call: request },
]
  .filter(
    ({ confirmed, revision, call }) =>
      confirmed &&
      revision === invitation.base.revision &&
      call.provider === invitation.provider &&
      call.text === invitation.base[invitation.field],
  )
  .map(({ call }) => call);
assert.deepEqual(calls, [
  { provider: "Blue", payer: "B", text: "Bring a badge.", prompt: "Use a verb for presenting it." },
]);

// B keeps the prompt and earlier draft. A sees only the attributed change.
const assisted = { ...editor, badge: "Show a badge." };
const suggestion = {
  document: invitation.document,
  base: invitation.base.revision,
  author: invitation.editor,
  assistance: request.provider,
  before: invitation.base.badge,
  after: assisted.badge,
};
assert.deepEqual(suggestion, {
  document: "A/gate",
  base: 7,
  author: "B",
  assistance: "Blue",
  before: "Bring a badge.",
  after: "Show a badge.",
});

// Each trial starts at 7. Separate what reaches A from what changes A's history.
const cases = [
  // [Access, head] at submission and review, attempted decision, expected result.
  [["offline", 7], null, null, "private draft"],
  [["revoked", 7], null, null, "private draft"],
  [["expired", 7], null, null, "private draft"],
  [["active", 8], null, null, "private draft"],
  [["active", 7], ["active", 8], "accept", "diff only"],
  [["active", 7], ["withdrawn", 7], "accept", "diff only"],
  [["active", 7], ["revoked", 7], "accept", "diff only"],
  [["active", 7], ["expired", 7], "accept", "diff only"],
  [["active", 7], ["active", 7], "reject", "diff only"],
  [["active", 7], ["active", 7], "request changes", "diff only"],
  [["active", 7], ["active", 7], "accept", "new revision"],
] as const;
for (const [[state, head], review, decision, expected] of cases) {
  const submitted = state === "active" && head === suggestion.base;
  assert.equal(submitted, review !== null);
  const applied =
    submitted && review?.[0] === "active" && review[1] === suggestion.base && decision === "accept";
  const result = applied ? "new revision" : submitted ? "diff only" : "private draft";
  assert.equal(result, expected, JSON.stringify({ state, head, review, decision }));
}

// On the conflicted branch A shares 8 afresh and B resubmits the same change against 8.
const rebased = { ...suggestion, base: nextCard.revision };
assert.equal(rebased.before, nextCard.badge);
const accepted = { ...nextCard, revision: 9, badge: rebased.after };
const restored = { ...nextCard, revision: 10 };
assert.deepEqual(
  [card, nextCard, accepted, restored].map(({ revision, gate, badge }) => [revision, gate, badge]),
  [
    [7, "Use the east gate.", "Bring a badge."],
    [8, "Use the west gate.", "Bring a badge."],
    [9, "Use the west gate.", "Show a badge."],
    [10, "Use the west gate.", "Bring a badge."],
  ],
);
console.log("Provider preview, submission and review cases, and revisions 7–10 checked.");
