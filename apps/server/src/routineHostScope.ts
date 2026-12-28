import { randomUUID } from "node:crypto";
import { decodeWindowId, type WindowId } from "@octant/contracts";

/**
 * The service scope a routine's runs act under. A routine is host-owned, so
 * the host creates its thread and starts its first turn as itself. Dispatch
 * used to borrow whichever local window happened to be registered: a run
 * failed when none was open, and otherwise took that window's identity and,
 * for Code, its Project binding. The usage-limit resume timer is host-owned
 * the same way and continues a stopped folder or checkout turn under this scope. A
 * goal loop runs each of its Work rounds under it, and a finished child run's
 * result is delivered into its parent thread under it. At start, the host
 * looks under it at the remote of each checkout thread whose push or pull request
 * step a restart left unknown, and settles the steps the remote proves.
 *
 * Minted per process and never registered with window authority, so no route
 * resolves to it and no renderer or paired device can claim it. Reaching this
 * scope grants nothing a routine's dispatcher has not already revalidated
 * against the routine's captured Project and authority, with one reach past
 * that Project: a routine's run, like any running turn, reads and acts on
 * threads in the person's other Projects whose switch lets agents in, and
 * starts threads there. Those calls pass the same checks as every turn's (the
 * Project's switch, no level above the run's without the person's card,
 * Plan refuses, Strict asks), and Code lets the host's launch start a thread under this scope
 * (`CheckoutThreadService.startProjectThread`), which it refuses to anything else here.
 * Of a checkout or folderless turn's platform tools it is offered only structured output
 * and inline HTML (`turnScope.ts`): the rest reach the host's Projects,
 * settings and theme, past what this scope may touch.
 * A thread action another member's agent sends here runs under this scope as
 * well, after the peer grant, its level and its fence are checked, with no
 * card: nobody on this computer can be asked for that member.
 */
export const ROUTINE_HOST_SCOPE_ID: WindowId = decodeWindowId(randomUUID());

export function isRoutineHostScope(scopeId: WindowId): boolean {
  return String(scopeId) === String(ROUTINE_HOST_SCOPE_ID);
}
