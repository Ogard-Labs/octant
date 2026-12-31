import {
  MAX_IMPORTED_PROVIDER_FOLDERS,
  decodeDiscoveredProviderFolderId,
  decodeProjectId,
  decodeProviderInstanceId,
  type DiscoveredProviderFolderGroup,
  type DiscoveredProviderFolderId,
  type DiscoverySnapshot,
  type ImportProviderFoldersResult,
  type ProviderInstance,
  type ProviderInstanceId,
  type ProviderModel,
  type ProviderModelId,
  type ProviderObservedState,
  type UtcTimestamp,
} from "@octant/contracts";
import type { ProjectId } from "@octant/contracts/projects";
import { buildModelPickerGroups, defaultShellSettings, type PickerGroup } from "@octant/domain";
import { decodeCodeNativeSessionId, type FirstRunSessionList } from "@octant/contracts";
import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectHub, connectStatus, signedInAs } from "../connect/connectHub.test-support";
import { HostPlatformContext } from "../platform";
import type { DataFolderState } from "../shell/hostBridge";
import { FirstRunOnboarding, type FirstRunOnboardingProps } from "./FirstRunOnboarding";
import type { FirstRunSessionImportClient } from "./firstRunSessionImportClient";
import { summarizeFirstRunReadiness } from "./firstRunReadinessModel";
import {
  useFirstRunOnboardingController,
  type FirstRunOnboardingController,
} from "./useFirstRunOnboardingController";

const now = "2026-07-21T10:00:00.000Z" as UtcTimestamp;
const instanceId = "11111111-1111-4111-8111-111111111111" as ProviderInstanceId;
const instance = {
  id: instanceId,
  displayName: "Ollama",
  driverKind: "ollama",
  configuration: {
    kind: "ollama-native-http",
    baseUrl: "http://127.0.0.1:11434",
  },
  enabled: true,
  environmentPolicy: "inherit-host",
  version: 1 as never,
  createdAt: now,
  updatedAt: now,
} as ProviderInstance;

const modelId = "llama-test" as ProviderModelId;

function readyModel(): ProviderModel {
  return {
    id: modelId,
    displayName: "Llama Test",
    orderHint: undefined,
    reasoning: "unavailable",
    inputModalities: ["text"],
    options: [],
    source: "discovered",
    verification: "verified",
  } as ProviderModel;
}

function readyObserved(models: ReadonlyArray<ProviderModel> = [readyModel()]) {
  return {
    instanceId,
    readiness: "ready",
    processState: "running",
    models,
    capabilities: {},
    observedAt: now,
  } as unknown as ProviderObservedState;
}

function groupsFor(models: ReadonlyArray<ProviderModel>): ReadonlyArray<PickerGroup> {
  return buildModelPickerGroups({
    instances: [instance],
    observedByInstance: new Map([[instanceId, readyObserved(models)]]),
    // The surface offers whatever groups App built for the mode; how the
    // picker policy decides tool capability is covered with that policy.
    mode: "chat",
  });
}

function controller(
  overrides: Partial<FirstRunOnboardingController> = {},
): FirstRunOnboardingController {
  return {
    pending: true,
    visible: true,
    submitting: undefined,
    blockedMessage: undefined,
    refused: false,
    complete: vi.fn(),
    skip: vi.fn(),
    defer: vi.fn(),
    ...overrides,
  };
}

const checkoutProjectId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as ProjectId;
const codeProject = {
  id: checkoutProjectId,
  name: "octant",
  type: "code" as const,
  lifecycle: "active" as const,
};

// A scan that ran to completion: only then may the surface claim the host has
// no provider on it.
const searchedThisMac = {
  scanning: false,
  snapshot: { status: "completed", candidates: [] } as unknown as DiscoverySnapshot,
} as const;

function cleanReadiness() {
  return summarizeFirstRunReadiness({
    providerStatus: "ready",
    instances: [instance],
    observedByInstance: new Map(),
    discovery: searchedThisMac,
  });
}

function baseProps(): FirstRunOnboardingProps {
  return {
    controller: controller(),
    readiness: cleanReadiness(),
    onOpenProviderSettings: vi.fn(),
    onRescan: vi.fn(),
    scanning: false,
    folderThreadsEnabled: true,
    workModelGroups: [],
    codeModelGroups: [],
    onSelectModel: vi.fn(async () => true),
    projects: [],
    onCreateProject: vi.fn(),
    onStartThread: vi.fn(),
  };
}

function mount(overrides: Partial<FirstRunOnboardingProps> = {}) {
  const props: FirstRunOnboardingProps = { ...baseProps(), ...overrides };
  const view = render(<FirstRunOnboarding {...props} />);
  return {
    ...props,
    rerender: (next: Partial<FirstRunOnboardingProps>) =>
      view.rerender(<FirstRunOnboarding {...props} {...next} />),
    unmount: view.unmount,
  };
}

function railStep(title: "Providers" | "Project" | "Model" | "First thread") {
  return screen.getByRole("button", { name: (name) => name.startsWith(title + " ") });
}

/** Opening setup moves focus to the step's heading a frame later. */
async function headingFocused(name: string) {
  await waitFor(() => expect(screen.getByRole("heading", { name })).toHaveFocus());
}

async function openAccess(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Change Access" }));
  return screen.findByRole("menu");
}

async function openHandoff(user: ReturnType<typeof userEvent.setup>) {
  await user.click(railStep("First thread"));
}

/** What a first thread does not need stands on a page behind the last step. */
async function openOptional(user: ReturnType<typeof userEvent.setup>) {
  await openHandoff(user);
  await user.click(screen.getByRole("button", { name: "Optional setup" }));
  return screen.getByRole("region", { name: "Optional setup" });
}

const offInstance: ProviderInstance = {
  ...instance,
  id: "22222222-2222-4222-8222-222222222222" as ProviderInstanceId,
  displayName: "Spare Ollama",
  enabled: false,
};

function readyHandoff(): Partial<FirstRunOnboardingProps> {
  return {
    codeModelGroups: groupsFor([readyModel()]),
    codeModel: { providerInstanceId: instanceId, modelId },
    projects: [codeProject],
    readiness: summarizeFirstRunReadiness({
      providerStatus: "ready",
      instances: [instance, offInstance],
      observedByInstance: new Map([[instanceId, readyObserved()]]),
      discovery: searchedThisMac,
    }),
  };
}

