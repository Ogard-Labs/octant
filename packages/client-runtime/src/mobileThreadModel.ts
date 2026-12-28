import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  CheckoutThreadUpdated,
  FolderThreadUpdated,
  decodeHostAnswer,
  type ProviderModelOptionValues,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { keepDeclaredModelOptionValues, type MobileModelOption } from "./mobileProviderClient";

type MobileThreadModelChange =
  | { readonly status: "changed" }
  | { readonly status: "refused" | "unconfirmed"; readonly message: string };

const UNCONFIRMED: MobileThreadModelChange = {
  status: "unconfirmed",
  message: "The host did not confirm the model change. Check the thread before trying again.",
};

/** A model and its settings are one edit against the version the picker opened on. */
export async function changeMobileThreadModel(input: {
  readonly transport: MobileRemoteTransport;
  readonly mode: FolderBoundRoute;
  readonly thread: { readonly id: string; readonly version: number };
  readonly model: Pick<MobileModelOption, "providerInstanceId" | "modelId" | "settings">;
  readonly values: ProviderModelOptionValues;
}): Promise<MobileThreadModelChange> {
  const { transport, mode, thread, model } = input;
  const values = keepDeclaredModelOptionValues(model.settings, input.values);
  try {
    const response = await transport.authenticatedFetch({
      method: "POST",
      path: mode === THREAD_ROUTE.folder ? "/api/work/threads/commands" : "/api/code/commands",
      contentType: "application/json",
      body: JSON.stringify({
        kind:
          mode === THREAD_ROUTE.folder
            ? THREAD_COMMAND.folder.changeProvider
            : THREAD_COMMAND.checkout.changeProvider,
        threadId: thread.id,
        expectedVersion: thread.version,
        providerInstanceId: model.providerInstanceId,
        modelId: model.modelId,
        // Code keeps the current model's values when the field is absent.
        modelOptionValues: values,
      }),
    });
    const body: unknown = await response.json().catch(() => undefined);
    // A Work refusal can also arrive in a successful command response.
    if (
      typeof body === "object" &&
      body !== null &&
      "message" in body &&
      typeof body.message === "string" &&
      body.message.trim().length > 0 &&
      (!response.ok || "category" in body)
    ) {
      return { status: "refused", message: body.message };
    }
    if (response.status === 409)
      return {
        status: "refused",
        message: "The thread changed on the host. Refresh and try again.",
      };
    if (!response.ok) return UNCONFIRMED;
    const updated =
      mode === THREAD_ROUTE.folder
        ? decodeHostAnswer(FolderThreadUpdated)(body).thread
        : decodeHostAnswer(CheckoutThreadUpdated)(body).thread;
    const confirmed = updated.modelOptionValues ?? {};
    return String(updated.id) === thread.id &&
      updated.version > thread.version &&
      String(updated.providerInstanceId) === model.providerInstanceId &&
      String(updated.modelId) === model.modelId &&
      Object.keys(confirmed).length === Object.keys(values).length &&
      Object.entries(values).every(([id, value]) => confirmed[id] === value)
      ? { status: "changed" }
      : UNCONFIRMED;
  } catch {
    return UNCONFIRMED;
  }
}
