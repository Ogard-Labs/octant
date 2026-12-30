import { MAX_CODE_OPERATION_TEXT_BYTES } from "@octant/contracts/code-operations";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE, type MoveContinuationField } from "@octant/contracts/thread-protocol";
import { agentMentionNames, findAgentMentions } from "./agentMentions";
import type {
  PersonalMoveCommand,
  PersonalMoveResult,
} from "@octant/contracts/thread-move-requests";

/** A confirm from an installed client may name one continuation or none.
 * Reject conflicting flags before a destination can be asked to do work. */
export function requestedMoveContinuation(
  request: Pick<Extract<PersonalMoveCommand, { kind: "confirm" }>, MoveContinuationField>,
): ThreadRoute | "conflict" | undefined {
  const { continueText: text, continueFolder: folder, continueCheckout: checkout } = request;
  if ([text, folder, checkout].filter(Boolean).length > 1) return "conflict";
  if (checkout) return THREAD_ROUTE.checkout;
  if (folder) return THREAD_ROUTE.folder;
  if (text) return THREAD_ROUTE.text;
  return undefined;
}

export interface MoveComputer {
  readonly name: string;
  readonly memberId: string;
}

export interface ThreadMovePrompt {
  readonly target:
    | { readonly name: string; readonly expectedMemberId?: string }
    | { readonly memberId: string; readonly projectId?: string };
  readonly continuing: boolean;
}

export const MOVE_CONTINUATION = "Continue from where you left off.";

// One short request and a quoted 256-character computer name, even if escaped.
const MAX_REQUEST_LENGTH = 2_048;

/** A newer request may replace a lookup, never an approval request or a transfer. */
export function replaceableMoveRead(action: {
  readonly kind: PersonalMoveCommand["kind"] | "prompt";
  readonly askPhone?: string | undefined;
}): boolean {
  return (
    action.kind === "inspect" ||
    action.kind === "prompt" ||
    (action.kind === "preview" && action.askPhone === undefined)
  );
}

/** Keep a requested next message through Project selection and review only. */
export function moveReviewDestination(result: PersonalMoveResult | undefined): string | undefined {
  if (result?.status === "refused") return result.setup?.destination;
  if (result?.status === "preview" || result?.status === "projects" || result?.status === "scratch")
    return result.destination;
  return undefined;
}

type MovePreview = Extract<PersonalMoveResult, { status: "preview" }>;
type MoveBinding = Pick<MovePreview, "folder" | "checkout">;

/** Reviews and signed moves use the same binding keys. Validate conflicts before acting. */
export function movedThreadRoute(move: MoveBinding): ThreadRoute {
  if (move.checkout) return THREAD_ROUTE.checkout;
  if (move.folder) return THREAD_ROUTE.folder;
  return THREAD_ROUTE.text;
}

/** Checkout messages use a UTF-8 byte limit. The other composers count characters. */
export function movedMessageCharacterLimit(move: MoveBinding): number | undefined {
  if (move.checkout) return undefined;
  return move.folder ? 200_000 : 1_000_000;
}

export function movedMessageFits(move: MoveBinding, text: string): boolean {
  const characters = movedMessageCharacterLimit(move);
  return characters === undefined
    ? new TextEncoder().encode(text).byteLength <= MAX_CODE_OPERATION_TEXT_BYTES
    : text.length <= characters;
}

/** A new file selection can keep the message only for the same checkout,
 * Project, provider and model. */
export function moveMessageKey(preview: MovePreview) {
  const checkout = preview.checkout;
  return checkout
    ? JSON.stringify([preview.destination, preview.provider, preview.model, checkout])
    : preview.review;
}

/** The direct pairing is checked separately by the device sending the message. */
export function moveCanContinue(preview: MovePreview): boolean {
  const checkout = preview.checkout;
  if (preview.attachmentReview?.length) return false;
  if (!checkout) return true;
  return (
    !preview.folder && preview.canStartCheckout === true && checkout.project.versions !== undefined
  );
}

