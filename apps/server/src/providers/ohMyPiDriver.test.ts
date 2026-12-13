import { describe, expect, it, vi } from "vitest";
import { Effect } from "effect";
import { decodeProviderInstanceId } from "@octant/contracts";
import { makeOhMyPiDriver } from "./ohMyPiDriver";
import type { PiProcessPort } from "./piProcess";
import type { ProviderRuntimeRegistry } from "./providerRuntimeRegistry";

const instanceId = decodeProviderInstanceId("00000000-0000-4000-8000-000000000480");

describe("Oh My Pi driver probe", () => {
  it("offers checked models for sessions and preserves their image support", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        type: "response",
        command: "get_available_models",
        success: true,
        data: {
          models: [
            {
              id: "gpt-test",
              name: "GPT Test",
              provider: "openai",
              input: ["text", "image"],
              reasoning: true,
              contextWindow: 128000,
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        type: "response",
        command: "get_state",
        success: true,
        data: { sessionId: "probe", isStreaming: false },
      })
      .mockResolvedValueOnce({ data: { commands: [] } });
    const processPort: PiProcessPort = {
      start: (input) => {
        startInput = input;
        return Effect.succeed({
          version: "19.5.1",
          root: input.root,
          pid: 123,
          rpc: {
            request,
            send: vi.fn(),
            noteToolAttachments: vi.fn(),
            respondToUi: vi.fn(),
            onEvent: vi.fn(() => () => undefined),
            close: vi.fn(async () => undefined),
            exited: Promise.resolve(),
          },
          exited: Promise.resolve(),
        });
      },
    };
    let startInput: Parameters<PiProcessPort["start"]>[0] | undefined;
    const runtimeRegistry = {
      trackProcess: vi.fn(async () => undefined),
      setObservedState: vi.fn((state) => state),
    } as unknown as ProviderRuntimeRegistry;
    const driver = makeOhMyPiDriver({
      instanceId,
      binaryPath: "/Users/example/.bun/bin/omp",
      managedHome: "/tmp/octant-omp",
      supportedVersion: "19.5.1",
      process: processPort,
      runtimeRegistry,
      clock: () => "2026-08-01T00:00:00.000Z",
    });

    const result = await Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
    expect(result).toMatchObject({
      instanceId,
      readiness: "ready",
      capabilities: {
        streaming: "supported",
        resume: "supported",
        approvals: "supported",
        usage: "supported",
        nativeAttachments: "supported",
        sessionRollback: "supported",
        appManagedTools: "unsupported",
      },
      models: [{ id: "openai/gpt-test", inputModalities: expect.arrayContaining(["image"]) }],
    });
    expect(startInput?.onProcessStarted).toEqual(expect.any(Function));
    expect(runtimeRegistry.setObservedState).toHaveBeenCalledOnce();
    expect(driver.kind).toBe("oh-my-pi");
    expect(driver.nativeSessions).toBeDefined();
    expect(driver.forkSession).toBeDefined();
  });
});
