import { keyringAdvice } from "@octant/domain/keyring-advice";
import {
  decodeProviderAuthenticationAttempt,
  decodeProviderInstance,
  decodeProviderInstanceId,
  decodeProviderModelId,
  type AcpAgentConfiguration,
  type AcpAgentProviderInstance,
  type ProviderInstance,
  type ProviderCatalogSnapshot,
  type ProviderObservedState,
  type ProviderRegistrySnapshot,
} from "@octant/contracts";
import {
  createProviderClient,
  ProviderClientFailure,
  type ProviderClient,
} from "@octant/client-runtime/provider-client";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useProviderController } from "./useProviderController";
import type { OctantHostBridge } from "../shell/hostBridge";

const id = decodeProviderInstanceId("80000000-0000-4000-8000-000000000091");

describe("useProviderController", () => {
  it.each([
    ["opencode", "create-opencode-provider", "OpenCode local", "/opt/homebrew/bin/opencode"],
    ["codex", "create-codex-provider", "Codex local", "/opt/homebrew/bin/codex"],
  ] as const)(
    "creates a %s instance through its strict command",
    async (driverKind, commandKind, displayName, binaryPath) => {
      const api = client();
      vi.mocked(api.execute).mockResolvedValueOnce({
        kind: "provider-created",
        instance: provider(
          driverKind === "opencode"
            ? { displayName, configuration: { kind: "opencode-cli", binaryPath } }
            : {
                displayName,
                driverKind: "codex",
                configuration: { kind: "codex-cli", binaryPath },
              },
        ),
      });
      const { result } = renderHook(() => useProviderController({ client: api }));
      await waitFor(() => expect(result.current.status).toBe("ready"));

      await act(async () => {
        await expect(result.current.create(driverKind, displayName, binaryPath)).resolves.toBe(
          true,
        );
      });

      expect(api.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: commandKind, displayName, binaryPath }),
      );
    },
  );

  it("creates Devin through a strict subscription-only configuration command", async () => {
    const api = client();
    vi.mocked(api.execute).mockImplementationOnce(async (command) => ({
      kind: "provider-created",
      instance: devinProvider({ id: "instanceId" in command ? command.instanceId : id }),
    }));
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createAcpAgent(
          "Devin local",
          {
            kind: "devin-acp",
            binaryPath: "/Users/example/.local/bin/devin",
            authentication: "subscription",
          },
          transientCredential(""),
        ),
      ).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "create-devin-provider",
        displayName: "Devin local",
        configuration: {
          kind: "devin-acp",
          binaryPath: "/Users/example/.local/bin/devin",
          authentication: "subscription",
        },
      }),
    );
  });

  it("creates Pi through a strict non-secret RPC configuration command", async () => {
    const api = client();
    vi.mocked(api.execute).mockImplementationOnce(async (command) => ({
      kind: "provider-created",
      instance: piProvider({ id: "instanceId" in command ? command.instanceId : id }),
    }));
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.create("pi", "Pi local", "/opt/homebrew/bin/pi")).resolves.toBe(
        true,
      );
    });

    expect(api.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "create-pi-provider",
        displayName: "Pi local",
        configuration: { kind: "pi-rpc", binaryPath: "/opt/homebrew/bin/pi" },
      }),
    );
    expect(JSON.stringify(vi.mocked(api.execute).mock.calls)).not.toMatch(/apiKey|oauthToken/);
  });

  it("creates Oh My Pi through a provider-owned RPC configuration with the supported release floor", async () => {
    const api = client();
    vi.mocked(api.execute).mockImplementationOnce(async (command) => ({
      kind: "provider-created",
      instance: ohMyPiProvider({ id: "instanceId" in command ? command.instanceId : id }),
    }));
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.create("oh-my-pi", "Oh My Pi local", "/Users/example/.bun/bin/omp"),
      ).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "create-oh-my-pi-provider",
        displayName: "Oh My Pi local",
        configuration: {
          kind: "oh-my-pi-rpc",
          binaryPath: "/Users/example/.bun/bin/omp",
          supportedVersion: "19.5.1",
        },
      }),
    );
    expect(JSON.stringify(vi.mocked(api.execute).mock.calls)).not.toMatch(/apiKey|oauthToken/);
  });

  it("creates Kilo through a strict non-secret ACP configuration command", async () => {
    const api = client();
    vi.mocked(api.execute).mockImplementationOnce(async (command) => ({
      kind: "provider-created",
      instance: kiloProvider({ id: "instanceId" in command ? command.instanceId : id }),
    }));
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createAcpAgent(
          "Kilo local",
          { kind: "kilo-acp", binaryPath: "/opt/homebrew/bin/kilo" },
          transientCredential(""),
        ),
      ).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "create-kilo-provider",
        displayName: "Kilo local",
        configuration: { kind: "kilo-acp", binaryPath: "/opt/homebrew/bin/kilo" },
      }),
    );
    expect(JSON.stringify(vi.mocked(api.execute).mock.calls)).not.toMatch(/apiKey|oauthToken/);
  });

  it("creates Kimi Code through the shared ACP configuration command", async () => {
    const api = client();
    vi.mocked(api.execute).mockImplementationOnce(async (command) => ({
      kind: "provider-created",
      instance: provider({
        id: "instanceId" in command ? command.instanceId : id,
        displayName: "Kimi local",
        driverKind: "kimi-code",
        configuration: { kind: "kimi-code-acp", binaryPath: "/opt/homebrew/bin/kimi" },
      }),
    }));
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createAcpAgent(
          "Kimi local",
          { kind: "kimi-code-acp", binaryPath: "/opt/homebrew/bin/kimi" },
          transientCredential(""),
        ),
      ).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "create-kimi-code-provider",
        displayName: "Kimi local",
        configuration: { kind: "kimi-code-acp", binaryPath: "/opt/homebrew/bin/kimi" },
      }),
    );
  });

  it("creates and reconfigures Ollama through strict non-secret loopback commands", async () => {
    const api = client();
    vi.mocked(api.execute)
      .mockImplementationOnce(async (command) => ({
        kind: "provider-created",
        instance: ollamaProvider({ id: "instanceId" in command ? command.instanceId : id }),
      }))
      .mockImplementationOnce(async (command) => ({
        kind: "provider-updated",
        instance: ollamaProvider({
          id: "instanceId" in command ? command.instanceId : id,
          configuration: {
            kind: "ollama-native-http",
            baseUrl: "http://localhost:11434",
          },
          version: 2 as never,
        }),
      }));
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createOllama("Ollama local", {
          kind: "ollama-native-http",
          baseUrl: "http://127.0.0.1:11434",
        }),
      ).resolves.toBe(true);
    });
    await waitFor(() =>
      expect(result.current.instances.some((instance) => instance.driverKind === "ollama")).toBe(
        true,
      ),
    );
    const createdId = result.current.instances.find(
      (instance) => instance.driverKind === "ollama",
    )!.id;
    await act(async () => {
      await expect(
        result.current.changeOllamaConfiguration(createdId, {
          kind: "ollama-native-http",
          baseUrl: "http://localhost:11434",
        }),
      ).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        kind: "create-ollama-provider",
        displayName: "Ollama local",
        configuration: {
          kind: "ollama-native-http",
          baseUrl: "http://127.0.0.1:11434",
        },
      }),
    );
    expect(api.execute).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        kind: "change-ollama-configuration",
        configuration: {
          kind: "ollama-native-http",
          baseUrl: "http://localhost:11434",
        },
      }),
    );
    expect(JSON.stringify(vi.mocked(api.execute).mock.calls)).not.toMatch(
      /apiKey|authorization|credential/,
    );
  });

  it("loads the current-session default and serializes provider mutations", async () => {
    const first =
      deferred<ReturnType<ProviderClient["execute"]> extends Promise<infer T> ? T : never>();
    const api = client();
    vi.mocked(api.execute)
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValueOnce({
        kind: "provider-updated",
        instance: provider({ version: 2 as never }),
      });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.defaults.permissionPersistence).toBe("current-session");

    let rename!: Promise<boolean>;
    let disable!: Promise<boolean>;
    act(() => {
      rename = result.current.rename(id, "Local CLI");
      disable = result.current.setEnabled(id, false);
    });
    await waitFor(() => expect(api.execute).toHaveBeenCalledTimes(1));
    first.resolve({ kind: "provider-updated", instance: provider({ displayName: "Local CLI" }) });
    await expect(rename).resolves.toBe(true);
    await expect(disable).resolves.toBe(true);
    expect(api.execute).toHaveBeenCalledTimes(2);
  });

  it("shows a model's data handling labels as soon as the host has saved them", async () => {
    const model = {
      id: decodeProviderModelId("model-1"),
      displayName: "Model One",
      source: "runtime",
      verification: "discovered",
      inputModalities: [],
      outputModalities: [],
    } as unknown as ProviderCatalogSnapshot["models"][number];
    const catalog = (dataTags: ReadonlyArray<"eu" | "zdr">, version: number) =>
      ({
        instanceId: id,
        version,
        models: [{ ...model, dataTags }],
        manualModelOrder: [],
        updatedAt: "2026-07-14T10:00:00.000Z",
      }) as unknown as ProviderCatalogSnapshot;
    const api = client();
    vi.mocked(api.bootstrap).mockResolvedValue(
      snapshot([provider()], [observation({ models: [model] })]),
    );
    vi.mocked(api.execute)
      .mockResolvedValueOnce({ kind: "provider-model-tags-updated", snapshot: catalog(["eu"], 2) })
      .mockResolvedValueOnce({ kind: "provider-model-tags-updated", snapshot: catalog([], 3) });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const shownTags = () => result.current.observedByInstance.get(id)?.models[0]?.dataTags;

    await act(async () => {
      await result.current.setModelDataTags(id, model.id, ["eu"]);
    });
    expect(shownTags()).toEqual(["eu"]);

    await act(async () => {
      await result.current.setModelDataTags(id, model.id, []);
    });
    expect(shownTags()).toEqual([]);
  });

  it("shows the person's price for a model once the host has saved it, and Octant's own after it is cleared", async () => {
    const catalog = (
      version: number,
      price?: { readonly input: number; readonly output: number },
    ) =>
      ({
        ...catalogWithModelTags([]),
        version,
        models: catalogWithModelTags([]).models.map((model) => ({
          ...model,
          ...(price === undefined ? {} : { priceOverride: price }),
        })),
      }) as unknown as ProviderCatalogSnapshot;
    const api = client(snapshot([provider()], [observation()], [catalogWithModelTags([])]));
    vi.mocked(api.execute)
      .mockResolvedValueOnce({
        kind: "provider-model-updated",
        snapshot: catalog(2, { input: 0.6, output: 2.5 }),
      })
      .mockResolvedValueOnce({ kind: "provider-model-updated", snapshot: catalog(3) });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const modelId = decodeProviderModelId("model-1");
    const price = () => result.current.observedByInstance.get(id)?.models[0]?.priceOverride;

    await act(async () => {
      await result.current.setModelPrice(id, modelId, { input: 0.6, output: 2.5 });
    });
    expect(price()).toEqual({ input: 0.6, output: 2.5 });
    await act(async () => {
      await result.current.setModelPrice(id, modelId, undefined);
    });
    expect(price()).toBeUndefined();
    expect(vi.mocked(api.execute).mock.calls.map(([command]) => command)).toEqual([
      {
        kind: "set-provider-model-price",
        instanceId: id,
        expectedVersion: 1,
        modelId,
        price: { input: 0.6, output: 2.5 },
      },
      { kind: "set-provider-model-price", instanceId: id, expectedVersion: 1, modelId },
    ]);
  });

  it("reads the registry again in place, and keeps what it has when the host can't be asked", async () => {
    const api = client(snapshot([provider()], [observation()]));
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const off = { ...observation(), threadsOff: "octant-harness-off" as const };
    const answer = deferred<ProviderRegistrySnapshot>();
    vi.mocked(api.bootstrap).mockImplementationOnce(() => answer.promise);

    let asked!: Promise<boolean>;
    act(() => {
      asked = result.current.refresh();
    });
    // A page that shows the providers keeps them while it asks.
    expect(result.current.status).toBe("ready");
    expect(result.current.instances).toHaveLength(1);
    await act(async () => {
      answer.resolve(snapshot([provider()], [off]));
      await asked;
    });
    await expect(asked).resolves.toBe(true);
    expect(result.current.observedByInstance.get(id)?.threadsOff).toBe("octant-harness-off");

    vi.mocked(api.bootstrap).mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      await expect(result.current.refresh()).resolves.toBe(false);
    });
    expect(result.current.status).toBe("ready");
    expect(result.current.message).toBeUndefined();
    expect(result.current.observedByInstance.get(id)?.threadsOff).toBe("octant-harness-off");
  });

  it("hands the window nothing new when a repeated read says the same", async () => {
    const answer = snapshot([provider()], [observation()]);
    const api = client(answer);
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const before = result.current;
    vi.mocked(api.bootstrap).mockImplementation(async () => structuredClone(answer));
    await act(async () => {
      await expect(result.current.refresh()).resolves.toBe(true);
    });
    expect(api.bootstrap).toHaveBeenCalledTimes(2);
    expect(result.current).toBe(before);
  });

  it("asks once more when this window changed an account while the answer was on its way", async () => {
    const answer = deferred<ProviderRegistrySnapshot>();
    const renamed = provider({ displayName: "Work", version: 2 as never });
    const api = client(snapshot([provider()]));
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    vi.mocked(api.bootstrap)
      .mockImplementationOnce(() => answer.promise)
      .mockImplementation(async () => snapshot([renamed]));
    vi.mocked(api.execute).mockResolvedValueOnce({ kind: "provider-updated", instance: renamed });

    let asked!: Promise<boolean>;
    await act(async () => {
      asked = result.current.refresh();
      await vi.waitFor(() => expect(api.bootstrap).toHaveBeenCalledTimes(2));
      await result.current.rename(id, "Work");
      // Read before the rename, so it still has the old name.
      answer.resolve(snapshot([provider()]));
      await asked;
    });
    expect(api.bootstrap).toHaveBeenCalledTimes(3);
    expect(result.current.instances.map(({ displayName }) => displayName)).toEqual(["Work"]);
  });

  it("leaves an account without an observation while it is checked, though the host has the last one", async () => {
    const api = client(snapshot([provider()], [observation()]));
    const checked = deferred<ProviderObservedState>();
    vi.mocked(api.probe).mockImplementationOnce(() => checked.promise);
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    let check!: Promise<boolean>;
    act(() => {
      check = result.current.probe(id);
    });
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.observedByInstance.has(id)).toBe(false);

    await act(async () => {
      checked.resolve(observation());
      await check;
    });
    expect(result.current.observedByInstance.has(id)).toBe(true);
  });

  it("keeps the host's withheld reason when a withheld provider is turned off", async () => {
    const fx = provider({
      displayName: "fx local",
      driverKind: "fx",
      configuration: {
        kind: "fx-acp",
        binaryPath: "/opt/homebrew/bin/fx",
        authentication: "api-key",
      },
    });
    const withheld = observation({
      readiness: "unavailable",
      processState: "stopped",
      models: [],
      reason: "driver-not-admitted",
      message: "fx is not offered yet: the current fx release cannot load certificates.",
    });
    const api = client();
    vi.mocked(api.bootstrap).mockResolvedValue(snapshot([fx], [withheld]));
    vi.mocked(api.execute).mockResolvedValueOnce({
      kind: "provider-updated",
      instance: { ...fx, enabled: false, version: 2 as never },
    });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.setEnabled(id, false)).resolves.toBe(true);
    });

    expect(result.current.observedByInstance.get(id)).toMatchObject({
      reason: "driver-not-admitted",
      message: withheld.message,
    });
  });

  it("recovers authoritative state after a lost mutation response without replaying it", async () => {
    const api = client();
    vi.mocked(api.execute).mockRejectedValueOnce({
      category: "unavailable",
      message: "Octant Provider service is unavailable.",
    });
    vi.mocked(api.bootstrap)
      .mockResolvedValueOnce(snapshot())
      .mockResolvedValueOnce(
        snapshot([provider({ displayName: "Recovered name", version: 2 as never })]),
      );
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      await expect(result.current.rename(id, "Recovered name")).resolves.toBe(false);
    });
    expect(api.execute).toHaveBeenCalledOnce();
    expect(api.bootstrap).toHaveBeenCalledTimes(2);
    expect(result.current.instances[0]?.displayName).toBe("Recovered name");
    expect(result.current.message).toMatch(/current provider state was reloaded/i);
  });

  it("updates a provider CLI and refreshes the native provider snapshot", async () => {
    const api = client();
    vi.mocked(api.execute).mockResolvedValue({
      kind: "provider-cli-updated",
      instanceId: id,
      status: "updated",
      previousVersion: "1.0.0",
      currentVersion: "1.1.0",
    });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.updateProviderCli(id)).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenCalledWith({ kind: "update-provider-cli", instanceId: id });
    expect(api.bootstrap).toHaveBeenCalledTimes(2);
    expect(result.current.message).toBe("Provider CLI updated from 1.0.0 to 1.1.0.");
    expect(result.current.message).not.toMatch(/login profile was preserved/i);
  });

  it("keeps a successful CLI update successful when its refresh fails", async () => {
    const api = client(snapshot([provider()], [observation()]));
    vi.mocked(api.execute).mockResolvedValue({
      kind: "provider-cli-updated",
      instanceId: id,
      status: "updated",
      previousVersion: "1.0.0",
      currentVersion: "1.1.0",
    });
    vi.mocked(api.bootstrap)
      .mockResolvedValueOnce(snapshot([provider()], [observation()]))
      .mockRejectedValueOnce({
        category: "unavailable",
        message: "refresh unavailable",
      });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.observedByInstance.get(id)?.readiness).toBe("ready"));

    await act(async () => {
      await expect(result.current.updateProviderCli(id)).resolves.toBe(true);
    });

    expect(result.current.message).toBe("Provider CLI updated from 1.0.0 to 1.1.0.");
    expect(result.current.observedByInstance.get(id)).toBeUndefined();
    expect(result.current.presentationObservedByInstance.get(id)).toBeUndefined();
  });

  it("shows updater diagnostics received through the real HTTP client", async () => {
    const api = createProviderClient({
      baseUrl: "http://localhost",
      windowCapability: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      fetch: async (input) =>
        new URL(String(input)).pathname.endsWith("bootstrap")
          ? Response.json(snapshot())
          : Response.json(
              {
                category: "provider-failed",
                message: "Private updater output",
                diagnostic: {
                  stage: "update",
                  kind: "exited",
                  exitCode: 23,
                  stderrContext: "Provider process rejected its configured arguments.",
                },
              },
              { status: 500 },
            ),
    });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      await result.current.updateProviderCli(id);
    });
    expect(result.current.message).toBe(
      "Provider CLI update failed: Exited with code 23. Provider process rejected its configured arguments.",
    );
  });

  it("refreshes provider state when a CLI update fails", async () => {
    const api = client();
    vi.mocked(api.execute).mockRejectedValueOnce({
      category: "provider-failed",
      message: "secret-token-value updater failed",
      diagnostic: {
        stage: "update",
        kind: "exited",
        exitCode: 23,
        stderrContext: "Provider process rejected its configured arguments.",
      },
    });
    vi.mocked(api.bootstrap)
      .mockResolvedValueOnce(snapshot())
      .mockResolvedValueOnce(snapshot([provider({ version: 2 as never })]));
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.updateProviderCli(id)).resolves.toBe(false);
    });

    expect(api.bootstrap).toHaveBeenCalledTimes(2);
    expect(result.current.instances[0]?.version).toBe(2);
    expect(result.current.message).toBe(
      "Provider CLI update failed: Exited with code 23. Provider process rejected its configured arguments.",
    );
    expect(result.current.message).not.toMatch(/secret-token-value/i);
  });

  it("tells the person to restart Octant when an updater tree exit cannot be confirmed", async () => {
    const api = client();
    vi.mocked(api.execute).mockRejectedValueOnce({
      category: "unavailable",
      message:
        "Provider CLI update did not confirm that the updater process tree exited. Restart Octant before another update or session on this CLI.",
    });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.updateProviderCli(id)).resolves.toBe(false);
    });

    expect(result.current.message).toMatch(/restart octant/i);
    expect(result.current.message).toMatch(/updater process tree/i);
  });

  it("shows a scoped updating state and reports unknown, unchanged, and failed follow-up checks", async () => {
    const pending =
      deferred<
        Extract<Awaited<ReturnType<ProviderClient["execute"]>>, { kind: "provider-cli-updated" }>
      >();
    const api = client(snapshot([provider()], [observation()]));
    vi.mocked(api.execute).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.observedByInstance.get(id)?.readiness).toBe("ready"));

    let updating!: Promise<boolean>;
    act(() => {
      updating = result.current.updateProviderCli(id);
    });
    expect(result.current.updatingIds.has(id)).toBe(true);
    expect(result.current.observedByInstance.get(id)).toBeUndefined();
    expect(result.current.busy).toBe(false);

    pending.resolve({
      kind: "provider-cli-updated",
      instanceId: id,
      status: "version-unknown",
    });
    await expect(updating).resolves.toBe(true);
    await waitFor(() => expect(result.current.updatingIds.has(id)).toBe(false));
    expect(result.current.message).toMatch(/could not be compared/i);

    vi.mocked(api.execute).mockResolvedValueOnce({
      kind: "provider-cli-updated",
      instanceId: id,
      status: "already-current",
      previousVersion: "1.1.0",
      currentVersion: "1.1.0",
    });
    await act(async () => {
      await expect(result.current.updateProviderCli(id)).resolves.toBe(true);
    });
    expect(result.current.message).toBe("The provider CLI is already up to date (1.1.0).");

    vi.mocked(api.execute).mockResolvedValueOnce({
      kind: "provider-cli-updated",
      instanceId: id,
      status: "probe-failed",
      previousVersion: "1.1.0",
      currentVersion: "1.2.0",
      diagnostic: {
        stage: "post-update-probe",
        kind: "exited",
        exitCode: 2,
        stderrContext: "Provider process rejected its configured arguments.",
      },
    });
    await act(async () => {
      await expect(result.current.updateProviderCli(id)).resolves.toBe(true);
    });
    expect(result.current.message).toBe(
      "Provider CLI update finished at 1.2.0, but the follow-up connection check failed: Exited with code 2. Provider process rejected its configured arguments.",
    );
  });

  it("keeps an explicit CLI update message when a quiet probe runs", async () => {
    const api = client();
    vi.mocked(api.execute).mockResolvedValue({
      kind: "provider-cli-updated",
      instanceId: id,
      status: "updated",
      previousVersion: "1.0.0",
      currentVersion: "1.1.0",
    });
    vi.mocked(api.probe).mockResolvedValue(observation());
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      await expect(result.current.updateProviderCli(id)).resolves.toBe(true);
    });

    await act(async () => {
      await expect(result.current.probe(id, { quiet: true })).resolves.toBe(true);
    });
    expect(result.current.message).toBe("Provider CLI updated from 1.0.0 to 1.1.0.");
  });

  it.each(["supported", "unsupported"] as const)(
    "hands a %s tool check to the place that asked, with no page alert",
    async (appManagedTools) => {
      const api = client(snapshot([provider()], [observation()]));
      vi.mocked(api.execute).mockResolvedValueOnce({
        kind: "model-tools-verified",
        instanceId: id,
        modelId: "model-1" as never,
        appManagedTools,
      });
      const { result } = renderHook(() => useProviderController({ client: api }));
      await waitFor(() => expect(result.current.status).toBe("ready"));

      await act(async () => {
        await expect(result.current.verifyModelTools(id, "model-1" as never)).resolves.toBe(
          appManagedTools,
        );
      });

      expect(result.current.message).toBeUndefined();
    },
  );

  it("shows probe progress and keeps normalized results only", async () => {
    const pending = deferred<Awaited<ReturnType<ProviderClient["probe"]>>>();
    const api = client();
    vi.mocked(api.probe).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    let check!: Promise<boolean>;
    act(() => {
      check = result.current.probe(id);
    });
    expect(result.current.probingIds.has(id)).toBe(true);
    pending.resolve(observation());
    await expect(check).resolves.toBe(true);
    await waitFor(() => expect(result.current.probingIds.has(id)).toBe(false));
    expect(result.current.observedByInstance.get(id)?.readiness).toBe("ready");
  });

  it("retains prior probe facts for Settings while clearing authoritative observations", async () => {
    const pending = deferred<Awaited<ReturnType<ProviderClient["probe"]>>>();
    const api = client();
    vi.mocked(api.bootstrap).mockResolvedValueOnce(snapshot([provider()], [observation()]));
    vi.mocked(api.probe).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.observedByInstance.get(id)?.readiness).toBe("ready"));

    let check!: Promise<boolean>;
    act(() => {
      check = result.current.probe(id);
    });

    expect(result.current.observedByInstance.get(id)).toBeUndefined();
    expect(result.current.presentationObservedByInstance.get(id)?.models).toHaveLength(1);
    expect(result.current.presentationObservedByInstance.get(id)?.readiness).toBe("ready");

    pending.resolve(observation({ models: [] }));
    await expect(check).resolves.toBe(true);
    await waitFor(() => expect(result.current.probingIds.has(id)).toBe(false));
    expect(result.current.presentationObservedByInstance.get(id)?.models).toEqual([]);
  });

  it("retains model facts for every pending provider in a concurrent scan", async () => {
    const otherId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000092");
    const first = Promise.withResolvers<ProviderObservedState>();
    const second = Promise.withResolvers<ProviderObservedState>();
    const api = client();
    vi.mocked(api.bootstrap).mockResolvedValueOnce(
      snapshot(
        [provider(), provider({ id: otherId })],
        [observation(), observation({ instanceId: otherId })],
      ),
    );
    vi.mocked(api.probe).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    let checks: Promise<boolean>[] = [];
    act(() => {
      checks = [result.current.probe(id), result.current.probe(otherId)];
    });
    expect(result.current.observedByInstance.size).toBe(0);
    expect(result.current.presentationObservedByInstance.size).toBe(2);
    await act(async () => {
      first.resolve(observation());
      await checks[0];
    });
    expect(result.current.presentationObservedByInstance.size).toBe(2);
    await act(async () => {
      second.resolve(observation({ instanceId: otherId }));
      await checks[1];
    });
    expect(result.current.observedByInstance.size).toBe(2);
  });

  it("folds catalog model data tags into the observations every picker reads", async () => {
    const api = client();
    vi.mocked(api.bootstrap).mockResolvedValue(
      snapshot([provider()], [observation()], [catalogWithModelTags(["eu"])]),
    );
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.observedByInstance.get(id)?.readiness).toBe("ready"));

    // Project provider policy reads model dataTags from the picker groups,
    // which are built from these observations.
    expect(result.current.observedByInstance.get(id)?.models[0]?.dataTags).toEqual(["eu"]);
    expect(result.current.presentationObservedByInstance.get(id)?.models[0]?.dataTags).toEqual([
      "eu",
    ]);
    // The tag projection does not widen what a probe reported about capability.
    expect(result.current.observedByInstance.get(id)?.capabilities).toEqual(
      observation().capabilities,
    );
  });

  it("clears prior discovery immediately and installs authoritative probe failure", async () => {
    const pending = deferred<Awaited<ReturnType<ProviderClient["probe"]>>>();
    const failed = failureObservation("unauthenticated");
    const api = client();
    vi.mocked(api.bootstrap)
      .mockResolvedValueOnce(snapshot([provider()], [observation()]))
      .mockResolvedValueOnce(snapshot([provider()], [failed]));
    vi.mocked(api.probe).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.observedByInstance.get(id)?.readiness).toBe("ready"));

    let check!: Promise<boolean>;
    act(() => {
      check = result.current.probe(id);
    });
    expect(result.current.observedByInstance.get(id)).toBeUndefined();
    pending.reject({ category: "unauthenticated", message: "secret provider diagnostic" });
    await expect(check).resolves.toBe(false);

    await waitFor(() =>
      expect(result.current.observedByInstance.get(id)?.readiness).toBe("unauthenticated"),
    );
    expect(result.current.observedByInstance.get(id)?.models).toEqual([]);
    expect(new Set(Object.values(result.current.observedByInstance.get(id)!.capabilities))).toEqual(
      new Set(["unavailable"]),
    );
    expect(result.current.message).not.toContain("secret provider diagnostic");
    expect(api.bootstrap).toHaveBeenCalledTimes(2);
  });

  it("keeps an automatic probe failure out of the page alert when quiet", async () => {
    const pending = deferred<Awaited<ReturnType<ProviderClient["probe"]>>>();
    const api = client();
    vi.mocked(api.probe).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let check!: Promise<boolean>;
    act(() => {
      check = result.current.probe(id, { quiet: true });
    });
    pending.reject({ category: "provider-failed", message: "provider setup is incomplete" });
    await expect(check).resolves.toBe(false);
    await waitFor(() => expect(result.current.probingIds.has(id)).toBe(false));

    expect(result.current.message).toBeUndefined();
  });

  it("keeps a failed check's precise answer for its row until the endpoint is checked again", async () => {
    const api = client();
    vi.mocked(api.probe)
      .mockRejectedValueOnce({
        category: "protocol",
        message: "The provider returned an invalid models response.",
      })
      .mockResolvedValueOnce(observation());
    vi.mocked(api.bootstrap)
      .mockResolvedValueOnce(snapshot([provider()], [observation()]))
      .mockResolvedValueOnce(
        snapshot(
          [provider()],
          [observation({ readiness: "degraded", models: [], message: "Provider probe failed." })],
        ),
      );
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.probe(id, { quiet: true })).resolves.toBe(false);
    });
    expect(result.current.probeFailures.get(id)).toEqual(
      expect.objectContaining({
        category: "protocol",
        message: "The provider returned an invalid models response.",
      }),
    );
    expect(result.current.message).toBeUndefined();

    await act(async () => {
      await expect(result.current.probe(id, { quiet: true })).resolves.toBe(true);
    });
    expect(result.current.probeFailures.has(id)).toBe(false);
  });

  it("preserves an existing page alert during a quiet probe", async () => {
    const pending = deferred<Awaited<ReturnType<ProviderClient["probe"]>>>();
    const api = client();
    vi.mocked(api.probe)
      .mockRejectedValueOnce({
        category: "provider-failed",
        message: "provider setup is incomplete",
      })
      .mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.probe(id)).resolves.toBe(false);
    });
    const existingMessage = result.current.message;
    expect(existingMessage).toBe("Provider operation failed.");

    let check!: Promise<boolean>;
    act(() => {
      check = result.current.probe(id, { quiet: true });
    });
    expect(result.current.message).toBe(existingMessage);
    pending.resolve(observation());
    await expect(check).resolves.toBe(true);
  });

  it("names the sign-in the provider never offered when a check is refused that way", async () => {
    const api = client();
    vi.mocked(api.probe).mockRejectedValueOnce({
      category: "unauthenticated",
      message: "private provider diagnostic",
      reason: "authentication-required",
      signInNotOffered: true,
    });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.probe(id)).resolves.toBe(false);
    });

    expect(result.current.message).toBe("Provider doesn't offer this sign-in.");
  });

  it("keeps prior discovery cleared when probe failure refresh is unavailable", async () => {
    const pending = deferred<Awaited<ReturnType<ProviderClient["probe"]>>>();
    const api = client();
    vi.mocked(api.bootstrap)
      .mockResolvedValueOnce(snapshot([provider()], [observation()]))
      .mockRejectedValueOnce(new Error("secret refresh diagnostic"));
    vi.mocked(api.probe).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.observedByInstance.get(id)?.readiness).toBe("ready"));

    let check!: Promise<boolean>;
    act(() => {
      check = result.current.probe(id);
    });
    expect(result.current.observedByInstance.get(id)).toBeUndefined();
    pending.reject({ category: "unavailable", message: "secret provider diagnostic" });
    await expect(check).resolves.toBe(false);

    expect(result.current.observedByInstance.get(id)).toBeUndefined();
    expect(result.current.status).toBe("ready");
    await waitFor(() =>
      expect(result.current.message).toBe("Octant Provider service is unavailable."),
    );
    expect(result.current.presentationObservedByInstance.get(id)).toBeUndefined();
    expect(result.current.message).not.toMatch(/secret provider|secret refresh/i);
    expect(api.bootstrap).toHaveBeenCalledTimes(2);
  });

  it("does not keep a transient probe interruption as a page alert", async () => {
    const pending = deferred<Awaited<ReturnType<ProviderClient["probe"]>>>();
    const api = client();
    vi.mocked(api.probe).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let check!: Promise<boolean>;
    act(() => {
      check = result.current.probe(id);
    });
    pending.reject({ category: "interrupted", message: "provider restarted" });
    await expect(check).resolves.toBe(false);
    await waitFor(() => expect(result.current.probingIds.has(id)).toBe(false));

    expect(result.current.message).toBeUndefined();
  });

  it("creates non-secret configuration before storing a bearer credential", async () => {
    const calls: string[] = [];
    const api = client();
    vi.mocked(api.execute).mockImplementation(async (command) => {
      calls.push("provider.create");
      expect(command.kind).toBe("create-openai-compatible-provider");
      return {
        kind: "provider-created",
        instance: httpProvider({ id: "instanceId" in command ? command.instanceId : id }),
      };
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createOpenAiCompatible(
          "Gateway",
          httpProvider().configuration,
          transientCredential("private-value", calls),
        ),
      ).resolves.toBe(true);
    });

    expect(calls).toEqual(["provider.create", "credential.set", "field.clear"]);
    expect(JSON.stringify(result.current)).not.toContain("private-value");
  });

  it("saves an Azure AI Foundry endpoint without a key in a browser, so it can be keyed later", async () => {
    const api = client();
    const foundry = decodeProviderInstance({
      ...provider(),
      displayName: "Foundry",
      driverKind: "azure-foundry",
      configuration: {
        kind: "azure-foundry-openai-http",
        baseUrl: "https://example.openai.azure.com/openai/v1/",
        authentication: "api-key",
        protocol: "auto",
        manualModelIds: [],
      },
    });
    vi.mocked(api.execute).mockImplementation(async (command) => ({
      kind: "provider-created",
      instance: { ...foundry, id: "instanceId" in command ? command.instanceId : id },
    }));
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createAzureFoundry(
          "Foundry",
          foundry.configuration as Extract<
            ProviderInstance,
            { driverKind: "azure-foundry" }
          >["configuration"],
          transientCredential(""),
        ),
      ).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "create-azure-foundry-provider", displayName: "Foundry" }),
    );
  });

  it("refuses a key typed into a browser for Azure AI Foundry rather than dropping it", async () => {
    const api = client();
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createAzureFoundry(
          "Foundry",
          {
            kind: "azure-foundry-openai-http",
            baseUrl: "https://example.openai.azure.com/openai/v1/",
            authentication: "api-key",
            protocol: "auto",
            manualModelIds: [],
          },
          transientCredential("typed-in-browser"),
        ),
      ).resolves.toBe(false);
    });

    expect(api.execute).not.toHaveBeenCalled();
    expect(result.current.message).toBe(
      "This window cannot save provider keys. On that computer, run `octant provider key set <provider>`, or use the desktop app.",
    );
  });

  it("says what stopped a tool check without raising the page alert", async () => {
    const api = client();
    vi.mocked(api.execute).mockRejectedValueOnce(
      new ProviderClientFailure({
        category: "unauthenticated",
        message: "Provider credential is missing or unavailable.",
      }),
    );
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let check: Awaited<ReturnType<typeof result.current.checkModelTools>> | undefined;
    await act(async () => {
      check = await result.current.checkModelTools(id, decodeProviderModelId("model-1"));
    });

    expect(check).toMatchObject({
      outcome: "failed",
      failure: { category: "unauthenticated" },
    });
    expect(result.current.message).toBeUndefined();
  });

  it("creates an image profile before storing its write-only credential and purges it on remove", async () => {
    const calls: string[] = [];
    const created = openAiImageProvider();
    const api = client();
    vi.mocked(api.execute).mockImplementation(async (command) => {
      if (command.kind === "create-openai-image-provider") {
        calls.push("provider.create");
        return { kind: "provider-created", instance: { ...created, id: command.instanceId } };
      }
      if (command.kind !== "remove-provider") {
        throw new Error(`unexpected provider command ${command.kind}`);
      }
      calls.push("provider.remove");
      return { kind: "provider-removed", instanceId: command.instanceId, version: 2 as never };
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createOpenAiImage(
          "GPT Image",
          created.configuration,
          transientCredential("image-secret", calls),
        ),
      ).resolves.toBe(true);
    });
    expect(calls).toEqual(["provider.create", "credential.set", "field.clear"]);
    expect(JSON.stringify(result.current)).not.toContain("image-secret");

    const createdId = result.current.instances.find(
      (instance) => instance.driverKind === "openai-image",
    )?.id;
    expect(createdId).toBeDefined();
    if (createdId === undefined) throw new Error("expected created image profile");

    await act(async () => {
      await expect(result.current.remove(createdId)).resolves.toBe(true);
    });
    expect(calls).toEqual([
      "provider.create",
      "credential.set",
      "field.clear",
      "provider.remove",
      "credential.clear",
    ]);
    expect(host.clearProviderCredential).toHaveBeenCalledWith(createdId);
  });

  it("creates a BFL image profile before storing its write-only credential and purges it on remove", async () => {
    const calls: string[] = [];
    const created = bflImageProvider();
    const api = client();
    vi.mocked(api.execute).mockImplementation(async (command) => {
      if (command.kind === "create-bfl-image-provider") {
        calls.push("provider.create");
        return { kind: "provider-created", instance: { ...created, id: command.instanceId } };
      }
      if (command.kind !== "remove-provider") {
        throw new Error(`unexpected provider command ${command.kind}`);
      }
      calls.push("provider.remove");
      return { kind: "provider-removed", instanceId: command.instanceId, version: 2 as never };
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createBflImage(
          "FLUX",
          created.configuration,
          transientCredential("bfl-secret", calls),
        ),
      ).resolves.toBe(true);
    });
    expect(calls).toEqual(["provider.create", "credential.set", "field.clear"]);
    expect(JSON.stringify(result.current)).not.toContain("bfl-secret");

    const createdId = result.current.instances.find(
      (instance) => instance.driverKind === "bfl-image",
    )?.id;
    expect(createdId).toBeDefined();
    if (createdId === undefined) throw new Error("expected created image profile");

    await act(async () => {
      await expect(result.current.remove(createdId)).resolves.toBe(true);
    });
    expect(calls).toEqual([
      "provider.create",
      "credential.set",
      "field.clear",
      "provider.remove",
      "credential.clear",
    ]);
    expect(host.clearProviderCredential).toHaveBeenCalledWith(createdId);
  });

  it("creates an Ideogram image profile before storing its write-only credential and purges it on remove", async () => {
    const calls: string[] = [];
    const created = ideogramImageProvider();
    const api = client();
    vi.mocked(api.execute).mockImplementation(async (command) => {
      if (command.kind === "create-ideogram-image-provider") {
        calls.push("provider.create");
        return { kind: "provider-created", instance: { ...created, id: command.instanceId } };
      }
      if (command.kind !== "remove-provider") {
        throw new Error(`unexpected provider command ${command.kind}`);
      }
      calls.push("provider.remove");
      return { kind: "provider-removed", instanceId: command.instanceId, version: 2 as never };
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createIdeogramImage(
          "Ideogram",
          created.configuration,
          transientCredential("ideogram-secret", calls),
        ),
      ).resolves.toBe(true);
    });
    expect(calls).toEqual(["provider.create", "credential.set", "field.clear"]);
    expect(JSON.stringify(result.current)).not.toContain("ideogram-secret");

    const createdId = result.current.instances.find(
      (instance) => instance.driverKind === "ideogram-image",
    )?.id;
    expect(createdId).toBeDefined();
    if (createdId === undefined) throw new Error("expected created image profile");

    await act(async () => {
      await expect(result.current.remove(createdId)).resolves.toBe(true);
    });
    expect(calls).toEqual([
      "provider.create",
      "credential.set",
      "field.clear",
      "provider.remove",
      "credential.clear",
    ]);
    expect(host.clearProviderCredential).toHaveBeenCalledWith(createdId);
  });

  it("creates a Runway or fal video profile with its own command, chosen by the configuration", async () => {
    const created = geminiVideoProvider();
    const api = client();
    const kinds: string[] = [];
    vi.mocked(api.execute).mockImplementation(async (command) => {
      kinds.push(command.kind);
      if (
        command.kind === "create-runway-video-provider" ||
        command.kind === "create-fal-video-provider"
      ) {
        return {
          kind: "provider-created",
          instance: {
            ...created,
            id: command.instanceId,
            driverKind:
              command.kind === "create-runway-video-provider" ? "runway-video" : "fal-video",
            configuration: command.configuration,
          } as ProviderInstance,
        };
      }
      throw new Error(`unexpected provider command ${command.kind}`);
    });
    const host = credentialHost();
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      await result.current.createVideo(
        "Runway",
        {
          kind: "runway-video-http",
          modelAllowlist: ["gen4.5" as never],
          defaultModel: "gen4.5" as never,
        },
        transientCredential("runway-secret", []),
      );
    });
    await act(async () => {
      await result.current.createVideo(
        "fal",
        {
          kind: "fal-video-http",
          modelAllowlist: ["fal-ai/veo3.1" as never],
          defaultModel: "fal-ai/veo3.1" as never,
        },
        transientCredential("fal-secret", []),
      );
    });
    expect(kinds).toEqual(["create-runway-video-provider", "create-fal-video-provider"]);
  });

  it("creates a Gemini video profile before storing its write-only credential and reconfigures its models", async () => {
    const calls: string[] = [];
    const created = geminiVideoProvider();
    const api = client();
    vi.mocked(api.execute).mockImplementation(async (command) => {
      if (command.kind === "create-gemini-video-provider") {
        calls.push("provider.create");
        return { kind: "provider-created", instance: { ...created, id: command.instanceId } };
      }
      if (command.kind === "change-gemini-video-configuration") {
        calls.push("provider.change");
        return {
          kind: "provider-updated",
          instance: {
            ...created,
            id: command.instanceId,
            configuration: command.configuration,
            version: 2 as ProviderInstance["version"],
          },
        };
      }
      throw new Error(`unexpected provider command ${command.kind}`);
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createVideo(
          "Omni",
          created.configuration,
          transientCredential("video-secret", calls),
        ),
      ).resolves.toBe(true);
    });
    expect(calls).toEqual(["provider.create", "credential.set", "field.clear"]);
    expect(api.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "create-gemini-video-provider",
        displayName: "Omni",
        configuration: created.configuration,
      }),
    );
    expect(JSON.stringify(result.current)).not.toContain("video-secret");

    const createdId = result.current.instances.find(
      (instance) => instance.driverKind === "gemini-video",
    )?.id;
    if (createdId === undefined) throw new Error("expected created video profile");
    expect(host.addProviderApiKey).toHaveBeenCalledWith(createdId, "video-secret");

    await act(async () => {
      await expect(
        result.current.changeVideoConfiguration(
          createdId,
          created.configuration,
          transientCredential("", calls),
        ),
      ).resolves.toBe(true);
    });
    expect(calls).toContain("provider.change");
    expect(host.addProviderApiKey).toHaveBeenCalledOnce();
  });

  it("creates Claude subscription configuration without credential mutation", async () => {
    const calls: string[] = [];
    const api = client();
    vi.mocked(api.execute).mockImplementation(async (command) => {
      calls.push("provider.create");
      expect(command).toMatchObject({
        kind: "create-claude-provider",
        configuration: { authentication: "subscription" },
      });
      return {
        kind: "provider-created",
        instance: claudeProvider({ id: "instanceId" in command ? command.instanceId : id }),
      };
    });
    const host = credentialHost(calls);
    const credential = transientCredential("must-not-be-used", calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createClaude("Claude local", claudeProvider().configuration, credential),
      ).resolves.toBe(true);
    });

    expect(calls).toEqual(["provider.create", "field.clear"]);
    expect(host.addProviderApiKey).not.toHaveBeenCalled();
    expect(host.clearProviderCredential).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: "GLM Agent",
      commandKind: "create-glm-provider",
      driverKind: "glm",
      configuration: {
        kind: "glm-acp",
        binaryPath: "/Users/example/.local/bin/glm-acp-agent",
        authentication: "provider-owned",
      },
      displayName: "GLM local",
    },
    {
      label: "Gemini CLI",
      commandKind: "create-gemini-provider",
      driverKind: "gemini",
      configuration: {
        kind: "gemini-acp",
        binaryPath: "/Users/example/.local/bin/gemini",
        authentication: "provider-owned",
      },
      displayName: "Gemini local",
    },
    {
      label: "Cline",
      commandKind: "create-cline-provider",
      driverKind: "cline",
      configuration: {
        kind: "cline-acp",
        binaryPath: "/Users/example/.local/bin/cline",
        authentication: "provider-owned",
      },
      displayName: "Cline local",
    },
    {
      label: "Qwen Code",
      commandKind: "create-qwen-provider",
      driverKind: "qwen",
      configuration: {
        kind: "qwen-acp",
        binaryPath: "/Users/example/.local/bin/qwen",
        authentication: "provider-owned",
      },
      displayName: "Qwen local",
    },
  ] as const)(
    "creates $label provider-owned configuration without credential mutation",
    async ({ commandKind, driverKind, configuration, displayName }) => {
      const calls: string[] = [];
      const api = client();
      vi.mocked(api.execute).mockImplementation(async (command) => {
        calls.push("provider.create");
        expect(command).toMatchObject({
          kind: commandKind,
          configuration: { authentication: "provider-owned" },
        });
        return {
          kind: "provider-created",
          instance: dualAuthCliProvider({
            id: "instanceId" in command ? command.instanceId : id,
            driverKind,
            displayName,
            configuration,
          }),
        };
      });
      const host = credentialHost(calls);
      const credential = transientCredential("", calls);
      const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
      await waitFor(() => expect(result.current.status).toBe("ready"));

      await act(async () => {
        await expect(
          result.current.createAcpAgent(displayName, configuration, credential),
        ).resolves.toBe(true);
      });

      expect(calls).toEqual(["provider.create", "field.clear"]);
      expect(host.addProviderApiKey).not.toHaveBeenCalled();
      expect(host.clearProviderCredential).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      label: "GLM Agent",
      commandKind: "create-glm-provider",
      driverKind: "glm",
      configuration: {
        kind: "glm-acp",
        binaryPath: "/Users/example/.local/bin/glm-acp-agent",
        authentication: "api-key",
      },
      displayName: "GLM local",
    },
    {
      label: "Gemini CLI",
      commandKind: "create-gemini-provider",
      driverKind: "gemini",
      configuration: {
        kind: "gemini-acp",
        binaryPath: "/Users/example/.local/bin/gemini",
        authentication: "api-key",
      },
      displayName: "Gemini local",
    },
    {
      label: "Cline",
      commandKind: "create-cline-provider",
      driverKind: "cline",
      configuration: {
        kind: "cline-acp",
        binaryPath: "/Users/example/.local/bin/cline",
        authentication: "api-key",
      },
      displayName: "Cline local",
    },
    {
      label: "Qwen Code",
      commandKind: "create-qwen-provider",
      driverKind: "qwen",
      configuration: {
        kind: "qwen-acp",
        binaryPath: "/Users/example/.local/bin/qwen",
        authentication: "api-key",
      },
      displayName: "Qwen local",
    },
  ] as const)(
    "creates $label API-key configuration before write-only credential storage",
    async ({ driverKind, configuration, displayName }) => {
      const calls: string[] = [];
      const api = client();
      vi.mocked(api.execute).mockImplementation(async (command) => {
        calls.push("provider.create");
        return {
          kind: "provider-created",
          instance: dualAuthCliProvider({
            id: "instanceId" in command ? command.instanceId : id,
            driverKind,
            displayName,
            configuration,
          }),
        };
      });
      const host = credentialHost(calls);
      const credential = transientCredential("private-value", calls);
      const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
      await waitFor(() => expect(result.current.status).toBe("ready"));

      await act(async () => {
        await expect(
          result.current.createAcpAgent(displayName, configuration, credential),
        ).resolves.toBe(true);
      });

      expect(calls).toEqual(["provider.create", "credential.set", "field.clear"]);
      expect(JSON.stringify(result.current)).not.toContain("private-value");
    },
  );

  it.each([
    {
      label: "GLM Agent",
      commandKind: "change-glm-configuration",
      driverKind: "glm",
      configuration: {
        kind: "glm-acp",
        binaryPath: "/Users/example/.local/bin/glm-acp-agent",
        authentication: "provider-owned",
      },
      updatedConfiguration: {
        kind: "glm-acp",
        binaryPath: "/opt/homebrew/bin/glm-acp-agent",
        authentication: "provider-owned",
      },
      displayName: "GLM local",
    },
    {
      label: "Gemini CLI",
      commandKind: "change-gemini-configuration",
      driverKind: "gemini",
      configuration: {
        kind: "gemini-acp",
        binaryPath: "/Users/example/.local/bin/gemini",
        authentication: "provider-owned",
      },
      updatedConfiguration: {
        kind: "gemini-acp",
        binaryPath: "/opt/homebrew/bin/gemini",
        authentication: "provider-owned",
      },
      displayName: "Gemini local",
    },
    {
      label: "Cline",
      commandKind: "change-cline-configuration",
      driverKind: "cline",
      configuration: {
        kind: "cline-acp",
        binaryPath: "/Users/example/.local/bin/cline",
        authentication: "provider-owned",
      },
      updatedConfiguration: {
        kind: "cline-acp",
        binaryPath: "/opt/homebrew/bin/cline",
        authentication: "provider-owned",
      },
      displayName: "Cline local",
    },
    {
      label: "Qwen Code",
      commandKind: "change-qwen-configuration",
      driverKind: "qwen",
      configuration: {
        kind: "qwen-acp",
        binaryPath: "/Users/example/.local/bin/qwen",
        authentication: "provider-owned",
      },
      updatedConfiguration: {
        kind: "qwen-acp",
        binaryPath: "/opt/homebrew/bin/qwen",
        authentication: "provider-owned",
      },
      displayName: "Qwen local",
    },
  ] as const)(
    "updates $label provider-owned configuration without credential mutation",
    async ({ commandKind, driverKind, configuration, updatedConfiguration, displayName }) => {
      const calls: string[] = [];
      const instance = dualAuthCliProvider({
        driverKind,
        displayName,
        configuration,
      });
      const api = client(snapshot([instance]));
      vi.mocked(api.execute).mockImplementation(async (command) => {
        calls.push("provider.update");
        expect(command).toMatchObject({
          kind: commandKind,
          configuration: { authentication: "provider-owned" },
        });
        return {
          kind: "provider-updated",
          instance: dualAuthCliProvider({
            driverKind,
            displayName,
            configuration: updatedConfiguration,
            id,
          }),
        };
      });
      const host = credentialHost(calls);
      const credential = transientCredential("must-not-be-used", calls);
      const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
      await waitFor(() => expect(result.current.status).toBe("ready"));

      await act(async () => {
        await expect(
          result.current.changeAcpAgentConfiguration(id, updatedConfiguration, credential),
        ).resolves.toBe(true);
      });

      expect(calls).toEqual(["provider.update", "field.clear"]);
      expect(host.addProviderApiKey).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      label: "GLM Agent",
      commandKind: "change-glm-configuration",
      driverKind: "glm" as const,
      apiKeyConfiguration: {
        kind: "glm-acp" as const,
        binaryPath: "/Users/example/.local/bin/glm-acp-agent",
        authentication: "api-key" as const,
      },
      providerOwnedConfiguration: {
        kind: "glm-acp" as const,
        binaryPath: "/Users/example/.local/bin/glm-acp-agent",
        authentication: "provider-owned" as const,
      },
      displayName: "GLM local",
    },
    {
      label: "Gemini CLI",
      commandKind: "change-gemini-configuration",
      driverKind: "gemini" as const,
      apiKeyConfiguration: {
        kind: "gemini-acp" as const,
        binaryPath: "/Users/example/.local/bin/gemini",
        authentication: "api-key" as const,
      },
      providerOwnedConfiguration: {
        kind: "gemini-acp" as const,
        binaryPath: "/Users/example/.local/bin/gemini",
        authentication: "provider-owned" as const,
      },
      displayName: "Gemini local",
    },
    {
      label: "Cline",
      commandKind: "change-cline-configuration",
      driverKind: "cline" as const,
      apiKeyConfiguration: {
        kind: "cline-acp" as const,
        binaryPath: "/Users/example/.local/bin/cline",
        authentication: "api-key" as const,
      },
      providerOwnedConfiguration: {
        kind: "cline-acp" as const,
        binaryPath: "/Users/example/.local/bin/cline",
        authentication: "provider-owned" as const,
      },
      displayName: "Cline local",
    },
    {
      label: "Qwen Code",
      commandKind: "change-qwen-configuration",
      driverKind: "qwen" as const,
      apiKeyConfiguration: {
        kind: "qwen-acp" as const,
        binaryPath: "/Users/example/.local/bin/qwen",
        authentication: "api-key" as const,
      },
      providerOwnedConfiguration: {
        kind: "qwen-acp" as const,
        binaryPath: "/Users/example/.local/bin/qwen",
        authentication: "provider-owned" as const,
      },
      displayName: "Qwen local",
    },
  ])(
    "clears the stored $label API key after switching to provider-owned authentication",
    async ({
      commandKind,
      driverKind,
      apiKeyConfiguration,
      providerOwnedConfiguration,
      displayName,
    }) => {
      const calls: string[] = [];
      const instance = dualAuthCliProvider({
        driverKind,
        displayName,
        configuration: apiKeyConfiguration,
      });
      const api = client(snapshot([instance]));
      vi.mocked(api.execute).mockImplementation(async (command) => {
        calls.push("provider.update");
        expect(command).toMatchObject({
          kind: commandKind,
          configuration: { authentication: "provider-owned" },
        });
        return {
          kind: "provider-updated",
          instance: dualAuthCliProvider({
            driverKind,
            displayName,
            configuration: providerOwnedConfiguration,
            id,
          }),
        };
      });
      const host = credentialHost(calls);
      const credential = transientCredential("", calls);
      const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
      await waitFor(() => expect(result.current.status).toBe("ready"));

      await act(async () => {
        await expect(
          result.current.changeAcpAgentConfiguration(id, providerOwnedConfiguration, credential),
        ).resolves.toBe(true);
      });

      expect(host.clearProviderCredential).toHaveBeenCalledWith(id);
      expect(host.addProviderApiKey).not.toHaveBeenCalled();
    },
  );

  it.each([
    { label: "GLM Agent", driverKind: "glm" as const },
    { label: "Gemini CLI", driverKind: "gemini" as const },
    { label: "Cline", driverKind: "cline" as const },
    { label: "Qwen Code", driverKind: "qwen" as const },
  ])(
    "removes the $label key it stored when the switch to API-key authentication is refused",
    async ({ driverKind }) => {
      const calls: string[] = [];
      const binaryPath = `/Users/example/.local/bin/${driverKind}`;
      const kind = `${driverKind}-acp` as const;
      const api = client(
        snapshot([
          dualAuthCliProvider({
            driverKind,
            displayName: "Agent local",
            configuration: { kind, binaryPath, authentication: "provider-owned" },
          }),
        ]),
      );
      vi.mocked(api.execute).mockImplementation(async () => {
        calls.push("provider.update");
        throw new Error("private registry diagnostic");
      });
      const host = credentialHost(calls);
      const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
      await waitFor(() => expect(result.current.status).toBe("ready"));

      await act(async () => {
        await expect(
          result.current.changeAcpAgentConfiguration(
            id,
            { kind, binaryPath, authentication: "api-key" },
            transientCredential("private-value", calls),
          ),
        ).resolves.toBe(false);
      });

      expect(calls).toEqual([
        "credential.set",
        "provider.update",
        "credential.clear",
        "field.clear",
      ]);
      expect(result.current.instances[0]?.configuration).toMatchObject({
        authentication: "provider-owned",
      });
    },
  );

  it("leaves an fx configuration unchanged when its new key cannot be stored", async () => {
    const configuration = {
      kind: "fx-acp",
      binaryPath: "/Users/example/.local/bin/fx",
      authentication: "api-key",
    } as const;
    const api = client(
      snapshot([dualAuthCliProvider({ driverKind: "fx", displayName: "fx local", configuration })]),
    );
    const host = credentialHost();
    vi.mocked(host.addProviderApiKey).mockRejectedValue(new Error("store locked"));
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeAcpAgentConfiguration(
          id,
          { ...configuration, binaryPath: "/opt/homebrew/bin/fx" },
          transientCredential("private-value"),
        ),
      ).resolves.toBe(false);
    });

    expect(api.execute).not.toHaveBeenCalled();
    expect(host.clearProviderCredential).not.toHaveBeenCalled();
    expect(result.current.message).toBe(
      "The provider credential could not be stored, so the configuration was unchanged.",
    );
  });

  it("names why the keyring would not take a key and what to do next", async () => {
    const configuration = {
      kind: "fx-acp",
      binaryPath: "/Users/example/.local/bin/fx",
      authentication: "api-key",
    } as const;
    const api = client(
      snapshot([dualAuthCliProvider({ driverKind: "fx", displayName: "fx local", configuration })]),
    );
    const host = credentialHost();
    const advice = keyringAdvice({ category: "unavailable", cause: "no-service" });
    vi.mocked(host.addProviderApiKey).mockRejectedValue(new Error(advice));
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.changeAcpAgentConfiguration(
        id,
        { ...configuration, binaryPath: "/opt/homebrew/bin/fx" },
        transientCredential("private-value"),
      );
    });

    expect(result.current.message).toBe(
      `The provider credential could not be stored, so the configuration was unchanged. ${advice}`,
    );
    expect(advice).toContain("No keyring is running");
    expect(advice).toContain("without a restart");
  });

  it("creates Claude API-key configuration before write-only credential storage", async () => {
    const calls: string[] = [];
    const api = client();
    vi.mocked(api.execute).mockImplementation(async (command) => {
      calls.push("provider.create");
      return {
        kind: "provider-created",
        instance: claudeProvider({
          id: "instanceId" in command ? command.instanceId : id,
          configuration: {
            kind: "claude-agent-sdk",
            binaryPath: "/opt/homebrew/bin/claude",
            authentication: "api-key",
          },
        }),
      };
    });
    const host = credentialHost(calls);
    const credential = transientCredential("private-value", calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createClaude(
          "Claude key",
          {
            kind: "claude-agent-sdk",
            binaryPath: "/opt/homebrew/bin/claude",
            authentication: "api-key",
          },
          credential,
        ),
      ).resolves.toBe(true);
    });

    expect(calls).toEqual(["provider.create", "credential.set", "field.clear"]);
    expect(JSON.stringify(result.current)).not.toContain("private-value");
  });

  it("creates Mistral Vibe API-key configuration before write-only credential storage", async () => {
    const calls: string[] = [];
    const api = client();
    vi.mocked(api.execute).mockImplementation(async (command) => {
      calls.push("provider.create");
      return {
        kind: "provider-created",
        instance: vibeProvider({
          id: "instanceId" in command ? command.instanceId : id,
          configuration: {
            kind: "mistral-vibe-acp",
            binaryPath: "/Users/example/.local/bin/vibe-acp",
            authentication: "api-key",
          },
        }),
      };
    });
    const host = credentialHost(calls);
    const credential = transientCredential("private-value", calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createAcpAgent(
          "Mistral Vibe local",
          vibeProvider({
            configuration: {
              kind: "mistral-vibe-acp",
              binaryPath: "/Users/example/.local/bin/vibe-acp",
              authentication: "api-key",
            },
          }).configuration,
          credential,
        ),
      ).resolves.toBe(true);
    });

    expect(calls).toEqual(["provider.create", "credential.set", "field.clear"]);
    expect(JSON.stringify(result.current)).not.toContain("private-value");
  });

  it("starts browser authentication at the displayed version and completes without token data", async () => {
    const displayed = vibeProvider();
    const api = client(snapshot([vibeProvider({ version: 2 as ProviderInstance["version"] })]));
    vi.mocked(api.execute)
      .mockResolvedValueOnce({
        kind: "provider-authentication-started",
        instanceId: id,
        attempt: {
          attemptId: "provider-attempt-1" as never,
          signInUrl: "https://auth.mistral.example/attempt",
          expiresAt: "2026-07-17T11:00:00.000Z" as never,
        },
      })
      .mockResolvedValueOnce({ kind: "provider-authentication-completed", instanceId: id });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let attempt: Awaited<ReturnType<typeof result.current.beginProviderAuthentication>>;
    await act(async () => {
      attempt = await result.current.beginProviderAuthentication(displayed);
    });
    expect(attempt).toMatchObject({
      attemptId: "provider-attempt-1",
      signInUrl: "https://auth.mistral.example/attempt",
    });
    await act(async () => {
      await expect(
        result.current.completeProviderAuthentication(id, attempt!.attemptId),
      ).resolves.toBe("completed");
    });
    expect(api.execute).toHaveBeenNthCalledWith(1, {
      kind: "begin-provider-authentication",
      instanceId: id,
      expectedVersion: displayed.version,
    });
    expect(api.execute).toHaveBeenNthCalledWith(2, {
      kind: "complete-provider-authentication",
      instanceId: id,
      attemptId: "provider-attempt-1",
    });
    expect(JSON.stringify(attempt)).not.toMatch(/token|credential|api.?key/i);
  });

  it.each(["complete", "cancel", "sign-out"])(
    "drops old readiness, catalogs and pending probes for every row sharing the changed login (%s)",
    async (action) => {
      const peer = decodeProviderInstanceId("80000000-0000-4000-8000-000000000092");
      const separate = decodeProviderInstanceId("80000000-0000-4000-8000-000000000093");
      const google = (id: typeof peer, authentication: "provider-owned" | "isolated-google") =>
        provider({
          id,
          driverKind: "antigravity",
          configuration: { kind: "antigravity-acp", binaryPath: "/bin/agy", authentication },
        });
      const account = google(id, "provider-owned");
      const instances = [
        account,
        google(peer, "provider-owned"),
        google(separate, "isolated-google"),
      ];
      const api = client(
        snapshot(
          instances,
          instances.map(({ id }) => observation({ instanceId: id })),
          instances.map(({ id }) => catalogWithModelTags(["eu"], { instanceId: id })),
        ),
      );
      vi.mocked(api.execute).mockResolvedValueOnce({
        kind:
          action === "sign-out" ? "provider-cli-signed-out" : "provider-authentication-completed",
        instanceId: id,
        affectedInstanceIds: [id, peer],
      });
      const pending = Promise.withResolvers<ProviderObservedState>();
      vi.mocked(api.probe).mockReturnValueOnce(pending.promise);
      const { result } = renderHook(() => useProviderController({ client: api }));
      await waitFor(() => expect(result.current.status).toBe("ready"));
      let check!: Promise<boolean>;
      act(() => {
        check = result.current.probe(peer);
      });
      expect(result.current.presentationObservedByInstance.get(peer)?.readiness).toBe("ready");
      await act(async () => {
        const attemptId = "provider-attempt-1" as never;
        if (action === "sign-out") await result.current.signOutProviderCli(account);
        else if (action === "cancel")
          await result.current.cancelProviderAuthentication(id, attemptId);
        else await result.current.completeProviderAuthentication(id, attemptId);
      });
      expect([...result.current.presentationObservedByInstance.keys()]).toEqual([separate]);
      expect(result.current.snapshot?.catalogs?.map((item) => item.instanceId)).toEqual([separate]);
      await act(async () => {
        pending.resolve(observation({ instanceId: peer }));
        await expect(check).resolves.toBe(false);
      });
      expect([...result.current.observedByInstance.keys()]).toEqual([separate]);
      expect(result.current.probingIds.size).toBe(0);
    },
  );

  it("replaces only the separate Google account’s readiness and catalog after sign-in", async () => {
    const personal = decodeProviderInstanceId("80000000-0000-4000-8000-000000000092");
    const instances = [id, personal].map((instanceId) =>
      provider({
        id: instanceId,
        driverKind: "antigravity",
        configuration: {
          kind: "antigravity-acp",
          binaryPath: "/bin/agy",
          authentication: instanceId === id ? "isolated-google" : "provider-owned",
        },
      }),
    );
    const api = client(
      snapshot(
        instances,
        instances.map(({ id }) => observation({ instanceId: id })),
        instances.map(({ id }) => catalogWithModelTags(["eu"], { instanceId: id })),
      ),
    );
    vi.mocked(api.execute).mockResolvedValueOnce({
      kind: "provider-authentication-completed",
      instanceId: id,
    });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const attempt = decodeProviderAuthenticationAttempt({
      attemptId: "separate",
      signInUrl: "https://accounts.google.com/o/oauth2/auth",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      codeEntry: true,
    });
    await act(async () => {
      await result.current.completeProviderAuthentication(id, attempt.attemptId, "google-code");
    });
    expect([...result.current.observedByInstance.keys()]).toEqual([personal]);
    expect(result.current.snapshot?.catalogs?.map((item) => item.instanceId)).toEqual([personal]);
    expect(JSON.stringify(result.current)).not.toContain("google-code");
  });

  it("keeps a created Claude provider visible when API-key storage fails", async () => {
    const calls: string[] = [];
    const api = client();
    vi.mocked(api.execute).mockResolvedValue({
      kind: "provider-created",
      instance: claudeProvider({
        configuration: {
          kind: "claude-agent-sdk",
          binaryPath: "/opt/homebrew/bin/claude",
          authentication: "api-key",
        },
      }),
    });
    const host = credentialHost(calls);
    vi.mocked(host.addProviderApiKey).mockImplementation(async () => {
      calls.push("credential.set");
      throw new Error("private-value raw Keychain diagnostic");
    });
    const credential = transientCredential("private-value", calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createClaude(
          "Claude key",
          {
            kind: "claude-agent-sdk",
            binaryPath: "/opt/homebrew/bin/claude",
            authentication: "api-key",
          },
          credential,
        ),
      ).resolves.toBe(false);
    });

    expect(calls).toEqual(["credential.set", "field.clear"]);
    expect(result.current.instances).toHaveLength(2);
    expect(result.current.message).not.toMatch(/private-value|Keychain/i);
  });

  it("clears a Claude API key after switching durable configuration to subscription", async () => {
    const calls: string[] = [];
    const apiKeyProvider = claudeProvider({
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/opt/homebrew/bin/claude",
        authentication: "api-key",
      },
    });
    const api = client(snapshot([apiKeyProvider]));
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.update");
      return {
        kind: "provider-updated",
        instance: claudeProvider({ version: 2 as never }),
      };
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeClaudeConfiguration(
          id,
          claudeProvider().configuration,
          transientCredential("", calls),
        ),
      ).resolves.toBe(true);
    });

    expect(calls).toEqual(["provider.update", "credential.clear", "field.clear"]);
  });

  it("sends reassignAccountDirectory when changing a leftover custom Claude directory", async () => {
    const leftover = claudeProvider({
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/opt/homebrew/bin/claude",
        authentication: "subscription",
        configDirectory: "/Users/example/.claude-accounts/work",
        accent: "teal",
      },
    });
    const api = client(snapshot([leftover]));
    vi.mocked(api.execute).mockResolvedValue({
      kind: "provider-updated",
      instance: leftover,
    });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeClaudeConfiguration(
          id,
          leftover.configuration,
          transientCredential(""),
          { reassignAccountDirectory: true },
        ),
      ).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "change-claude-configuration",
        instanceId: id,
        reassignAccountDirectory: true,
      }),
    );
  });

  // A clear that fails once the instance has stopped using the key leaves a
  // secret behind rather than an unusable provider, so the change stands and
  // cleanup is retried later.
  it("defers Claude credential cleanup when deletion fails after the switch to subscription", async () => {
    const apiKeyProvider = claudeProvider({
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/opt/homebrew/bin/claude",
        authentication: "api-key",
      },
    });
    const api = client(snapshot([apiKeyProvider]));
    vi.mocked(api.execute).mockResolvedValue({
      kind: "provider-updated",
      instance: claudeProvider({ version: 2 as never }),
    });
    const host = credentialHost();
    vi.mocked(host.clearProviderCredential).mockRejectedValueOnce(new Error("private diagnostic"));
    const credential = transientCredential("");
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeClaudeConfiguration(id, claudeProvider().configuration, credential),
      ).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenCalledOnce();
    expect(credential.clear).toHaveBeenCalledOnce();
    expect(result.current.instances[0]?.configuration).toMatchObject({
      authentication: "subscription",
    });
    expect(JSON.stringify(result.current)).not.toContain("private diagnostic");

    await act(async () => {
      await expect(result.current.retry()).resolves.toBe(true);
    });

    expect(host.clearProviderCredential).toHaveBeenCalledTimes(2);
    expect(result.current.message).toMatch(/credential cleanup completed/i);
  });

  it("stores a non-empty key before switching Claude subscription to API-key mode", async () => {
    const calls: string[] = [];
    const api = client(snapshot([claudeProvider()]));
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.update");
      return {
        kind: "provider-updated",
        instance: claudeProvider({
          version: 2 as never,
          configuration: {
            kind: "claude-agent-sdk",
            binaryPath: "/opt/homebrew/bin/claude",
            authentication: "api-key",
          },
        }),
      };
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeClaudeConfiguration(
          id,
          {
            kind: "claude-agent-sdk",
            binaryPath: "/opt/homebrew/bin/claude",
            authentication: "api-key",
          },
          transientCredential("private-value", calls),
        ),
      ).resolves.toBe(true);
    });

    expect(calls).toEqual(["credential.set", "provider.update", "field.clear"]);
  });

  it("rolls back a newly stored key when switching Claude to API-key mode fails", async () => {
    const calls: string[] = [];
    const api = client(snapshot([claudeProvider()]));
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.update");
      throw new Error("private registry diagnostic");
    });
    const host = credentialHost(calls);
    const credential = transientCredential("private-value", calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeClaudeConfiguration(
          id,
          {
            kind: "claude-agent-sdk",
            binaryPath: "/opt/homebrew/bin/claude",
            authentication: "api-key",
          },
          credential,
        ),
      ).resolves.toBe(false);
    });

    expect(calls).toEqual(["credential.set", "provider.update", "credential.clear", "field.clear"]);
    expect(result.current.instances[0]?.configuration).toMatchObject({
      authentication: "subscription",
    });
    expect(result.current.message).not.toContain("private registry diagnostic");
  });

  it("preserves explicit API-key configuration when rollback cleanup also fails", async () => {
    const calls: string[] = [];
    const apiKeyConfiguration = {
      kind: "claude-agent-sdk" as const,
      binaryPath: "/opt/homebrew/bin/claude",
      authentication: "api-key" as const,
    };
    const api = client(snapshot([claudeProvider()]));
    vi.mocked(api.execute)
      .mockImplementationOnce(async () => {
        calls.push("provider.update");
        throw new Error("private registry diagnostic");
      })
      .mockImplementationOnce(async () => {
        calls.push("provider.recovery-update");
        return {
          kind: "provider-updated",
          instance: claudeProvider({ version: 2 as never, configuration: apiKeyConfiguration }),
        };
      });
    const host = credentialHost(calls);
    vi.mocked(host.clearProviderCredential).mockImplementationOnce(async () => {
      calls.push("credential.clear");
      throw new Error("private cleanup diagnostic");
    });
    const credential = transientCredential("private-value", calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeClaudeConfiguration(id, apiKeyConfiguration, credential),
      ).resolves.toBe(true);
    });

    expect(calls).toEqual([
      "credential.set",
      "provider.update",
      "credential.clear",
      "provider.recovery-update",
      "field.clear",
    ]);
    expect(result.current.instances[0]?.configuration).toMatchObject({
      authentication: "api-key",
    });
    expect(result.current.message).toMatch(/saved.*check the connection/i);
    expect(JSON.stringify(result.current)).not.toMatch(
      /private-value|private registry diagnostic|private cleanup diagnostic/,
    );
  });

  it("retries cleanup when API-key configuration recovery cannot be persisted", async () => {
    const calls: string[] = [];
    const apiKeyConfiguration = {
      kind: "claude-agent-sdk" as const,
      binaryPath: "/opt/homebrew/bin/claude",
      authentication: "api-key" as const,
    };
    const api = client(snapshot([claudeProvider()]));
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.update");
      throw new Error("private registry diagnostic");
    });
    const host = credentialHost(calls);
    vi.mocked(host.clearProviderCredential).mockImplementationOnce(async () => {
      calls.push("credential.clear");
      throw new Error("private cleanup diagnostic");
    });
    const credential = transientCredential("private-value", calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeClaudeConfiguration(id, apiKeyConfiguration, credential),
      ).resolves.toBe(false);
    });

    expect(api.execute).toHaveBeenCalledTimes(2);
    expect(result.current.instances[0]?.configuration).toMatchObject({
      authentication: "subscription",
    });
    expect(result.current.message).toMatch(/credential.*cleanup.*retry.*remove/i);
    expect(JSON.stringify(result.current)).not.toMatch(
      /private-value|private registry diagnostic|private cleanup diagnostic/,
    );

    await act(async () => {
      await expect(result.current.retry()).resolves.toBe(true);
    });

    expect(host.clearProviderCredential).toHaveBeenCalledTimes(2);
    expect(result.current.message).toMatch(/credential cleanup completed/i);
  });

  it("rediscovers cleanup-required credentials after a controller reload", async () => {
    const api = client(snapshot([claudeProvider()]));
    const host = credentialHost();
    vi.mocked(host.providerCredentialStatus)
      .mockResolvedValueOnce("stored")
      .mockResolvedValue("missing");
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));

    await waitFor(() => expect(result.current.message).toMatch(/cleanup.*retry.*remove/i));
    expect(host.clearProviderCredential).not.toHaveBeenCalled();

    await act(async () => {
      await expect(result.current.retry()).resolves.toBe(true);
    });

    expect(host.clearProviderCredential).toHaveBeenCalledWith(id);
    expect(result.current.message).toMatch(/credential cleanup completed/i);
  });

  it.each(["rejects", "returns unavailable"] as const)(
    "blocks subscription removal when credential status %s during reload",
    async (outcome) => {
      const api = client(snapshot([claudeProvider()]));
      vi.mocked(api.execute).mockResolvedValue({
        kind: "provider-removed",
        instanceId: id,
        version: 2 as never,
      });
      const host = credentialHost();
      if (outcome === "rejects") {
        vi.mocked(host.providerCredentialStatus).mockRejectedValue(
          new Error("private status diagnostic"),
        );
      } else {
        vi.mocked(host.providerCredentialStatus).mockResolvedValue("unavailable");
      }
      const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));

      await waitFor(() =>
        expect(result.current.message).toMatch(/status.*could not be verified.*retry.*remov/i),
      );
      await act(async () => {
        await expect(result.current.remove(id)).resolves.toBe(false);
      });

      expect(api.execute).not.toHaveBeenCalled();
      expect(host.clearProviderCredential).not.toHaveBeenCalled();
      expect(result.current.instances).toHaveLength(1);
      expect(JSON.stringify(result.current)).not.toContain("private status diagnostic");
    },
  );

  it("retries unavailable status before confirmed-missing subscription removal", async () => {
    const api = client(snapshot([claudeProvider()]));
    vi.mocked(api.execute).mockResolvedValue({
      kind: "provider-removed",
      instanceId: id,
      version: 2 as never,
    });
    const host = credentialHost();
    vi.mocked(host.providerCredentialStatus)
      .mockResolvedValueOnce("unavailable")
      .mockResolvedValue("missing");
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.message).toMatch(/status.*could not be verified/i));

    await act(async () => {
      await expect(result.current.retry()).resolves.toBe(true);
    });

    expect(result.current.message).toMatch(/credential status.*verified/i);
    await act(async () => {
      await expect(result.current.remove(id)).resolves.toBe(true);
    });
    expect(host.clearProviderCredential).not.toHaveBeenCalled();
    expect(api.execute).toHaveBeenCalledOnce();
    expect(result.current.instances).toHaveLength(0);
  });

  it("clears unconfirmed subscription status after switching to API-key mode", async () => {
    const calls: string[] = [];
    const apiKeyConfiguration = {
      kind: "claude-agent-sdk" as const,
      binaryPath: "/opt/homebrew/bin/claude",
      authentication: "api-key" as const,
    };
    const apiKeyProvider = claudeProvider({
      version: 2 as never,
      configuration: apiKeyConfiguration,
    });
    const api = client(snapshot([claudeProvider()]));
    vi.mocked(api.bootstrap)
      .mockResolvedValueOnce(snapshot([claudeProvider()]))
      .mockResolvedValue(snapshot([apiKeyProvider]));
    vi.mocked(api.execute).mockImplementation(async (command) => {
      if (command.kind === "change-claude-configuration") {
        calls.push("provider.update");
        return { kind: "provider-updated", instance: apiKeyProvider };
      }
      calls.push("provider.remove");
      return { kind: "provider-removed", instanceId: id, version: 3 as never };
    });
    const host = credentialHost(calls);
    vi.mocked(host.providerCredentialStatus).mockResolvedValue("unavailable");
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.message).toMatch(/status.*could not be verified/i));

    await act(async () => {
      await expect(
        result.current.changeClaudeConfiguration(
          id,
          apiKeyConfiguration,
          transientCredential("private-value", calls),
        ),
      ).resolves.toBe(true);
      await expect(result.current.retry()).resolves.toBe(true);
    });

    expect(result.current.message ?? "").not.toMatch(/credential status.*verified/i);
    expect(host.providerCredentialStatus).toHaveBeenCalledOnce();
    await act(async () => {
      await expect(result.current.remove(id)).resolves.toBe(true);
    });
    expect(calls).toEqual([
      "credential.set",
      "provider.update",
      "field.clear",
      "provider.remove",
      "credential.clear",
    ]);
    expect(result.current.instances).toHaveLength(0);
  });

  it("clears cleanup-required credentials after removing a subscription provider", async () => {
    const calls: string[] = [];
    const apiKeyConfiguration = {
      kind: "claude-agent-sdk" as const,
      binaryPath: "/opt/homebrew/bin/claude",
      authentication: "api-key" as const,
    };
    const api = client(snapshot([claudeProvider()]));
    vi.mocked(api.execute).mockImplementation(async (command) => {
      if (command.kind === "change-claude-configuration") {
        calls.push("provider.update");
        throw new Error("private registry diagnostic");
      }
      calls.push("provider.remove");
      return { kind: "provider-removed", instanceId: id, version: 2 as never };
    });
    const host = credentialHost(calls);
    vi.mocked(host.clearProviderCredential).mockImplementationOnce(async () => {
      calls.push("credential.clear");
      throw new Error("private cleanup diagnostic");
    });
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeClaudeConfiguration(
          id,
          apiKeyConfiguration,
          transientCredential("private-value", calls),
        ),
      ).resolves.toBe(false);
    });
    await act(async () => {
      await expect(result.current.remove(id)).resolves.toBe(true);
    });

    expect(calls).toEqual([
      "credential.set",
      "provider.update",
      "credential.clear",
      "provider.update",
      "field.clear",
      "provider.remove",
      "credential.clear",
    ]);
    expect(result.current.instances).toHaveLength(0);
    expect(JSON.stringify(result.current)).not.toMatch(
      /private-value|private registry diagnostic|private cleanup diagnostic/,
    );
  });

  it("clears Claude API-key credentials after removal but skips subscription credentials", async () => {
    for (const authentication of ["api-key", "subscription"] as const) {
      const calls: string[] = [];
      const instance = claudeProvider({
        configuration: {
          kind: "claude-agent-sdk",
          binaryPath: "/opt/homebrew/bin/claude",
          authentication,
        },
      });
      const api = client(snapshot([instance]));
      vi.mocked(api.execute).mockImplementation(async () => {
        calls.push("provider.remove");
        return { kind: "provider-removed", instanceId: id, version: 2 as never };
      });
      const host = credentialHost(calls);
      const { result, unmount } = renderHook(() =>
        useProviderController({ client: api, hostBridge: host }),
      );
      await waitFor(() => expect(result.current.status).toBe("ready"));

      await act(async () => {
        await expect(result.current.remove(id)).resolves.toBe(true);
      });

      expect(calls).toEqual(
        authentication === "api-key"
          ? ["provider.remove", "credential.clear"]
          : ["provider.remove"],
      );
      unmount();
    }
  });

  it("says where a removed Claude account's folder still is, and says nothing for the host profile", async () => {
    for (const configDirectory of ["/Users/ada/.claude-accounts/extra", undefined] as const) {
      const instance = claudeProvider({
        displayName: "Claude work",
        configuration: {
          kind: "claude-agent-sdk",
          binaryPath: "/opt/homebrew/bin/claude",
          authentication: "subscription",
          ...(configDirectory === undefined ? {} : { configDirectory }),
        },
      });
      const api = client(snapshot([instance]));
      vi.mocked(api.execute).mockResolvedValue({
        kind: "provider-removed",
        instanceId: id,
        version: 2 as never,
      });
      const host = credentialHost([]);
      const { result, unmount } = renderHook(() =>
        useProviderController({ client: api, hostBridge: host }),
      );
      await waitFor(() => expect(result.current.status).toBe("ready"));

      await act(async () => {
        await expect(result.current.remove(id)).resolves.toBe(true);
      });

      expect(result.current.message).toBe(
        configDirectory === undefined
          ? undefined
          : "Claude work was removed. Its folder /Users/ada/.claude-accounts/extra still holds that account's sign-in and history. Delete the folder to remove them.",
      );
      unmount();
    }
  });

  it("says where a removed Codex account's home still is", async () => {
    const instance = provider({
      displayName: "Codex work",
      driverKind: "codex",
      configuration: {
        kind: "codex-cli",
        binaryPath: "/opt/homebrew/bin/codex",
        codexHome: "/Users/ada/.codex-accounts/extra",
      },
    } as Partial<ProviderInstance>);
    const api = client(snapshot([instance]));
    vi.mocked(api.execute).mockResolvedValue({
      kind: "provider-removed",
      instanceId: id,
      version: 2 as never,
    });
    const host = credentialHost([]);
    const { result, unmount } = renderHook(() =>
      useProviderController({ client: api, hostBridge: host }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.remove(id)).resolves.toBe(true);
    });

    expect(result.current.message).toBe(
      "Codex work was removed. Its folder /Users/ada/.codex-accounts/extra still holds that account's sign-in and history. Delete the folder to remove them.",
    );
    unmount();
  });

  it("clears Anthropic-compatible credentials after removal", async () => {
    for (const authentication of ["api-key", "bearer", "none"] as const) {
      const calls: string[] = [];
      const instance = anthropicProvider({
        configuration: {
          kind: "anthropic-compatible-http",
          baseUrl: "https://api.anthropic.example/v1",
          authentication,
          protocol: "auto",
          protocolVersion: "2023-06-01",
          manualModelIds: [],
        },
      });
      const api = client(snapshot([instance]));
      vi.mocked(api.execute).mockImplementation(async () => {
        calls.push("provider.remove");
        return { kind: "provider-removed", instanceId: id, version: 2 as never };
      });
      const host = credentialHost(calls);
      const { result, unmount } = renderHook(() =>
        useProviderController({ client: api, hostBridge: host }),
      );
      await waitFor(() => expect(result.current.status).toBe("ready"));

      await act(async () => {
        await expect(result.current.remove(id)).resolves.toBe(true);
      });

      expect(calls).toEqual(
        authentication === "none" ? ["provider.remove"] : ["provider.remove", "credential.clear"],
      );
      unmount();
    }
  });

  it("removes a no-auth Anthropic-compatible provider even when hostBridge is unavailable", async () => {
    const calls: string[] = [];
    const instance = anthropicProvider({
      configuration: {
        kind: "anthropic-compatible-http",
        baseUrl: "https://api.anthropic.example/v1",
        authentication: "none",
        protocol: "auto",
        protocolVersion: "2023-06-01",
        manualModelIds: [],
      },
    });
    const api = client(snapshot([instance]));
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.remove");
      return { kind: "provider-removed", instanceId: id, version: 2 as never };
    });
    const { result, unmount } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.remove(id)).resolves.toBe(true);
    });

    expect(calls).toEqual(["provider.remove"]);
    unmount();
  });

  // A browser-only window has a provider client but no desktop bridge. An edit
  // that neither stores nor clears a key needs no Keychain authority, and
  // demanding one made a subscription instance uneditable outside the desktop.
  it("changes a subscription Grok binary path in a window without host credential authority", async () => {
    const calls: string[] = [];
    const instance = grokProvider();
    const api = client(snapshot([instance]));
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.update");
      return { kind: "provider-updated", instance: grokProvider({ version: 2 as never }) };
    });
    const { result, unmount } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeAcpAgentConfiguration(
          id,
          { ...grokProvider().configuration, binaryPath: "/opt/homebrew/bin/grok" },
          transientCredential("", calls),
        ),
      ).resolves.toBe(true);
    });

    expect(calls).toEqual(["provider.update", "field.clear"]);
    unmount();
  });

  // The server refuses an authentication change while the instance has an
  // active session. Clearing the key first left the instance still configured
  // for API-key authentication with no key to connect with, forcing the user to
  // re-enter it.
  it("keeps the stored Claude credential when a refused change stops using it", async () => {
    const calls: string[] = [];
    const api = client(
      snapshot([
        claudeProvider({
          configuration: {
            kind: "claude-agent-sdk",
            binaryPath: "/opt/homebrew/bin/claude",
            authentication: "api-key",
          },
        }),
      ]),
    );
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.update");
      throw new Error("private registry diagnostic");
    });
    const host = credentialHost(calls);
    const { result, unmount } = renderHook(() =>
      useProviderController({ client: api, hostBridge: host }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeClaudeConfiguration(
          id,
          claudeProvider().configuration,
          transientCredential("", calls),
        ),
      ).resolves.toBe(false);
    });

    expect(host.clearProviderCredential).not.toHaveBeenCalled();
    expect(calls).toEqual(["provider.update", "field.clear"]);
    expect(result.current.message).toMatch(/credential was left in place/i);
    expect(JSON.stringify(result.current)).not.toContain("private registry diagnostic");
    unmount();
  });

  it("keeps the stored Mistral Vibe credential when a refused change stops using it", async () => {
    const calls: string[] = [];
    const api = client(
      snapshot([
        vibeProvider({
          configuration: {
            kind: "mistral-vibe-acp",
            binaryPath: "/Users/example/.local/bin/vibe-acp",
            authentication: "api-key",
          },
        }),
      ]),
    );
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.update");
      throw new Error("private registry diagnostic");
    });
    const host = credentialHost(calls);
    const { result, unmount } = renderHook(() =>
      useProviderController({ client: api, hostBridge: host }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeAcpAgentConfiguration(
          id,
          vibeProvider().configuration,
          transientCredential("", calls),
        ),
      ).resolves.toBe(false);
    });

    expect(host.clearProviderCredential).not.toHaveBeenCalled();
    expect(calls).toEqual(["provider.update", "field.clear"]);
    expect(result.current.message).toMatch(/credential was left in place/i);
    expect(JSON.stringify(result.current)).not.toContain("private registry diagnostic");
    unmount();
  });

  it("clears the stored Mistral Vibe credential after the change that stops using it", async () => {
    const calls: string[] = [];
    const api = client(
      snapshot([
        vibeProvider({
          configuration: {
            kind: "mistral-vibe-acp",
            binaryPath: "/Users/example/.local/bin/vibe-acp",
            authentication: "api-key",
          },
        }),
      ]),
    );
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.update");
      return { kind: "provider-updated", instance: vibeProvider({ version: 2 as never }) };
    });
    const host = credentialHost(calls);
    const { result, unmount } = renderHook(() =>
      useProviderController({ client: api, hostBridge: host }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeAcpAgentConfiguration(
          id,
          vibeProvider().configuration,
          transientCredential("", calls),
        ),
      ).resolves.toBe(true);
    });

    expect(calls).toEqual(["provider.update", "credential.clear", "field.clear"]);
    unmount();
  });

  it("clears the Anthropic-compatible credential when switching auth to none", async () => {
    const calls: string[] = [];
    const apiKeyProvider = anthropicProvider({
      configuration: {
        kind: "anthropic-compatible-http",
        baseUrl: "https://api.anthropic.example/v1",
        authentication: "api-key",
        protocol: "auto",
        protocolVersion: "2023-06-01",
        manualModelIds: [],
      },
    });
    const api = client(snapshot([apiKeyProvider]));
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.update");
      return {
        kind: "provider-updated",
        instance: anthropicProvider({
          version: 2 as never,
          configuration: {
            kind: "anthropic-compatible-http",
            baseUrl: "https://api.anthropic.example/v1",
            authentication: "none",
            protocol: "auto",
            protocolVersion: "2023-06-01",
            manualModelIds: [],
          },
        }),
      };
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeAnthropicCompatibleConfiguration(
          id,
          {
            kind: "anthropic-compatible-http",
            baseUrl: "https://api.anthropic.example/v1",
            authentication: "none",
            protocol: "auto",
            protocolVersion: "2023-06-01",
            manualModelIds: [],
          },
          transientCredential("", calls),
        ),
      ).resolves.toBe(true);
    });

    expect(calls).toEqual(["credential.clear", "provider.update", "field.clear"]);
  });

  it("requires a new credential when switching Anthropic-compatible auth from api-key to bearer", async () => {
    const calls: string[] = [];
    const apiKeyProvider = anthropicProvider({
      configuration: {
        kind: "anthropic-compatible-http",
        baseUrl: "https://api.anthropic.example/v1",
        authentication: "api-key",
        protocol: "auto",
        protocolVersion: "2023-06-01",
        manualModelIds: [],
      },
    });
    const api = client(snapshot([apiKeyProvider]));
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeAnthropicCompatibleConfiguration(
          id,
          {
            kind: "anthropic-compatible-http",
            baseUrl: "https://api.anthropic.example/v1",
            authentication: "bearer",
            protocol: "auto",
            protocolVersion: "2023-06-01",
            manualModelIds: [],
          },
          transientCredential("", calls),
        ),
      ).resolves.toBe(false);
    });

    expect(calls).toEqual(["field.clear"]);
    expect(api.execute).not.toHaveBeenCalled();
  });

  it("stores a new credential before switching Anthropic-compatible auth from api-key to bearer", async () => {
    const calls: string[] = [];
    const apiKeyProvider = anthropicProvider({
      configuration: {
        kind: "anthropic-compatible-http",
        baseUrl: "https://api.anthropic.example/v1",
        authentication: "api-key",
        protocol: "auto",
        protocolVersion: "2023-06-01",
        manualModelIds: [],
      },
    });
    const api = client(snapshot([apiKeyProvider]));
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.update");
      return {
        kind: "provider-updated",
        instance: anthropicProvider({
          version: 2 as never,
          configuration: {
            kind: "anthropic-compatible-http",
            baseUrl: "https://api.anthropic.example/v1",
            authentication: "bearer",
            protocol: "auto",
            protocolVersion: "2023-06-01",
            manualModelIds: [],
          },
        }),
      };
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeAnthropicCompatibleConfiguration(
          id,
          {
            kind: "anthropic-compatible-http",
            baseUrl: "https://api.anthropic.example/v1",
            authentication: "bearer",
            protocol: "auto",
            protocolVersion: "2023-06-01",
            manualModelIds: [],
          },
          transientCredential("new-bearer-value", calls),
        ),
      ).resolves.toBe(true);
    });

    expect(calls).toEqual(["credential.set", "provider.update", "field.clear"]);
  });

  it("stores the Anthropic-compatible key after a base URL change, since the host deletes the old one", async () => {
    const calls: string[] = [];
    const configuration = (baseUrl: string) =>
      ({
        kind: "anthropic-compatible-http",
        baseUrl,
        authentication: "api-key",
        protocol: "auto",
        protocolVersion: "2023-06-01",
        manualModelIds: [],
      }) as const;
    const api = client(
      snapshot([anthropicProvider({ configuration: configuration("https://a.example/v1/") })]),
    );
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.update");
      return {
        kind: "provider-updated",
        instance: anthropicProvider({
          version: 2 as never,
          configuration: configuration("https://b.example/v1/"),
        }),
      };
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeAnthropicCompatibleConfiguration(
          id,
          configuration("https://b.example/v1/"),
          transientCredential("throwaway-key-for-b", calls),
        ),
      ).resolves.toBe(true);
    });

    expect(calls).toEqual(["provider.update", "credential.set", "field.clear"]);
  });

  it("does not roll an Azure AI Foundry endpoint back to a base URL whose key the host already deleted", async () => {
    const configuration = (baseUrl: string) =>
      ({
        kind: "azure-foundry-openai-http",
        baseUrl,
        authentication: "api-key",
        protocol: "auto",
        manualModelIds: [decodeProviderModelId("deployment-a")],
      }) as const;
    const foundry = (baseUrl: string, version: number) =>
      decodeProviderInstance({
        ...provider(),
        version,
        displayName: "Foundry",
        driverKind: "azure-foundry",
        configuration: configuration(baseUrl),
      });
    const api = client(snapshot([foundry("https://a.example/openai/v1/", 1)]));
    vi.mocked(api.execute).mockResolvedValue({
      kind: "provider-updated",
      instance: foundry("https://b.example/openai/v1/", 2),
    });
    const host = credentialHost();
    vi.mocked(host.addProviderApiKey).mockRejectedValue(new Error("store locked"));
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeAzureFoundryConfiguration(
          id,
          configuration("https://b.example/openai/v1/"),
          transientCredential("throwaway-key-for-b"),
        ),
      ).resolves.toBe(false);
    });

    expect(api.execute).toHaveBeenCalledTimes(1);
    expect(result.current.message).toBe(
      "The new endpoint was saved, but its API key could not be stored. Enter the API key again.",
    );
  });

  it("clears the credential field only after successful storage settles", async () => {
    const stored = deferred<void>();
    const calls: string[] = [];
    const api = client();
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.create");
      return { kind: "provider-created", instance: httpProvider() };
    });
    const host = credentialHost();
    vi.mocked(host.addProviderApiKey).mockImplementation(async () => {
      calls.push("credential.set");
      await stored.promise;
      calls.push("credential.settled");
      return { id: "7d444840-9dc0-11d1-b245-5ffdce74fad2", label: "Key 1", active: true };
    });
    const credential = transientCredential("private-value", calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let creating!: Promise<boolean>;
    act(() => {
      creating = result.current.createOpenAiCompatible(
        "Gateway",
        httpProvider().configuration,
        credential,
      );
    });
    await waitFor(() => expect(calls).toEqual(["provider.create", "credential.set"]));
    expect(credential.clear).not.toHaveBeenCalled();

    stored.resolve();
    await expect(creating).resolves.toBe(true);
    expect(calls).toEqual([
      "provider.create",
      "credential.set",
      "credential.settled",
      "field.clear",
    ]);
  });

  it("clears the credential field after storage failure settles", async () => {
    const calls: string[] = [];
    const api = client();
    vi.mocked(api.execute).mockResolvedValue({
      kind: "provider-created",
      instance: httpProvider(),
    });
    const host = credentialHost();
    vi.mocked(host.addProviderApiKey).mockImplementation(async () => {
      calls.push("credential.set");
      throw new Error("private-value raw Keychain diagnostic");
    });
    const credential = transientCredential("private-value", calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createOpenAiCompatible("Gateway", httpProvider().configuration, credential),
      ).resolves.toBe(false);
    });

    expect(calls).toEqual(["credential.set", "field.clear"]);
    expect(result.current.message).not.toMatch(/private-value|Keychain/i);
  });

  it("keeps a created provider visible when credential storage fails", async () => {
    const api = client();
    vi.mocked(api.execute).mockResolvedValue({
      kind: "provider-created",
      instance: httpProvider(),
    });
    const host = credentialHost();
    vi.mocked(host.addProviderApiKey).mockRejectedValue(
      new Error("private-value raw Keychain diagnostic"),
    );
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createOpenAiCompatible(
          "Gateway",
          httpProvider().configuration,
          transientCredential("private-value"),
        ),
      ).resolves.toBe(false);
    });

    expect(result.current.instances).toHaveLength(2);
    expect(result.current.message).not.toMatch(/private-value|Keychain/i);
  });

  it("preserves the existing credential when an update credential is blank", async () => {
    const calls: string[] = [];
    const api = client(snapshot([httpProvider()]));
    vi.mocked(api.execute).mockResolvedValue({
      kind: "provider-updated",
      instance: httpProvider({ version: 2 as never }),
    });
    const host = credentialHost();
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.changeOpenAiCompatibleConfiguration(
          id,
          httpProvider().configuration,
          transientCredential("", calls),
        ),
      ).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenCalledOnce();
    expect(host.addProviderApiKey).not.toHaveBeenCalled();
    expect(host.clearProviderCredential).not.toHaveBeenCalled();
    expect(calls).toEqual(["field.clear"]);
  });

  it("reports host credential authority and supports explicit clearing", async () => {
    const api = client(snapshot([httpProvider()]));
    const host = credentialHost();
    vi.mocked(host.providerCredentialStatus).mockResolvedValueOnce("stored");
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await expect(result.current.providerCredentialStatus(id)).resolves.toBe("stored");
    await act(async () => {
      await expect(result.current.clearProviderCredential(id)).resolves.toBe(true);
    });

    expect(result.current.credentialManagementAvailable).toBe(true);
    expect(host.clearProviderCredential).toHaveBeenCalledWith(id);
  });

  it("reports unavailable credential authority in a browser-only window", async () => {
    const api = client(snapshot([httpProvider()]));
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    expect(result.current.credentialManagementAvailable).toBe(false);
    await expect(result.current.providerCredentialStatus(id)).resolves.toBe("unavailable");
  });

  it("creates a browser Claude API-key profile without transporting a credential", async () => {
    const calls: string[] = [];
    const api = client();
    vi.mocked(api.execute).mockImplementation(async (command) => ({
      kind: "provider-created",
      instance: claudeProvider({ id: "instanceId" in command ? command.instanceId : id }),
    }));
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createClaude(
          "Claude key",
          {
            kind: "claude-agent-sdk",
            binaryPath: "/usr/local/bin/claude",
            authentication: "api-key",
          },
          transientCredential("", calls),
        ),
      ).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenCalledWith({
      kind: "create-claude-provider",
      instanceId: expect.any(String),
      expectedVersion: 0,
      displayName: "Claude key",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/usr/local/bin/claude",
        authentication: "api-key",
      },
    });
    expect(calls).toEqual(["field.clear"]);
  });

  it("refuses and clears a Claude key supplied without host credential authority", async () => {
    const calls: string[] = [];
    const api = client();
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      await expect(
        result.current.createClaude(
          "Claude key",
          {
            kind: "claude-agent-sdk",
            binaryPath: "/usr/local/bin/claude",
            authentication: "api-key",
          },
          transientCredential("private-value", calls),
        ),
      ).resolves.toBe(false);
    });
    expect(api.execute).not.toHaveBeenCalled();
    expect(calls).toEqual(["field.clear"]);
    expect(result.current.message).toMatch(/cannot save provider keys/i);
  });

  it("refuses and clears a gateway token supplied without host credential authority", async () => {
    const calls: string[] = [];
    const api = client();
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      await expect(
        result.current.createClaude(
          "Team gateway",
          {
            kind: "claude-agent-sdk",
            binaryPath: "/usr/local/bin/claude",
            authentication: "gateway",
            gatewayBaseUrl: "https://gateway.example.com",
          },
          transientCredential("private-gateway-token", calls),
        ),
      ).resolves.toBe(false);
    });
    expect(api.execute).not.toHaveBeenCalled();
    expect(calls).toEqual(["field.clear"]);
    expect(result.current.message).toMatch(/cannot save provider keys/i);
  });

  it("stores a desktop gateway account's token through the host bridge after creating it", async () => {
    const calls: string[] = [];
    const api = client();
    vi.mocked(api.execute).mockImplementation(async (command) => {
      calls.push("provider.create");
      return {
        kind: "provider-created",
        instance: claudeProvider({ id: "instanceId" in command ? command.instanceId : id }),
      };
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      await expect(
        result.current.createClaude(
          "Team gateway",
          {
            kind: "claude-agent-sdk",
            binaryPath: "/usr/local/bin/claude",
            authentication: "gateway",
            gatewayBaseUrl: "https://gateway.example.com",
          },
          transientCredential("desktop-gateway-token", calls),
        ),
      ).resolves.toBe(true);
    });
    expect(calls.filter((call) => call !== "field.clear")).toEqual([
      "provider.create",
      "credential.set",
    ]);
    expect(host.addProviderApiKey).toHaveBeenCalledWith(
      expect.any(String),
      "desktop-gateway-token",
    );
  });

  it("keeps Claude subscription creation available in a browser-only window", async () => {
    const api = client();
    vi.mocked(api.execute).mockImplementation(async (command) => ({
      kind: "provider-created",
      instance: claudeProvider({ id: "instanceId" in command ? command.instanceId : id }),
    }));
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(
        result.current.createClaude(
          "Claude subscription",
          claudeProvider().configuration,
          transientCredential(""),
        ),
      ).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "create-claude-provider",
        configuration: expect.objectContaining({ authentication: "subscription" }),
      }),
    );
  });

  it("deletes the stored token after removing a Claude gateway account", async () => {
    const calls: string[] = [];
    const gateway = claudeProvider({
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/opt/homebrew/bin/claude",
        authentication: "gateway",
        gatewayBaseUrl: "https://gateway.example.com",
      },
    });
    const api = client(snapshot([gateway]));
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.remove");
      return { kind: "provider-removed", instanceId: id, version: 2 as never };
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.remove(id)).resolves.toBe(true);
    });
    expect(calls).toEqual(["provider.remove", "credential.clear"]);
  });

  it("deletes the credential after removing a bearer provider", async () => {
    const calls: string[] = [];
    const api = client(snapshot([httpProvider()]));
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.remove");
      return { kind: "provider-removed", instanceId: id, version: 2 as never };
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.remove(id)).resolves.toBe(true);
    });
    expect(calls).toEqual(["provider.remove", "credential.clear"]);
  });

  it.each(["outside-harness-endpoint", "outside-image", "outside-video"] as const)(
    "clears a retired %s key only after removing the provider",
    async (kind) => {
      const calls: string[] = [];
      const api = client(snapshot([retiredProvider(kind)]));
      vi.mocked(api.execute).mockImplementation(async () => {
        calls.push("provider.remove");
        return { kind: "provider-removed", instanceId: id, version: 2 as never };
      });
      const host = credentialHost(calls);
      const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
      await waitFor(() => expect(result.current.status).toBe("ready"));

      await act(async () => {
        await expect(result.current.remove(id)).resolves.toBe(true);
      });
      expect(calls).toEqual(["provider.remove", "credential.clear"]);
      expect(host.clearProviderCredential).toHaveBeenCalledWith(id);
    },
  );

  it("keeps a retired provider when its key cannot be cleared from this window", async () => {
    const api = client(snapshot([retiredProvider("outside-video")]));
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: null }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.remove(id)).resolves.toBe(false);
    });
    expect(api.execute).not.toHaveBeenCalled();
    expect(result.current.instances).toHaveLength(1);
    expect(result.current.message).toMatch(/desktop app/i);
  });

  it("defers cleanup when credential deletion fails after removal", async () => {
    const api = client(snapshot([httpProvider()]));
    vi.mocked(api.execute).mockResolvedValue({
      kind: "provider-removed",
      instanceId: id,
      version: 2 as never,
    });
    const host = credentialHost();
    vi.mocked(host.clearProviderCredential).mockRejectedValueOnce(
      new Error("private-value raw Keychain diagnostic"),
    );
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.remove(id)).resolves.toBe(true);
    });
    expect(result.current.instances).toHaveLength(0);
    expect(result.current.message).toMatch(/removed.*credential could not be cleared/i);
    expect(result.current.message).not.toMatch(/private-value|Keychain/i);

    // The stranded secret is retried by the same deferred cleanup the
    // configuration paths use.
    await act(async () => {
      await result.current.retry();
    });
    expect(host.clearProviderCredential).toHaveBeenCalledTimes(2);
  });

  // The server refuses removal while the instance still has an active session.
  // Clearing the key first left the instance configured for API-key
  // authentication with a write-only key that could not be put back.
  it("keeps a rejected provider's credential when registry removal fails", async () => {
    const calls: string[] = [];
    const api = client(snapshot([httpProvider()]));
    vi.mocked(api.execute).mockImplementation(async () => {
      calls.push("provider.remove");
      throw new Error("private registry diagnostic");
    });
    const host = credentialHost(calls);
    const { result } = renderHook(() => useProviderController({ client: api, hostBridge: host }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.remove(id)).resolves.toBe(false);
    });

    expect(calls).toEqual(["provider.remove"]);
    expect(host.clearProviderCredential).not.toHaveBeenCalled();
    expect(result.current.instances).toHaveLength(1);
    expect(result.current.message).toMatch(/removal failed/i);
    expect(result.current.message).not.toContain("private registry diagnostic");
  });

  it("updates provider order while preserving permission persistence", async () => {
    const secondId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000092");
    const api = client(snapshot([provider(), provider({ id: secondId, displayName: "Second" })]));
    vi.mocked(api.execute).mockResolvedValueOnce({
      kind: "provider-defaults-updated",
      defaults: {
        permissionPersistence: "current-session",
        providerOrder: [secondId, id],
        version: 1 as never,
      },
    });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.updateProviderOrder([secondId, id])).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "update-provider-defaults",
        permissionPersistence: "current-session",
        providerOrder: [secondId, id],
      }),
    );
    expect(result.current.defaults.providerOrder).toEqual([secondId, id]);
  });

  it("updates the agent-eligible default pool while preserving permission persistence", async () => {
    const agentEligibleModels = [
      { providerInstanceId: id, modelId: decodeProviderModelId("gpt-5.2") },
      { providerInstanceId: id, modelId: decodeProviderModelId("gpt-5.2-mini") },
    ];
    const api = client(snapshot([provider()]));
    vi.mocked(api.execute).mockResolvedValueOnce({
      kind: "provider-defaults-updated",
      defaults: {
        permissionPersistence: "current-session",
        agentEligibleModels,
        version: 1 as never,
      },
    });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.updateAgentEligibleModels(agentEligibleModels)).resolves.toBe(
        true,
      );
    });

    expect(api.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "update-provider-defaults",
        permissionPersistence: "current-session",
        agentEligibleModels,
      }),
    );
    expect(result.current.defaults.agentEligibleModels).toEqual(agentEligibleModels);
  });

  it("updates hidden model defaults while preserving permission persistence", async () => {
    const hiddenModels = [{ providerInstanceId: id, modelId: decodeProviderModelId("gpt-5.2") }];
    const api = client(snapshot([provider()]));
    vi.mocked(api.execute).mockResolvedValueOnce({
      kind: "provider-defaults-updated",
      defaults: {
        permissionPersistence: "current-session",
        hiddenModels,
        version: 1 as never,
      },
    });
    const { result } = renderHook(() => useProviderController({ client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await expect(result.current.updateHiddenModels(hiddenModels)).resolves.toBe(true);
    });

    expect(api.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "update-provider-defaults",
        permissionPersistence: "current-session",
        hiddenModels,
      }),
    );
    expect(result.current.defaults.hiddenModels).toEqual(hiddenModels);
  });
});

