import { decodeChallenge, type ApprovalChallengeView } from "./codeOperationApprovalChallengeView";
import { ipcRenderer } from "electron";
import { CODE_OPERATION_APPROVAL_VIEW_CHANNELS } from "./codeOperationApprovalViewProtocol";

const token = process.argv
  .find((argument) => argument.startsWith("--octant-code-approval-token="))
  ?.slice("--octant-code-approval-token=".length);

function element(id: string): HTMLElement | undefined {
  const value = document.getElementById(id);
  return value instanceof HTMLElement ? value : undefined;
}

let challenge: ApprovalChallengeView | undefined;

function setDecisionButtonsDisabled(disabled: boolean): void {
  const approve = element("approve");
  const cancel = element("cancel");
  if (approve instanceof HTMLButtonElement) approve.disabled = disabled;
  if (cancel instanceof HTMLButtonElement) cancel.disabled = disabled;
}

function send(decision: "approve" | "cancel" | "next" | "previous"): void {
  if (token === undefined || challenge === undefined) return;
  const sentChallengeId = challenge.challengeId;
  setDecisionButtonsDisabled(true);
  void ipcRenderer
    .invoke(CODE_OPERATION_APPROVAL_VIEW_CHANNELS.decision, {
      token,
      challengeId: sentChallengeId,
      decision,
    })
    .then(
      (result: unknown) => {
        if (challenge?.challengeId !== sentChallengeId) return;
        if (decision === "next" || decision === "previous" || result === undefined) {
          setDecisionButtonsDisabled(false);
        }
      },
      () => {
        if (challenge?.challengeId === sentChallengeId) {
          setDecisionButtonsDisabled(false);
        }
      },
    );
}

/** Each fact as a row: what it is, then the value. */
function setFacts(id: string, facts: ReadonlyArray<readonly [string, string]>): void {
  element(id)?.replaceChildren(
    ...facts.flatMap(([name, value]) => {
      const term = document.createElement("dt");
      term.textContent = name;
      const description = document.createElement("dd");
      description.textContent = value;
      return [term, description];
    }),
  );
}

function render(next: ApprovalChallengeView): void {
  const firstChallenge = challenge === undefined;
  challenge = next;
  setDecisionButtonsDisabled(false);
  const message = element("message");
  const detail = element("detail");
  if (message !== undefined) message.textContent = next.message;
  if (detail !== undefined) detail.textContent = next.detail;
  setFacts("identity", [
    ["Challenge", next.challengeId],
    ["Project", next.projectId],
    ["Thread", next.threadId],
    ["Checkout", next.checkoutId],
    ["Repository", next.repositoryId],
    [
      "Checkout head",
      next.checkoutHead.kind === "branch"
        ? `${next.checkoutHead.name} @ ${next.checkoutHead.oid}`
        : next.checkoutHead.kind === "detached"
          ? next.checkoutHead.oid
          : "No revision",
    ],
    ...(next.pullRequestTarget === undefined
      ? []
      : [
          [
            "Pull request",
            `${next.pullRequestTarget.baseRepository} ${next.pullRequestTarget.baseBranch} ← ${next.pullRequestTarget.head}`,
          ] as const,
        ]),
  ]);
  setFacts("digests", [
    ["Effect digest", next.effectDigest],
    ["Context digest", next.contextDigest],
  ]);
  if (firstChallenge) {
    // Focusing Cancel makes VoiceOver read the dialog and Enter the safe
    // cancellation action; Allow still requires an explicit Tab or click.
    const cancel = element("cancel");
    if (cancel instanceof HTMLButtonElement) cancel.focus();
  }
}

ipcRenderer.on(CODE_OPERATION_APPROVAL_VIEW_CHANNELS.challenge, (_event, value: unknown) => {
  // The main process decodes this challenge before sending it. Keep the view
  // tolerant of a late or malformed message; only textContent is ever used.
  const next = decodeChallenge(value);
  if (next !== undefined) render(next);
});

ipcRenderer.on(CODE_OPERATION_APPROVAL_VIEW_CHANNELS.queue, (_event, value: unknown) => {
  if (
    typeof value !== "object" ||
    value === null ||
    !("count" in value) ||
    typeof value.count !== "number" ||
    !Number.isInteger(value.count) ||
    value.count < 1 ||
    value.count > 8
  )
    return;
  const queue = element("queue");
  const count = element("queue-count");
  const position =
    "position" in value &&
    typeof value.position === "number" &&
    Number.isInteger(value.position) &&
    value.position >= 1 &&
    value.position <= value.count
      ? value.position
      : undefined;
  if (queue !== undefined) queue.hidden = value.count < 2;
  if (count !== undefined) {
    count.textContent =
      position === undefined
        ? `${value.count} pending approvals`
        : `${position} of ${value.count} pending approvals`;
  }
});

window.addEventListener("DOMContentLoaded", () => {
  // Focus starts inside the alertdialog before the challenge arrives, so Escape
  // already cancels; render() then moves it to Cancel.
  element("approval")?.focus();
  element("previous")?.addEventListener("click", () => send("previous"));
  element("next")?.addEventListener("click", () => send("next"));
  element("approve")?.addEventListener("click", () => send("approve"));
  element("cancel")?.addEventListener("click", () => send("cancel"));
  // Escape cancels; there is no custom Enter handler, so the focused Cancel
  // button remains the only safe native action before someone chooses Allow.
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") send("cancel");
  });
});
