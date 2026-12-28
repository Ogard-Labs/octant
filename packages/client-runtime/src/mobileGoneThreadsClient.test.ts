import { describe, expect, it } from "vitest";
import { readMobileGoneThreads } from "./mobileGoneThreadsClient";

const computer = (archived: ReadonlyArray<{ readonly type: string }>) => ({
  hostId: "studio",
  authenticatedFetch: async ({ path }: { readonly path: string }) => {
    if (path === "/api/work/threads/bootstrap") return Response.json({ threads: [] });
    // A host without the Code navigation read, whose bootstrap then fails.
    if (path === "/api/code/navigation") return new Response(null, { status: 404 });
    if (path === "/api/projects/bootstrap") return Response.json({ archived });
    return Response.json({ category: "unavailable", message: "Not now." }, { status: 503 });
  },
});
const asked = [
  { mode: "chat", threadId: "a-chat" },
  { mode: "work", threadId: "a-work-thread" },
  { mode: "code", threadId: "a-code-thread" },
] as const;

describe("asking a computer which threads are gone", () => {
  it("does not count a folder thread of an archived Project, which its list leaves out", async () => {
    expect([...(await readMobileGoneThreads(computer([{ type: "work" }]), asked))]).toEqual([]);
  });

  it("counts a missing folder thread as gone, and nothing a failed read was asked about", async () => {
    expect([...(await readMobileGoneThreads(computer([{ type: "code" }]), asked))]).toEqual([
      "work:a-work-thread",
    ]);
  });
});
