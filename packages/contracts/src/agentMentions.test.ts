import { describe, expect, it } from "vitest";
import { decodeAgentMentionCatalog, decodeAgentMentionRequest } from "./agentMentions";

const member = "18c6844a-5c5a-4c5c-aa1e-9b157deb7d49";
const project = "bba4c85e-400a-42fe-86f0-2f121ad0332c";

describe("agent mention discovery", () => {
  it("accepts a draft, a thread and an explicit destination, refusing unknown or invalid scopes", () => {
    for (const request of [
      { mode: "chat" },
      { mode: "work", projectId: project },
      { mode: "code", threadId: project, member, destinationProjectId: project, search: "fast" },
    ])
      expect(decodeAgentMentionRequest(request)).toEqual(request);
    for (const invalid of [
      { mode: "other" },
      { mode: "chat", member: "Laptop" },
      { mode: "code", threadId: "x" },
      { mode: "work", projectId: "x" },
      { mode: "work", destinationProjectId: project },
      { mode: "chat", callerLevel: "full-access" },
      { mode: "chat", search: "x".repeat(129) },
    ])
      expect(() => decodeAgentMentionRequest(invalid)).toThrow();
  });

  it("keeps model identities, drops unknown answer fields and rejects out-of-bounds rows", () => {
    const computer = { memberId: member, name: "Laptop" };
    const target = {
      providerInstanceId: "p",
      displayName: "My profile",
      driverKind: "codex",
      modelIds: ["m"],
      models: [{ id: "m", label: "Model" }],
      reasoningByModel: { m: ["low", "high"] },
    };
    const catalog = {
      projects: [{ projectId: project, name: "App", mode: "code" }],
      computers: [computer],
      targets: [target],
    };
    expect(
      decodeAgentMentionCatalog({ ...catalog, targets: [{ ...target, future: true }], future: 42 }),
    ).toEqual(catalog);
    expect(() =>
      decodeAgentMentionCatalog({ ...catalog, computers: Array(257).fill(computer) }),
    ).toThrow();
    expect(() =>
      decodeAgentMentionCatalog({
        ...catalog,
        projects: [{ projectId: project, name: "App", mode: "chat" }],
      }),
    ).toThrow();
  });
});
