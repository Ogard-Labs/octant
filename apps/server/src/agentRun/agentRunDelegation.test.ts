import {
  MAX_PROVIDER_TOOL_RESULT_BYTES,
  decodeProject,
  decodeProviderInstance,
  decodeProviderModel,
  type Project,
  type ProviderInstance,
  type ProviderModel,
} from "@octant/contracts";
import { isProviderAllowedByProjectPolicy } from "@octant/domain";
import { OCTANT_HARNESS_OFF_MESSAGE } from "@octant/domain/octant-harness-policy";
import { describe, expect, it } from "vitest";
import {
  agentRunEligibleTargets,
  agentRunTargetAvailability,
  budgetedAgentRunChildren,
  filterCapabilityTargets,
  helperRunRefusalOf,
} from "./agentRunDelegation";

const timestamp = "2026-07-14T09:00:00.000Z";
const binding = { canonicalRoot: "/Users/example/Atlas" } as const;
const boundProject = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Atlas",
  lifecycle: "active",
  pinned: false,
  rank: "0/1",
  version: 1,
  createdAt: timestamp,
  updatedAt: timestamp,
  binding,
  bindingHistory: [
    {
      revisionId: "66666666-6666-4666-8666-666666666666",
      revision: 1,
      currentBinding: binding,
      actor: { kind: "local-user", actorId: "88888888-8888-4888-8888-888888888888" },
      changedAt: timestamp,
    },
  ],
} as const;

const provider = (id: string, displayName: string): ProviderInstance =>
  decodeProviderInstance({
    id,
    displayName,
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://gateway.example/v1/",
      authentication: "bearer",
      protocol: "auto",
      manualModelIds: ["model"],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
  });

const model = (id: string, dataTags?: ReadonlyArray<"eu" | "zdr">): ProviderModel =>
  decodeProviderModel({
    id,
    displayName: id,
    source: "manual",
    verification: "unverified",
    reasoning: "supported",
    inputModalities: ["text"],
    options: [],
    ...(dataTags === undefined ? {} : { dataTags }),
  });

const resident = provider("80000000-0000-4000-8000-000000000010", "Resident");
const other = provider("80000000-0000-4000-8000-000000000011", "Other");
const modelsByProvider = new Map<string, ReadonlyArray<ProviderModel>>([
  [String(resident.id), [model("resident-eu", ["eu"]), model("resident-plain")]],
  [String(other.id), [model("other-plain")]],
]);

// The same check the host applies: the provider and its catalog model.
const allowedByProjectPolicy = (
  project: Exclude<Project, { readonly type: "chat" }>,
  providerInstanceId: ProviderInstance["id"],
  modelId: ProviderModel["id"],
): boolean => {
  const instance = [resident, other].find(
    (candidate) => String(candidate.id) === String(providerInstanceId),
  );
  const catalogModel = modelsByProvider
    .get(String(providerInstanceId))
    ?.find((candidate) => String(candidate.id) === String(modelId));
  return (
    instance !== undefined && isProviderAllowedByProjectPolicy(project, instance, catalogModel)
  );
};

const targetsFor = (
  project: Project | undefined,
  isTargetAllowed: typeof allowedByProjectPolicy = allowedByProjectPolicy,
) =>
  agentRunEligibleTargets({
    project,
    instances: [resident, other],
    observedState: (instanceId) => ({
      readiness: "ready",
      models: modelsByProvider.get(String(instanceId)) ?? [],
      verifiedToolModelIds: (modelsByProvider.get(String(instanceId)) ?? []).map(
        (candidate) => candidate.id,
      ),
    }),
    isTargetAllowed,
  }).map((target) => ({ provider: target.displayName, models: target.modelIds }));

const everyTarget = [
  { provider: "Resident", models: ["resident-eu", "resident-plain"] },
  { provider: "Other", models: ["other-plain"] },
];

