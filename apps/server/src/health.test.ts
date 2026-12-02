import { describe, expect, it } from "vitest";
import { healthResponse, hostActivity } from "./health";

describe("healthResponse", () => {
  it("identifies the Octant server and version", async () => {
    const response = healthResponse("0.0.0-dev");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      product: "Octant",
      status: "ok",
      storage: "ready",
      version: "0.0.0-dev",
    });
  });

  it("identifies the managed server instance when supplied by its desktop parent", async () => {
    const response = healthResponse("0.0.0-dev", "managed-instance");

    expect(await response.json()).toEqual({
      product: "Octant",
      status: "ok",
      storage: "ready",
      version: "0.0.0-dev",
      instanceId: "managed-instance",
    });
  });

  it("exposes bounded host activity facts when supplied", async () => {
    const response = healthResponse("0.0.0-dev", "managed-instance", {
      activeAgentCount: 2,
      attentionRequired: true,
    });

    expect(await response.json()).toMatchObject({
      product: "Octant",
      status: "ok",
      storage: "ready",
      activeAgentCount: 2,
      attentionRequired: true,
    });
  });

  it("says whether the host finds the Canvas preview page, and omits it when unknown", async () => {
    const activity = { activeAgentCount: 0, attentionRequired: false };
    expect(await healthResponse("0.0.0-dev", "i", activity, false).json()).toMatchObject({
      canvasPreviewPage: false,
    });
    expect(await healthResponse("0.0.0-dev").json()).not.toHaveProperty("canvasPreviewPage");
  });

  it("does not expose renderer mode because every renderer attaches to the same host", async () => {
    const response = healthResponse("0.0.0-dev");

    expect(await response.json()).not.toHaveProperty("developmentWebBootstrap");
  });

  it("projects active sessions without attention when running and surfaces provider-stopped when stopped", () => {
    expect(
      hostActivity({
        activeSessionTotal: () => 1,
        attentionReason: () => undefined,
      }),
    ).toEqual({
      activeAgentCount: 1,
      attentionRequired: false,
    });
    expect(
      hostActivity({
        activeSessionTotal: () => 1,
        attentionReason: () => "provider-stopped",
      }),
    ).toEqual({
      activeAgentCount: 1,
      attentionRequired: true,
      attentionReason: "provider-stopped",
    });
  });
});
