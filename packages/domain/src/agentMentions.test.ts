import type { AgentMentionCatalog } from "@octant/contracts/agent-mentions";
import { describe, expect, it } from "vitest";
import {
  agentMentionChoices,
  agentMentionFromChoice,
  agentMentionProjects,
  formatAgentMentionAccountMeta,
  formatAgentMentionProviderRowMeta,
  maskAgentMentions,
  findAgentMentions,
  formatAgentMention,
  insertAgentMention,
  type AgentMention,
} from "./agentMentions";

const member = "a19f9acd-29fd-498d-8927-f1cab867309f";
const projectId = "cc591fba-8fa5-42b4-83f2-2bf441b08aab";
const destination = { member, projectId };
const providerInstanceId = "80000000-0000-4000-8000-000000000001";
const model = { kind: "model", providerInstanceId, modelId: "org/atlas:latest" } as const;

describe("agent references in prompt text", () => {
  it("preserves several independent selections and the original model spelling", () => {
    const tags: ReadonlyArray<AgentMention> = [
      model,
      { kind: "provider", providerInstanceId },
      { kind: "computer", destination },
      { kind: "provider", providerInstanceId, destination },
      { ...model, reasoning: "high", destination },
      { ...model, destination },
    ];
    expect(formatAgentMention(model)).toBe(`@model(${providerInstanceId}/org/atlas:latest)`);
    const prompt = "Review " + tags.map(formatAgentMention).join(", then ") + ".";
    const matches = findAgentMentions(prompt);
    expect(matches.map((entry) => entry.tag)).toEqual(tags);
    for (const match of matches) expect(prompt.slice(match.start, match.end)).toBe(match.text);
  });

  it("keeps unrelated references and character offsets when another resolver reads the prompt", () => {
    const agent = formatAgentMention({ ...model, destination });
    expect(maskAgentMentions(`@search ${agent} @model`)).toBe(
      `@search ${" ".repeat(agent.length)} @model`,
    );
  });

  it("leaves an email, a file, a tool name and incomplete or invalid destinations as text", () => {
    for (const text of [
      "file@provider(id)",
      "@models/schema.ts",
      "@computer",
      "@provider(team, project=missing)",
      `@computer(${member})`,
      `@computer(${member}, project=broken)`,
      `@model(team/atlas, member=${member})`,
      `@model(team/atlas, member=${member}, project=${projectId}, more=x)`,
      "@model(team/atlas, reasoning=)",
    ]) {
      expect(findAgentMentions(text)).toEqual([]);
    }
  });

  it("replaces just the requested span and keeps punctuation and newlines outside the chip", () => {
    const tag = { kind: "computer", destination } as const;
    const text = formatAgentMention(tag);
    const result = insertAgentMention("On @mac\ntest", { start: 3, end: 7 }, tag);
    expect(result).toEqual({ draft: `On ${text}\ntest`, caret: 4 + text.length });
    const edited = insertAgentMention(result.draft, { start: 3, end: 3 + text.length }, model);
    expect(edited.draft).toBe(`On ${formatAgentMention(model)}\ntest`);
  });
});

const account = {
  providerInstanceId,
  displayName: "Studio account",
  driverKind: "codex",
  modelIds: ["org/atlas", "atlas-quick", "other"],
  models: [
    { id: "org/atlas", label: "Atlas Prime" },
    { id: "atlas-quick", label: "Fast" },
  ],
  reasoningByModel: { "org/atlas": ["low", "high"] },
};
const catalog: AgentMentionCatalog = {
  computers: [{ name: "Mac mini", memberId: member }],
  projects: [],
  targets: [account, { ...account, providerInstanceId: projectId, displayName: "Personal" }],
};

