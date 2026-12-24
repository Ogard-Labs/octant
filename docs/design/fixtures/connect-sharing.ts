// Offline examples for octant-connect.md. Start with the current Octant builders and contracts.
import assert from "node:assert/strict";
import { decodeHubVisitorShareRequest, decodeVisitorFetchRequest } from "@octant/contracts";
import { buildCanvasPublicShareDocument } from "@octant/domain/canvas-share-policy";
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

// Project the unchanged draft locally. Even the link summary would include the budget.
const payload = buildCanvasPublicShareDocument({
  definition: draft,
  publishedAt: "2026-12-01T00:00:00.000Z",
  markupAcknowledged: false,
});
assert.equal(payload.title, draft.title);
assert.deepEqual(payload.blocks, draft.blocks);
assert.equal(
  payload.summary,
  "You Budget 40. You Which gate for Pine? Assistant Use the east gate.",
);
const visitor = { mode: "code", threadId: "gate", scope: "read" };
const read = { linkId: "a".repeat(22), revision: 1, binding: "b".repeat(64), kind: "read" };
assert.deepEqual(decodeHubVisitorShareRequest(visitor), visitor);
assert.deepEqual(decodeVisitorFetchRequest(read), read);
assert.throws(() => decodeHubVisitorShareRequest({ ...visitor, scope: "comment" }));
assert.throws(() => decodeVisitorFetchRequest({ ...read, text: "Is the gate accessible?" }));
console.log(
  "Checked the current draft, public link payload and visitor contracts. Nothing published.",
);

// Proposal only from here on. Four independent Share decisions, all at hour zero.
const [, question, answer] = source.entries;
const frozen = [question.text.replace("Pine", "[group]"), answer.text];
const card = { title: "Gate card", revision: 7, gate: answer.text, badge: "Bring a badge." };
const choices = [
  { name: "snapshot", audience: "B", hours: 168, preview: frozen },
  { name: "live", audience: "B", hours: 168, preview: frozen },
  { name: "artifact", audience: "B", hours: 168, preview: card },
  { name: "guest", audience: "anyone", hours: 24, preview: frozen },
] as const;
const [snapshot, live] = choices;
const links = [
  ...choices.map((choice) => ({ ...choice, confirmed: true, follow: choice.name === "live" })),
  { ...snapshot, confirmed: false, follow: false },
  { ...live, confirmed: true, follow: false },
  { ...live, audience: "anyone", confirmed: true, follow: true },
].filter(
  ({ name, audience, confirmed, follow }) =>
    confirmed && (name !== "live" || (follow && audience !== "anyone")),
);
assert.deepEqual(
  links.map(({ name, audience, hours }) => [name, audience, hours]),
  [
    ["snapshot", "B", 168],
    ["live", "B", 168],
    ["artifact", "B", 168],
    ["guest", "anyone", 24],
  ],
);
const later = "Use the west gate instead.";
const nextCard = { ...card, revision: 8, gate: "Use the west gate." };

type Link = Pick<(typeof links)[number], "name" | "audience" | "hours">;
interface Conditions {
  readonly revoked?: Link["name"];
  readonly offline?: boolean;
}

function access(link: Link, hour: number, viewer: string, conditions: Conditions) {
  if (link.audience !== "anyone" && viewer !== link.audience) return "denied";
  if (conditions.offline) return "offline";
  if (link.name === conditions.revoked || hour >= link.hours) return "ended";
  return "read";
}

