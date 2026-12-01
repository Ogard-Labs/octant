import type {
  PairedThreadSecretCommand,
  ThreadSecretAnswer,
  ThreadSecretRequestCard,
} from "@octant/contracts/thread-secrets";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  PAIRED_THREAD_SECRETS_PATH,
  readPairedThreadSecretReply,
  readPairedThreadSecrets,
} from "./pairedThreadSecretsClient";
import type { ThreadSecretReply } from "./threadSecretsClient";

function send(transport: MobileRemoteTransport, command: PairedThreadSecretCommand) {
  return transport.authenticatedFetch({
    method: "POST",
    path: PAIRED_THREAD_SECRETS_PATH,
    body: JSON.stringify(command),
    contentType: "application/json",
  });
}

/**
 * The secret cards this phone may answer in one thread. A refused read throws,
 * so a caller can tell "nothing is waiting" from "could not ask".
 */
export async function listMobileThreadSecretCards(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
}): Promise<ReadonlyArray<ThreadSecretRequestCard>> {
  const response = await send(input.transport, { kind: "list", threadId: input.threadId });
  return (await readPairedThreadSecrets(response)).requests;
}

/** Sends one answer. Throws where the outcome is not known. */
export async function answerMobileThreadSecretCard(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly answer: ThreadSecretAnswer;
}): Promise<ThreadSecretReply> {
  return readPairedThreadSecretReply(
    await send(input.transport, {
      kind: "answer",
      threadId: input.threadId,
      answer: input.answer,
    }),
  );
}
