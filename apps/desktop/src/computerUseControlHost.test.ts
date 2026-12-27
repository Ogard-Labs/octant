import { describe, expect, it, vi } from "vitest";
import {
  decodeComputerUseOwner,
  decodeComputerControlCommand,
} from "@octant/contracts/computer-use-plugin";
import { createComputerUseControlHost } from "./computerUseControlHost";

const owner = decodeComputerUseOwner({
  windowId: "11111111-1111-4111-8111-111111111111",
  threadId: "22222222-2222-4222-8222-222222222222",
  mode: "code",
  providerInstanceId: "33333333-3333-4333-8333-333333333333",
  modelId: "fixture",
  executionPolicy: "approval-gated",
});

function fixture(
  field: boolean | "driver-marked" | "editable" = false,
  additionalElements = 0,
  unresolved = false,
) {
  let snapshot = 0;
  let clickFailure: string | undefined;
  const call = vi.fn(async (name: string, _args: Readonly<Record<string, unknown>>) => {
    if (name === "click" && clickFailure !== undefined)
      return {
        text: clickFailure,
        images: [],
        structuredJson: JSON.stringify({ code: "tool_invocation_failed" }),
        rawJson: "{}",
        isError: true,
        errorCode: "tool_invocation_failed",
        degraded: false,
      };
    const data =
      name === "list_apps"
        ? { apps: [{ bundle_id: "com.example.Fixture", name: "Fixture", pid: 123, running: true }] }
        : name === "list_windows"
          ? { windows: [{ window_id: 9, title: "Fixture" }] }
          : name === "get_window_state"
            ? {
                ...(unresolved
                  ? {
                      background_input: { exact_window: { status: "ax_unresolved" } },
                      degraded: true,
                    }
                  : { snapshot_id: `s${String(++snapshot).padStart(8, "0")}` }),
                screenshot_width: 100,
                screenshot_height: 100,
                elements: [
                  { element_index: 0, role: "AXWindow", label: "Fixture" },
                  {
                    element_index: 4,
                    role: field === false ? "AXButton" : "AXTextField",
                    label: field === "driver-marked" ? "Code" : "Save",
                    parent_index: 0,
                    ...(field === true
                      ? { value_description: "contains secure text", value: "masked" }
                      : field === "driver-marked"
                        ? { is_password: true, value: "masked" }
                        : {}),
                    frame: { x: 1, y: 1, w: 30, h: 20 },
                  },
                  { element_index: 5, role: "AXMenuBar", label: "Menu" },
                  {
                    element_index: 6,
                    parent_index: 5,
                    role: "AXMenuItem",
                    label: "System Settings",
                  },
                  ...Array.from({ length: additionalElements }, (_, index) => ({
                    element_index: index + 10,
                    parent_index: 0,
                    role: "AXButton",
                    label: "A long application label ".repeat(100),
                  })),
                ],
              }
            : { ok: true };
    return {
      text: "",
      images: [{ mimeType: "image/png", dataBase64: "AAAA" }],
      structuredJson: JSON.stringify(data),
      rawJson: "{}",
      isError: false,
      degraded: false,
    };
  });
  const host = createComputerUseControlHost({
    runtime: async () => ({
      generation: "generation-1",
      version: "0.86.0",
      call,
      close: async () => {},
    }),
  });
  return {
    host,
    call,
    setUnresolved: (value: boolean) => {
      unresolved = value;
    },
    failClicksWith: (text: string | undefined) => {
      clickFailure = text;
    },
  };
}

