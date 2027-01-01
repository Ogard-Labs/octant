import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import {
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
} from "@octant/contracts";
import type { ProjectTerminalResult } from "@octant/contracts/project-terminals";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import {
  FirstRunCapabilityChecks,
  type FirstRunCapabilityChecksProps,
} from "./FirstRunCapabilityChecks";

const projectId = decodeProjectId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
const project = { id: projectId, type: "code", name: "Notes", lifecycle: "active" } as const;
const model = {
  providerInstanceId: decodeProviderInstanceId("11111111-1111-4111-8111-111111111111"),
  modelId: decodeProviderModelId("local-model"),
  name: "Local model",
  provider: { name: "Ollama", driverKind: "ollama" as const },
};
const handoff = { mode: "code", project, model } satisfies FirstRunCapabilityChecksProps["handoff"];
const capabilities = {
  liveBrowserSupported: true,
  sidebarVibrancySupported: false,
  liveSimulatorFrameSupported: false,
  liveAndroidFrameSupported: false,
};

it("waits for an explicit check and only lists terminals for the chosen Project", async () => {
  const user = userEvent.setup();
  const execute = vi.fn<ProjectTerminalClient["execute"]>().mockResolvedValue({
    kind: "project-shells-running",
    projectId,
    shells: [],
  });
  const getHostCapabilities = vi.fn(() => capabilities);
  render(
    <FirstRunCapabilityChecks
      handoff={handoff}
      gitRemoteObserved
      modelSupportsTools={false}
      projectTerminalClient={{ execute }}
      hostBridge={{ getHostCapabilities }}
    />,
  );

  expect(screen.getByText("Check now")).not.toBeVisible();
  await user.click(screen.getByText("Check capabilities"));
  expect(screen.getByRole("button", { name: "Check now" })).toBeVisible();
  expect(execute).not.toHaveBeenCalled();
  expect(getHostCapabilities).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Check now" }));

  expect(execute).toHaveBeenCalledExactlyOnceWith(
    { kind: "list-running", projectId },
    expect.any(AbortSignal),
  );
  expect(getHostCapabilities).toHaveBeenCalledOnce();
  const results = screen.getByRole("status");
  expect(results).toHaveTextContent(/Terminal list\s*Available/);
  expect(results).toHaveTextContent(/Live Browser\s*Supported/);
  expect(results).toHaveTextContent(/Model tools\s*Not supported/);
  expect(results).toHaveTextContent(/Git remote\s*Detected/);
});

it("keeps refusals, missing observations and an unsupported browser distinct on retry", async () => {
  const user = userEvent.setup();
  const execute = vi
    .fn<ProjectTerminalClient["execute"]>()
    .mockResolvedValueOnce({
      kind: "project-terminal-refused",
      reason: "unauthorized",
      message: "Private detail",
    })
    .mockRejectedValueOnce(new Error("Private detail"));
  const getHostCapabilities = vi
    .fn()
    .mockRejectedValueOnce(new Error("Private detail"))
    .mockResolvedValueOnce({ ...capabilities, liveBrowserSupported: false });
  render(
    <FirstRunCapabilityChecks
      handoff={handoff}
      gitRemoteObserved={false}
      projectTerminalClient={{ execute }}
      hostBridge={{ getHostCapabilities }}
    />,
  );
  await user.click(screen.getByText("Check capabilities"));
  await user.click(screen.getByRole("button", { name: "Check now" }));
  const results = screen.getByRole("status");
  expect(results).toHaveTextContent(/Terminal list\s*Refused/);
  expect(results).toHaveTextContent(/Live Browser\s*Not reported/);
  expect(results).toHaveTextContent(/Model tools\s*Not reported/);
  expect(results).toHaveTextContent(/Git remote\s*Not reported/);
  expect(results).not.toHaveTextContent("Private detail");

  await user.click(screen.getByRole("button", { name: "Check again" }));
  expect(results).toHaveTextContent(/Terminal list\s*Not reported/);
  expect(results).toHaveTextContent(/Live Browser\s*Not supported/);
});

it("skips the terminal read without a Project and never infers a model or a Work repository", async () => {
  const user = userEvent.setup();
  const execute = vi.fn<ProjectTerminalClient["execute"]>();
  render(
    <FirstRunCapabilityChecks
      handoff={{ mode: "work", project: undefined, model: undefined }}
      gitRemoteObserved
      modelSupportsTools
      projectTerminalClient={{ execute }}
    />,
  );
  await user.click(screen.getByText("Check capabilities"));
  await user.click(screen.getByRole("button", { name: "Check now" }));
  expect(execute).not.toHaveBeenCalled();
  const results = screen.getByRole("status");
  expect(results).toHaveTextContent(/Terminal list\s*No Project selected/);
  expect(results).toHaveTextContent(/Model tools\s*No model selected/);
  expect(results).not.toHaveTextContent("Git remote");
});

it("shows independent answers while waiting and drops late replies after the selection changes", async () => {
  const user = userEvent.setup();
  const pending = Promise.withResolvers<ProjectTerminalResult>();
  const execute = vi.fn<ProjectTerminalClient["execute"]>().mockReturnValueOnce(pending.promise);
  const props = {
    projectTerminalClient: { execute },
    hostBridge: { getHostCapabilities: () => capabilities },
    modelSupportsTools: true,
  };
  const { rerender } = render(<FirstRunCapabilityChecks {...props} handoff={handoff} />);
  await user.click(screen.getByText("Check capabilities"));
  await user.click(screen.getByRole("button", { name: "Check now" }));
  expect(screen.getByRole("status")).toHaveTextContent(/Live Browser\s*Supported/);
  expect(screen.getByRole("status")).toHaveTextContent(/Terminal list\s*Checking/);

  const work = {
    ...project,
    id: decodeProjectId("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
    type: "work",
  } as const;
  rerender(
    <FirstRunCapabilityChecks {...props} handoff={{ mode: "work", project: work, model }} />,
  );
  expect(execute.mock.calls[0]?.[1]?.aborted).toBe(true);
  expect(execute).toHaveBeenCalledOnce();
  execute.mockResolvedValueOnce({ kind: "project-shells-running", projectId: work.id, shells: [] });
  await user.click(screen.getByRole("button", { name: "Check now" }));
  expect(execute).toHaveBeenLastCalledWith(
    { kind: "list-running", projectId: work.id },
    expect.any(AbortSignal),
  );
  await act(async () =>
    pending.resolve({
      kind: "project-terminal-refused",
      reason: "unauthorized",
      message: "Old answer",
    }),
  );
  expect(screen.getByRole("status")).toHaveTextContent(/Terminal list\s*Available/);
  expect(screen.getByRole("status")).not.toHaveTextContent("Git remote");
});
