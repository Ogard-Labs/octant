import {
  decodeImageGenerationScopeId,
  decodeNativeHarnessRoutingSettings,
} from "@octant/contracts";
import { expect, it, vi } from "vitest";
import type { ThreadModelRule } from "../threadModelRule";
import { createRepoLessonModel } from "./repoLessonModel";
import type { RepoLessonRoot } from "./repoLessonService";

const providerId = "00000000-0000-4000-8000-000000000001";
const projectId = "00000000-0000-4000-8000-000000000002";
const root: RepoLessonRoot = {
  projectId,
  binding: "binding",
  path: "/project",
  plan: false,
  identity: { device: "1", inode: "2" },
  reading: () => "",
  current: () => true,
};
const scope = {
  threadKind: "thread.folder",
  scopeId: decodeImageGenerationScopeId(projectId),
} as const;

it("uses the configured summary job once and respects the Project's model rules", async () => {
  const config = decodeNativeHarnessRoutingSettings({
    configuration: {
      slots: [
        {
          id: "smol",
          candidates: [{ hostId: providerId, providerInstanceId: providerId, modelId: "small" }],
        },
        {
          id: "default",
          candidates: [{ hostId: providerId, providerInstanceId: providerId, modelId: "default" }],
        },
      ],
      jobSlots: [{ job: "summary", slotId: "smol" }],
    },
    version: 1,
    updatedAt: "2026-11-20T10:00:00.000Z",
  });
  const answer = '{"rule":"Keep adapters transport-neutral.","section":"Lessons"}';
  const complete = vi.fn(async () => ({ status: "completed" as const, text: answer }));
  const modelRule = vi.fn<ThreadModelRule>(() => undefined);
  const ask = createRepoLessonModel({
    persistence: {
      readProject: () => ({ id: projectId, type: "work", lifecycle: "active" }),
      readProviderInstance: () => ({
        id: providerId,
        enabled: true,
        driverKind: "openai-compatible",
      }),
    } as never,
    routing: { host: () => config, projectOverride: () => undefined },
    accountUnavailable: () => undefined,
    modelRule,
    resolveDriver: () => ({}) as never,
    scratchRoot: "/host/scratch",
    complete,
  });
  const correction = {
    correction: "Move the data boundary.",
    excerpt: "Adapter implementation",
    headings: [],
  };
  await expect(ask(root, scope, correction)).resolves.toBe(answer);
  expect(complete).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      modelId: "small",
      prompt: JSON.stringify(correction),
      projectRoot: "/host/scratch",
    }),
  );
  // The rule is asked with the thread the correction came from.
  expect(modelRule).toHaveBeenCalledWith(String(scope.scopeId), {
    providerInstanceId: providerId,
    modelId: "small",
  });
  modelRule.mockReturnValue({ message: "Not there.", assignment: "Not there." });
  await expect(ask(root, scope, correction)).resolves.toBeUndefined();
  expect(complete).toHaveBeenCalledTimes(1);
});