function client(initial = snapshot()): ProviderClient {
  return {
    bootstrap: vi.fn(async () => initial),
    execute: vi.fn(),
    probe: vi.fn(),
  };
}

function credentialHost(calls: string[] = []): OctantHostBridge {
  return {
    clearProviderCredential: vi.fn(async () => void calls.push("credential.clear")),
    close: vi.fn(),
    maximizeOrRestore: vi.fn(),
    minimize: vi.fn(),
    projectWindowCapability: "C".repeat(43),
    providerCredentialStatus: vi.fn(async () => "missing" as const),
    resetBounds: vi.fn(),
    selectProjectRoot: vi.fn(),
    addProviderApiKey: vi.fn(async () => {
      calls.push("credential.set");
      return { id: "7d444840-9dc0-11d1-b245-5ffdce74fad2", label: "Key 1", active: true };
    }),
    setProviderCredential: vi.fn(),
    setSidebarMaterialPreference: vi.fn(),
    subscribeResolvedMaterial: vi.fn(() => vi.fn()),
    listProviderApiKeys: vi.fn(async () => []),
    renameProviderApiKey: vi.fn(),
    replaceProviderApiKey: vi.fn(),
    removeProviderApiKey: vi.fn(),
    setActiveProviderApiKey: vi.fn(),
    moveProviderApiKey: vi.fn(),
  };
}

