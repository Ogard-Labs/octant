import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  ConversationInputPurpose,
  ConversationInputReference,
} from "@octant/contracts/conversation-inputs";

type Mode = ConversationInputReference["source"]["mode"];
const MODES: Readonly<Record<ConversationInputPurpose, ReadonlyArray<Mode>>> = {
  "child-delegation": [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
  "provider-switch": [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
  rewind: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
  fork: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
  branch: [THREAD_ROUTE.text],
  "fork-merge-back": [THREAD_ROUTE.checkout],
};

/** The modes with an existing continuation path; inputs do not invent a new path. */
export function permitsConversationInputs(purpose: ConversationInputPurpose, mode: Mode): boolean {
  return MODES[purpose].includes(mode);
}
