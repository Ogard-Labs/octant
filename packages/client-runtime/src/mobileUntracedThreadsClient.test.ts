import { describe, expect, it } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { readMobileUntracedThreads } from "./mobileUntracedThreadsClient";

const threadId = "68000000-0000-4000-8000-000000000001";

function transportAnswering(answer: () => Response | Promise<Response>) {
  const asked: Array<{ path: string; method: string }> = [];
  const transport: MobileRemoteTransport = {
    hostId: "68000000-0000-4000-8000-0000000000ff",
    authenticatedFetch: (async (input: { path: string; method: string }) => {
      asked.push({ path: input.path, method: input.method });
      return answer();
    }) as MobileRemoteTransport["authenticatedFetch"],
  };
  return { transport, asked };
}

describe("the threads a computer marked Leave no trace", () => {
  it("names the threads the computer marked Leave no trace", async () => {
    const { transport, asked } = transportAnswering(() =>
      Response.json({
        kind: "person-memory",
        // A newer host may add fields; they are not read.
        futureField: true,
        untracedThreads: [
          { mode: "work", threadId, title: "Salary talk", markedAt: "2026-12-01T00:00:00.000Z" },
        ],
      }),
    );
    const read = await readMobileUntracedThreads(transport);
    expect(read).toEqual({ status: "read", threads: new Set([`work:${threadId}`]) });
    expect(asked).toEqual([{ path: "/api/person-memory", method: "GET" }]);
  });

  it("says refused when the computer will not show this session its memory, and unavailable when it cannot be reached", async () => {
    const refused = transportAnswering(() =>
      Response.json({ kind: "person-memory-refused", reason: "not-person" }, { status: 403 }),
    );
    expect(await readMobileUntracedThreads(refused.transport)).toEqual({ status: "refused" });
    const unauthorized = transportAnswering(() => new Response("", { status: 401 }));
    expect(await readMobileUntracedThreads(unauthorized.transport)).toEqual({ status: "refused" });
    const down = transportAnswering(() => Promise.reject(new Error("offline")));
    expect(await readMobileUntracedThreads(down.transport)).toEqual({ status: "unavailable" });
    const broken = transportAnswering(() => new Response("oops", { status: 500 }));
    expect(await readMobileUntracedThreads(broken.transport)).toEqual({ status: "unavailable" });
    const odd = transportAnswering(() => Response.json({ kind: "something-else" }));
    expect(await readMobileUntracedThreads(odd.transport)).toEqual({ status: "unavailable" });
  });
});
