import { expect, it, vi } from "vitest";
import { decodeCodeOperationApprovalRequest } from "@octant/contracts";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { createCodeOperationApprovalClient } from "./codeOperationApprovalClient";

it("sends a paired rewind approval in the format an installed host accepts", async () => {
  const command = {
    kind: THREAD_COMMAND.checkout.rewind,
    threadId: "10000000-0000-4000-8000-000000000001",
    checkoutId: "20000000-0000-4000-8000-000000000001",
    operationId: "30000000-0000-4000-8000-000000000001",
    fromOperationId: "40000000-0000-4000-8000-000000000001",
    previewOperationId: "50000000-0000-4000-8000-000000000001",
    filesOperationId: "60000000-0000-4000-8000-000000000001",
    gitOperationId: "70000000-0000-4000-8000-000000000001",
    scope: "files",
    fileScope: "thread",
  };
  const request = decodeCodeOperationApprovalRequest({ effect: { kind: "operation", command } });
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({ message: "Already restored." }, { status: 409 }),
  );
  const client = createCodeOperationApprovalClient({
    baseUrl: "http://127.0.0.1:1",
    windowCapability: "paired",
    fetch,
  });
  await expect(client.ask(request)).resolves.toEqual({
    status: "refused",
    message: "Already restored.",
  });
  const sent = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
  expect(sent).toEqual({
    effect: {
      kind: "operation",
      command: { ...command, kind: WIRE_THREAD_COMMAND.checkout.rewind },
    },
  });
  expect(decodeCodeOperationApprovalRequest(sent)).toEqual(request);
  expect(request.effect).toEqual({ kind: "operation", command });
});