describe("searching the agent menu", () => {
  it("keeps distinct accounts, matches a model id or label, and offers the account's settings", () => {
    const matches = agentMentionChoices(catalog, "PRIME");
    expect(matches).toMatchObject([
      { kind: "model", providerName: "Studio account", reasoningValues: ["low", "high"] },
      { kind: "model", providerName: "Personal" },
    ]);
    expect(agentMentionChoices(catalog, "atlas-quick")[0]).toMatchObject({ modelName: "Fast" });
    expect(agentMentionChoices(catalog, "other")[0]).toMatchObject({ modelName: "other" });
    expect(agentMentionChoices(catalog, "atlas:personal")).toHaveLength(2);
  });

  it("matches a provider profile or driver, promoting an exact provider ahead of its models", () => {
    expect(agentMentionChoices(catalog, "personal")[0]).toMatchObject({
      kind: "provider",
      providerName: "Personal",
    });
    expect(agentMentionChoices(catalog, "codex").filter((c) => c.kind === "model")).toHaveLength(6);
    expect(agentMentionChoices(catalog, "macmini")).toEqual([
      { kind: "computer", name: "Mac mini", memberId: member },
    ]);
    expect(agentMentionChoices(catalog, "missing")).toEqual([]);
  });

  it("keeps every kind discoverable under a small limit and supports category searches", () => {
    expect(new Set(agentMentionChoices(catalog, "", 3).map((c) => c.kind))).toEqual(
      new Set(["model", "provider", "computer"]),
    );
    for (const query of ["model", "provider", "computer"]) {
      const matches = agentMentionChoices(catalog, query);
      expect(matches.length).toBeGreaterThan(0);
      expect(matches.every((choice) => choice.kind === query)).toBe(true);
    }
    expect(agentMentionChoices(catalog, "", 0)).toEqual([]);
  });

  it("shows distinct names for repeated accounts, models, computers and Projects without changing their IDs", () => {
    const targets = [member, projectId].map((id) => ({
      ...account,
      providerInstanceId: id,
      displayName: "Work",
      modelIds: ["one", "two"],
      models: ["one", "two"].map((id) => ({ id, label: "Atlas" })),
    }));
    const computers = [member, projectId].map((memberId) => ({ memberId, name: "Studio" }));
    const models = agentMentionChoices({ ...catalog, targets, computers }, "atlas");
    expect(models).toHaveLength(4);
    expect(
      new Set(models.map((m) => m.kind === "model" && [m.providerName, m.modelName].join(" ")))
        .size,
    ).toBe(4);
    expect(models[0]).toMatchObject({ modelId: "one", providerInstanceId: member });
    expect(agentMentionChoices({ ...catalog, computers }, "studio")[0]).toEqual({
      kind: "computer",
      memberId: member,
      name: "Studio · " + member.slice(-6),
    });
    const projects = agentMentionProjects(
      [member, projectId].map((id) => ({ mode: "work", name: "Notes", projectId: id })),
    );
    expect(projects[0]?.name).not.toEqual(projects[1]?.name);
    expect(projects[1]?.projectId).toBe(projectId);
  });

  it("uses advertised options only and keeps the exact profile on the chosen computer", () => {
    const [choice] = agentMentionChoices(
      { ...catalog, targets: [{ ...account, modelIds: ["constructor"], reasoningByModel: {} }] },
      "model",
    );
    if (choice?.kind !== "model") throw new Error("Missing model");
    expect(choice.reasoningValues).toEqual([]);
    expect(agentMentionFromChoice(choice, destination)).toEqual({
      kind: "model",
      modelId: "constructor",
      providerInstanceId,
      destination,
    });
  });

  it("drops duplicate and unrepresentable model ids and never invents a provider without an eligible model", () => {
    const targets = [
      { ...account, modelIds: ["other", "other", "bad, member=x", "space here"] },
      { ...account, providerInstanceId: projectId, modelIds: [] },
    ];
    expect(agentMentionChoices({ ...catalog, targets }, "model")).toMatchObject([
      { kind: "model", modelId: "other" },
    ]);
    expect(agentMentionChoices({ ...catalog, targets }, "provider")).toHaveLength(1);
  });

  it("formats provider and profile names clearly and matches provider display names", () => {
    expect(
      formatAgentMentionAccountMeta({ providerName: "Claude Code", driverKind: "claude" }),
    ).toBe("Claude Code");
    expect(formatAgentMentionAccountMeta({ providerName: "Claude", driverKind: "claude" })).toBe(
      "Claude Code",
    );
    expect(formatAgentMentionAccountMeta({ providerName: "Work", driverKind: "claude" })).toBe(
      "Claude Code · Work",
    );
    expect(
      formatAgentMentionAccountMeta({ providerName: "Claude Gmail", driverKind: "claude" }),
    ).toBe("Claude Code · Claude Gmail");
    expect(
      formatAgentMentionAccountMeta({
        providerName: "Claude Code · a1b2c3",
        driverKind: "claude",
      }),
    ).toBe("Claude Code · a1b2c3");
    expect(
      formatAgentMentionProviderRowMeta({ providerName: "Claude Code", driverKind: "claude" }),
    ).toBe("Provider");
    expect(
      formatAgentMentionProviderRowMeta({ providerName: "Claude", driverKind: "claude" }),
    ).toBe("Provider");
    expect(formatAgentMentionProviderRowMeta({ providerName: "Work", driverKind: "claude" })).toBe(
      "Claude Code · Provider",
    );

    const copilotCatalog: AgentMentionCatalog = {
      computers: [],
      projects: [],
      targets: [
        {
          providerInstanceId,
          displayName: "Work",
          driverKind: "copilot",
          modelIds: ["gpt-5"],
          models: [{ id: "gpt-5", label: "GPT-5" }],
        },
      ],
    };
    expect(agentMentionChoices(copilotCatalog, "github")[0]).toMatchObject({
      kind: "provider",
      providerName: "Work",
      driverName: "GitHub Copilot",
    });
  });

  it("returns more than twelve matches when multiple accounts share models", () => {
    const multiTargets = Array.from({ length: 6 }, (_, index) => ({
      providerInstanceId: `80000000-0000-4000-8000-00000000000${index + 1}`,
      displayName: `Claude ${index + 1}`,
      driverKind: "claude",
      modelIds: ["opus-5.6", "opus-5.5", "sonnet-5.6"],
      models: [
        { id: "opus-5.6", label: "Claude Opus 5.6" },
        { id: "opus-5.5", label: "Claude Opus 5.5" },
        { id: "sonnet-5.6", label: "Claude Sonnet 5.6" },
      ],
    }));
    expect(
      agentMentionChoices({ computers: [], projects: [], targets: multiTargets }, "opus"),
    ).toHaveLength(12);
    expect(
      agentMentionChoices({ computers: [], projects: [], targets: multiTargets }, "claude").filter(
        (choice) => choice.kind === "model",
      ),
    ).toHaveLength(18);
  });
});