describe("FirstRunOnboarding", () => {
  it("offers three first tasks for the chosen project and only fills a draft on Start", async () => {
    const user = userEvent.setup();
    const view = mount(readyHandoff());
    await openHandoff(user);
    expect(screen.getByText(/Start with a draft\. Nothing is sent/)).toBeVisible();
    const choices = screen.getByRole("group", { name: "First message for octant" });
    expect(within(choices).getAllByRole("button")).toHaveLength(3);
    await user.click(within(choices).getByRole("button", { name: "Map the codebase" }));
    expect(view.onStartThread).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Start a thread" }));
    await waitFor(() =>
      expect(view.onStartThread).toHaveBeenCalledWith({
        projectId: checkoutProjectId,
        mode: "code",
        prompt: expect.stringContaining("entry points"),
      }),
    );
  });

  it("starts from the message box: a person's own words go with them, whichever Project they pick", async () => {
    const user = userEvent.setup();
    const view = mount({ ...readyHandoff(), allowNoProject: true });
    const box = () => screen.getByRole("textbox", { name: "First message" });
    await user.type(box(), "Fix the login{Shift>}{Enter}{/Shift}and test it");
    expect(view.controller.complete).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Change Project" }));
    await user.click(screen.getByRole("radio", { name: "octant" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(box()).toHaveValue("Fix the login\nand test it");
    // A suggestion never writes over them.
    expect(screen.queryByRole("group", { name: "First message for octant" })).toBeNull();

    await user.type(box(), "{Enter}");
    await waitFor(() =>
      expect(view.onStartThread).toHaveBeenCalledExactlyOnceWith({
        mode: "code",
        projectId: checkoutProjectId,
        prompt: "Fix the login\nand test it",
      }),
    );
  });

  it("takes the words along where there is no Project", async () => {
    const user = userEvent.setup();
    const view = mount({ ...readyHandoff(), projects: [], allowNoProject: true });
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Say hello{Enter}");
    await waitFor(() =>
      expect(view.onStartThread).toHaveBeenCalledWith({
        mode: "code",
        projectId: undefined,
        prompt: "Say hello",
      }),
    );
  });

  it("answers no access question from the message box: Enter goes to Start, and Start accepts it", async () => {
    const user = userEvent.setup();
    const onSetDefaultMode = vi.fn(async () => true);
    const view = mount({ ...readyHandoff(), autoSupportedFor: () => true, onSetDefaultMode });
    const box = screen.getByRole("textbox", { name: "First message" });
    await user.type(box, "Fix the login{Enter}");
    const start = screen.getByRole("button", { name: "Start a thread" });
    expect(start).toHaveFocus();
    expect(onSetDefaultMode).not.toHaveBeenCalled();
    expect(view.controller.complete).not.toHaveBeenCalled();

    // The key may still be held as the focus lands.
    expect(fireEvent.keyDown(start, { key: "Enter", repeat: true })).toBe(false);
    fireEvent.keyDown(box, { key: "Enter", repeat: true });
    expect(onSetDefaultMode).not.toHaveBeenCalled();

    await user.keyboard("{Enter}");
    expect(onSetDefaultMode).toHaveBeenCalledExactlyOnceWith("auto");
    await waitFor(() =>
      expect(view.onStartThread).toHaveBeenCalledWith({
        mode: "code",
        projectId: checkoutProjectId,
        prompt: "Fix the login",
      }),
    );
  });

  it("starts from the message box once the person has chosen their access", async () => {
    const user = userEvent.setup();
    const onSetDefaultMode = vi.fn(async () => true);
    const view = mount({ ...readyHandoff(), autoSupportedFor: () => true, onSetDefaultMode });
    const modes = await openAccess(user);
    await user.click(within(modes).getByRole("menuitemradio", { name: /Ask first/ }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Say hello{Enter}");
    await waitFor(() => expect(view.onStartThread).toHaveBeenCalledOnce());
    expect(onSetDefaultMode).toHaveBeenCalledExactlyOnceWith("ask-first");
  });

  it("goes to Optional setup and back without answering anything", async () => {
    const user = userEvent.setup();
    const view = mount(readyHandoff());
    await openOptional(user);
    await headingFocused("Optional setup");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await headingFocused("Your first thread");
    expect(view.controller.complete).not.toHaveBeenCalled();
    expect(view.controller.skip).not.toHaveBeenCalled();
  });

  it("honours clearing a task while the last setup answer is saving", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<boolean>();
    const view = mount({ ...readyHandoff(), onSetProviderEnabled: () => pending.promise });
    await user.click(railStep("Providers"));
    await user.click(screen.getByRole("switch", { name: "Spare Ollama" }));
    await openHandoff(user);
    const task = screen.getByRole("button", { name: "Map the codebase" });
    await user.click(task);
    await user.click(screen.getByRole("button", { name: "Start a thread" }));
    await user.click(task);
    pending.resolve(true);
    await waitFor(() =>
      expect(view.onStartThread).toHaveBeenCalledWith({
        mode: "code",
        projectId: checkoutProjectId,
      }),
    );
  });

  it("leaves the draft blank when the first task was chosen for another project", async () => {
    const user = userEvent.setup();
    const view = mount(readyHandoff());
    await openHandoff(user);
    await user.click(screen.getByRole("button", { name: "Map the codebase" }));
    const replacement = {
      ...codeProject,
      name: "Another",
      id: decodeProjectId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab"),
    };
    view.rerender({ projects: [replacement] });
    await user.click(screen.getByRole("button", { name: "Start a thread" }));
    await waitFor(() =>
      expect(view.onStartThread).toHaveBeenCalledWith({ mode: "code", projectId: replacement.id }),
    );
  });

  it("keeps capability discovery inside readiness and dismissal independent of starting", async () => {
    const user = userEvent.setup();
    const helpers = {
      current: vi.fn(async () => {
        throw new Error("not reported");
      }),
      update: vi.fn(),
    };
    const memory = {
      read: vi.fn(async () => {
        throw new Error("not reported");
      }),
      change: vi.fn(),
    };
    const openSettings = vi.fn();
    const view = mount({
      ...readyHandoff(),
      capabilities: {
        helpers,
        memory,
        computerUse: { enabled: true, automaticUpdates: false },
        onOpenSettings: openSettings,
      },
    });
    await user.click(railStep("Providers"));
    expect(screen.queryByLabelText("Explore capabilities")).toBeNull();
    expect(helpers.current).not.toHaveBeenCalled();
    expect(memory.read).not.toHaveBeenCalled();
    const optional = await openOptional(user);
    expect(screen.queryByLabelText("Explore capabilities")).toBeNull();
    // Memory starts on, so what it keeps is said on the page, not in a fold.
    expect(screen.getByText(/Octant can remember preferences/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Start a thread" })).toBeVisible();
    expect(within(optional).getByLabelText("Computer use status")).toBeVisible();
    await user.click(within(optional).getByText("Memory and capabilities"));
    expect(screen.getByLabelText("Explore capabilities")).toBeVisible();
    expect(helpers.current).toHaveBeenCalledOnce();
    expect(memory.read).toHaveBeenCalledOnce();
    expect(railStep("First thread")).toHaveAttribute("aria-current", "page");
    await user.click(screen.getByRole("button", { name: "Person memory" }));
    await user.click(screen.getByRole("button", { name: "Review memory settings" }));
    expect(openSettings).toHaveBeenCalledWith({ section: "memory", setting: "person-memory" });
    await user.click(screen.getByRole("button", { name: "Dismiss capability card" }));
    expect(view.controller.complete).not.toHaveBeenCalled();
    expect(view.controller.skip).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Explore capabilities")).toBeNull();
    expect(screen.getByLabelText("Computer use status")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Optional setup" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Start a thread" }));
    await waitFor(() => expect(view.controller.complete).toHaveBeenCalledOnce());
    expect(helpers.update).not.toHaveBeenCalled();
    expect(memory.change).not.toHaveBeenCalled();
  });

  it("offers Octant Connect in view, only in a window that may sign the computer in", async () => {
    const user = userEvent.setup();
    const { commands, hub, operations } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      answer: (command, status) => ({
        status: "ok",
        connect:
          command.kind === "sync-profile" ? { ...status, profile: { kind: "in-step" } } : status,
      }),
    });
    const local = Object.fromEntries(
      [
        "getPrivateListenerStatus",
        "enablePrivateListener",
        "restartPrivateListener",
        "disablePrivateListener",
        "mintRemotePairingTicket",
        "listRemotePairingRequests",
        "approveRemotePairingRequest",
        "denyRemotePairingRequest",
        "getRemoteDeviceInventory",
        "renameRemoteDevice",
        "revokeRemoteDevice",
        "revokeAllRemoteDevices",
      ].map((method) => [method, vi.fn()]),
    );
    const connect = {
      settings: { userProfile: defaultShellSettings().userProfile },
      onSettingsChange: vi.fn(async () => true),
    };
    const paired = mount({ ...readyHandoff(), connect: { ...connect, bridge: hub as never } });
    await openHandoff(user);
    expect(screen.queryByRole("button", { name: "Set up Octant Connect" })).toBeNull();
    paired.unmount();

    const existing = mount({
      ...readyHandoff(),
      connect: { ...connect, bridge: { ...hub, ...local } as never },
    });
    await openHandoff(user);
    // Left alone, it asks nothing of anyone.
    expect(operations).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Set up Octant Connect" }));
    const devices = screen.getByRole("region", { name: "Your other devices" });
    expect(await within(devices).findByText("ada@example.com")).toBeVisible();
    expect(devices).toContainElement(document.activeElement as HTMLElement);
    await user.click(within(devices).getByRole("switch", { name: "Sync my profile" }));
    expect(commands).toEqual([{ kind: "sync-profile", enabled: true }]);
    existing.unmount();

    const fresh = connectHub({ status: connectStatus() });
    mount({
      ...readyHandoff(),
      connect: { ...connect, bridge: { ...fresh.hub, ...local } as never },
    });
    await openHandoff(user);
    expect(fresh.operations).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Set up Octant Connect" }));
    const setup = screen.getByRole("region", { name: "Your other devices" });
    expect(await within(setup).findByRole("button", { name: "Octant Cloud" })).toBeVisible();
    expect(within(setup).queryByLabelText("Email address")).toBeNull();
    await user.click(within(setup).getByRole("button", { name: "Use your own Connect" }));
    expect(within(setup).getByRole("textbox", { name: "Address" })).toBeVisible();
    expect(fresh.operations.filter((operation) => operation !== "connect-status")).toEqual([]);
    expect(fresh.commands).toEqual([]);
  });

  it("offers moving the data folder under Optional setup only where this desktop may move it", async () => {
    const user = userEvent.setup();
    const current = "/Users/ada/Library/Application Support/Octant";
    const moveDataFolder = vi.fn(async () => ({ kind: "relaunching" as const }));
    const view = mount({
      ...readyHandoff(),
      dataFolder: {
        readDataFolder: async () => ({ status: "available", current, usual: true }),
        chooseDataFolder: async () => ({
          kind: "ready",
          destination: "/Volumes/Data/Octant Data",
          bytes: 12 * 1024 ** 2,
          freeBytes: 800 * 1024 ** 3,
        }),
        moveDataFolder,
      },
    });
    const optional = await openOptional(user);
    await user.click(await within(optional).findByText("Data folder"));
    // The path is cut in the middle, so it is two runs of text under one title.
    expect(within(optional).getByTitle(current)).toHaveTextContent(
      "~/Library/Application Support/Octant",
    );
    await user.click(within(optional).getByRole("button", { name: "Move…" }));
    // Escape closes only the confirmation: it must not reach first run, which
    // records a skip when it is dismissed.
    expect(await screen.findByRole("dialog", { name: "Move Octant's data?" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Move Octant's data?" })).toBeNull(),
    );
    expect(screen.getByRole("dialog", { name: "Welcome to Octant" })).toBeVisible();
    expect(view.controller.skip).not.toHaveBeenCalled();

    await user.click(within(optional).getByRole("button", { name: "Move…" }));
    const confirm = await screen.findByRole("dialog", { name: "Move Octant's data?" });
    expect(confirm).toHaveTextContent("copies 12 MB to /Volumes/Data/Octant Data");
    await user.click(within(confirm).getByRole("button", { name: "Move and relaunch" }));
    expect(moveDataFolder).toHaveBeenCalledOnce();
    // First run opens again after the move, so moving records no outcome.
    expect(view.controller.complete).not.toHaveBeenCalled();
    expect(view.controller.skip).not.toHaveBeenCalled();
    view.unmount();

    for (const dataFolder of [
      undefined,
      { readDataFolder: async () => ({ status: "unsupported" as const }) },
      {
        readDataFolder: async () => ({
          status: "named-by-environment" as const,
          current: "/srv/octant",
        }),
      },
    ]) {
      const read =
        dataFolder?.readDataFolder === undefined ? undefined : vi.fn(dataFolder.readDataFolder);
      const other = mount({
        ...readyHandoff(),
        ...(read === undefined ? {} : { dataFolder: { readDataFolder: read } }),
      });
      await openOptional(user);
      if (read !== undefined) await waitFor(() => expect(read).toHaveBeenCalledOnce());
      await act(async () => undefined);
      expect(
        within(screen.getByRole("region", { name: "Optional setup" })).queryByText("Data folder"),
      ).toBeNull();
      other.unmount();
    }
  });

  it("says why a picked folder cannot take the data, and forgets a move dropped in Settings once first run is back", async () => {
    const user = userEvent.setup();
    const current = "/Users/ada/Library/Application Support/Octant";
    let stored: DataFolderState = {
      status: "available",
      current,
      usual: true,
      moveTo: "/Volumes/Data/Octant Data",
    };
    const view = mount({
      ...readyHandoff(),
      dataFolder: {
        readDataFolder: async () => stored,
        chooseDataFolder: async () => ({ kind: "refused", reason: "no-permissions" }),
      },
    });
    await openOptional(user);
    const optional = () => screen.getByRole("region", { name: "Optional setup" });
    await user.click(await within(optional()).findByText("Data folder"));
    expect(
      within(optional()).getByText(
        "Octant moves its data to /Volumes/Data/Octant Data the next time it opens.",
      ),
    ).toBeVisible();
    await user.click(within(optional()).getByRole("button", { name: "Move…" }));
    expect(
      await within(optional()).findByText(/cannot keep a folder private to your account/),
    ).toBeVisible();

    // Settings covers first run, and the move is dropped there.
    view.rerender({ controller: controller({ visible: false }) });
    stored = { status: "available", current, usual: true };
    view.rerender({ controller: controller({ visible: true }) });
    await waitFor(() =>
      expect(within(optional()).queryByRole("button", { name: "Don't move" })).toBeNull(),
    );
    expect(within(optional()).getByRole("button", { name: "Move…" })).toBeVisible();
  });

  it("reopens at Optional setup with the data folder open after a move", async () => {
    const user = userEvent.setup();
    const current = "/Volumes/Data/Octant Data";
    mount({
      ...readyHandoff(),
      dataFolder: {
        readDataFolder: async () => ({
          status: "available",
          current,
          usual: false,
          previous: "/Users/ada/Library/Application Support/Octant",
        }),
      },
    });

    expect(await screen.findByRole("heading", { name: "Optional setup" })).toBeVisible();
    const optional = screen.getByRole("region", { name: "Optional setup" });
    expect(within(optional).getByTitle(current)).toBeVisible();
    // The rail still opens every step.
    await user.click(railStep("Providers"));
    expect(screen.getByRole("heading", { name: "Choose your providers" })).toBeVisible();
  });

  it("starts at the first step without a move, and a move reported late does not pull the person back", async () => {
    const user = userEvent.setup();
    const unmoved = vi.fn(async () => ({
      status: "available" as const,
      current: "/Users/ada/Library/Application Support/Octant",
      usual: true,
    }));
    const first = mount({ ...readyHandoff(), dataFolder: { readDataFolder: unmoved } });
    await waitFor(() => expect(unmoved).toHaveBeenCalledOnce());
    await act(async () => undefined);
    expect(screen.getByRole("heading", { name: "Your first thread" })).toBeVisible();
    first.unmount();

    const late = Promise.withResolvers<DataFolderState>();
    mount({ ...readyHandoff(), dataFolder: { readDataFolder: () => late.promise } });
    await user.click(railStep("Project"));
    await act(async () => {
      late.resolve({
        status: "available",
        current: "/Volumes/Data/Octant Data",
        usual: false,
        previous: "/Users/ada/Library/Application Support/Octant",
      });
    });
    expect(screen.getByRole("heading", { name: "Choose a project folder" })).toBeVisible();
  });

  it("asks whether Octant may check for updates, off until answered, and waits for the answer before recording the outcome", async () => {
    const user = userEvent.setup();
    const write = Promise.withResolvers<boolean>();
    const onSetUpdateChecks = vi.fn(() => write.promise);
    const view = mount({ ...readyHandoff(), onSetUpdateChecks });
    await openHandoff(user);

    const answer = screen.getByRole("switch", { name: "Check for updates automatically" });
    expect(answer).not.toBeChecked();
    expect(
      screen.getByText(/send only the version, platform and architecture.*in Settings\./),
    ).toBeVisible();
    expect(onSetUpdateChecks).not.toHaveBeenCalled();
    await user.click(answer);
    expect(onSetUpdateChecks).toHaveBeenCalledExactlyOnceWith(true);
    expect(answer).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Start a thread" }));
    expect(view.controller.complete).not.toHaveBeenCalled();
    await act(async () => write.resolve(true));
    await waitFor(() => expect(view.controller.complete).toHaveBeenCalledOnce());
  });

  it("does not ask about update checks in a window that updates nothing", async () => {
    const user = userEvent.setup();
    mount(readyHandoff());
    await openHandoff(user);

    expect(screen.queryByRole("switch", { name: "Check for updates automatically" })).toBeNull();
  });

  it("offers Computer use directly and asks macOS only after the user starts setup and the host saves it", async () => {
    const user = userEvent.setup();
    const write = Promise.withResolvers<boolean>();
    const onSettingsChange = vi.fn(() => write.promise);
    const requestComputerUsePermissions = vi.fn();
    mount({
      ...readyHandoff(),
      capabilities: {
        helpers: { current: vi.fn().mockRejectedValue(new Error("unavailable")) },
        memory: { read: vi.fn().mockRejectedValue(new Error("unavailable")) },
        computerUse: { enabled: false, automaticUpdates: true },
        onSettingsChange,
        bridge: {
          getComputerUseStatus: async () => ({
            supported: true,
            enabled: false,
            automaticUpdates: true,
            permissions: { accessibility: false, screenRecording: false },
            driver: "stopped",
            activeSessions: 0,
            update: "idle",
          }),
          requestComputerUsePermissions,
        },
      },
    });
    await openOptional(user);
    expect(screen.getByLabelText("Computer use status")).toHaveTextContent("Off");
    // Computer use opens like every other optional answer: its row is a fold.
    await user.click(screen.getByText("Computer use", { selector: ".setfold__title" }));
    expect(screen.queryByLabelText("Explore capabilities")).toBeNull();
    expect(onSettingsChange).not.toHaveBeenCalled();
    expect(requestComputerUsePermissions).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Set up Computer use" }));
    expect(onSettingsChange).toHaveBeenCalledExactlyOnceWith({
      computerUse: { enabled: true, automaticUpdates: true, setupPending: true },
    });
    expect(requestComputerUsePermissions).not.toHaveBeenCalled();
    await act(async () => write.resolve(true));
    await waitFor(() => expect(requestComputerUsePermissions).toHaveBeenCalledOnce());
  });

  it("waits for a Computer use setup choice before recording the onboarding outcome", async () => {
    const write = Promise.withResolvers<boolean>();
    const view = mount({
      capabilities: {
        helpers: {
          current: vi.fn(async () => {
            throw new Error("unavailable");
          }),
        },
        memory: {
          read: vi.fn(async () => {
            throw new Error("unavailable");
          }),
        },
        computerUse: { enabled: true, automaticUpdates: false, setupPending: true },
        onSettingsChange: () => write.promise,
      },
    });
    await userEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    await userEvent.click(screen.getByRole("button", { name: "Skip setup" }));
    expect(view.controller.skip).not.toHaveBeenCalled();
    await act(async () => write.resolve(true));
    await waitFor(() => expect(view.controller.skip).toHaveBeenCalledOnce());
  });

  it("returns to pending Computer use setup after relaunch without requiring a provider", async () => {
    mount({
      capabilities: {
        helpers: {
          current: vi.fn(async () => {
            throw new Error("unavailable");
          }),
        },
        memory: {
          read: vi.fn(async () => {
            throw new Error("unavailable");
          }),
        },
        computerUse: { enabled: true, automaticUpdates: false, setupPending: true },
        onSettingsChange: vi.fn(async () => true),
      },
    });
    expect(screen.getByRole("heading", { name: "Optional setup" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Set up Computer use" })).toBeVisible();
    expect(screen.queryByLabelText("Explore capabilities")).toBeNull();
    expect(screen.getByRole("button", { name: "Skip for now" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Start a thread" })).toBeNull();
  });

  it("stays out of the way once the host has recorded an answer", () => {
    mount({ controller: controller({ visible: false }) });

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("focuses the provider setup heading when no agent can answer", async () => {
    mount();
    const dialog = screen.getByRole("dialog", { name: "Welcome to Octant" });
    const heading = screen.getByRole("heading", { name: "Welcome to Octant" });
    expect(dialog).toHaveAttribute("aria-labelledby", heading.id);
    expect(railStep("Providers")).toHaveAttribute("aria-current", "page");
    expect(railStep("Project")).toBeVisible();
    expect(screen.queryByRole("button", { name: /About you|Workspace|Navigator/ })).toBeNull();
    expect(screen.queryByLabelText("Name")).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Choose your providers" })).toHaveFocus(),
    );
    const user = userEvent.setup();
    await user.tab();
    expect(screen.getByRole("button", { name: "How it works" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Manage Ollama in Settings" })).toHaveFocus();
  });

  it("uses a ready agent without a saved model, folder, permission grant or import", async () => {
    const user = userEvent.setup();
    const scan = vi.fn();
    const view = mount({
      ...readyHandoff(),
      projects: [],
      allowNoProject: true,
      codeModel: undefined,
      providerFolderScan: { strict: false, scan, importFolders: vi.fn() },
    });

    expect(screen.getByText("No Project")).toBeVisible();
    expect(screen.getByRole("list", { name: "Ready to start" })).toBeVisible();
    expect(screen.queryByRole("group", { name: /^First message for/ })).toBeNull();
    expect(screen.queryByText(/Step [0-9]+ of/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Start a thread" }));
    await waitFor(() => expect(view.controller.complete).toHaveBeenCalledOnce());
    expect(view.onStartThread).toHaveBeenCalledWith({ mode: "code", projectId: undefined });
    expect(view.onSelectModel).not.toHaveBeenCalled();
    expect(view.onCreateProject).not.toHaveBeenCalled();
    expect(scan).not.toHaveBeenCalled();
  });

  it("leaves a No Project draft unopened if the person leaves the last step while settings save", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<boolean>();
    const onSetDefaultMode = vi.fn(() => pending.promise);
    const view = mount({ ...readyHandoff(), projects: [], allowNoProject: true, onSetDefaultMode });
    await user.click(screen.getByRole("button", { name: "Start a thread" }));
    expect(onSetDefaultMode).toHaveBeenCalledOnce();
    await user.click(railStep("Project"));
    await act(async () => pending.resolve(true));
    expect(view.controller.complete).not.toHaveBeenCalled();
    expect(view.onStartThread).not.toHaveBeenCalled();
  });

  it("explains private folder creation only while No Project is available", async () => {
    const view = mount({ ...readyHandoff(), projects: [], allowNoProject: true });
    await userEvent.click(railStep("Project"));
    expect(
      screen.getByText(/creates a private folder when you send your first message/),
    ).toBeVisible();
    view.rerender({ allowNoProject: false });
    expect(screen.queryByText(/creates a private folder/)).toBeNull();
    expect(screen.getByText(/Choose a folder for your first thread/)).toBeVisible();
  });

  it("can choose a folder or return to No Project without inheriting its prompt", async () => {
    const user = userEvent.setup();
    const view = mount({ ...readyHandoff(), allowNoProject: true });
    await user.click(screen.getByRole("button", { name: "Change Project" }));
    expect(screen.getByRole("radio", { name: "No Project" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "octant" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Map the codebase" }));
    await user.click(railStep("Project"));
    await user.click(screen.getByRole("radio", { name: "No Project" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("No Project")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Start a thread" }));
    await waitFor(() =>
      expect(view.onStartThread).toHaveBeenCalledWith({ mode: "code", projectId: undefined }),
    );
  });

  it("keeps folder setup required where the host cannot create a private folder", async () => {
    const user = userEvent.setup();
    const view = mount({ ...readyHandoff(), projects: [], allowNoProject: false });
    expect(screen.queryByRole("button", { name: "Start a thread" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Choose a folder…" }));
    expect(view.onCreateProject).toHaveBeenCalledWith("code");
    expect(view.onStartThread).not.toHaveBeenCalled();
  });

  it("lets setup be skipped from the first step without starting work", async () => {
    const user = userEvent.setup();
    const props = mount();

    await user.click(screen.getByRole("button", { name: "Skip setup" }));

    await waitFor(() => expect(props.controller.skip).toHaveBeenCalledOnce());
    expect(props.onStartThread).not.toHaveBeenCalled();
    expect(props.onCreateProject).not.toHaveBeenCalled();
  });

  it("records the same durable skip when the dialog is dismissed", async () => {
    const user = userEvent.setup();
    const props = mount();

    await user.keyboard("{Escape}");

    await waitFor(() => expect(props.controller.skip).toHaveBeenCalledOnce());
  });

  it("chooses the first task's folder through the same Project create flow as the shell", async () => {
    const user = userEvent.setup();
    const props = mount();

    await user.click(railStep("Project"));
    expect(screen.queryByRole("radiogroup", { name: "First thread workspace" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Choose a folder…" }));
    expect(props.onCreateProject).toHaveBeenLastCalledWith("code");

    // Opening Project create is a prerequisite round-trip, not an answer.
    expect(props.controller.complete).not.toHaveBeenCalled();
    expect(props.controller.skip).not.toHaveBeenCalled();
  });

  it("opens an existing document folder with its original model and binding", async () => {
    const user = userEvent.setup();
    const id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as ProjectId;
    const props = mount({
      ...readyHandoff(),
      projects: [codeProject, { ...codeProject, id, name: "Notes", type: "work" }],
      workModelGroups: groupsFor([readyModel()]),
    });
    await user.click(railStep("Project"));
    await user.click(screen.getByRole("radio", { name: "Notes" }));
    await user.click(railStep("Model"));
    await user.click(screen.getByRole("option", { name: /Llama Test/ }));
    expect(props.onSelectModel).toHaveBeenCalledWith("work", {
      providerInstanceId: instanceId,
      modelId,
    });
    await openHandoff(user);
    await user.click(screen.getByRole("button", { name: "Start a thread" }));
    await waitFor(() =>
      expect(props.onStartThread).toHaveBeenCalledWith({ mode: "work", projectId: id }),
    );
  });

  it("excludes existing Work folders when Work is turned off", async () => {
    const user = userEvent.setup();
    const props = mount({
      folderThreadsEnabled: false,
      projects: [{ ...codeProject, name: "Notes", type: "work" }],
    });

    await user.click(railStep("Project"));

    expect(screen.queryByRole("radiogroup", { name: "First thread folder" })).toBeNull();
    expect(screen.queryByText("Notes")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Choose a folder…" }));
    expect(props.onCreateProject).toHaveBeenCalledWith("code");
  });

  it("starts in the folder the user just chose rather than the first one listed", async () => {
    const user = userEvent.setup();
    const chosenId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as ProjectId;
    const props = mount(readyHandoff());

    await user.click(railStep("Project"));
    await user.click(screen.getByRole("button", { name: "Add another folder" }));
    // Project create resolves while first run is concealed; the new Project
    // arrives as one more row from the host.
    props.rerender({ projects: [codeProject, { ...codeProject, id: chosenId, name: "site" }] });

    expect(screen.getByRole("radio", { name: "site" })).toBeChecked();
    await openHandoff(user);
    await user.click(screen.getByRole("button", { name: "Start a thread" }));

    await waitFor(() =>
      expect(props.onStartThread).toHaveBeenCalledWith({ mode: "code", projectId: chosenId }),
    );
  });

  it("records the model for the mode the first task starts in", async () => {
    const user = userEvent.setup();
    const props = mount(readyHandoff());

    await user.click(railStep("Model"));
    await user.click(screen.getByRole("option", { name: /Llama Test/ }));

    expect(props.onSelectModel).toHaveBeenCalledWith("code", {
      providerInstanceId: instanceId,
      modelId,
    });
  });

  it("offers a draft while provider setup is incomplete", async () => {
    const user = userEvent.setup();
    const props = mount();
    expect(screen.queryByRole("button", { name: /^Model / })).toBeNull();
    expect(screen.getByText(/One is enough/)).toBeVisible();
    // Going on without a provider is never the step's lead.
    expect(screen.getByRole("button", { name: "Continue" })).toHaveAttribute(
      "data-variant",
      "secondary",
    );
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(railStep("First thread")).toHaveAttribute("aria-current", "page");
    await user.click(screen.getByRole("button", { name: "Skip setup" }));
    await waitFor(() => expect(props.controller.skip).toHaveBeenCalledOnce());
    expect(props.onSelectModel).not.toHaveBeenCalled();
    expect(props.onStartThread).not.toHaveBeenCalled();
  });

  it("offers Model only while a provider can supply a model for this mode", async () => {
    const user = userEvent.setup();
    const view = mount({ ...readyHandoff(), codeModelGroups: groupsFor([]) });
    expect(screen.queryByRole("button", { name: /^Model / })).toBeNull();
    view.rerender(readyHandoff());
    await user.click(railStep("Model"));
    expect(screen.getByRole("option", { name: /Llama Test/ })).toBeVisible();
    view.rerender({ ...readyHandoff(), readiness: cleanReadiness() });
    expect(screen.queryByRole("button", { name: /^Model / })).toBeNull();
    expect(railStep("Providers")).toHaveAttribute("aria-current", "page");
    expect(view.onSelectModel).not.toHaveBeenCalled();
  });

  it("waits for a model choice to land before recording completion", async () => {
    const user = userEvent.setup();
    let acceptSelection!: (accepted: boolean) => void;
    const onSelectModel = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          acceptSelection = resolve;
        }),
    );
    const props = mount({ ...readyHandoff(), onSelectModel });

    await user.click(railStep("Model"));
    await user.click(screen.getByRole("option", { name: /Llama Test/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Start a thread" }));

    expect(props.controller.complete).not.toHaveBeenCalled();

    acceptSelection(true);
    await waitFor(() => expect(props.controller.complete).toHaveBeenCalledOnce());
    expect(props.onStartThread).toHaveBeenCalledWith({
      mode: "code",
      projectId: checkoutProjectId,
    });
  });

  it("waits for turning a provider on to land before recording completion", async () => {
    const user = userEvent.setup();
    let acceptEnable!: (accepted: boolean) => void;
    const onSetProviderEnabled = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          acceptEnable = resolve;
        }),
    );
    const props = mount({ ...readyHandoff(), onSetProviderEnabled });

    await user.click(railStep("Providers"));
    await user.click(screen.getByRole("switch", { name: "Spare Ollama" }));
    expect(onSetProviderEnabled).toHaveBeenCalledWith(offInstance.id, true);

    await openHandoff(user);
    await user.click(screen.getByRole("button", { name: "Start a thread" }));

    expect(props.controller.complete).not.toHaveBeenCalled();

    acceptEnable(true);
    await waitFor(() => expect(props.controller.complete).toHaveBeenCalledOnce());
  });

  it("keeps first run pending when a model choice is rejected", async () => {
    const user = userEvent.setup();
    const props = mount({ ...readyHandoff(), onSelectModel: vi.fn(async () => false) });

    await user.click(railStep("Model"));
    await user.click(screen.getByRole("option", { name: /Llama Test/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Start a thread" }));

    await waitFor(() => expect(screen.getByRole("dialog")).toBeVisible());
    expect(props.controller.complete).not.toHaveBeenCalled();
  });

  it("lets the user answer again after a rejected write, without being held by it", async () => {
    const user = userEvent.setup();
    const onSelectModel = vi
      .fn<FirstRunOnboardingProps["onSelectModel"]>()
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    const props = mount({ ...readyHandoff(), onSelectModel });

    await user.click(railStep("Model"));
    await user.click(screen.getByRole("option", { name: /Llama Test/ }));
    await user.click(screen.getByRole("button", { name: "Skip setup" }));
    expect(props.controller.skip).not.toHaveBeenCalled();

    // The discarded write must not hold the surface shut for the rest of the
    // session; answering again has to be able to resolve first run.
    await user.click(screen.getByRole("option", { name: /Llama Test/ }));
    await user.click(screen.getByRole("button", { name: "Skip setup" }));

    await waitFor(() => expect(props.controller.skip).toHaveBeenCalledOnce());
  });

  it("says a refused answer was not kept, then lets the next press continue without it", async () => {
    const user = userEvent.setup();
    const props = mount({
      ...readyHandoff(),
      onSelectModel: vi.fn(async () => false),
    });

    await user.click(railStep("Model"));
    await user.click(screen.getByRole("option", { name: /Llama Test/ }));
    await user.click(screen.getByRole("button", { name: "Skip setup" }));

    // The first press records nothing, because the answer the user just gave
    // is gone, but it must not look like a dead button.
    expect(await screen.findByText(/did not keep one of your answers/)).toBeVisible();
    expect(props.controller.skip).not.toHaveBeenCalled();

    // Refusing again with no new answer would trap Skip setup for as long as the
    // host kept refusing; the user has now been told, so this press goes on.
    await user.click(screen.getByRole("button", { name: "Skip setup" }));

    await waitFor(() => expect(props.controller.skip).toHaveBeenCalledOnce());
  });

  it("finishes with a task after a refused answer has been acknowledged", async () => {
    const user = userEvent.setup();
    const props = mount({ ...readyHandoff(), onSelectModel: vi.fn(async () => false) });

    await user.click(railStep("Model"));
    await user.click(screen.getByRole("option", { name: /Llama Test/ }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Start a thread" }));
    expect(await screen.findByText(/did not keep one of your answers/)).toBeVisible();
    expect(props.controller.complete).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Start a thread" }));

    await waitFor(() => expect(props.controller.complete).toHaveBeenCalledOnce());
    expect(props.onStartThread).toHaveBeenCalledWith({
      mode: "code",
      projectId: checkoutProjectId,
    });
  });

  it("says when the host did not record the outcome itself", () => {
    mount({ controller: controller({ refused: true }) });

    expect(screen.getByText(/This computer did not record that/)).toBeVisible();
  });

  it("waits for an answer given while the first ones are still settling", async () => {
    const user = userEvent.setup();
    let acceptEnable!: (accepted: boolean) => void;
    const onSetProviderEnabled = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          acceptEnable = resolve;
        }),
    );
    const onSelectModel = vi.fn(async () => false);
    const props = mount({ ...readyHandoff(), onSelectModel, onSetProviderEnabled });

    await user.click(railStep("Providers"));
    await user.click(screen.getByRole("switch", { name: "Spare Ollama" }));
    await openHandoff(user);
    await user.click(screen.getByRole("button", { name: "Start a thread" }));

    // Only the footer is disabled while this settles, so the rail and the
    // picker still answer. A choice made here is written after the wait
    // started, and completing without it would lose it for good.
    await user.click(railStep("Model"));
    await user.click(screen.getByRole("option", { name: /Llama Test/ }));
    acceptEnable(true);

    await waitFor(() => expect(onSelectModel).toHaveBeenCalledOnce());
    expect(props.controller.complete).not.toHaveBeenCalled();
  });

  it("offers a ready first thread immediately and opens its Project's composer", async () => {
    const user = userEvent.setup();
    const props = mount(readyHandoff());

    expect(railStep("First thread")).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("octant")).toBeVisible();
    expect(screen.getByText("Llama Test")).toBeVisible();
    expect(screen.getByText("Ollama")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Start a thread" }));

    await waitFor(() => expect(props.controller.complete).toHaveBeenCalledOnce());
    expect(props.onStartThread).toHaveBeenCalledWith({
      mode: "code",
      projectId: checkoutProjectId,
    });
  });

  it("releases the modal when it sends the user to provider settings", async () => {
    const user = userEvent.setup();
    const onOpenProviderSettings = vi.fn();
    const resolve = vi.fn(async () => true);

    function Harness() {
      const [concealed, setConcealed] = useState(false);
      const live = useFirstRunOnboardingController({
        onboarding: "pending",
        shellStatus: "ready",
        resolve,
        concealed,
      });
      return (
        <FirstRunOnboarding
          {...baseProps()}
          controller={live}
          onOpenProviderSettings={() => {
            onOpenProviderSettings();
            setConcealed(true);
          }}
        />
      );
    }
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Set up a provider" }));

    expect(onOpenProviderSettings).toHaveBeenCalledOnce();
    // The dialog is modal, so leaving it open traps focus over the provider
    // settings this very action opened.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Concealing answers nothing on the user's behalf: the host still reports
    // first run as pending, so backing out of Settings does not lose it.
    expect(resolve).not.toHaveBeenCalled();
    // Focus is released to a live element rather than stranded on the removed
    // dialog.
    expect(document.activeElement?.isConnected).toBe(true);
  });

  it("returns to the draft choices after provider settings", async () => {
    const user = userEvent.setup();
    function Harness() {
      const [concealed, setConcealed] = useState(false);
      const live = useFirstRunOnboardingController({
        onboarding: "pending",
        shellStatus: "ready",
        resolve: vi.fn(async () => true),
        concealed,
      });
      return (
        <>
          <FirstRunOnboarding
            {...baseProps()}
            controller={live}
            onOpenProviderSettings={() => setConcealed(true)}
          />
          {concealed ? (
            <button onClick={() => setConcealed(false)} type="button">
              Close setup
            </button>
          ) : null}
        </>
      );
    }
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Set up a provider" }));
    await user.click(screen.getByRole("button", { name: "Close setup" }));

    expect(screen.getByRole("heading", { name: "Your first thread" })).toBeVisible();
    expect(railStep("First thread")).toHaveAttribute("aria-current", "page");
  });

  it("returns to the same readiness draft after a missing prerequisite's setup closes", async () => {
    const user = userEvent.setup();
    function Harness() {
      const [concealed, setConcealed] = useState(false);
      const live = useFirstRunOnboardingController({
        onboarding: "pending",
        shellStatus: "ready",
        resolve: vi.fn(async () => true),
        concealed,
      });
      return (
        <>
          <FirstRunOnboarding
            {...baseProps()}
            controller={live}
            onCreateProject={() => setConcealed(true)}
            onOpenProviderSettings={() => setConcealed(true)}
          />
          {concealed ? (
            <button onClick={() => setConcealed(false)} type="button">
              Close setup
            </button>
          ) : null}
        </>
      );
    }
    render(<Harness />);

    await openHandoff(user);
    expect(screen.getByText("No folder selected yet.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Set up Project" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Close setup" }));
    expect(screen.getByRole("dialog", { name: "Welcome to Octant" })).toBeVisible();
    expect(screen.getByText("No folder selected yet.")).toBeVisible();
  });

  it("pre-selects Auto, marked Recommended, where the provider has a reviewer, and records it on Start", async () => {
    const user = userEvent.setup();
    const onSetDefaultMode = vi.fn(async () => true);
    mount({ ...readyHandoff(), autoSupportedFor: () => true, onSetDefaultMode });

    expect(screen.getByText("Auto")).toBeVisible();
    expect(screen.getByText(/provider's own reviewer/)).toBeVisible();
    const modes = await openAccess(user);
    expect(within(modes).getByRole("menuitemradio", { name: /Auto/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(modes).getByText("Recommended")).toBeVisible();
    expect(within(modes).getByRole("menuitemradio", { name: /Full access/ })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(within(modes).queryByRole("menuitemradio", { name: /Off/ })).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(onSetDefaultMode).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Start a thread" }));

    expect(onSetDefaultMode).toHaveBeenCalledWith("auto");
  });

  it("pre-selects Ask first and says why Auto is not offered where the provider has no reviewer", async () => {
    const user = userEvent.setup();
    const onSetDefaultMode = vi.fn(async () => true);
    mount({ ...readyHandoff(), autoSupportedFor: () => false, onSetDefaultMode });

    expect(screen.getByText("You approve commands and edits")).toBeVisible();
    const modes = await openAccess(user);
    const auto = within(modes).getByRole("menuitemradio", { name: /Auto/ });
    expect(auto).toHaveAttribute("aria-disabled", "true");
    expect(auto).toHaveAccessibleDescription(
      "Auto needs a reviewer, and this provider has none. You are asked instead.",
    );
    expect(within(modes).getByRole("menuitemradio", { name: /Ask first/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(within(modes).getByRole("menuitemradio", { name: /Accept edits/ }));

    expect(onSetDefaultMode).toHaveBeenLastCalledWith("accept-edits");
    expect(screen.getByText("Accept edits")).toBeVisible();
  });

  it("lists access as a row of what a thread needs, after Project and Model", () => {
    mount({ ...readyHandoff(), onSetDefaultMode: vi.fn(async () => true) });

    const group = screen.getByRole("list", { name: "Ready to start" });
    expect(
      within(group)
        .getAllByRole("button", { name: /^Change / })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Change Project", "Change Model", "Change Access"]);
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });

  it("changes access from the keyboard, and Escape closes the choices without leaving setup", async () => {
    const user = userEvent.setup();
    const onSetDefaultMode = vi.fn(async () => true);
    const view = mount({ ...readyHandoff(), onSetDefaultMode });
    const change = screen.getByRole("button", { name: "Change Access" });
    await headingFocused("Your first thread");

    change.focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(change).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Welcome to Octant" })).toBeVisible();
    expect(view.controller.skip).not.toHaveBeenCalled();
    expect(onSetDefaultMode).not.toHaveBeenCalled();

    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await waitFor(() =>
      expect(screen.getByRole("menuitemradio", { name: /Ask first/ })).toHaveFocus(),
    );
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(onSetDefaultMode).toHaveBeenCalledWith("accept-edits"));
    await waitFor(() => expect(change).toHaveFocus());
  });

  it("warns before Full access and keeps the level when the person backs out", async () => {
    localStorage.clear();
    const user = userEvent.setup();
    const onSetDefaultMode = vi.fn(async () => true);
    mount({ ...readyHandoff(), onSetDefaultMode });

    const modes = await openAccess(user);
    await user.click(within(modes).getByRole("menuitemradio", { name: /Full access/ }));
    const warning = await screen.findByRole("dialog", { name: "Use Full access?" });
    await user.click(within(warning).getByRole("button", { name: "Cancel" }));

    expect(onSetDefaultMode).not.toHaveBeenCalled();
    expect(screen.getByText("You approve commands and edits")).toBeVisible();
  });

  it("ticks what is ready in the rail, marks the open step and says both", async () => {
    const user = userEvent.setup();
    const view = mount();
    expect(railStep("Providers")).toHaveAttribute("data-progress", "current");
    expect(railStep("Project")).toHaveAttribute("data-progress", "pending");

    view.rerender({ ...readyHandoff(), allowNoProject: true });
    for (const title of ["Providers", "Project", "Model"] as const) {
      expect(railStep(title)).toHaveAttribute("data-progress", "ready");
      expect(railStep(title)).toHaveAccessibleName(/ Ready\.$/);
    }
    expect(railStep("First thread")).toHaveAttribute("data-progress", "current");
    expect(railStep("First thread")).not.toHaveAccessibleName(/Ready/);

    await headingFocused("Your first thread");
    // Back and on again from the keyboard: the open step takes the mark, and
    // still says it is ready.
    railStep("Project").focus();
    await user.keyboard("{Enter}");
    expect(railStep("Project")).toHaveAttribute("data-progress", "current");
    expect(railStep("Project")).toHaveAccessibleName(/ Ready\.$/);
    expect(railStep("First thread")).toHaveAttribute("data-progress", "pending");
    screen.getByRole("button", { name: "Continue" }).focus();
    await user.keyboard("{Enter}");
    expect(railStep("First thread")).toHaveAttribute("data-progress", "current");
  });

  it("starts the next page at its heading, so the keyboard goes on from there", async () => {
    const user = userEvent.setup();
    const view = mount(readyHandoff());
    await headingFocused("Your first thread");

    screen.getByRole("button", { name: "Change Model" }).focus();
    await user.keyboard("{Enter}");
    await headingFocused("Pick a starting model");

    // Continue becomes Start a thread in the same place: pressed twice, it
    // must not start one.
    screen.getByRole("button", { name: "Continue" }).focus();
    await user.keyboard("{Enter}{Enter}");
    await headingFocused("Your first thread");
    expect(view.controller.complete).not.toHaveBeenCalled();
    await user.tab();
    expect(screen.getByRole("button", { name: "Change Project" })).toHaveFocus();
  });

  it("waits for the displayed permission default before opening the draft", async () => {
    const pending = Promise.withResolvers<boolean>();
    const onSetDefaultMode = vi.fn(() => pending.promise);
    const view = mount({ ...readyHandoff(), allowNoProject: true, onSetDefaultMode });
    await userEvent.click(screen.getByRole("button", { name: "Start a thread" }));
    expect(onSetDefaultMode).toHaveBeenCalledWith("ask-first");
    expect(view.onStartThread).not.toHaveBeenCalled();
    await act(async () => pending.resolve(true));
    expect(view.onStartThread).toHaveBeenCalledOnce();
  });

  it("says ready to start only when provider, Project, and model all hold, and otherwise names what is missing", async () => {
    const user = userEvent.setup();
    const missing = mount();

    await openHandoff(user);
    expect(
      screen.getByRole("list", { name: "Needs a provider, a Project, and a model" }),
    ).toBeVisible();
    expect(screen.queryByRole("list", { name: "Ready to start" })).toBeNull();

    missing.rerender({ projects: [codeProject] });
    expect(screen.getByRole("list", { name: "Needs a provider and a model" })).toBeVisible();

    missing.rerender(readyHandoff());
    expect(screen.getByRole("list", { name: "Ready to start" })).toBeVisible();
  });

  it("does not start a task or fabricate readiness when first run is skipped", async () => {
    const user = userEvent.setup();
    const props = mount(readyHandoff());

    await openHandoff(user);
    await user.click(screen.getByRole("button", { name: "Skip setup" }));

    await waitFor(() => expect(props.controller.skip).toHaveBeenCalledOnce());
    expect(props.controller.complete).not.toHaveBeenCalled();
    expect(props.onStartThread).not.toHaveBeenCalled();
  });

  describe("against a host that keeps the outcome it is sent", () => {
    function renderAgainstHost() {
      const recorded: Array<"completed" | "skipped"> = [];
      const onStartThread = vi.fn();
      function Harness() {
        const [onboarding, setOnboarding] = useState<"pending" | "completed" | "skipped">(
          "pending",
        );
        const live = useFirstRunOnboardingController({
          onboarding,
          shellStatus: "ready",
          resolve: async (outcome) => {
            recorded.push(outcome);
            setOnboarding(outcome);
            return true;
          },
        });
        return (
          <FirstRunOnboarding
            {...baseProps()}
            {...readyHandoff()}
            controller={live}
            onStartThread={onStartThread}
          />
        );
      }
      render(<Harness />);
      return { recorded, onStartThread };
    }

    it("closes and records completion when Start a task opens the first task", async () => {
      const user = userEvent.setup();
      const { recorded, onStartThread } = renderAgainstHost();

      await openHandoff(user);
      await user.click(screen.getByRole("button", { name: "Start a thread" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(recorded).toEqual(["completed"]);
      expect(onStartThread).toHaveBeenCalledWith({ mode: "code", projectId: checkoutProjectId });
    });

    it("closes and records the skip from the final step", async () => {
      const user = userEvent.setup();
      const { recorded, onStartThread } = renderAgainstHost();

      await openHandoff(user);
      await user.click(screen.getByRole("button", { name: "Skip setup" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(recorded).toEqual(["skipped"]);
      expect(onStartThread).not.toHaveBeenCalled();
    });
  });

  it("blocks answering while the host cannot record it and says so", async () => {
    const user = userEvent.setup();
    mount({
      controller: controller({ blockedMessage: "Octant cannot reach the host right now." }),
    });

    expect(screen.getByRole("alert")).toHaveTextContent("cannot reach the host");
    expect(screen.getByRole("button", { name: "Skip setup" })).toBeDisabled();

    await openHandoff(user);
    expect(screen.getByRole("button", { name: "Set up a provider" })).toBeDisabled();
  });

  it("shows which answer is in flight without offering a second one", async () => {
    const user = userEvent.setup();
    mount({ controller: controller({ submitting: "completed" }) });

    await openHandoff(user);

    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Skip setup" })).toBeDisabled();
  });

  it("opens the first thread once a usable model arrives unless setup is in use", async () => {
    const user = userEvent.setup();
    const view = mount();
    view.rerender(readyHandoff());
    expect(railStep("First thread")).toHaveAttribute("aria-current", "page");
    await user.click(railStep("Project"));
    view.rerender({ ...readyHandoff(), readiness: cleanReadiness() });
    view.rerender(readyHandoff());
    expect(railStep("Project")).toHaveAttribute("aria-current", "page");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(railStep("First thread")).toHaveAttribute("aria-current", "page");
  });

  it("stays open when the host refuses the displayed mode", async () => {
    const view = mount({ ...readyHandoff(), onSetDefaultMode: vi.fn(async () => false) });
    await userEvent.click(screen.getByRole("button", { name: "Start a thread" }));
    expect(await screen.findByText(/did not keep one of your answers/)).toBeVisible();
    expect(view.controller.complete).not.toHaveBeenCalled();
    expect(view.onStartThread).not.toHaveBeenCalled();
  });

  it("leaves permissions alone when setup is skipped", async () => {
    const onSetDefaultMode = vi.fn(async () => true);
    const view = mount({ ...readyHandoff(), onSetDefaultMode });
    await userEvent.click(screen.getByRole("button", { name: "Skip setup" }));
    expect(view.controller.skip).toHaveBeenCalledOnce();
    expect(onSetDefaultMode).not.toHaveBeenCalled();
  });

  it("reports provider, Project, and model separately on a clean host", async () => {
    const user = userEvent.setup();
    const props = mount();

    await openHandoff(user);

    expect(screen.getByText("No provider is ready yet")).toBeVisible();
    expect(screen.getByText(/^Needs a provider, a Project, and a model\./)).toBeVisible();
    expect(screen.queryByText(/Skip setup to/)).toBeNull();
    expect(screen.getByText("No folder selected yet.")).toBeVisible();
    expect(screen.getByText("No model available for this thread yet.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Set up a provider" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Set up Project" }));
    expect(props.onCreateProject).toHaveBeenCalledWith("code");
    await user.click(screen.getByRole("button", { name: "Set up Model" }));
    expect(props.onOpenProviderSettings).toHaveBeenCalledOnce();
    expect(props.controller.complete).not.toHaveBeenCalled();
    expect(props.onStartThread).not.toHaveBeenCalled();
  });

  it("holds wizard navigation while a multi-batch provider folder import is in flight so remaining batches stay valid", async () => {
    const user = userEvent.setup();
    const total = MAX_IMPORTED_PROVIDER_FOLDERS + 1;
    const groups: ReadonlyArray<DiscoveredProviderFolderGroup> = Array.from(
      { length: total },
      (_, index) => ({
        repository: `acme/repo-${String(index)}`,
        label: `acme/repo-${String(index)}`,
        providers: ["claude"],
        sessionCount: 1,
        lastActivityAt: now,
        folders: [
          {
            id: decodeDiscoveredProviderFolderId(
              `11111111-1111-4111-8111-${index.toString(16).padStart(12, "0")}`,
            ),
            folderName: `repo-${String(index)}`,
            providers: ["claude"],
            sessionCount: 1,
            lastActivityAt: now,
            isGitRepository: true,
            alreadyImported: false,
          },
        ],
      }),
    );

    const scan = vi.fn(async () => ({
      status: "ready" as const,
      requireGitRepository: true,
      groups,
      stoppedEarly: false,
      scannedAt: now,
    }));

    const batchSizes: number[] = [];
    let releaseFirstBatch: (() => void) | undefined;
    const firstBatchGate = new Promise<void>((resolve) => {
      releaseFirstBatch = resolve;
    });
    const importFolders = vi.fn(
      async (
        folderIds: readonly [DiscoveredProviderFolderId, ...DiscoveredProviderFolderId[]],
      ): Promise<ImportProviderFoldersResult> => {
        batchSizes.push(folderIds.length);
        if (batchSizes.length === 1) await firstBatchGate;
        return {
          status: "completed",
          results: folderIds.map((folderId, index) => ({
            folderId,
            status: "created",
            projectId: decodeProjectId(
              `aaaaaaaa-aaaa-4aaa-8aaa-${(batchSizes.length * 100 + index).toString(16).padStart(12, "0")}`,
            ),
            name: `repo-${String(index)}`,
          })),
        };
      },
    );

    render(
      <FirstRunOnboarding
        {...baseProps()}
        {...readyHandoff()}
        projects={[]}
        providerFolderScan={{ strict: false, scan, importFolders }}
      />,
    );

    await user.click(railStep("Project"));
    const checkboxes = await screen.findAllByRole("checkbox");
    expect(checkboxes).toHaveLength(total);
    for (const checkbox of checkboxes) {
      await user.click(checkbox);
    }

    await user.click(
      screen.getByRole("button", {
        name: new RegExp(`import ${String(total)} projects`, "i"),
      }),
    );

    await waitFor(() => {
      expect(batchSizes).toEqual([MAX_IMPORTED_PROVIDER_FOLDERS]);
    });

    // While batches are in flight, navigation and dismissal are held so the
    // Project step cannot unmount and trigger a remount scan.
    expect(railStep("Providers")).toBeDisabled();
    expect(railStep("Model")).toBeDisabled();
    expect(railStep("First thread")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Skip setup" })).toBeDisabled();
    expect(scan).toHaveBeenCalledTimes(1);

    releaseFirstBatch?.();

    expect(
      await screen.findByText(new RegExp(`imported ${String(total)} projects`, "i")),
    ).toBeInTheDocument();
    expect(batchSizes).toEqual([MAX_IMPORTED_PROVIDER_FOLDERS, 1]);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(railStep("Model")).toBeEnabled();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
  });
});

// Each host is seen from a window on the other platform, so copy that read the
// window's platform instead of the host's would name the wrong computer.
const HOSTS = [
  { hostPlatform: "linux", window: "MacIntel", computer: "this computer" },
  {
    hostPlatform: "darwin",
    window: "Linux x86_64",
    computer: "this Mac",
  },
] as const;

describe.each(HOSTS)("FirstRunOnboarding on a $hostPlatform host", (host) => {
  beforeEach(() => {
    Object.defineProperty(window.navigator, "platform", { value: host.window, configurable: true });
  });
  afterEach(() => Reflect.deleteProperty(window.navigator, "platform"));

  function mountOnHost(overrides: Partial<FirstRunOnboardingProps> = {}) {
    render(
      <HostPlatformContext.Provider value={host.hostPlatform}>
        <FirstRunOnboarding {...baseProps()} {...overrides} />
      </HostPlatformContext.Provider>,
    );
  }

  it("names the host's computer in the providers step summary", () => {
    mountOnHost();

    expect(railStep("Providers")).toHaveAccessibleName(
      `Providers What ${host.computer} can actually reach.`,
    );
  });

  it("keeps the host named on the provider step when there is no model to choose", () => {
    mountOnHost({ codeModelGroups: groupsFor([]) });
    expect(screen.queryByRole("button", { name: /^Model / })).toBeNull();
    expect(railStep("Providers")).toHaveAccessibleName(
      `Providers What ${host.computer} can actually reach.`,
    );
  });
});

describe("FirstRunOnboarding bringing in past sessions", () => {
  const session = (id: string, title: string, lastModified: number) => ({
    providerInstanceId: instanceId,
    nativeSessionId: decodeCodeNativeSessionId(id),
    title,
    lastModified,
  });
  const listed: FirstRunSessionList = {
    kind: "first-run-sessions-listed",
    accounts: [{ providerInstanceId: instanceId, displayName: "Ollama", driverKind: "ollama" }],
    projects: [
      {
        projectId: checkoutProjectId,
        sessions: [
          session("session-a", "Fix the login", Date.parse("2026-12-01T10:00:00Z")),
          session("session-b", "Add billing", Date.parse("2026-11-28T10:00:00Z")),
          session("session-c", "Tidy the docs", Date.parse("2026-11-20T10:00:00Z")),
        ],
      },
    ],
  };
  function fakeClient() {
    const list = vi.fn<FirstRunSessionImportClient["list"]>(async () => listed);
    const importSessions = vi.fn<FirstRunSessionImportClient["importSessions"]>(
      async (request) => ({
        kind: "first-run-sessions-imported" as const,
        results: request.nativeSessionIds.map((nativeSessionId) => ({
          kind: "code-native-session-imported" as const,
          threadId: "95000000-0000-4000-8000-000000000001" as never,
          nativeSessionId,
        })),
      }),
    );
    const bindProject = vi.fn<FirstRunSessionImportClient["bindProject"]>(async () => true);
    return { client: { list, importSessions, bindProject }, list, importSessions, bindProject };
  }

  it("imports nothing when first run finishes without ticking a session", async () => {
    const user = userEvent.setup();
    const { client, list, importSessions } = fakeClient();
    const view = mount({ ...readyHandoff(), sessionImport: client });
    const optional = await openOptional(user);
    expect(within(optional).getByText("Bring in past sessions")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Start a thread" }));
    await waitFor(() => expect(view.controller.complete).toHaveBeenCalledOnce());
    expect(list).not.toHaveBeenCalled();
    expect(importSessions).not.toHaveBeenCalled();
  });

  it("keeps a pending session selection while opening and closing another setup option", async () => {
    const user = userEvent.setup();
    const { client, list, importSessions } = fakeClient();
    const unread = vi.fn(async () => {
      throw new Error("not reported");
    });
    mount({
      ...readyHandoff(),
      sessionImport: client,
      capabilities: {
        helpers: { current: unread },
        memory: { read: unread },
        computerUse: undefined,
      },
    });
    await openOptional(user);
    await user.click(screen.getByText("Bring in past sessions"));
    await user.click(await screen.findByRole("checkbox", { name: "Fix the login" }));
    const capabilities = screen.getByText("Memory and capabilities");
    await user.click(capabilities);
    expect(screen.getByLabelText("Explore capabilities")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "Fix the login" })).toBeChecked();
    await user.click(capabilities);
    expect(screen.queryByLabelText("Explore capabilities")).toBeNull();
    expect(list).toHaveBeenCalledTimes(1);
    expect(importSessions).not.toHaveBeenCalled();
  });

  it("lists the sessions in the chosen range with nothing ticked and imports exactly the ones ticked", async () => {
    const user = userEvent.setup();
    const { client, list, importSessions } = fakeClient();
    mount({ ...readyHandoff(), sessionImport: client });
    await openOptional(user);
    await user.click(screen.getByText("Bring in past sessions"));

    await screen.findByRole("checkbox", { name: "Fix the login" });
    expect(list).toHaveBeenCalledWith(
      { projectIds: [checkoutProjectId], withinDays: 30 },
      expect.anything(),
    );
    expect(screen.queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Import selected" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Select none in octant" })).toBeDisabled();
    expect(screen.getByText("0 sessions selected")).toBeVisible();

    await user.click(screen.getByRole("checkbox", { name: "Fix the login" }));
    await user.click(screen.getByRole("checkbox", { name: "Tidy the docs" }));
    expect(screen.getByText("2 sessions selected")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Select none in octant" }));
    expect(screen.getByText("0 sessions selected")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Select all in octant" }));
    expect(screen.getByRole("button", { name: "Select all in octant" })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Add billing" }));
    await user.click(screen.getByRole("button", { name: "Import 2 sessions" }));

    await waitFor(() => expect(importSessions).toHaveBeenCalledOnce());
    expect(importSessions).toHaveBeenCalledWith(
      {
        projectId: checkoutProjectId,
        providerInstanceId: instanceId,
        nativeSessionIds: ["session-a", "session-c"],
      },
      expect.anything(),
    );
    expect(await screen.findByText("2 imported · 0 skipped · 0 refused")).toBeVisible();
  });

  it("stops a running import when the person chooses Stop and says so", async () => {
    const user = userEvent.setup();
    const { client, importSessions } = fakeClient();
    let signalSeen: AbortSignal | undefined;
    importSessions.mockImplementation(
      (_request, signal) =>
        new Promise((_resolve, reject) => {
          signalSeen = signal;
          signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    mount({ ...readyHandoff(), sessionImport: client });
    await openOptional(user);
    await user.click(screen.getByText("Bring in past sessions"));
    await user.click(await screen.findByRole("checkbox", { name: "Fix the login" }));
    await user.click(screen.getByRole("button", { name: "Import 1 session" }));
    await user.click(await screen.findByRole("button", { name: "Stop" }));

    expect(
      await screen.findByText("Stopped. Sessions not yet brought in stay listed."),
    ).toBeVisible();
    expect(screen.getByText("0 imported · 0 skipped · 0 refused")).toBeVisible();
    expect(signalSeen?.aborted).toBe(true);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Fix the login" })).toBeChecked();
  });

  it("explains each refusal and keeps those sessions selected for retry", async () => {
    const user = userEvent.setup();
    const { client, importSessions } = fakeClient();
    importSessions.mockResolvedValueOnce({
      kind: "first-run-sessions-imported",
      results: [
        { kind: "code-native-session-refused", message: "Refresh the session list." },
        { kind: "code-native-session-refused", message: "Choose a model first." },
      ],
    });
    mount({ ...readyHandoff(), sessionImport: client });
    await openOptional(user);
    await user.click(screen.getByText("Bring in past sessions"));
    await user.click(await screen.findByRole("checkbox", { name: "Fix the login" }));
    await user.click(screen.getByRole("checkbox", { name: "Add billing" }));
    await user.click(screen.getByRole("button", { name: "Import 2 sessions" }));

    const result = await screen.findByText("0 imported · 0 skipped · 2 refused");
    expect(result).toBeVisible();
    expect(result).toAppearBefore(screen.getByRole("button", { name: "Retry 2 sessions" }));
    const sessions = within(screen.getByRole("group", { name: "Session import" }));
    expect(sessions.getByRole("status")).toContainElement(result);
    expect(result).toAppearBefore(sessions.getByRole("button", { name: "Refresh list" }));
    const login = sessions.getByRole("checkbox", { name: "Fix the login" });
    const billing = sessions.getByRole("checkbox", { name: "Add billing" });
    expect(login).toHaveAccessibleDescription("Refresh the session list.");
    expect(billing).toHaveAccessibleDescription("Choose a model first.");
    expect(login).toBeChecked();
    expect(billing).toBeChecked();
    await user.click(billing);
    await user.click(sessions.getByRole("button", { name: "Retry 1 session" }));
    expect(await screen.findByText("1 imported · 0 skipped · 0 refused")).toBeVisible();
    expect(importSessions.mock.calls[1]?.[0].nativeSessionIds).toEqual(["session-a"]);
    expect(billing).toHaveAccessibleDescription("Choose a model first.");
    await user.click(screen.getByRole("button", { name: "Refresh list" }));
    expect(
      await screen.findByRole("checkbox", { name: "Add billing" }),
    ).not.toHaveAccessibleDescription();
  });

  it("says why an import failed instead of reporting zero imported", async () => {
    const user = userEvent.setup();
    const { client, importSessions } = fakeClient();
    importSessions.mockRejectedValue(new Error("offline"));
    mount({ ...readyHandoff(), sessionImport: client });
    await openOptional(user);
    await user.click(screen.getByText("Bring in past sessions"));
    await user.click(await screen.findByRole("checkbox", { name: "Fix the login" }));
    await user.click(screen.getByRole("button", { name: "Import 1 session" }));

    expect(
      await screen.findByText(/Could not finish bringing in the selected sessions\./),
    ).toBeVisible();
  });

  it("names the reason a lone provider account cannot be read and shows each session's size", async () => {
    const user = userEvent.setup();
    const { client, list } = fakeClient();
    list.mockResolvedValue({
      kind: "first-run-sessions-listed",
      accounts: [
        {
          providerInstanceId: instanceId,
          displayName: "Claude Code",
          driverKind: "claude",
          unavailable: "Choose a Code model for this provider first.",
        },
      ],
      projects: [],
    });
    mount({ ...readyHandoff(), sessionImport: client });
    await openOptional(user);
    await user.click(screen.getByText("Bring in past sessions"));
    expect(
      await screen.findByText(/Claude Code: Choose a Code model for this provider first\./),
    ).toBeVisible();

    list.mockResolvedValue({
      ...listed,
      projects: [
        {
          projectId: checkoutProjectId,
          sessions: [
            { ...session("session-a", "Fix the login", 1_764_583_200_000), sizeBytes: 2_621_440 },
          ],
        },
      ],
    });
    await user.click(screen.getByRole("radio", { name: "Last 7 days" }));
    expect(await screen.findByText(/2\.5 MB/)).toBeVisible();
  });

  it("clears selected sessions and retry messages when the last account is unchecked", async () => {
    const user = userEvent.setup();
    const { client, list, importSessions } = fakeClient();
    list.mockResolvedValueOnce({
      ...listed,
      accounts: [
        ...listed.accounts,
        {
          providerInstanceId: decodeProviderInstanceId("22222222-2222-4222-8222-222222222222"),
          displayName: "Work",
          driverKind: "codex",
        },
      ],
    });
    importSessions.mockResolvedValueOnce({
      kind: "first-run-sessions-refused",
      message: "Refresh the session list.",
    });
    mount({ ...readyHandoff(), sessionImport: client });
    await openOptional(user);
    await user.click(screen.getByText("Bring in past sessions"));
    await user.click(await screen.findByRole("checkbox", { name: "Read Work" }));
    await user.click(await screen.findByRole("checkbox", { name: "Fix the login" }));
    await user.click(screen.getByRole("button", { name: "Import 1 session" }));
    expect(await screen.findByText("Refresh the session list.")).toBeVisible();

    await user.click(screen.getByRole("checkbox", { name: "Read Ollama" }));
    expect(screen.getByText("Choose an account to see its sessions.")).toBeVisible();
    expect(screen.getByText("0 sessions selected")).toBeVisible();
    expect(screen.getByRole("button", { name: "Import selected" })).toBeDisabled();
    expect(screen.queryByText("Refresh the session list.")).toBeNull();
    expect(list).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole("checkbox", { name: "Read Ollama" }));
    expect(await screen.findByRole("checkbox", { name: "Fix the login" })).not.toBeChecked();
  });

  it("allows import only once a refreshed list confirms the selection", async () => {
    const user = userEvent.setup();
    const { client, list } = fakeClient();
    mount({ ...readyHandoff(), sessionImport: client });
    await openOptional(user);
    await user.click(screen.getByText("Bring in past sessions"));
    await user.click(await screen.findByRole("checkbox", { name: "Fix the login" }));

    const pending = Promise.withResolvers<FirstRunSessionList>();
    list.mockReturnValueOnce(pending.promise);
    await user.click(screen.getByRole("radio", { name: "Last 7 days" }));
    expect(screen.getByText("Looking for sessions…")).toBeVisible();
    expect(screen.getByRole("button", { name: "Import selected" })).toBeDisabled();
    pending.resolve({ kind: "first-run-sessions-refused", message: "Could not list sessions." });
    expect(await screen.findByText("Could not list sessions.")).toBeVisible();
    expect(screen.getByText("0 sessions selected")).toBeVisible();
    expect(screen.getByRole("button", { name: "Import selected" })).toBeDisabled();

    await user.click(screen.getByRole("radio", { name: "All time" }));
    expect(await screen.findByRole("checkbox", { name: "Fix the login" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Import 1 session" })).toBeEnabled();
  });

  it("asks again with the range the person picks", async () => {
    const user = userEvent.setup();
    const { client, list } = fakeClient();
    mount({ ...readyHandoff(), sessionImport: client });
    await openOptional(user);
    await user.click(screen.getByText("Bring in past sessions"));
    await screen.findByRole("checkbox", { name: "Fix the login" });
    await user.click(screen.getByRole("radio", { name: "Last 7 days" }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(list).toHaveBeenLastCalledWith(
      { projectIds: [checkoutProjectId], providerInstanceIds: [instanceId], withinDays: 7 },
      expect.anything(),
    );
  });

  it("brings a Project just added in first run into this window before listing its sessions", async () => {
    const user = userEvent.setup();
    const addedId = decodeProjectId("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    const added = { ...codeProject, id: addedId, name: "billing" };
    // Like the host: a window lists only the Projects it has bound.
    const bound = new Set<string>();
    const bindProject = vi.fn<FirstRunSessionImportClient["bindProject"]>(async (projectId) => {
      bound.add(String(projectId));
      return true;
    });
    const list = vi.fn<FirstRunSessionImportClient["list"]>(async (request) => ({
      ...listed,
      projects: request.projectIds
        .filter((projectId) => bound.has(String(projectId)))
        .map((projectId) => ({ projectId, sessions: listed.projects[0]?.sessions ?? [] })),
    }));
    const client = { ...fakeClient().client, list, bindProject };
    const view = mount({ ...readyHandoff(), sessionImport: client });
    // The folder chosen through Project create arrives while first run waits.
    view.rerender({ projects: [codeProject, added] });
    await openOptional(user);
    await user.click(screen.getByText("Bring in past sessions"));

    expect(await screen.findByRole("checkbox", { name: "Fix the login" })).toBeVisible();
    expect(bindProject).toHaveBeenCalledWith(addedId, "billing");
    expect(list).toHaveBeenCalledWith({ projectIds: [addedId], withinDays: 30 }, expect.anything());
    expect(screen.queryByRole("group", { name: "Projects to look in" })).toBeNull();
  });

  it("says so and lists nothing when the window cannot take the Project", async () => {
    const user = userEvent.setup();
    const { client, list } = fakeClient();
    mount({
      ...readyHandoff(),
      sessionImport: { ...client, bindProject: vi.fn(async () => false) },
    });
    await openOptional(user);
    await user.click(screen.getByText("Bring in past sessions"));

    expect(await screen.findByText(/Could not open octant in this window/)).toBeVisible();
    expect(list).not.toHaveBeenCalled();
  });

  it("offers no step when the host gave this window no way to import", async () => {
    const user = userEvent.setup();
    mount(readyHandoff());
    await openOptional(user);
    expect(screen.queryByText("Bring in past sessions")).toBeNull();
  });
});