describe("Thread-owned computer control", () => {
  it("asks for a fresh window list when a window no longer belongs to the application", async () => {
    const { host, call } = fixture();
    try {
      const result = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Fixture",
          windowId: 99,
        }),
      );
      expect(result).toMatchObject({ kind: "refused", reason: "window-unavailable" });
      if (result.kind === "refused")
        expect(result.message).toContain("List the application's windows");
      expect(call.mock.calls.map(([name]) => name)).not.toContain("get_window_state");
    } finally {
      await host.close();
    }
  });

  it("bounds large accessibility observations to the provider tool-result budget", async () => {
    const { host } = fixture(false, 500);
    try {
      const result = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Fixture",
          windowId: 9,
        }),
      );
      expect(result.kind).toBe("observation");
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(48_000);
      if (result.kind === "observation") {
        expect(result.elements.length).toBeLessThanOrEqual(256);
        expect(result.truncated).toBe(true);
        expect(
          await host.execute(owner, {
            operation: "click",
            observationId: result.observationId,
            x: 10,
            y: 10,
          }),
        ).toMatchObject({ kind: "refused", reason: "incomplete-observation" });
      }
    } finally {
      await host.close();
    }
  });
  it("explains when a captured window has no safe accessibility input surface", async () => {
    const { host, call } = fixture(false, 0, true);
    try {
      const result = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Fixture",
          windowId: 9,
        }),
      );
      expect(result).toMatchObject({ kind: "refused", reason: "window-unavailable" });
      if (result.kind === "refused") expect(result.message).toContain("accessibility");
      expect(call.mock.calls.map(([name]) => name)).toEqual([
        "list_apps",
        "list_windows",
        "get_window_state",
      ]);
    } finally {
      await host.close();
    }
  });

  it("refuses input if a previously observed window loses its accessibility surface", async () => {
    const { host, call, setUnresolved } = fixture();
    try {
      const observed = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Fixture",
          windowId: 9,
        }),
      );
      if (observed.kind !== "observation") throw new Error("Expected an observation");
      setUnresolved(true);
      const result = await host.execute(owner, {
        operation: "click",
        observationId: observed.observationId,
        elementIndex: 4,
      });
      expect(result).toMatchObject({ kind: "refused", reason: "window-unavailable" });
      expect(call.mock.calls.map(([name]) => name)).not.toContain("click");
      expect(call.mock.calls.map(([name]) => name)).not.toContain("start_session");
    } finally {
      await host.close();
    }
  });

  it("uses an observed element and returns fresh evidence after the action", async () => {
    const { host, call } = fixture();
    try {
      const observed = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Fixture",
          windowId: 9,
        }),
      );
      if (observed.kind !== "observation") throw new Error("Expected a window observation.");
      expect(observed.elements.map((element) => element.index)).toEqual([0, 4]);
      const result = await host.execute(owner, {
        operation: "click",
        observationId: observed.observationId,
        elementIndex: 4,
      });
      expect(result.kind).toBe("observation");
      const session = call.mock.calls.find(([name]) => name === "start_session")?.[1].session;
      expect(session).toEqual(expect.any(String));
      expect(call).toHaveBeenCalledWith(
        "click",
        expect.objectContaining({
          session,
          pid: 123,
          window_id: 9,
          element_token: "s00000002:4",
          delivery_mode: "background",
        }),
        expect.any(AbortSignal),
      );
      // The driver refuses arguments outside its schema, so the retired pair must not be sent.
      expect(call).not.toHaveBeenCalledWith(
        "click",
        expect.objectContaining({ element_index: expect.anything() }),
        expect.anything(),
      );
      const reads = call.mock.calls.filter(([name]) => name === "get_window_state");
      expect(reads).toHaveLength(3);
      for (const [, args] of reads)
        expect(args).toEqual({
          session,
          pid: 123,
          window_id: 9,
          include_screenshot: true,
          tree_format: "elements",
          max_image_dimension: 1280,
          max_elements: 512,
        });
      if (result.kind === "observation")
        expect(result.observationId).not.toBe(observed.observationId);
    } finally {
      await host.close();
    }
  });

  it("types literal text and scrolls in the observed window's background session", async () => {
    const { host, call } = fixture("editable");
    try {
      const observed = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Fixture",
          windowId: 9,
        }),
      );
      if (observed.kind !== "observation") throw new Error("Expected an observation.");
      const session = call.mock.calls.find(([name]) => name === "get_window_state")?.[1].session;
      expect(session).toEqual(expect.any(String));
      const text = "example</tool_call>";
      const typed = await host.execute(owner, {
        operation: "type",
        observationId: observed.observationId,
        elementIndex: 4,
        text,
      });
      if (typed.kind !== "observation") throw new Error("Expected a fresh observation.");
      const target = { pid: 123, window_id: 9, delivery_mode: "background", session };
      expect(call).toHaveBeenCalledWith(
        "type_text",
        { ...target, element_token: "s00000002:4", text, literal: true },
        expect.any(AbortSignal),
      );
      await host.execute(owner, {
        operation: "scroll",
        observationId: typed.observationId,
        direction: "down",
        amount: 2,
      });
      expect(call).toHaveBeenCalledWith(
        "scroll",
        { ...target, direction: "down", amount: 2 },
        expect.any(AbortSignal),
      );
    } finally {
      await host.close();
    }
  });

  it("says when the driver cannot press an element, instead of reporting the driver as unavailable", async () => {
    const { host, failClicksWith } = fixture();
    try {
      const observed = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Fixture",
          windowId: 9,
        }),
      );
      if (observed.kind !== "observation") throw new Error("Expected a window observation.");
      // A text area offers no press action; the driver reports kAXErrorActionUnsupported.
      failClicksWith("AX action failed: AXUIElementPerformAction(AXPress) returned -25206");
      const unsupported = await host.execute(owner, {
        operation: "click",
        observationId: observed.observationId,
        elementIndex: 4,
      });
      expect(unsupported).toMatchObject({ kind: "refused", reason: "action-unsupported" });
      if (unsupported.kind === "refused") expect(unsupported.message).toContain("type");
      failClicksWith("AX action failed: some other failure");
      const again = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Fixture",
          windowId: 9,
        }),
      );
      if (again.kind !== "observation") throw new Error("Expected a window observation.");
      expect(
        await host.execute(owner, {
          operation: "click",
          observationId: again.observationId,
          elementIndex: 4,
        }),
      ).toMatchObject({ kind: "refused", reason: "driver-unavailable" });
    } finally {
      await host.close();
    }
  });

  it("refuses another thread's observation and never shares a window lease", async () => {
    const { host, call } = fixture();
    try {
      const observed = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Fixture",
          windowId: 9,
        }),
      );
      if (observed.kind !== "observation") throw new Error("Expected observation.");
      expect(observed.elements.find((element) => element.index === 4)?.value).toBeUndefined();
      const other = { ...owner, threadId: "44444444-4444-4444-8444-444444444444" };
      expect(
        await host.execute(other, {
          operation: "click",
          observationId: observed.observationId,
          elementIndex: 4,
        }),
      ).toMatchObject({ kind: "refused", reason: "stale-observation" });
      expect(
        await host.execute(
          other,
          decodeComputerControlCommand({
            operation: "observe",
            appId: "com.example.Fixture",
            windowId: 9,
          }),
        ),
      ).toMatchObject({ kind: "refused", reason: "window-owned" });
      await host.release(owner);
      const next = await host.execute(other, {
        operation: "observe",
        appId: observed.appId,
        windowId: observed.windowId,
      });
      expect(next.kind).toBe("observation");
      const sessions = call.mock.calls
        .filter(([name]) => name === "get_window_state")
        .map(([, args]) => args.session);
      expect(sessions).toEqual([expect.any(String), expect.any(String)]);
      expect(sessions[0]).not.toBe(sessions[1]);
      expect(
        await host.execute(other, {
          operation: "click",
          observationId: observed.observationId,
          elementIndex: 4,
        }),
      ).toMatchObject({ kind: "refused", reason: "stale-observation" });
      expect(call.mock.calls.some(([name]) => name === "click")).toBe(false);
    } finally {
      await host.close();
    }
  });

  it("refuses a field the driver marks as a password even when its role and label do not say so", async () => {
    const { host, call } = fixture("driver-marked");
    try {
      const observed = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Fixture",
          windowId: 9,
        }),
      );
      if (observed.kind !== "observation") throw new Error("Expected observation.");
      expect(observed.elements.find((element) => element.index === 4)).toMatchObject({
        protected: true,
      });
      expect(observed.elements.find((element) => element.index === 4)).not.toHaveProperty("value");
      expect(
        await host.execute(owner, {
          operation: "type",
          observationId: observed.observationId,
          elementIndex: 4,
          text: "never delivered",
        }),
      ).toMatchObject({ kind: "refused", reason: "protected-field" });
      expect(call.mock.calls.some(([name]) => name === "type_text")).toBe(false);
    } finally {
      await host.close();
    }
  });

  it("refuses protected fields even after the app was approved", async () => {
    const { host, call } = fixture(true);
    try {
      const observed = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Fixture",
          windowId: 9,
        }),
      );
      if (observed.kind !== "observation") throw new Error("Expected observation.");
      expect(
        await host.execute(owner, {
          operation: "type",
          observationId: observed.observationId,
          elementIndex: 4,
          text: "never delivered",
        }),
      ).toMatchObject({ kind: "refused", reason: "protected-field" });
      expect(call.mock.calls.some(([name]) => name === "type_text")).toBe(false);
    } finally {
      await host.close();
    }
  });

  it("refuses typing to keyboard focus, which would skip the field checks", async () => {
    const { host, call } = fixture(true);
    try {
      const observed = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Fixture",
          windowId: 9,
        }),
      );
      if (observed.kind !== "observation") throw new Error("Expected observation.");
      for (const command of [
        { operation: "type", observationId: observed.observationId, text: "never delivered" },
        { operation: "press", observationId: observed.observationId, key: "Enter" },
      ] as const) {
        expect(await host.execute(owner, command)).toMatchObject({
          kind: "refused",
          reason: "unsupported",
        });
      }
      expect(call.mock.calls.some(([name]) => name === "type_text" || name === "press_key")).toBe(
        false,
      );
    } finally {
      await host.close();
    }
  });

  it("marks an empty AXSecureTextField protected even with a plain label, allows typeSecret only on it, and refuses non-secure fields", async () => {
    let snapshot = 0;
    let fieldSubrole: string | undefined = "AXSecureTextField";
    const call = vi.fn(async (name: string) => {
      const data =
        name === "list_apps"
          ? { apps: [{ bundle_id: "com.example.Auth", name: "Auth", pid: 456, running: true }] }
          : name === "list_windows"
            ? { windows: [{ window_id: 12, title: "Unlock Keychain" }] }
            : name === "get_window_state"
              ? {
                  snapshot_id: `s${String(++snapshot).padStart(8, "0")}`,
                  window_title: "Unlock Keychain",
                  screenshot_width: 100,
                  screenshot_height: 100,
                  elements: [
                    { element_index: 0, role: "AXWindow", label: "Unlock Keychain" },
                    {
                      element_index: 4,
                      role: "AXTextField",
                      ...(fieldSubrole === undefined ? {} : { subrole: fieldSubrole }),
                      label: "Code",
                      parent_index: 0,
                      frame: { x: 1, y: 1, w: 80, h: 24 },
                    },
                    {
                      element_index: 5,
                      role: "AXTextField",
                      label: "Password",
                      parent_index: 0,
                      frame: { x: 1, y: 30, w: 80, h: 24 },
                    },
                    {
                      element_index: 6,
                      role: "AXButton",
                      subrole: "AXSecureTextField",
                      label: "Unlock",
                      parent_index: 0,
                      frame: { x: 1, y: 60, w: 80, h: 24 },
                    },
                  ],
                }
              : { ok: true };
      return {
        text: "",
        images: [{ mimeType: "image/png", dataBase64: "AAAA" }],
        structuredJson: JSON.stringify(data),
        rawJson: "{}",
        isError: false,
        degraded: false,
      };
    });
    const host = createComputerUseControlHost({
      runtime: async () => ({
        generation: "generation-1",
        version: "0.86.0",
        call,
        close: async () => {},
      }),
    });
    try {
      const observed = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Auth",
          windowId: 12,
        }),
      );
      if (observed.kind !== "observation") throw new Error("Expected observation.");
      expect(observed.windowTitle).toBe("Unlock Keychain");
      expect(observed.elements.find((item) => item.index === 4)).toMatchObject({
        protected: true,
      });

      // Ordinary type still refuses the empty AXSecureTextField.
      expect(
        await host.execute(owner, {
          operation: "type",
          observationId: observed.observationId,
          elementIndex: 4,
          text: "plain-text",
        }),
      ).toMatchObject({ kind: "refused", reason: "protected-field" });

      // A fresh observation is needed because execute() refreshed the window observation.
      const observedForSecret = await host.execute(
        owner,
        decodeComputerControlCommand({
          operation: "observe",
          appId: "com.example.Auth",
          windowId: 12,
        }),
      );
      if (observedForSecret.kind !== "observation") throw new Error("Expected observation.");

      // Non-secure text field labeled "Password" and wrong-role button are both refused.
      expect(
        await host.inspectSecretTarget(owner, {
          observationId: observedForSecret.observationId,
          elementIndex: 5,
        }),
      ).toMatchObject({ kind: "refused", reason: "not-a-password-field" });
      expect(
        await host.typeSecret(owner, {
          observationId: observedForSecret.observationId,
          elementIndex: 5,
          text: "never-typed",
        }),
      ).toMatchObject({ kind: "refused", reason: "not-a-password-field" });
      expect(
        await host.typeSecret(owner, {
          observationId: observedForSecret.observationId,
          elementIndex: 6,
          text: "never-typed",
        }),
      ).toMatchObject({ kind: "refused", reason: "not-a-password-field" });
      expect(call.mock.calls.some(([name]) => name === "type_text")).toBe(false);

      // Inspecting the verified secure field returns its window title without invalidating the observation.
      expect(
        await host.inspectSecretTarget(owner, {
          observationId: observedForSecret.observationId,
          elementIndex: 4,
        }),
      ).toEqual({
        kind: "secure-target",
        appId: "com.example.Auth",
        windowId: 12,
        windowTitle: "Unlock Keychain",
      });

      // If the field loses AXSecureTextField before typing (e.g. show-password toggle), typing is refused.
      fieldSubrole = undefined;
      expect(
        await host.typeSecret(owner, {
          observationId: observedForSecret.observationId,
          elementIndex: 4,
          text: "never-typed",
        }),
      ).toMatchObject({ kind: "refused", reason: "stale-observation" });
      expect(call.mock.calls.some(([name]) => name === "type_text")).toBe(false);

      // Restoring AXSecureTextField and typing returns only { kind: "typed" } without a screenshot.
      fieldSubrole = "AXSecureTextField";
      const typed = await host.typeSecret(owner, {
        observationId: observedForSecret.observationId,
        elementIndex: 4,
        text: "top-secret-password",
      });
      expect(typed).toEqual({ kind: "typed" });
      expect(call).toHaveBeenCalledWith(
        "type_text",
        expect.objectContaining({
          pid: 456,
          window_id: 12,
          delivery_mode: "background",
          literal: true,
          text: "top-secret-password",
        }),
        expect.any(AbortSignal),
      );
      // The observation is invalidated after typing.
      expect(
        await host.typeSecret(owner, {
          observationId: observedForSecret.observationId,
          elementIndex: 4,
          text: "top-secret-password",
        }),
      ).toMatchObject({ kind: "refused", reason: "stale-observation" });
    } finally {
      await host.close();
    }
  });

  it("refuses Octant Nightly as a reserved application", async () => {
    const { host } = fixture();
    try {
      expect(
        await host.execute(
          owner,
          decodeComputerControlCommand({
            operation: "observe",
            appId: "app.octant.desktop.nightly",
            windowId: 1,
          }),
        ),
      ).toMatchObject({ kind: "refused", reason: "reserved-app" });
    } finally {
      await host.close();
    }
  });
});