function screens(hour: number, viewer: string, conditions: Conditions = {}) {
  return links.map((link) => {
    const result = access(link, hour, viewer, conditions);
    if (result !== "read") return result;
    return link.name === "live" && hour >= 1 ? [...link.preview, later] : link.preview;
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
// An update queued at hour 1 has not crossed to B. Recheck at delivery, then fetch afresh.
for (const [hour, conditions, delivered] of [
  [2, {}, followed],
  [2, { revoked: "live" }, messages],
  [2, { offline: true }, messages],
  [168, {}, messages],
] as const) {
  const retained = [...frozen];
  if (access(live, hour, "B", conditions) === "read") retained.push(later);
  assert.deepEqual(retained, delivered);
}
// A revokes live while away. At reconnection the guest grant has also expired.
const removed = { revoked: "live" } as const;
assert.deepEqual(screens(2, "B", { ...removed, offline: true }), Array(4).fill("offline"));
assert.deepEqual(screens(24, "B", removed), [messages, "ended", revision7, "ended"]);
console.log("Simulated view selection, forwarding, queued delivery, expiry and return.");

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
const preview = {
  confirmed: true,
  access: "active",
  document: "A/gate",
  revision: 7,
  call: request,
};
const calls = [
  { ...preview, confirmed: false },
  { ...preview, access: "revoked" },
  { ...preview, access: "offline" },
  { ...preview, document: "A/roster" },
  { ...preview, call: { ...request, provider: "Green" } },
  { ...preview, call: { ...request, text: card.gate + " " + card.badge } },
  { ...preview, call: { ...request, payer: "A" } },
  { ...preview, revision: 8 },
  preview,
]
  .filter(
    ({ confirmed, access, document, revision, call }) =>
      confirmed &&
      access === "active" &&
      document === invitation.document &&
      revision === invitation.base.revision &&
      call.payer === invitation.editor &&
      call.provider === invitation.provider &&
      call.text === invitation.base[invitation.field],
  )
  .map(({ call }) => call);
assert.deepEqual(calls, [
  { provider: "Blue", payer: "B", text: "Bring a badge.", prompt: "Use a verb for presenting it." },
]);

// B keeps the prompt and earlier draft. A sees only the attributed change.
const assisted = { ...editor, badge: "Show a badge." };
interface Suggestion {
  readonly document: string;
  readonly base: number;
  readonly author: string;
  readonly assistance: string;
  readonly before: string;
  readonly after: string;
}
const suggestion: Suggestion = {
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
interface Checkpoint {
  readonly access: "view only" | "offline" | "revoked" | "expired" | "withdrawn" | "active";
  readonly invitedRevision: number;
  readonly head: typeof card | typeof nextCard;
}

function allowed(change: Suggestion, { access, invitedRevision, head }: Checkpoint) {
  return (
    access === "active" &&
    change.author === invitation.editor &&
    change.document === invitation.document &&
    change.base === invitedRevision &&
    change.base === head.revision &&
    change.before === head.badge
  );
}

function submit(change: Suggestion, atSubmission: Checkpoint) {
  return allowed(change, atSubmission) ? structuredClone(change) : undefined;
}

function review(
  change: Suggestion,
  atReview: Checkpoint,
  decision: "accept" | "reject" | "request changes",
) {
  if (decision !== "accept" || !allowed(change, atReview)) return;
  const { head } = atReview;
  return {
    ...head,
    revision: head.revision + 1,
    badge: change.after,
    credit: { author: change.author, assistance: change.assistance, acceptedBy: "A" },
  };
}

const current: Checkpoint = {
  access: "active",
  invitedRevision: invitation.base.revision,
  head: card,
};
assert.equal(submit({ ...suggestion, author: "C" }, current), undefined);
assert.equal(submit({ ...suggestion, document: "A/roster" }, current), undefined);
const pending = submit(suggestion, current);
assert.deepEqual(pending, suggestion);
assert.notEqual(pending, suggestion);
for (const access of ["view only", "offline", "revoked", "expired"] as const) {
  const stopped = { ...current, access };
  assert.equal(submit(suggestion, stopped), undefined, access);
  assert.equal(review(pending, stopped, "accept"), undefined, access);
}
assert.equal(review(pending, { ...current, access: "withdrawn" }, "accept"), undefined);
assert.equal(review(pending, current, "request changes"), undefined);
assert.equal(review(pending, current, "reject"), undefined);
const credit = { author: "B", assistance: "Blue", acceptedBy: "A" };
assert.deepEqual(review(pending, current, "accept"), {
  ...revision7,
  revision: 8,
  badge: "Show a badge.",
  credit,
});

// On the conflicted branch A shares 8 afresh and B resubmits the same change against 8.
const conflict = { ...current, head: nextCard };
assert.equal(submit(suggestion, conflict), undefined);
assert.equal(review(pending, conflict, "accept"), undefined);
const rebased = { ...suggestion, base: nextCard.revision };
assert.equal(submit(rebased, conflict), undefined);
const reinvited = { ...conflict, invitedRevision: nextCard.revision };
const resubmitted = submit(rebased, reinvited);
assert.ok(resubmitted);
const accepted = review(resubmitted, reinvited, "accept");
assert.ok(accepted);
const restored = { ...nextCard, revision: accepted.revision + 1 };
assert.deepEqual(accepted.credit, credit);
assert.deepEqual(
  [card, nextCard, accepted, restored].map(({ revision, gate, badge }) => [revision, gate, badge]),
  [
    [7, "Use the east gate.", "Bring a badge."],
    [8, "Use the west gate.", "Bring a badge."],
    [9, "Use the west gate.", "Show a badge."],
    [10, "Use the west gate.", "Bring a badge."],
  ],
);
console.log("Simulated provider preview, submission, review and restore through revision 10.");
