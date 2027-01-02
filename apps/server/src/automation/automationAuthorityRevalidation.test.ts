import { describe, expect, it } from "vitest";
import { OCTANT_HARNESS_OFF_MESSAGE } from "@octant/domain/octant-harness-policy";
import {
  automationPromptDigest,
  revalidateAutomationAuthority,
  type AutomationAuthorityLiveFacts,
} from "./automationAuthorityRevalidation";
import { resolveAutomationAuthorityLiveFacts } from "./resolveAutomationAuthorityLiveFacts";
import {
  AUTOMATION_TEST_IDS,
  automationDefinitionFixture,
  automationRemoteDevicePrincipal,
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

  it("finds nothing wrong with an automation whose account waits for Octant Harness", () => {
    const definition = automationDefinitionFixture();
    const run = automationRunForDefinition(definition);

    expect(
      revalidateAutomationAuthority({
        definition,
        run,
        facts: facts({ providerRefusal: OCTANT_HARNESS_OFF_MESSAGE }),
      }),
    ).toEqual({ kind: "ok" });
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

  it("names what the device that lost its access had done, and what the person can do about it", () => {
    const recurring = automationDefinitionFixture({
      trigger: { kind: "interval", anchorAt: "2026-10-31T12:00:00.000Z", intervalMinutes: 60 },
    } as never);
    const followUp = automationDefinitionFixture({
      targetPolicy: "same-thread",
      missedRunPolicy: "run-once",
    });
    const refused = (
      definition: typeof recurring,
      overrides: Partial<AutomationAuthorityLiveFacts>,
    ) =>
      revalidateAutomationAuthority({
        definition,
        run: automationRunForDefinition(definition),
        facts: facts(overrides),
      });
    expect(refused(recurring, { authorAuthorized: false })).toEqual({
      kind: "blocked",
      reason: "authority-mismatch",
      message:
        "The device that last changed this automation may no longer do so. Resume it from a window on this computer.",
    });
    // A follow-up ends with its one turn, so its page has no Resume to name.
    expect(refused(followUp, { authorAuthorized: false })).toMatchObject({
      message:
        "The device that last changed this automation may no longer do so. Set it up again from a window on this computer.",
    });
    // Resuming alone brings no wait back.
    expect(refused(recurring, { waitAuthorAuthorized: false })).toMatchObject({
      reason: "authority-mismatch",
      message:
        "The device that set up this wait may no longer do so. Resume the automation if it is paused, and set up the wait again, from a window on this computer.",
    });
  });

  it("tells the device that set up a wait from the one that last changed the automation", () => {
    const device = automationRemoteDevicePrincipal();
    const definition = automationDefinitionFixture();
    const { definitionSnapshot } = automationRunForDefinition(definition);
    const judge = (
      updatedBy: typeof definition.updatedBy,
      occurrence?: Parameters<typeof resolveAutomationAuthorityLiveFacts>[1]["run"]["occurrence"],
    ) =>
      resolveAutomationAuthorityLiveFacts(
        {
          hostId: "local",
          readProject: () => undefined,
          readProviderInstance: () => undefined,
          providerSupportsModel: () => true,
          readExecutionProfileVersion: () => undefined,
          readCodeCheckoutAvailable: () => true,
          isAuthorDeviceAuthorized: () => false,
        },
        {
          definition: { ...definition, updatedBy },
          run: { definitionSnapshot, ...(occurrence === undefined ? {} : { occurrence }) },
        },
      );
    expect(judge(device)).toMatchObject({ authorAuthorized: false, waitAuthorAuthorized: true });
    expect(
      judge(definition.updatedBy, { kind: "thread-finished", armedBy: device } as never),
    ).toMatchObject({ authorAuthorized: true, waitAuthorAuthorized: false });
  });

  it("asks the conversation a run goes into why nothing answers there, and the account for any other run", () => {
    const definition = { ...automationDefinitionFixture(), originThreadId: "its own" as never };
    const { definitionSnapshot } = automationRunForDefinition(definition);
    const refusal = (mode: string, targetPolicy: string, recorded?: string, kind = "once") =>
      resolveAutomationAuthorityLiveFacts(
        {
          hostId: "local",
          readProject: () => undefined,
          readProviderInstance: () => facts().providerInstance,
          providerRefusal: () => "the account",
          conversationRefusal: (threadId, followUp) =>
            followUp ? `${threadId}, for a follow-up` : threadId,
          providerSupportsModel: () => true,
          readExecutionProfileVersion: () => undefined,
          readCodeCheckoutAvailable: () => true,
        },
        {
          definition,
          run: {
            definitionSnapshot: {
              ...definitionSnapshot,
              mode,
              targetPolicy,
              trigger: { kind },
            } as never,
            ...(recorded === undefined ? {} : { dispatchIntent: { threadId: recorded } as never }),
          },
        },
      ).providerRefusal;

    expect(refusal("chat", "same-thread")).toBe("its own, for a follow-up");
    expect(refusal("chat", "same-thread", "the one it recorded")).toBe(
      "the one it recorded, for a follow-up",
    );
    expect(refusal("chat", "same-thread", undefined, "interval")).toBe("its own");
    expect(refusal("chat", "new-thread")).toBe("the account");
    expect(refusal("work", "same-thread")).toBe("the account");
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