function transientCredential(value: string, calls: string[] = []) {
  return {
    value,
    clear: vi.fn(() => void calls.push("field.clear")),
  };
}

function snapshot(
  instances: ReadonlyArray<ProviderInstance> = [provider()],
  observedStates: ReadonlyArray<ProviderObservedState> = [],
  catalogs?: ReadonlyArray<ProviderCatalogSnapshot>,
): ProviderRegistrySnapshot {
  return {
    instances,
    defaults: { permissionPersistence: "current-session", version: 0 as never },
    observedStates,
    ...(catalogs === undefined ? {} : { catalogs }),
  };
}

function catalogWithModelTags(
  dataTags: ReadonlyArray<"eu" | "zdr">,
  patch: Partial<ProviderCatalogSnapshot> = {},
): ProviderCatalogSnapshot {
  return {
    instanceId: id,
    version: 1 as never,
    models: [
      {
        id: decodeProviderModelId("model-1"),
        displayName: "Model One",
        source: "discovered" as const,
        verification: "verified" as const,
        reasoning: "supported" as const,
        inputModalities: ["text"],
        options: [],
        dataTags,
      },
    ],
    manualModelOrder: [],
    invalidated: false,
    updatedAt: "2026-07-14T10:00:00.000Z" as never,
    ...patch,
  };
}

