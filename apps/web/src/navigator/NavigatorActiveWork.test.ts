import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { describe, expect, it } from "vitest";
import { deskCatalogRef } from "./NavigatorActiveWork";
import { zenPinnedThreadIds } from "../zen/zenThreadActions";

const threadId = "00000000-0000-4000-8000-000000000051";
const here = { hostId: String(LOCAL_HOST_ID) };

describe("pinning Navigator's waiting rows to Zen's desk", () => {
  it("names a thread on this computer the way the desk's catalog does", () => {
    expect(deskCatalogRef(here, { mode: "work", threadId }, new Set())).toBe(`work:${threadId}`);
  });

  it("offers nothing for another computer's thread, a subagent's run, or a thread already on the desk", () => {
    expect(deskCatalogRef({ hostId: "studio" }, { mode: "code", threadId }, new Set())).toBe(
      undefined,
    );
    expect(
      deskCatalogRef(
        here,
        { mode: "code", threadId, runId: "00000000-0000-4000-8000-000000000052" },
        new Set(),
      ),
    ).toBe(undefined);
    const desk = zenPinnedThreadIds({
      elements: [{ kind: "notes" }, { kind: "thread", sourceContext: { threadId } }],
    });
    expect(deskCatalogRef(here, { mode: "code", threadId }, desk)).toBe(undefined);
  });
});
