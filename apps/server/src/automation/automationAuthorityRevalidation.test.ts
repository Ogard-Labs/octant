import { describe, expect, it } from "vitest";
import {
  automationPromptDigest,
  revalidateAutomationAuthority,
  type AutomationAuthorityLiveFacts,
} from "./automationAuthorityRevalidation";
import {
  AUTOMATION_TEST_IDS,
  automationDefinitionFixture,
  automationRunForDefinition,
} from "./automationTestFixtures";

function facts(
  overrides: Partial<AutomationAuthorityLiveFacts> = {},
): AutomationAuthorityLiveFacts {
  const definition = automationDefinitionFixture();
  return {
    hostId: "local",
    project: {
      id: definition.projectId,
      type: "work",
      lifecycle: "active",
      version: definition.projectVersion,
      binding: { canonicalRoot: "/tmp/project" },
      bindingHistory: [
        {
          revisionId: AUTOMATION_TEST_IDS.bindingRevision,
          currentBinding: { canonicalRoot: "/tmp/project" },
        },
      ],
    } as never,
    providerInstance: {
      id: AUTOMATION_TEST_IDS.providerInstance,
      enabled: true,
    } as never,
    providerSupportsModel: true,
    executionProfileMatches: true,
    authorityDigestMatches: true,
    extensionTrustMatches: true,
    codeBindingMatches: true,
    workBindingMatches: true,
    ...overrides,
  };
}

describe("revalidateAutomationAuthority", () => {
  it("accepts matching live host facts", () => {
    const definition = automationDefinitionFixture();
    const run = automationRunForDefinition(definition);
    expect(revalidateAutomationAuthority({ definition, run, facts: facts() })).toEqual({
      kind: "ok",
    });
  });

  it("fails closed on host, project, binding, profile, provider, and digest mismatches", () => {
    const definition = automationDefinitionFixture();
    const run = automationRunForDefinition(definition);
    expect(
      revalidateAutomationAuthority({
        definition,
        run,
        facts: facts({ hostId: "other-host" }),
      }).kind,
    ).toBe("blocked");
    expect(
      revalidateAutomationAuthority({
        definition,
        run,
        facts: facts({ project: undefined }),
      }),
    ).toMatchObject({ kind: "blocked", reason: "project-mismatch" });
    expect(
      revalidateAutomationAuthority({
        definition,
        run,
        facts: facts({ workBindingMatches: false }),
      }),
    ).toMatchObject({ kind: "blocked", reason: "binding-mismatch" });
    expect(
      revalidateAutomationAuthority({
        definition,
        run,
        facts: facts({ executionProfileMatches: false }),
      }),
    ).toMatchObject({ kind: "blocked", reason: "execution-profile-mismatch" });
    expect(
      revalidateAutomationAuthority({
        definition,
        run,
        facts: facts({ providerSupportsModel: false }),
      }),
    ).toMatchObject({ kind: "blocked", reason: "provider-capability-mismatch" });
    expect(
      revalidateAutomationAuthority({
        definition,
        run,
        facts: facts({ authorityDigestMatches: false }),
      }),
    ).toMatchObject({ kind: "blocked", reason: "authority-mismatch" });
    expect(
      revalidateAutomationAuthority({
        definition,
        run,
        facts: facts({ extensionTrustMatches: false }),
      }),
    ).toMatchObject({ kind: "blocked", reason: "authority-mismatch" });
  });

  it("never runs a Work routine saved without the shell and Git every folder turn now holds", () => {
    const withoutShell = {
      filesystem: true,
      shell: false,
      git: false,
      network: false,
      tools: true,
      subagents: false,
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
    } as const;
    const definition = automationDefinitionFixture({
      authorityProfile: {
        profileId: AUTOMATION_TEST_IDS.authorityProfile,
        profileVersion: 1,
        requested: withoutShell,
        effective: withoutShell,
        effectiveAuthorityDigest: "automation-authority-digest",
      },
    } as never);
    const run = automationRunForDefinition(definition);
    expect(revalidateAutomationAuthority({ definition, run, facts: facts() })).toMatchObject({
      kind: "blocked",
      reason: "authority-mismatch",
    });

    // Saved again under a profile that grants them, it runs.
    const saved = automationDefinitionFixture();
    expect(
      revalidateAutomationAuthority({
        definition: saved,
        run: automationRunForDefinition(saved),
        facts: facts(),
      }),
    ).toMatchObject({ kind: "ok" });
  });

  it("saves and runs a routine with a Full access profile", () => {
    const run = automationRunForDefinition(automationDefinitionFixture());
    const full = {
      ...run,
      authoritySnapshot: {
        ...run.authoritySnapshot,
        requested: { ...run.authoritySnapshot.requested, executionPolicy: "full-access" as const },
        effective: { ...run.authoritySnapshot.effective, executionPolicy: "full-access" as const },
      },
    };
    expect(
      revalidateAutomationAuthority({
        definition: automationDefinitionFixture(),
        run: full as never,
        facts: facts(),
      }),
    ).toEqual({ kind: "ok" });
  });
  it("runs a thread-finished and a webhook routine at the level they were given", () => {
    const definition = automationDefinitionFixture();
    const run = automationRunForDefinition(definition);
    const webhook = {
      kind: "integration-event",
      integrationId: "octant.webhooks",
      sourceId: "endpoint",
      filters: { endpoint: "AAAAAAAAAAAAAAAAAAAAAA" },
      pollMinutes: 1,
      automaticStartLimit: 8,
    };
    for (const levels of [
      { projectLevel: "opted-in" },
      { runLevel: "auto" },
      { runLevel: "full-access" },
    ]) {
      const given = {
        ...run,
        definitionSnapshot: { ...run.definitionSnapshot, trigger: webhook, ...levels },
      };
      expect(
        revalidateAutomationAuthority({ definition, run: given as never, facts: facts() }),
      ).toEqual({ kind: "ok" });
      const finished = {
        ...run,
        occurrence: { kind: "thread-finished" },
        definitionSnapshot: { ...run.definitionSnapshot, ...levels },
      };
      expect(
        revalidateAutomationAuthority({ definition, run: finished as never, facts: facts() }),
      ).toEqual({ kind: "ok" });
    }
  });
  it("does not refuse a Full access run under Strict, whose turn still asks", () => {
    // Revalidation reads no Strict: the run starts, and Strict asks in its turn
    // as it does in any Full access turn.
    const definition = automationDefinitionFixture();
    const run = automationRunForDefinition(definition);
    const full = {
      ...run,
      definitionSnapshot: { ...run.definitionSnapshot, runLevel: "full-access" },
    };
    expect(
      revalidateAutomationAuthority({ definition, run: full as never, facts: facts() }),
    ).toEqual({ kind: "ok" });
  });

  it("digests the task prompt stably", () => {
    expect(automationPromptDigest("Summarize the Project's open work.")).toEqual(
      automationPromptDigest("Summarize the Project's open work."),
    );
    expect(automationPromptDigest("a")).not.toEqual(automationPromptDigest("b"));
  });
});