function provider(patch: Partial<ProviderInstance> = {}): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName: "OpenCode local",
    driverKind: "opencode",
    configuration: { kind: "opencode-cli", binaryPath: "/opt/homebrew/bin/opencode" },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-07-14T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-07-14T10:00:00.000Z" as ProviderInstance["updatedAt"],
    ...patch,
  });
}

function retiredProvider(kind: "outside-harness-endpoint" | "outside-image" | "outside-video") {
  return decodeProviderInstance({
    ...provider(),
    driverKind: kind,
    configuration: {
      kind,
      driver: {
        extensionId: "00000000-0000-4000-8000-000000000911",
        packageId: "00000000-0000-4000-8000-000000000912",
        componentId: "provider-driver",
        version: "1.2.0",
        digest: `sha256:${"a".repeat(64)}`,
      },
      baseUrl: "https://example.test/",
      key: { header: "authorization", scheme: "Bearer" },
      ...(kind === "outside-harness-endpoint"
        ? { modelIds: ["local-model"] }
        : { modelAllowlist: ["local-model"], defaultModel: "local-model" }),
    },
  });
}

function openAiImageProvider(
  patch: Partial<ProviderInstance> = {},
): Extract<ProviderInstance, { driverKind: "openai-image" }> {
  return {
    id,
    displayName: "GPT Image",
    driverKind: "openai-image",
    configuration: {
      kind: "openai-image-http",
      modelAllowlist: ["gpt-image-2" as never],
      defaultModel: "gpt-image-2" as never,
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-08-28T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-08-28T10:00:00.000Z" as ProviderInstance["updatedAt"],
    ...patch,
  } as Extract<ProviderInstance, { driverKind: "openai-image" }>;
}

function bflImageProvider(
  patch: Partial<ProviderInstance> = {},
): Extract<ProviderInstance, { driverKind: "bfl-image" }> {
  return {
    id,
    displayName: "FLUX",
    driverKind: "bfl-image",
    configuration: {
      kind: "bfl-image-http",
      modelAllowlist: ["flux-pro-1.1" as never],
      defaultModel: "flux-pro-1.1" as never,
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-08-28T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-08-28T10:00:00.000Z" as ProviderInstance["updatedAt"],
    ...patch,
  } as Extract<ProviderInstance, { driverKind: "bfl-image" }>;
}

function ideogramImageProvider(
  patch: Partial<ProviderInstance> = {},
): Extract<ProviderInstance, { driverKind: "ideogram-image" }> {
  return {
    id,
    displayName: "Ideogram",
    driverKind: "ideogram-image",
    configuration: {
      kind: "ideogram-image-http",
      modelAllowlist: ["ideogram-v3" as never],
      defaultModel: "ideogram-v3" as never,
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-08-28T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-08-28T10:00:00.000Z" as ProviderInstance["updatedAt"],
    ...patch,
  } as Extract<ProviderInstance, { driverKind: "ideogram-image" }>;
}

function httpProvider(
  patch: Partial<ProviderInstance> = {},
): Extract<ProviderInstance, { driverKind: "openai-compatible" }> {
  return {
    id,
    displayName: "Gateway",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://gateway.example/v1",
      authentication: "bearer",
      protocol: "auto",
      manualModelIds: [],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-07-14T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-07-14T10:00:00.000Z" as ProviderInstance["updatedAt"],
    ...patch,
  } as Extract<ProviderInstance, { driverKind: "openai-compatible" }>;
}

function claudeProvider(
  patch: Partial<ProviderInstance> = {},
): Extract<ProviderInstance, { driverKind: "claude" }> {
  return {
    id,
    displayName: "Claude local",
    driverKind: "claude",
    configuration: {
      kind: "claude-agent-sdk",
      binaryPath: "/opt/homebrew/bin/claude",
      authentication: "subscription",
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-07-16T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-07-16T10:00:00.000Z" as ProviderInstance["updatedAt"],
    ...patch,
  } as Extract<ProviderInstance, { driverKind: "claude" }>;
}

function anthropicProvider(
  patch: Partial<ProviderInstance> = {},
): Extract<ProviderInstance, { driverKind: "anthropic-compatible" }> {
  return {
    id,
    displayName: "Anthropic gateway",
    driverKind: "anthropic-compatible",
    configuration: {
      kind: "anthropic-compatible-http",
      baseUrl: "https://api.anthropic.example/v1",
      authentication: "api-key",
      protocol: "auto",
      protocolVersion: "2023-06-01",
      manualModelIds: [],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-07-16T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-07-16T10:00:00.000Z" as ProviderInstance["updatedAt"],
    ...patch,
  } as Extract<ProviderInstance, { driverKind: "anthropic-compatible" }>;
}

function vibeProvider(patch: Partial<ProviderInstance> = {}): AcpAgentProviderInstance {
  return {
    id,
    displayName: "Mistral Vibe local",
    driverKind: "mistral-vibe",
    configuration: {
      kind: "mistral-vibe-acp",
      binaryPath: "/Users/example/.local/bin/vibe-acp",
      authentication: "subscription",
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-07-17T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-07-17T10:00:00.000Z" as ProviderInstance["updatedAt"],
    ...patch,
  } as AcpAgentProviderInstance;
}

function grokProvider(patch: Partial<ProviderInstance> = {}): AcpAgentProviderInstance {
  return {
    id,
    displayName: "Grok Build local",
    driverKind: "grok",
    configuration: {
      kind: "grok-acp",
      binaryPath: "/Users/example/.grok/bin/grok",
      authentication: "subscription",
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-07-17T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-07-17T10:00:00.000Z" as ProviderInstance["updatedAt"],
    ...patch,
  } as AcpAgentProviderInstance;
}

function devinProvider(patch: Partial<ProviderInstance> = {}): AcpAgentProviderInstance {
  return {
    id,
    displayName: "Devin local",
    driverKind: "devin",
    configuration: {
      kind: "devin-acp",
      binaryPath: "/Users/example/.local/bin/devin",
      authentication: "subscription",
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-07-18T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-07-18T10:00:00.000Z" as ProviderInstance["updatedAt"],
    ...patch,
  } as AcpAgentProviderInstance;
}

function piProvider(
  patch: Partial<ProviderInstance> = {},
): Extract<ProviderInstance, { driverKind: "pi" }> {
  return {
    id,
    displayName: "Pi local",
    driverKind: "pi",
    configuration: { kind: "pi-rpc", binaryPath: "/opt/homebrew/bin/pi" },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-07-18T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-07-18T10:00:00.000Z" as ProviderInstance["updatedAt"],
    ...patch,
  } as Extract<ProviderInstance, { driverKind: "pi" }>;
}

function ohMyPiProvider(
  patch: Partial<ProviderInstance> = {},
): Extract<ProviderInstance, { driverKind: "oh-my-pi" }> {
  return {
    id,
    displayName: "Oh My Pi local",
    driverKind: "oh-my-pi",
    configuration: {
      kind: "oh-my-pi-rpc",
      binaryPath: "/Users/example/.bun/bin/omp",
      supportedVersion: "17.2.1",
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-07-18T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-07-18T10:00:00.000Z" as ProviderInstance["updatedAt"],
    ...patch,
  } as Extract<ProviderInstance, { driverKind: "oh-my-pi" }>;
}

function kiloProvider(patch: Partial<ProviderInstance> = {}): AcpAgentProviderInstance {
  return {
    id,
    displayName: "Kilo local",
    driverKind: "kilo",
    configuration: { kind: "kilo-acp", binaryPath: "/opt/homebrew/bin/kilo" },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-07-18T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-07-18T10:00:00.000Z" as ProviderInstance["updatedAt"],
    ...patch,
  } as AcpAgentProviderInstance;
}

function dualAuthCliProvider(input: {
  readonly id?: ProviderInstance["id"];
  readonly driverKind: "glm" | "gemini" | "cline" | "qwen" | "fx";
  readonly displayName: string;
  readonly configuration: AcpAgentConfiguration;
}): ProviderInstance {
  return decodeProviderInstance({
    id: input.id ?? id,
    displayName: input.displayName,
    driverKind: input.driverKind,
    configuration: input.configuration,
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: "2026-07-18T10:00:00.000Z",
    updatedAt: "2026-07-18T10:00:00.000Z",
  });
}

function ollamaProvider(
  patch: Record<string, unknown> = {},
): Extract<ProviderInstance, { driverKind: "ollama" }> {
  return {
    id,
    displayName: "Ollama local",
    driverKind: "ollama",
    configuration: { kind: "ollama-native-http", baseUrl: "http://127.0.0.1:11434" },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as never,
    createdAt: "2026-07-18T09:00:00.000Z" as never,
    updatedAt: "2026-07-18T09:00:00.000Z" as never,
    ...patch,
  } as Extract<ProviderInstance, { driverKind: "ollama" }>;
}

function observation(patch: Partial<ProviderObservedState> = {}): ProviderObservedState {
  return {
    instanceId: id,
    readiness: "ready" as const,
    processState: "running" as const,
    detectedVersion: "1.17.19",
    models: [
      {
        id: "model-1" as never,
        displayName: "Model One",
        source: "discovered" as const,
        verification: "verified" as const,
        reasoning: "supported" as const,
        inputModalities: ["text"],
        options: [],
      },
    ],
    capabilities: Object.fromEntries(
      [
        "streaming",
        "resume",
        "interruption",
        "approvals",
        "userQuestions",
        "reasoning",
        "usage",
        "toolActivity",
        "fileChanges",
        "diffs",
        "taskProgress",
        "nativeChildAgents",
        "nativeAttachments",
        "nativeWebResearch",
        "appManagedTools",
        "citations",
      ].map((key) => [key, "supported"]),
    ) as Omit<
      Awaited<ReturnType<ProviderClient["probe"]>>["capabilities"],
      | "sessionCompaction"
      | "nativeArtifacts"
      | "nativeSetup"
      | "reviewVerdicts"
      | "appManagedToolsAtFullAccess"
      | "appManagedToolsOutsideStrict"
      | "appManagedToolsInTrustedProject"
      | "turnModes"
    >,
    observedAt: "2026-07-14T10:00:00.000Z" as never,
    ...patch,
  };
}

function failureObservation(
  readiness: Extract<ProviderObservedState["readiness"], "unauthenticated" | "unavailable">,
): ProviderObservedState {
  return observation({
    readiness,
    processState: "stopped",
    models: [],
    capabilities: Object.fromEntries(
      Object.keys(observation().capabilities).map((key) => [key, "unavailable"]),
    ) as Omit<
      ProviderObservedState["capabilities"],
      | "sessionCompaction"
      | "nativeArtifacts"
      | "nativeSetup"
      | "reviewVerdicts"
      | "appManagedToolsAtFullAccess"
      | "appManagedToolsOutsideStrict"
      | "appManagedToolsInTrustedProject"
      | "turnModes"
    >,
    message: "Provider probe failed.",
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function geminiVideoProvider(): Extract<ProviderInstance, { driverKind: "gemini-video" }> {
  return {
    id,
    displayName: "Omni",
    driverKind: "gemini-video",
    configuration: {
      kind: "gemini-video-http",
      modelAllowlist: ["gemini-omni-1.2-flash" as never],
      defaultModel: "gemini-omni-1.2-flash" as never,
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: "2026-08-28T10:00:00.000Z" as ProviderInstance["createdAt"],
    updatedAt: "2026-08-28T10:00:00.000Z" as ProviderInstance["updatedAt"],
  };
}