describe("agentRunEligibleTargets", () => {
  it("offers only whitelisted providers to a folder Project's delegates", () => {
    const project = decodeProject({
      ...boundProject,
      type: "work",
      providerPolicy: { mode: "whitelist", providerInstanceIds: [resident.id] },
    });
    expect(targetsFor(project)).toEqual([
      { provider: "Resident", models: ["resident-eu", "resident-plain"] },
    ]);
  });

  it("offers only EU or ZDR models to delegates of a residency-restricted folder Project", () => {
    const project = decodeProject({
      ...boundProject,
      type: "work",
      providerPolicy: { mode: "eu-zdr", providerInstanceIds: [] },
    });
    expect(targetsFor(project)).toEqual([{ provider: "Resident", models: ["resident-eu"] }]);
  });

  it("keeps every ready target for a memory Project, which carries no provider policy", () => {
    const { binding: _binding, bindingHistory: _history, ...virtual } = boundProject;
    const project = decodeProject({ ...virtual, type: "chat" });
    expect(targetsFor(project, () => false)).toEqual(everyTarget);
    expect(targetsFor(undefined, () => false)).toEqual(everyTarget);
  });

  it("still applies a checkout Project's provider policy to its delegates", () => {
    const project = decodeProject({
      ...boundProject,
      type: "code",
      codeAccessPersistence: "current-session",
      providerPolicy: { mode: "whitelist", providerInstanceIds: [other.id] },
    });
    expect(targetsFor(project)).toEqual([{ provider: "Other", models: ["other-plain"] }]);
  });

  describe("direct endpoint models", () => {
    const foundry = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000012",
      displayName: "Foundry",
      driverKind: "azure-foundry",
      configuration: {
        kind: "azure-foundry-openai-http",
        baseUrl: "https://example.services.ai.azure.com/openai/v1/",
        authentication: "api-key",
        protocol: "auto",
        manualModelIds: ["deepseek-flash", "other-deployment"],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    const targetsOf = (readiness: "ready" | "degraded", verified: ReadonlyArray<string>) =>
      agentRunEligibleTargets({
        project: undefined,
        instances: [foundry],
        observedState: () => ({
          readiness,
          models: [model("deepseek-flash"), model("other-deployment")],
          verifiedToolModelIds: verified.map((id) => model(id).id),
        }),
        isTargetAllowed: () => true,
      }).map((target) => target.modelIds);

    it("offers a tool-verified endpoint model even when its models route listed no deployment", () => {
      expect(targetsOf("degraded", ["deepseek-flash"])).toEqual([["deepseek-flash"]]);
      expect(targetsOf("ready", ["deepseek-flash"])).toEqual([["deepseek-flash"]]);
    });

    it("withholds an endpoint model whose tools were never verified", () => {
      expect(targetsOf("degraded", [])).toEqual([]);
      expect(targetsOf("ready", [])).toEqual([]);
    });
  });
});

describe("agentRunTargetAvailability", () => {
  const runtime = (id: string, displayName: string, driverKind: "codex" | "acp") =>
    ({ id, displayName, driverKind, enabled: true }) as const;
  const codex = runtime("80000000-0000-4000-8000-000000000020", "Codex", "codex");
  const acp = runtime("80000000-0000-4000-8000-000000000021", "ACP agent", "acp");
  const starting = runtime("80000000-0000-4000-8000-000000000022", "Starting", "codex");

  it("names each enabled provider the parent may not target, with why", () => {
    const availability = agentRunTargetAvailability({
      project: decodeProject({
        ...boundProject,
        type: "work",
        providerPolicy: {
          mode: "whitelist",
          providerInstanceIds: [codex.id, acp.id, starting.id].map(
            (id) => decodeProviderInstance({ ...resident, id }).id,
          ),
        },
      }),
      instances: [
        codex,
        acp,
        starting,
        { ...resident, enabled: false },
        { ...other, enabled: true },
      ] as never,
      observedState: (instanceId) => {
        if (String(instanceId) === String(starting.id)) return undefined;
        if (String(instanceId) === String(other.id))
          return {
            readiness: "ready",
            models: [model("other-plain")],
            verifiedToolModelIds: [model("other-plain").id],
          };
        return {
          readiness: "ready",
          models: [model("m")],
          capabilities: {
            appManagedTools: String(instanceId) === String(acp.id) ? "unsupported" : "supported",
          },
        };
      },
      isTargetAllowed: (project, instanceId, modelId) =>
        allowedByProjectPolicy(project, instanceId, modelId) ||
        String(instanceId) === String(codex.id),
    });
    expect(availability.targets.map((target) => target.displayName)).toEqual(["Codex"]);
    expect(availability.unavailable.map((target) => [target.displayName, target.reason])).toEqual([
      ["ACP agent", "tools-unsupported"],
      ["Starting", "not-ready"],
      ["Resident", "disabled"],
      ["Other", "project-policy"],
    ]);
  });

  it("names an account its harness keeps back as off, in the harness's words, and targets nothing on it", () => {
    const availability = agentRunTargetAvailability({
      project: undefined,
      instances: [codex, { ...resident, enabled: true }] as never,
      refusal: (instance) =>
        instance.driverKind === resident.driverKind ? OCTANT_HARNESS_OFF_MESSAGE : undefined,
      observedState: () => ({
        readiness: "ready",
        models: [model("m")],
        verifiedToolModelIds: [model("m").id],
        capabilities: { appManagedTools: "supported" },
      }),
      isTargetAllowed: () => true,
    });

    expect(availability.targets.map((target) => target.displayName)).toEqual(["Codex"]);
    expect(availability.unavailable).toEqual([
      expect.objectContaining({
        displayName: "Resident",
        reason: "disabled",
        message: OCTANT_HARNESS_OFF_MESSAGE,
      }),
    ]);
  });

  it("offers Google Antigravity on personal sign-in as a helper target now that personal sign-in limits are lifted", () => {
    const antigravity = runtime("80000000-0000-4000-8000-000000000023", "Antigravity", "acp");
    const gemini = runtime("80000000-0000-4000-8000-000000000024", "Gemini CLI", "acp");
    const personal = { ...antigravity, driverKind: "antigravity" };
    const availability = agentRunTargetAvailability({
      project: undefined,
      instances: [personal, { ...gemini, driverKind: "gemini" }] as never,
      observedState: () => ({
        readiness: "ready",
        models: [model("m")],
        capabilities: { appManagedTools: "supported" },
      }),
      isTargetAllowed: () => true,
    });
    expect(availability.targets.map((target) => target.displayName)).toEqual([
      "Antigravity",
      "Gemini CLI",
    ]);
    expect(availability.unavailable).toEqual([]);
    expect(helperRunRefusalOf(personal as never)).toBeUndefined();
  });

  it("an Agent Platform account a helper would launch under Strict is not offered as a helper target, and a helper start on it is refused by name", () => {
    const agentPlatform = {
      ...runtime("80000000-0000-4000-8000-000000000026", "Antigravity Cloud", "acp"),
      driverKind: "antigravity",
      configuration: {
        kind: "antigravity-acp",
        binaryPath: "/opt/homebrew/bin/agy",
        authentication: "agent-platform",
        googleCloud: { project: "octant-example-1", location: "us-central1" },
      },
    };
    const availability = agentRunTargetAvailability({
      project: undefined,
      instances: [agentPlatform] as never,
      // Check connection reads the credentials file, so the account is Ready.
      observedState: () => ({
        readiness: "ready",
        models: [model("m")],
        capabilities: { appManagedTools: "supported" },
      }),
      isTargetAllowed: () => true,
    });
    const refusal =
      "Google Antigravity can't run as another thread's agent when it signs in with Agent Platform: such an agent can't read your Application Default Credentials. Use a Gemini API key account for it.";
    expect(availability.targets).toEqual([]);
    expect(availability.unavailable).toEqual([
      {
        providerInstanceId: agentPlatform.id,
        displayName: "Antigravity Cloud",
        driverKind: "antigravity",
        reason: "helper-runs-refused",
        message: refusal,
      },
    ]);
    // The same sentence refuses a child's start or resume on that account.
    expect(helperRunRefusalOf(agentPlatform as never)).toBe(refusal);
    expect(
      helperRunRefusalOf({
        driverKind: "antigravity",
        configuration: { kind: "antigravity-acp", binaryPath: "/b/agy", authentication: "api-key" },
      }),
    ).toBeUndefined();
  });

  it("offers an Antigravity instance signed in with a Gemini API key as a helper target", () => {
    const antigravity = runtime("80000000-0000-4000-8000-000000000025", "Antigravity", "acp");
    const availability = agentRunTargetAvailability({
      project: undefined,
      instances: [
        {
          ...antigravity,
          driverKind: "antigravity",
          configuration: {
            kind: "antigravity-acp",
            binaryPath: "/opt/homebrew/bin/agy",
            authentication: "api-key",
          },
        },
      ] as never,
      observedState: () => ({
        readiness: "ready",
        models: [model("m")],
        capabilities: { appManagedTools: "supported" },
      }),
      isTargetAllowed: () => true,
    });
    expect(availability.targets.map((target) => target.displayName)).toEqual(["Antigravity"]);
    expect(availability.unavailable).toEqual([]);
  });

  it("offers a runtime whose Octant tools are mixed only to a child that runs at Full access", () => {
    const openCode = {
      id: "80000000-0000-4000-8000-000000000030",
      displayName: "OpenCode",
      driverKind: "opencode",
      enabled: true,
    } as const;
    const availability = (executionPolicy?: "full-access" | "approval-gated") =>
      agentRunTargetAvailability({
        project: undefined,
        instances: [openCode] as never,
        ...(executionPolicy === undefined ? {} : { level: { executionPolicy } }),
        observedState: () => ({
          readiness: "ready",
          models: [model("m")],
          capabilities: { appManagedTools: "unsupported", appManagedToolsAtFullAccess: "mixed" },
        }),
        isTargetAllowed: () => true,
      });
    expect(availability("full-access").targets.map((target) => target.displayName)).toEqual([
      "OpenCode",
    ]);
    expect(availability("approval-gated").unavailable).toMatchObject([
      { displayName: "OpenCode", reason: "tools-unsupported" },
    ]);
    expect(availability().targets).toEqual([]);
  });

  it("filters capability targets by profile or model search and caps large unfiltered catalogs at 25 models", () => {
    const aurora = {
      id: "80000000-0000-4000-8000-000000000040",
      displayName: "Claude Aurora",
      driverKind: "claude",
      enabled: true,
    } as const;
    const manyModels = Array.from({ length: 30 }, (_, index) =>
      model(`model-${String(index).padStart(2, "0")}`),
    );
    const availability = agentRunTargetAvailability({
      project: undefined,
      instances: [aurora, { ...resident, enabled: false }] as never,
      observedState: (instanceId) =>
        String(instanceId) === aurora.id
          ? {
              readiness: "ready",
              models: manyModels,
              capabilities: { appManagedTools: "supported" },
            }
          : undefined,
      isTargetAllowed: () => true,
    });
    const unfiltered = filterCapabilityTargets(
      availability.targets,
      availability.unavailable,
      undefined,
    );
    expect(unfiltered.targets[0]?.models).toHaveLength(25);
    expect(unfiltered.targets[0]?.omittedModels).toBe(5);
    expect(unfiltered.unavailableTargets.map((item) => [item.displayName, item.reason])).toEqual([
      ["Resident", "disabled"],
    ]);

    const byProfile = filterCapabilityTargets(
      availability.targets,
      availability.unavailable,
      "aurora",
    );
    expect(byProfile.targets[0]?.models).toHaveLength(30);
    expect(byProfile.unavailableTargets).toEqual([]);

    const byDisabledProfile = filterCapabilityTargets(
      availability.targets,
      availability.unavailable,
      "resident",
    );
    expect(byDisabledProfile.targets).toEqual([]);
    expect(
      byDisabledProfile.unavailableTargets.map((item) => [item.displayName, item.reason]),
    ).toEqual([["Resident", "disabled"]]);
  });
});

describe("budgetedAgentRunChildren", () => {
  it("keeps a status answer within the tool budget when local children already fill it", () => {
    const filler = "x".repeat(MAX_PROVIDER_TOOL_RESULT_BYTES - 120);
    const row = <T>(value: T, waiting = false) => ({ full: value, bare: value, waiting });

    const answered = budgetedAgentRunChildren([row({ task: filler }), row({ task: "second" })], {
      status: "ok",
    });

    expect(Buffer.byteLength(JSON.stringify(answered), "utf8")).toBeLessThanOrEqual(
      MAX_PROVIDER_TOOL_RESULT_BYTES,
    );
    expect(answered.bounds.truncated).toBe(true);
  });

  it("stays within the bound and counts what it leaves out when even the waiting rows' least forms overflow", () => {
    const waiting = Array.from({ length: 4_096 }, (_, index) => {
      const row = {
        runId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        lifecycleStatus: "running",
        resultAvailable: false,
        waitingOn: { kind: "approval", requestId: `req-${String(index)}` },
      };
      return { full: row, bare: row, waiting: true };
    });

    const answered = budgetedAgentRunChildren(waiting, { status: "ok" });

    expect(Buffer.byteLength(JSON.stringify(answered), "utf8")).toBeLessThanOrEqual(
      MAX_PROVIDER_TOOL_RESULT_BYTES,
    );
    expect(answered.bounds.truncated).toBe(true);
    expect(answered.children.length + answered.bounds.omittedChildren).toBe(4_096);
    expect(answered.children[0]).toEqual(waiting[0]?.bare);
  });
});
