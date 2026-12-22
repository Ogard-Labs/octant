import {
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeWindowId,
  HubMemberId,
  type PeerCapabilityTarget,
  type Project,
} from "@octant/contracts";
import { decodeAgentMentionCatalog } from "@octant/contracts/agent-mentions";
import { defaultAgentRunAuthorityCeilingForMode } from "@octant/domain";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { RemoteThreadsPort } from "../hub/remoteThreadsClient";
import { agentMentionTargets, createAgentMentionSearch } from "./agentMentionCatalog";
import type { AgentRunControlAdmissionDependencies } from "./agentRunControlAdmission";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000101");
const threadId = "00000000-0000-4000-8000-000000000102";
const sourceId = decodeProjectId("00000000-0000-4000-8000-000000000103");
const projectId = decodeProjectId("00000000-0000-4000-8000-000000000104");
const member = Schema.decodeUnknownSync(HubMemberId)("00000000-0000-4000-8000-000000000105");
const computer = { memberId: member, name: "Studio" };
const project = { projectId, name: "Library", mode: "code" as const };
const local = {
  providerInstanceId: "p1",
  displayName: "Profile",
  driverKind: "codex",
  modelIds: ["local"],
};
const target = { ...local, modelIds: ["remote"], models: [{ id: "remote", label: "Fast" }] };
const context = { windowId, signal: new AbortController().signal, device: false };
const request = { mode: "work" as const, threadId };
const scoped = { ...request, member, destinationProjectId: projectId };
const platform = { platform: "linux" as const, load: "light" as const };
const response = {
  ...platform,
  projects: [project],
  ceiling: "plan" as const,
  targets: [target],
  unavailableTargets: [],
};

function setup() {
  const authority = defaultAgentRunAuthorityCeilingForMode("work");
  const parent = {
    parentMode: "work" as const,
    parentAuthority: authority,
    liveAuthority: { ...authority, executionPolicy: "plan" as const },
    workspaceParent: { mode: "work" as const, projectId: sourceId, threadId },
    parentRoute: {
      projectId: sourceId,
      providerInstanceId: decodeProviderInstanceId("00000000-0000-4000-8000-000000000106"),
      modelId: decodeProviderModelId("local"),
    },
  };
  const authorizeCreation = vi.fn<AgentRunControlAdmissionDependencies["authorizeCreation"]>(
    () => parent,
  );
  const settings = vi.fn<AgentRunControlAdmissionDependencies["settings"]["current"]>(() => ({
    creationPosture: "automatic",
  }));
  const grant = vi.fn<RemoteThreadsPort["grant"]>(async () => ({
    status: "granted",
    response: {
      workerProjects: { ...platform, projects: [project, { ...project, projectId: sourceId }] },
      threadActions: { level: "ask-first", projects: [projectId] },
      readThreads: { depth: "status-and-text", projects: "all" },
    },
  }));
  const capabilities = vi.fn<NonNullable<RemoteThreadsPort["capabilities"]>>(async () => ({
    status: "capabilities",
    response,
  }));
  const current = vi.fn(() => true);
  const captureLink = vi.fn(() => current);
  const mayReachMembers = vi.fn(() => true);
  const remote = { members: vi.fn(() => [computer]), captureLink, capabilities, grant };
  const localTargets = vi.fn(() => [local]);
  const isPersonDevice = vi.fn(() => true);
  const modeEnabled = vi.fn(() => true);
  const parentTools = vi.fn<Parameters<typeof createAgentMentionSearch>[0]["parentTools"]>(() => ({
    carriesTools: true,
    inPlan: false,
  }));
  const readProject = vi.fn(() => ({ id: sourceId, type: "work", lifecycle: "active" }) as Project);
  const search = createAgentMentionSearch({
    admission: { authorizeCreation, settings: { current: settings } },
    persistence: { readProject, readWindowWorkspace: () => undefined },
    isPersonDevice,
    modeEnabled,
    parentTools,
    localTargets,
    linked: () => ({ mayReachMembers, remote }),
  });
  return {
    search,
    parent,
    authorizeCreation,
    settings,
    localTargets,
    remote,
    current,
    mayReachMembers,
    isPersonDevice,
    modeEnabled,
    parentTools,
    readProject,
  };
}