// Only a direct request about this conversation. In particular, quoted examples,
// instructions to a helper and other work in the same message stay ordinary text.
function moveVerb(before: string): "move" | "continue" | undefined {
  const request = before
    .trim()
    .replace(/[ \t]+/gu, " ")
    .replace(/^(?:hi|hello|hey)\b[,.!]? */iu, "")
    .replace(
      /^(?:(?:i )?(?:need to|have to|must|want to)|i(?: am|['’]m) going to) (?:reboot|restart|shut down)(?: (?:this|my|the) (?:mac|macbook|computer|laptop|desktop|pc))?[,!.]? +/iu,
      "",
    )
    .replace(/^(?:(?:can|could|would) you )?(?:please )?/iu, "");
  if (
    /^(?:move|transfer|hand off) (?:this|the) (?:thread|conversation|chat)(?: (?:and|with) (?:(?:its|my|the|our) )?(?:work|code|(?:uncommitted )?changes))? (?:to|over to)$/iu.test(
      request,
    )
  )
    return "move";
  if (
    /^(?:continue|resume|carry on|keep working)(?: (?:this|the) (?:thread|conversation|chat))? on$/iu.test(
      request,
    )
  )
    return "continue";
  return undefined;
}

function computerTarget(reference: string): ThreadMovePrompt["target"] | undefined {
  const mention = findAgentMentions(reference)[0];
  if (mention?.tag.kind === "computer" && mention.text === reference) {
    const { member, projectId } = mention.tag.destination;
    return { memberId: member, projectId };
  }
  const word = reference.slice(1);
  if (/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(word)) return { memberId: word };
  if (/^[\p{L}\p{N}_][\p{L}\p{N}\p{M}_.-]*$/u.test(word)) return { name: word };
  if (word.startsWith('"')) {
    try {
      const name: unknown = JSON.parse(word);
      return typeof name === "string" && name.trim() ? { name } : undefined;
    } catch {
      return undefined;
    }
  }
  const name = /^“([^”]+)”$/u.exec(word)?.[1];
  return name?.trim() ? { name } : undefined;
}

/** A request for a review only. No part of the source prompt becomes a follow-up message. */
export function readThreadMovePrompt(
  draft: string,
  computers?: ReadonlyArray<MoveComputer>,
): ThreadMovePrompt | undefined {
  if (draft.length > MAX_REQUEST_LENGTH) return;
  const at = draft.indexOf("@");
  if (at <= 0 || !/\s/u.test(draft.charAt(at - 1)) || /[\r\n]/u.test(draft.trim())) return;
  const verb = moveVerb(draft.slice(0, at));
  if (!verb) return;
  const addressed = draft
    .slice(at)
    .trimEnd()
    .replace(/[.!?]$/u, "")
    .trimEnd();
  const reference = addressed.replace(
    /,?[ \t]+(?:and|then|and then)[ \t]+(?:continue|resume|carry on|keep working)(?: there)?$/iu,
    "",
  );
  const target = computerTarget(reference);
  if (!target) return;
  const continuing = verb === "continue" || reference !== addressed;
  // A name already shown by the picker must still identify that computer
  // when the source answers the fresh permission check.
  if ("name" in target && computers) {
    const computer = resolveMoveComputer(computers, target);
    if (computer) return { target: { ...target, expectedMemberId: computer.memberId }, continuing };
  }
  return { target, continuing };
}

const key = (value: string) => value.normalize().toLowerCase();

/** A paired computer without a move grant can share a name with a granted one. */
export function ambiguousMoveComputer(
  computers: readonly MoveComputer[],
  target: ThreadMovePrompt["target"],
) {
  return (
    "name" in target && computers.filter((item) => key(item.name) === key(target.name)).length > 1
  );
}

/** Only the move picker’s current list can resolve an address. Never guess from a partial name. */
export function resolveMoveComputer(
  computers: ReadonlyArray<MoveComputer>,
  target: ThreadMovePrompt["target"],
): MoveComputer | undefined {
  const matches =
    "name" in target
      ? computers.filter((item) => key(item.name) === key(target.name))
      : computers.filter((item) => item.memberId === target.memberId);
  if (matches.length !== 1) return;
  if (
    "name" in target &&
    target.expectedMemberId &&
    target.expectedMemberId !== matches[0]?.memberId
  )
    return;
  return matches[0];
}

/** Keep a partial computer name out of path completion even if no computer matches. */
export function isMoveComputerQuery(
  draft: string,
  token: { readonly start: number; readonly query: string },
): boolean {
  return (
    draft.length <= MAX_REQUEST_LENGTH &&
    !/[\r\n]/u.test(draft.trim()) &&
    (/^["“]/u.test(token.query) || !/[\\/(:]/u.test(token.query)) &&
    moveVerb(draft.slice(0, token.start)) !== undefined
  );
}

/** Undefined leaves the regular @ menu alone. An empty list means no move targets matched. */
export function threadMoveChoices(
  computers: ReadonlyArray<MoveComputer>,
  draft: string,
  token: { readonly start: number; readonly query: string },
) {
  if (!isMoveComputerQuery(draft, token)) return;
  const query = key(token.query.replace(/^["“]/u, ""));
  const choices = moveComputerOptions(computers).filter(
    ({ label }) => query === "computer" || key(label).includes(query),
  );
  const exact = choices.findIndex((choice) => key(choice.label) === query);
  if (exact > 0) choices.unshift(...choices.splice(exact, 1));
  return choices;
}

/** Keep duplicate computer names distinguishable in both the @ menu and the move card. */
export function moveComputerOptions(computers: readonly MoveComputer[]) {
  const labels = agentMentionNames(
    computers.map(({ name, memberId }) => ({ name: name.normalize(), id: memberId })),
  );
  return computers.map(({ memberId, name }) => {
    const label = labels.get(memberId) ?? name;
    const reference = label === name.normalize() ? "@" + JSON.stringify(name) : "@" + memberId;
    return { memberId, label, reference };
  });
}
