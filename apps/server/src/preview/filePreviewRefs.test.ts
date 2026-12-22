import { decodePreviewHostId } from "@octant/contracts/previews";
import { decodeProjectId } from "@octant/contracts/projects";
import { describe, expect, it } from "vitest";
import { FilePreviewRefs } from "./filePreviewRefs";

const projectA = decodeProjectId("00000000-0000-4000-8000-0000000009c1");
const projectB = decodeProjectId("00000000-0000-4000-8000-0000000009c2");

function refs(maxRefsPerProject?: number) {
  let next = 0;
  return new FilePreviewRefs<string>({
    hostId: decodePreviewHostId("00000000-0000-4000-8000-0000000009f1"),
    uuid: () => {
      next += 1;
      return `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
    },
    ...(maxRefsPerProject === undefined ? {} : { maxRefsPerProject }),
  });
}

describe("FilePreviewRefs", () => {
  it("gives one path one token, so reopening a file selects the tab it already has", () => {
    const registry = refs();

    const first = registry.remember(projectA, "summary.md");
    const second = registry.remember(projectA, "summary.md");

    expect(second).toEqual(first);
    expect(registry.lookup({ projectId: projectA, hostId: registry.hostId, ...first })).toBe(
      "summary.md",
    );
  });

  it("refuses a token minted for another Project rather than resolving it", () => {
    const registry = refs();

    const target = registry.remember(projectA, "summary.md");

    // The Project is part of the lookup, so a token cannot be replayed against
    // another Project's folder even by a caller that holds it.
    expect(
      registry.lookup({ projectId: projectB, hostId: registry.hostId, ...target }),
    ).toBeUndefined();
  });

  it("resolves nothing for a token this host never minted", () => {
    const registry = refs();
    const first = registry.remember(projectA, "file");
    expect(
      registry.lookup({
        ...first,
        projectId: projectA,
        hostId: registry.hostId,
        opaqueRef: "not-a-ref" as never,
      }),
    ).toBeUndefined();
  });

  it("forgets the oldest path rather than growing without bound", () => {
    const registry = refs(2);

    const oldest = registry.remember(projectA, "a.txt");
    registry.remember(projectA, "b.txt");
    registry.remember(projectA, "c.txt");

    // Forgetting is safe: the next listing mints the path another token.
    expect(
      registry.lookup({ projectId: projectA, hostId: registry.hostId, ...oldest }),
    ).toBeUndefined();
    expect(registry.remember(projectA, "a.txt")).not.toEqual(oldest);
  });

  it("keeps each Project's paths in its own budget", () => {
    const registry = refs(1);

    const inA = registry.remember(projectA, "a.txt");
    const inB = registry.remember(projectB, "b.txt");

    expect(registry.lookup({ projectId: projectA, hostId: registry.hostId, ...inA })).toBe("a.txt");
    expect(registry.lookup({ projectId: projectB, hostId: registry.hostId, ...inB })).toBe("b.txt");
  });
});