describe("agent mention catalog", () => {
  it("honors a Strict coordinator's Plan turn, the parent tool profile and disabled modes", async () => {
    const { search, parentTools, parent, authorizeCreation, modeEnabled, remote } = setup();
    authorizeCreation.mockReturnValue({
      ...parent,
      liveAuthority: { ...parent.liveAuthority, executionPolicy: "full-access" },
    });
    const plan = { carriesTools: true, inPlan: true };
    parentTools.mockReturnValue(plan);
    expect(await search(scoped, context)).toMatchObject({ targets: [target] });
    expect(remote.capabilities).toHaveBeenCalledWith(
      member,
      { projectId, callerLevel: "plan", forComposer: true },
      { signal: context.signal },
    );
    for (const tools of [undefined, { ...plan, carriesTools: false }]) {
      parentTools.mockReturnValueOnce(tools);
      expect(await search(scoped, context)).toBeUndefined();
    }
    authorizeCreation.mockReturnValueOnce({ ...parent, newDelegationRefusal: "Denied" });
    expect(await search(scoped, context)).toBeUndefined();
    modeEnabled.mockReturnValue(false);
    expect(await search({ mode: "work", member }, context)).toBeUndefined();
    expect(remote.capabilities).toHaveBeenCalledTimes(1);
    expect(remote.grant).not.toHaveBeenCalled();
  });

  it("removes hidden rows and their details by profile and leaves no empty profile", () => {
    const profile = decodeProviderInstanceId("00000000-0000-4000-8000-000000000107");
    const hidden = [{ providerInstanceId: profile, modelId: decodeProviderModelId("remote") }];
    const mixed = {
      ...target,
      providerInstanceId: profile,
      modelIds: ["local", "remote"],
      reasoningByModel: { remote: ["high"] },
    };
    expect(agentMentionTargets([mixed, target], undefined, hidden)).toEqual([
      { ...local, providerInstanceId: profile, models: [] },
      target,
    ]);
    expect(agentMentionTargets([mixed], "fast", hidden)).toEqual([]);
  });

  it("lists local models and outgoing computer identities without dialing a link", async () => {
    const { search, localTargets, remote } = setup();
    const expected = { computers: [computer], targets: [local], projects: [] };
    expect(await search(request, context)).toEqual(expected);
    expect(localTargets).toHaveBeenCalledWith({ projectId: sourceId, ceiling: "plan" });
    for (const mode of ["chat", "code", "work"] as const) {
      expect(await search({ mode }, { ...context, device: true })).toEqual(expected);
      expect(localTargets).toHaveBeenLastCalledWith({ ceiling: "plan" });
    }
    expect(remote.captureLink).not.toHaveBeenCalled();
    expect(remote.grant).not.toHaveBeenCalled();
    expect(remote.capabilities).not.toHaveBeenCalled();
  });

  it("reads only the chosen link's grant, then only the chosen Project at the live ceiling", async () => {
    const { search, remote, localTargets } = setup();
    expect(await search({ ...request, member }, context)).toEqual({
      computers: [],
      projects: [project],
      targets: [],
    });
    expect(remote.grant).toHaveBeenCalledWith(member, { signal: context.signal });
    expect(remote.capabilities).not.toHaveBeenCalled();
    expect(await search({ ...scoped, search: "fast" }, context)).toEqual({
      computers: [],
      projects: [project],
      targets: [target],
    });
    expect(remote.capabilities).toHaveBeenCalledWith(
      member,
      { projectId, callerLevel: "plan", forComposer: true },
      { signal: context.signal },
    );
    expect(localTargets).not.toHaveBeenCalled();
  });

  it("rejects invented sources, stale Projects, helper refusals, disabled settings and non-owner devices before any send", async () => {
    const { search, settings, remote, authorizeCreation, parent, isPersonDevice, readProject } =
      setup();
    expect(await search({ ...scoped, mode: "chat" }, context)).toBeUndefined();
    expect(await search({ ...scoped, projectId }, context)).toBeUndefined();
    expect(await search({ ...scoped, threadId: windowId }, context)).toBeUndefined();
    expect(await search({ ...scoped, member: threadId }, context)).toBeUndefined();
    expect(await search({ mode: "work", projectId: sourceId, member }, context)).toBeUndefined();
    isPersonDevice.mockReturnValue(false);
    expect(await search(scoped, { ...context, device: true })).toBeUndefined();
    readProject.mockReturnValueOnce({ type: "work", lifecycle: "archived" } as Project);
    expect(await search(scoped, context)).toBeUndefined();
    authorizeCreation.mockReturnValueOnce({ ...parent, helperRunRefusal: "Unavailable" });
    expect(await search(scoped, context)).toBeUndefined();
    settings.mockReturnValue({ creationPosture: "off" });
    expect(await search(scoped, context)).toBeUndefined();
    expect(remote.grant).not.toHaveBeenCalled();
    expect(remote.capabilities).not.toHaveBeenCalled();
  });

  it("leaves local models available to a fenced parent and withholds linked discovery", async () => {
    const { search, remote, mayReachMembers } = setup();
    mayReachMembers.mockReturnValue(false);
    expect(await search(request, context)).toEqual({
      computers: [],
      projects: [],
      targets: [local],
    });
    expect(await search(scoped, context)).toBeUndefined();
    expect(remote.members).not.toHaveBeenCalled();
    expect(remote.capabilities).not.toHaveBeenCalled();
  });

  it("discards out-of-scope and stale replies, including a link, parent or connection revoked while waiting", async () => {
    const { search, remote, current, authorizeCreation } = setup();
    remote.capabilities.mockResolvedValueOnce({ status: "refused", kind: "unauthorized" });
    expect(await search(scoped, context)).toBeUndefined();
    remote.capabilities.mockResolvedValueOnce({
      status: "capabilities",
      response: { ...response, projects: [] },
    });
    expect(await search(scoped, context)).toBeUndefined();
    remote.capabilities.mockResolvedValueOnce({
      status: "capabilities",
      response: { ...response, ceiling: "full-access" },
    });
    expect(await search(scoped, context)).toBeUndefined();
    current.mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect(await search(scoped, context)).toBeUndefined();
    const abort = new AbortController();
    const pending = search(scoped, { ...context, signal: abort.signal });
    abort.abort();
    expect(await pending).toBeUndefined();
    const revoked = search(scoped, context);
    authorizeCreation.mockReturnValue(undefined);
    expect(await revoked).toBeUndefined();
  });

  it("keeps other choices when a provider advertises oversized or unaddressable models", () => {
    const tooLong = "a".repeat(257);
    const targets = agentMentionTargets([
      { ...local, providerInstanceId: "a/b" },
      {
        ...local,
        displayName: tooLong,
        modelIds: [
          ...Array.from({ length: 520 }, (_, index) => `unsupported,${index}`),
          tooLong,
          "usable",
        ],
        models: [{ id: "usable", label: tooLong }],
        reasoningByModel: {
          usable: [
            "a".repeat(65),
            "not a tag",
            "high",
            ...Array.from({ length: 40 }, (_, i) => String(i)),
          ],
        },
      },
      { ...local, providerInstanceId: "second" },
    ]);
    const valid = decodeAgentMentionCatalog({ targets, projects: [], computers: [computer] });
    expect(valid.targets).toHaveLength(2);
    expect(valid.targets[0]?.displayName).toHaveLength(256);
    expect(valid.targets[0]?.modelIds).toEqual(["usable"]);
    expect(valid.targets[0]?.models?.[0]?.label).toHaveLength(256);
    expect(valid.targets[0]?.reasoningByModel?.usable).toHaveLength(32);
    expect(valid.targets[0]?.reasoningByModel?.usable?.[0]).toBe("high");
  });

  it("keeps labels and reasoning past 25, bounding all per-model fields together at 512", () => {
    const modelIds = Array.from({ length: 514 }, (_, i) => "model-" + i);
    const large: PeerCapabilityTarget = {
      ...local,
      modelIds,
      models: modelIds.map((id) => ({ id, label: "Name " + id, options: [] })),
      reasoningByModel: Object.fromEntries(modelIds.map((id) => [id, ["low", "high"]])),
    };
    const targets = agentMentionTargets([large]);
    const catalog = decodeAgentMentionCatalog({ computers: [], projects: [], targets });
    const bounded = catalog.targets[0];
    expect(bounded?.modelIds).toHaveLength(512);
    expect(bounded?.models?.at(-1)).toEqual({ id: "model-511", label: "Name model-511" });
    expect(bounded?.reasoningByModel?.["model-511"]).toEqual(["low", "high"]);
    expect(bounded?.reasoningByModel?.["model-512"]).toBeUndefined();
    expect(bounded?.omittedModels).toBe(2);
    expect(agentMentionTargets([large], "name model-513")[0]?.modelIds).toEqual(["model-513"]);
  });
});
