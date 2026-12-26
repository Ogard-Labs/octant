import { expect, it } from "vitest";
import {
  loadMobileMessageQueue,
  moveMobileQueuedMessage,
  pauseMobileMessageQueue,
  queueMobileMessage,
  resumeMobileMessageQueue,
  sendMobileQueuedMessageNow,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { createMockMessageQueue } from "./mobileMockSteering";
import { sampleClock } from "./sampleClock";

const scope = { mode: "work", threadId: "50000000-0000-4000-8000-000000000001" } as const;

it("lets the sample computer's queue be steered, ordered, paused and resumed from the phone", async () => {
  const steered: string[] = [];
  const later: Array<() => void> = [];
  const answer = createMockMessageQueue({
    ...scope,
    clock: sampleClock(),
    onSteered: ({ body }) => void steered.push(body),
    later: (run) => void later.push(run),
  });
  const transport: MobileRemoteTransport = {
    hostId: "sample",
    authenticatedFetch: async (request) => answer(request) ?? new Response(null, { status: 404 }),
  };
  const read = async () => {
    const queue = await loadMobileMessageQueue(transport, scope);
    if (queue === undefined) throw new Error("The sample queue did not answer.");
    return queue;
  };
  const send = (index: number, prompt: string, timing?: "next-turn") =>
    queueMobileMessage({
      transport,
      scope,
      messageId: `88000000-0000-4000-8000-0000000000${String(10 + index)}`,
      prompt,
      timing,
    });

  await send(0, "Shorter, please");
  expect((await read()).items.at(-1)).toMatchObject({ steering: true });
  for (const run of later.splice(0)) run();
  expect(steered).toEqual(["Shorter, please"]);
  await send(1, "Then stop", "next-turn");
  await send(2, "/compact");
  expect((await read()).items.map((item) => item.steering)).toEqual(Array(4).fill(undefined));

  const before = await read();
  const second = String(before.items[1]?.messageId);
  await moveMobileQueuedMessage({ transport, snapshot: before, messageId: second, step: -1 });
  expect(String((await read()).items[0]?.messageId)).toBe(second);
  await pauseMobileMessageQueue({ transport, snapshot: await read() });
  const paused = await read();
  expect(paused).toMatchObject({ paused: true, holdReason: "paused" });
  expect(
    await sendMobileQueuedMessageNow({ transport, snapshot: paused, messageId: second }),
  ).toMatchObject({ status: "refused", reason: "paused" });
  await resumeMobileMessageQueue({ transport, snapshot: paused });
  expect((await read()).holdReason).toBeUndefined();
});
