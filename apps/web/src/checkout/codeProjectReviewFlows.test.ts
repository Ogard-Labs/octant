import { decodeProjectId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { codeProjectReviewFlows } from "./codeProjectReviewFlows";

const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
const otherProjectId = decodeProjectId("10000000-0000-4000-8000-000000000002");

function controller(settings: Record<string, unknown>, status = "ready") {
  const updateSettings = vi.fn(async () => true);
  return {
    updateSettings,
    controller: {
      status,
      updateSettings,
      bootstrap: {
        settings: {
          defaultExecutionPolicy: "approval-gated",
          defaultPermissionPersistence: "current-session",
          version: 1,
          updatedAt: "2026-11-10T12:00:00.000Z",
          ...settings,
        },
      },
    } as never,
  };
}

describe("a checkout Project's Review flows choice in Code settings", () => {
  it("reads Use Settings for a Project with no entry and Off for one that has it", () => {
    const { controller: code } = controller({ reviewFlowsByProject: { [otherProjectId]: "off" } });
    expect(codeProjectReviewFlows(code, projectId)).toMatchObject({ off: false, disabled: false });
    expect(codeProjectReviewFlows(code, otherProjectId)).toMatchObject({ off: true });
    expect(codeProjectReviewFlows(controller({}).controller, projectId)).toMatchObject({
      off: false,
    });
  });

  it("saves Off for this Project and keeps other Projects' choices", async () => {
    const { controller: code, updateSettings } = controller({
      reviewFlowsByProject: { [otherProjectId]: "off" },
    });
    await expect(codeProjectReviewFlows(code, projectId)?.onChange(true)).resolves.toBe(true);
    expect(updateSettings).toHaveBeenCalledExactlyOnceWith({
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      reviewFlowsByProject: { [otherProjectId]: "off", [projectId]: "off" },
    });
  });

  it("removes this Project's entry when it goes back to Use Settings", async () => {
    const { controller: code, updateSettings } = controller({
      reviewFlowsByProject: { [projectId]: "off", [otherProjectId]: "off" },
    });
    await codeProjectReviewFlows(code, projectId)?.onChange(false);
    expect(updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ reviewFlowsByProject: { [otherProjectId]: "off" } }),
    );
  });

  it("keeps the person's external editor when it saves the choice", async () => {
    const externalEditor = { executable: "/usr/local/bin/code", arguments: ["--wait"] };
    const { controller: code, updateSettings } = controller({ externalEditor });
    await codeProjectReviewFlows(code, projectId)?.onChange(true);
    expect(updateSettings).toHaveBeenCalledWith(expect.objectContaining({ externalEditor }));
  });

  it("answers that nothing was saved when the host refuses or the save fails", async () => {
    const refused = controller({});
    refused.updateSettings.mockResolvedValue(false);
    await expect(
      codeProjectReviewFlows(refused.controller, projectId)?.onChange(true),
    ).resolves.toBe(false);
    const failed = controller({});
    failed.updateSettings.mockRejectedValue(new Error("offline"));
    await expect(
      codeProjectReviewFlows(failed.controller, projectId)?.onChange(true),
    ).resolves.toBe(false);
  });

  it("is read-only while the window cannot save, and absent until it has read Code settings", () => {
    expect(codeProjectReviewFlows(controller({}, "loading").controller, projectId)).toMatchObject({
      disabled: true,
    });
    expect(
      codeProjectReviewFlows(
        { status: "ready", updateSettings: vi.fn(), bootstrap: undefined } as never,
        projectId,
      ),
    ).toBeUndefined();
  });
});
