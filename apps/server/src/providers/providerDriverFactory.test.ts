import {
  ACP_AGENT_KINDS,
  acpAgentConfigurationKind,
  acpAgentProfile,
  decodeProviderInstance,
  ProviderDriverKind,
  decodeProviderInstanceId,
  type AcpAgentKind,
  type ProviderInstance,
} from "@octant/contracts";
import { bundledProviderDriverPlugins } from "@octant/plugin-host/provider-drivers";
import { DISCOVERY_DESCRIPTORS } from "@octant/provider-sdk/discovery";
import { isAcpHostProfileDriver } from "@octant/provider-sdk/driver-plugins";
import type { ProviderRuntimeLifecyclePort } from "@octant/provider-sdk/runtime-lifecycle";
import { providerCopiesSessionBetweenAccounts, providerKeepsConversation } from "@octant/domain";
import { Effect } from "effect";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { snapshotClaudeHostEnvironment } from "./claudeAccountDirectory";
import type { ClaudeAgentSdkPort } from "./claudeAgentSdkPort";
import type { ClaudeProcessPort } from "./claudeProcess";
import type { CodexProcessPort } from "./codexProcess";
import type { AcpDriverOptions } from "./acpDriver";
import {
  acpRunsOnOwnHome,
  makeAcpProcessLive,
  sanitizeAcpEnvironment,
  type AcpProcessPort,
  type AcpProcessStartInput,
} from "./acpProcess";
import type { AnthropicCompatibleDriverOptions } from "./anthropicCompatibleDriver";
import type { AzureFoundryDriverOptions } from "./azureFoundryDriver";
import type { ClaudeDriverOptions } from "./claudeDriver";
import type { CodexDriverOptions } from "./codexDriver";
import type { OhMyPiDriverOptions } from "./ohMyPiDriver";
import type { OllamaDriverOptions } from "./ollamaDriver";
import type { OpenAiCompatibleDriverOptions } from "./openAiCompatibleDriver";
import type { OpenCodeDriverOptions } from "./openCodeDriver";
import type { PiDriverOptions } from "./piDriver";
import type { OpenCodeProcessPort } from "./openCodeProcess";
import type { OllamaFetch } from "./ollamaEndpoint";
import type { PiProcessPort } from "./piProcess";
import {
  ProviderDriverConfigurationError,
  makeProviderDriver,
  type ProviderDriverFactoryOptions,
  openCodexAccountEnvironment,
} from "./providerDriverFactory";
import { ProviderRuntimeRegistry } from "./providerRuntimeRegistry";

const acpDriverBuilds = vi.hoisted(() => ({ options: [] as Array<AcpDriverOptions> }));
vi.mock("./acpDriver", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./acpDriver")>();
  return {
    ...actual,
    makeAcpDriver: (options: AcpDriverOptions) => {
      acpDriverBuilds.options.push(options);
      return actual.makeAcpDriver(options);
    },
  };
});

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000061");
const timestamp = "2026-07-16T10:00:00.000Z";

describe("bundled provider-driver plugins", () => {
  it("registers every discovery descriptor as a provider-driver plugin", () => {
    // An added ACP agent is never discovered: the person adds it from the
    // ACP registry or as their own command.
    expect(
      bundledProviderDriverPlugins()
        .map((plugin) => plugin.driverKind)
        .filter((kind) => kind !== "acp-agent")
        .sort(),
    ).toEqual(DISCOVERY_DESCRIPTORS.map((descriptor) => descriptor.driverKind).sort());
  });

  it("keeps ACP vendors on the host ACP stack", () => {
    expect(
      bundledProviderDriverPlugins()
        .filter((plugin) => isAcpHostProfileDriver(plugin.driverKind))
        .map((plugin) => plugin.driverKind),
    ).toEqual([
      "kilo",
      "devin",
      "mistral-vibe",
      "kimi-code",
      "grok",
      "goose",
      "glm",
      "gemini",
      "copilot",
      "cline",
      "qwen",
      "fx",
      "antigravity",
      "acp-agent",
    ]);
  });
});

describe("driver runtime registries", () => {
  it("give no driver a way to write the host's Verify tools record", () => {
    // Checked by the typechecker: a driver that could write the record would
    // admit Octant's tools for a model no person verified.
    expectTypeOf<OpenAiCompatibleDriverOptions["runtimeRegistry"]>().not.toHaveProperty(
      "setVerifiedToolModels",
    );
    expectTypeOf<AnthropicCompatibleDriverOptions["runtimeRegistry"]>().not.toHaveProperty(
      "setVerifiedToolModels",
    );
    expectTypeOf<AzureFoundryDriverOptions["runtimeRegistry"]>().not.toHaveProperty(
      "setVerifiedToolModels",
    );
    expectTypeOf<OllamaDriverOptions["runtimeRegistry"]>().not.toHaveProperty(
      "setVerifiedToolModels",
    );
    expectTypeOf<ClaudeDriverOptions["runtimeRegistry"]>().not.toHaveProperty(
      "setVerifiedToolModels",
    );
    expectTypeOf<CodexDriverOptions["runtimeRegistry"]>().not.toHaveProperty(
      "setVerifiedToolModels",
    );
    expectTypeOf<AcpDriverOptions["runtimeRegistry"]>().not.toHaveProperty("setVerifiedToolModels");
    expectTypeOf<OpenCodeDriverOptions["runtimeRegistry"]>().not.toHaveProperty(
      "setVerifiedToolModels",
    );
    expectTypeOf<PiDriverOptions["runtimeRegistry"]>().not.toHaveProperty("setVerifiedToolModels");
    expectTypeOf<OhMyPiDriverOptions["runtimeRegistry"]>().not.toHaveProperty(
      "setVerifiedToolModels",
    );
  });

  it("excludes host-internal lifecycle accounting from driver runtime registries and accepts the public SDK lifecycle port", () => {
    expectTypeOf<ClaudeDriverOptions["runtimeRegistry"]>().not.toHaveProperty("beginActiveSession");
    expectTypeOf<ClaudeDriverOptions["runtimeRegistry"]>().not.toHaveProperty(
      "setObservedProcessState",
    );
    expectTypeOf<AcpDriverOptions["runtimeRegistry"]>().not.toHaveProperty("beginActiveSession");
    expectTypeOf<AcpDriverOptions["runtimeRegistry"]>().not.toHaveProperty(
      "setObservedProcessState",
    );
    expectTypeOf<PiDriverOptions["runtimeRegistry"]>().not.toHaveProperty("beginActiveSession");
    expectTypeOf<PiDriverOptions["runtimeRegistry"]>().not.toHaveProperty(
      "setObservedProcessState",
    );
    expectTypeOf<ClaudeDriverOptions["runtimeLifecycle"]>().toEqualTypeOf<
      ProviderRuntimeLifecyclePort | undefined
    >();
    expectTypeOf<AcpDriverOptions["runtimeLifecycle"]>().toEqualTypeOf<
      ProviderRuntimeLifecyclePort | undefined
    >();
    expectTypeOf<PiDriverOptions["runtimeLifecycle"]>().toEqualTypeOf<
      ProviderRuntimeLifecyclePort | undefined
    >();
  });
});

describe("makeProviderDriver", () => {
  it.each(["opencode", "codex", "claude", "pi", "kilo", "devin"] as const)(
    "builds a Windows %s driver, leaving each confined launch to refuse on its own",
    (kind) => {
      vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
      try {
        expect(() => makeProviderDriver(provider(kind), factoryFixture().options)).not.toThrow();
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it("selects the OpenCode process only for an OpenCode instance", async () => {
    const fixture = factoryFixture();
    const driver = makeProviderDriver(provider("opencode"), fixture.options);

    await expect(runProbe(driver)).rejects.toThrow(/OpenCode process selected/);
    expect(fixture.openCodeStart).toHaveBeenCalledOnce();
    expect(fixture.codexStart).not.toHaveBeenCalled();
  });

  it("uses the beta OpenCode catalog process for provider discovery", async () => {
    const fixture = factoryFixture();
    const driver = makeProviderDriver(provider("opencode", "/missing/opencode2"), fixture.options);

    await expect(runProbe(driver)).rejects.toThrow(/OpenCode process selected/);
    expect(fixture.openCodeStart).toHaveBeenCalledOnce();
    expect(fixture.acpStart).not.toHaveBeenCalled();
  });

  it("keeps mixed-case Google account IDs distinct on case-insensitive volumes", async () => {
    const launchHome = async (id: string) => {
      const fixture = factoryFixture();
      const account = decodeProviderInstance({
        ...provider("codex"),
        id,
        driverKind: "antigravity",
        configuration: {
          kind: "antigravity-acp",
          binaryPath: "/opt/tools/agy",
          authentication: "isolated-google",
        },
      });
      await expect(
        Effect.runPromise(
          Effect.scoped(
            makeProviderDriver(account, fixture.options).probe({ instanceId: account.id }),
          ),
        ),
      ).rejects.toThrow(/ACP process selected/);
      const launch = fixture.acpStart.mock.calls[0]?.[0] as AcpProcessStartInput;
      return launch.managedHome.toLowerCase();
    };
    const id = "80000000-0000-4000-8000-0000000000c1";
    expect(await launchHome(id)).not.toBe(await launchHome(id.toUpperCase()));
  });

  it("uses only the isolated Google profile on probe and never exposes the computer's personal quota", async () => {
    const f = factoryFixture();
    const account = decodeProviderInstance({
      ...provider("codex"),
      driverKind: "antigravity",
      configuration: {
        kind: "antigravity-acp",
        binaryPath: "/opt/tools/agy",
        authentication: "isolated-google",
      },
    });
    const driver = makeProviderDriver(account, f.options);
    expect(driver.contextFacts?.observeServiceLimits).toBeUndefined();
    expect(driver.contextFacts?.limitsCapture).toBeUndefined();
    await expect(runProbe(driver)).rejects.toThrow(/ACP process selected/);
    const launch = f.acpStart.mock.calls[0]?.[0] as AcpProcessStartInput;
    expect(launch.profile.process.hostAuthentication).toBeUndefined();
    expect(launch.profile.process.readsLoginKeychain).not.toBe(true);
    expect(launch.managedHome).toMatch(
      new RegExp(`^/managed/antigravity/${instanceId}/google-[a-f0-9]+$`, "u"),
    );
    for (const strict of [false, true]) {
      const home = launch.managedHome;
      const environment = sanitizeAcpEnvironment(
        launch.profile,
        {
          HOME: "/personal",
          GEMINI_HOME: "/personal",
          GEMINI_API_KEY: "host",
          GOOGLE_APPLICATION_CREDENTIALS: "host",
          AGY_ADC_AUTH: "true",
          GOOGLE_CLOUD_PROJECT: "host",
          AGY_ACP_FORCE_FILE_STORAGE: "0",
          AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "false",
        },
        { managedHome: home, strict },
      );
      expect(environment).toMatchObject({
        HOME: home,
        USERPROFILE: home,
        GEMINI_HOME: `${home}/.gemini`,
        AGY_ACP_FORCE_FILE_STORAGE: "1",
        AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true",
      });
      for (const name of [
        "GEMINI_API_KEY",
        "GOOGLE_APPLICATION_CREDENTIALS",
        "GOOGLE_CLOUD_PROJECT",
        "AGY_ADC_AUTH",
      ])
        expect(environment[name]).toBeUndefined();
    }
  });

  it("excludes profile-relocating and ambient credential variables from every separate ACP account launch", async () => {
    const isolatedKinds = ACP_AGENT_KINDS.filter((kind) =>
      acpAgentProfile(kind).authentication.includes("isolated-account"),
    );
    expect(isolatedKinds).toContain("goose");

    const perKindDisallowed: Readonly<Record<AcpAgentKind, ReadonlyArray<string>>> = {
      kilo: [
        "KILO_CONFIG",
        "KILO_DATA_DIR",
        "KILO_API_KEY",
        "KILO_CLI_UTS_ENVIRONMENT",
        "KILO_TEST_HOME",
      ],
      devin: ["DEVIN_SESSIONS_DIR", "DEVIN_CONFIG_DIR", "DEVIN_API_KEY", "WINDSURF_API_KEY"],
      "mistral-vibe": ["MISTRAL_API_KEY"],
      "kimi-code": [
        "KIMI_SHARE_DIR",
        "KIMI_API_KEY",
        "KIMI_CODE_BASE_URL",
        "KIMI_MODEL_API_KEY",
        "KIMI_MODEL_NAME",
        "KIMI_OAUTH_HOST",
      ],
      grok: [
        "XAI_API_KEY",
        "GROK_API_KEY",
        "GROK_AUTH_PROVIDER_COMMAND",
        "GROK_OIDC_ISSUER",
        "GROK_OIDC_CLIENT_ID",
      ],
      goose: ["GOOSE_PATH_ROOT", "goose_path_root"],
      glm: ["Z_AI_API_KEY", "GLM_API_KEY"],
      gemini: [
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
        "GOOGLE_APPLICATION_CREDENTIALS",
        "GEMINI_CLI_SYSTEM_SETTINGS_PATH",
      ],
      copilot: ["COPILOT_GITHUB_TOKEN"],
      cline: ["CLINE_DIR", "CLINE_API_KEY"],
      qwen: ["QWEN_RUNTIME_DIR", "OPENAI_API_KEY", "DASHSCOPE_API_KEY"],
      fx: ["AI_GATEWAY_API_KEY"],
      antigravity: ["GEMINI_API_KEY"],
    };

    const hostileHostEnvironment: NodeJS.ProcessEnv = {
      PATH: "/usr/bin",
      HOME: "/personal",
      USERPROFILE: "/personal",
      XDG_CONFIG_HOME: "/personal/.config",
      XDG_DATA_HOME: "/personal/.local/share",
      XDG_STATE_HOME: "/personal/.local/state",
      XDG_CACHE_HOME: "/personal/.cache",
      GH_TOKEN: "person-gh-token",
      GOOSE_PATH_ROOT: "/personal/goose-root",
      goose_path_root: "/personal/goose-root-lower",
      DEVIN_SESSIONS_DIR: "/personal/devin-sessions",
      DEVIN_CONFIG_DIR: "/personal/devin-config",
      DEVIN_API_KEY: "host-devin-key",
      WINDSURF_API_KEY: "host-windsurf-key",
      KILO_CONFIG: "/personal/kilo.json",
      KILO_CONFIG_DIR: "/personal/kilo-config",
      KILO_DATA_DIR: "/personal/kilo-data",
      KILO_API_KEY: "host-kilo-key",
      KIMI_CODE_HOME: "/personal/.kimi-code",
      KIMI_SHARE_DIR: "/personal/.kimi-share",
      KIMI_API_KEY: "host-kimi-key",
      GROK_HOME: "/personal/.grok",
      XAI_API_KEY: "host-xai-key",
      GROK_API_KEY: "host-grok-key",
      GROK_AUTH_PROVIDER_COMMAND: "host-command",
      GROK_OIDC_ISSUER: "host-issuer",
      GROK_OIDC_CLIENT_ID: "host-client-id",
      KILO_CLI_UTS_ENVIRONMENT: "host-env",
      KILO_TEST_HOME: "/personal/kilo",
      KIMI_CODE_BASE_URL: "https://example.com",
      KIMI_MODEL_API_KEY: "host-key",
      KIMI_MODEL_NAME: "host-model",
      KIMI_OAUTH_HOST: "https://example.com",
      ACP_GLM_SESSION_DIR: "/personal/glm-sessions",
      Z_AI_API_KEY: "host-zai-key",
      GLM_API_KEY: "host-glm-key",
      GEMINI_CLI_HOME: "/personal",
      GEMINI_API_KEY: "host-gemini-key",
      GOOGLE_API_KEY: "host-google-key",
      GOOGLE_APPLICATION_CREDENTIALS: "/personal/adc.json",
      GEMINI_CLI_SYSTEM_SETTINGS_PATH: "/personal/gemini-settings.json",
      COPILOT_HOME: "/personal/.copilot",
      COPILOT_GITHUB_TOKEN: "host-copilot-token",
      CLINE_DATA_DIR: "/personal/.cline/data",
      CLINE_DIR: "/personal/.cline",
      CLINE_API_KEY: "host-cline-key",
      QWEN_HOME: "/personal/.qwen",
      QWEN_RUNTIME_DIR: "/personal/.qwen-runtime",
      OPENAI_API_KEY: "host-openai-key",
      DASHSCOPE_API_KEY: "host-dashscope-key",
    };

    for (const kind of isolatedKinds) {
      const f = factoryFixture();
      const account = decodeProviderInstance({
        ...provider("codex"),
        driverKind: kind,
        configuration: {
          kind: acpAgentConfigurationKind(kind),
          binaryPath: `/opt/tools/${acpAgentProfile(kind).executable}`,
          authentication: "isolated-account",
        },
      });
      const driver = makeProviderDriver(account, f.options);
      await expect(runProbe(driver)).rejects.toThrow(/ACP process selected/);
      const launch = f.acpStart.mock.calls[0]?.[0] as AcpProcessStartInput;
      expect(launch.profile.process.hostAuthentication, kind).toBeUndefined();
      expect(launch.profile.process.readsLoginKeychain, kind).toBe(false);
      expect(launch.profile.process.sessionsFollowHome, kind).toBe(true);
      expect(
        acpRunsOnOwnHome({
          profile: launch.profile,
          mode: "code",
          executionPolicy: "full-access",
          strict: false,
          nativeSetup: {
            subagents: true,
            webTools: true,
            skills: true,
            toolServers: true,
            hooks: true,
            projectCode: true,
          },
        }),
        kind,
      ).toBe(false);

      const home = launch.managedHome;
      expect(home, kind).toMatch(
        new RegExp(`^/managed/${kind}/${instanceId}/account-[a-f0-9]+$`, "u"),
      );

      for (const strict of [false, true]) {
        const environment = sanitizeAcpEnvironment(launch.profile, hostileHostEnvironment, {
          managedHome: home,
          strict,
        });
        expect(environment.HOME, `${kind} strict=${String(strict)}`).toBe(home);
        expect(environment.USERPROFILE, `${kind} strict=${String(strict)}`).toBe(home);
        expect(environment.XDG_CONFIG_HOME, `${kind} strict=${String(strict)}`).toBe(
          `${home}/.config`,
        );
        expect(environment.XDG_DATA_HOME, `${kind} strict=${String(strict)}`).toBe(
          `${home}/.local/share`,
        );
        for (const disallowed of perKindDisallowed[kind]) {
          expect(environment[disallowed], `${kind} ${disallowed}`).toBeUndefined();
        }
        if (kind === "grok") expect(environment.GROK_HOME).toBe(`${home}/.grok`);
        if (kind === "cline") expect(environment.CLINE_DATA_DIR).toBe(`${home}/.cline/data`);
        if (kind === "qwen") expect(environment.QWEN_HOME).toBe(`${home}/.qwen`);
        if (kind === "copilot") expect(environment.COPILOT_HOME).toBe(`${home}/.copilot`);
        if (kind === "kimi-code") expect(environment.KIMI_CODE_HOME).toBe(`${home}/.kimi-code`);
        if (kind === "gemini") expect(environment.GEMINI_CLI_HOME).toBe(home);
        if (kind === "glm")
          expect(environment.ACP_GLM_SESSION_DIR).toBe(
            `${home}/.local/state/glm-acp-agent/sessions`,
          );
        if (kind === "kilo") expect(environment.KILO_CONFIG_DIR).toBe(`${home}/config`);
        if (!strict)
          expect(environment.GH_TOKEN, `${kind} preserves GH_TOKEN`).toBe("person-gh-token");
      }
    }
  });

  it.each([undefined, "provider-owned", "api-key", "agent-platform", "isolated-google"])(
    "offers the shared CLI's Google login only for personal Antigravity accounts (%s)",
    (authentication) => {
      const instance = decodeProviderInstance({
        ...provider("codex"),
        driverKind: "antigravity",
        configuration: {
          kind: "antigravity-acp",
          binaryPath: "/opt/tools/agy",
          ...(authentication === undefined ? {} : { authentication }),
          ...(authentication === "agent-platform"
            ? { googleCloud: { project: "octant-test", location: "global" } }
            : {}),
        },
      });
      const driver = makeProviderDriver(instance, {
        ...factoryFixture().options,
        acpProcess: makeAcpProcessLive(),
      });
      const personal = authentication === undefined || authentication === "provider-owned";
      const login = personal || authentication === "isolated-google";
      expect(driver.beginAuthentication !== undefined).toBe(login);
      expect(driver.completeAuthentication !== undefined).toBe(login);
      expect(driver.cancelAuthentication !== undefined).toBe(login);
      expect(driver.signOutCli !== undefined).toBe(personal);
    },
  );

  it("prepares sign-in in the same isolated home as the probe and never falls back to the personal login", async () => {
    const f = factoryFixture();
    const instance = decodeProviderInstance({
      ...provider("codex"),
      driverKind: "antigravity",
      configuration: {
        kind: "antigravity-acp",
        binaryPath: "/opt/tools/agy",
        authentication: "isolated-google",
      },
    });
    // A process port without this capability cannot offer a shared command.
    expect(makeProviderDriver(instance, f.options).beginAuthentication).toBeUndefined();
    const prepare = vi.fn(() =>
      Effect.fail({ category: "unavailable" as const, message: "No isolated login." }),
    );
    const driver = makeProviderDriver(instance, {
      ...f.options,
      acpProcess: { start: f.acpStart as AcpProcessPort["start"], prepareAccountSignIn: prepare },
    });
    await expect(runProbe(driver)).rejects.toThrow(/ACP process selected/);
    const launch = f.acpStart.mock.calls[0]?.[0] as AcpProcessStartInput;
    if (!driver.beginAuthentication) throw new Error("Expected a separate account login.");
    await expect(
      Effect.runPromise(Effect.scoped(driver.beginAuthentication({ instanceId, remote: true }))),
    ).rejects.toMatchObject({ category: "unavailable" });
    expect(prepare).toHaveBeenCalledWith({
      kind: "antigravity",
      binaryPath: "/opt/tools/agy",
      managedHome: launch.managedHome,
    });
    expect(driver.signOutCli).toBeUndefined();
  });

  it("exposes Settings sign-in, logout, and plan usage for Grok Build subscription and isolated accounts", async () => {
    const f = factoryFixture();
    const build = (authentication: "subscription" | "isolated-account" | "api-key") =>
      decodeProviderInstance({
        ...provider("codex"),
        driverKind: "grok",
        configuration: {
          kind: "grok-acp",
          binaryPath: "/opt/tools/grok",
          authentication,
        },
      });
    const prepare = vi.fn(() =>
      Effect.fail({ category: "unavailable" as const, message: "No isolated login." }),
    );
    const prepareUsage = vi.fn(() =>
      Effect.fail({ category: "unavailable" as const, message: "No usage." }),
    );
    const options = {
      ...f.options,
      acpProcess: {
        start: f.acpStart as AcpProcessPort["start"],
        prepareAccountSignIn: prepare,
        prepareGrokPlanUsage: prepareUsage,
      },
    };

    const subscriptionDriver = makeProviderDriver(build("subscription"), options);
    expect(subscriptionDriver.beginAuthentication).toBeDefined();
    expect(subscriptionDriver.signOutCli).toBeDefined();
    expect(subscriptionDriver.contextFacts).toBeDefined();
    expect(prepareUsage).toHaveBeenCalledWith(
      expect.objectContaining({ binaryPath: "/opt/tools/grok", isolated: false }),
    );

    const apiKeyDriver = makeProviderDriver(build("api-key"), options);
    expect(apiKeyDriver.beginAuthentication).toBeUndefined();
    expect(apiKeyDriver.signOutCli).toBeUndefined();
    expect(apiKeyDriver.contextFacts).toBeDefined();

    prepareUsage.mockClear();
    const separate = build("isolated-account");
    const separateDriver = makeProviderDriver(separate, options);
    expect(makeProviderDriver(separate, f.options).beginAuthentication).toBeUndefined();
    expect(makeProviderDriver(separate, f.options).contextFacts).toBeDefined();
    expect(separateDriver.signOutCli).toBeUndefined();
    expect(separateDriver.contextFacts).toBeDefined();
    expect(prepareUsage).toHaveBeenCalledWith(
      expect.objectContaining({ binaryPath: "/opt/tools/grok", isolated: true }),
    );
    // Even without browser sign-in preparation (such as on Windows), isolated
    // accounts stay isolated and never fall through to shared login or usage.
    prepareUsage.mockClear();
    const noSignInIsolated = makeProviderDriver(separate, {
      ...f.options,
      acpProcess: {
        start: f.acpStart as AcpProcessPort["start"],
        prepareGrokPlanUsage: prepareUsage,
      },
    });
    expect(noSignInIsolated.beginAuthentication).toBeUndefined();
    expect(noSignInIsolated.signOutCli).toBeUndefined();
    expect(prepareUsage).toHaveBeenCalledWith(
      expect.objectContaining({ binaryPath: "/opt/tools/grok", isolated: true }),
    );
    const allowed = process.platform === "linux" || process.platform === "darwin";
    expect(Boolean(separateDriver.beginAuthentication)).toBe(allowed);
    if (allowed) {
      await expect(runProbe(separateDriver)).rejects.toThrow(/ACP process selected/);
      const launch = f.acpStart.mock.calls[0]?.[0] as AcpProcessStartInput;
      expect(prepare).toHaveBeenCalledExactlyOnceWith({
        kind: "grok",
        binaryPath: "/opt/tools/grok",
        managedHome: launch.managedHome,
      });
    }
  });

  it.each([
    "kimi-code",
    "devin",
    "kilo",
    "copilot",
    "goose",
    "gemini",
    "cline",
    "qwen",
    "glm",
  ] as const)(
    "exposes only the supported separate %s login and never the personal login",
    async (kind) => {
      const f = factoryFixture();
      const build = (authentication: string) =>
        decodeProviderInstance({
          ...provider("codex"),
          driverKind: kind,
          configuration: {
            kind: acpAgentConfigurationKind(kind),
            binaryPath: "/opt/tools/agent",
            authentication,
          },
        });
      const prepare = vi.fn(() =>
        Effect.fail({ category: "unavailable" as const, message: "No isolated login." }),
      );
      const options = {
        ...f.options,
        acpProcess: { start: f.acpStart as AcpProcessPort["start"], prepareAccountSignIn: prepare },
      };
      const separate = build("isolated-account");
      const driver = makeProviderDriver(separate, options);
      expect(makeProviderDriver(separate, f.options).beginAuthentication).toBeUndefined();
      expect(
        makeProviderDriver(build(kind === "devin" ? "subscription" : "provider-owned"), options)
          .beginAuthentication,
      ).toBeUndefined();
      const allowed =
        (process.platform === "linux" || process.platform === "darwin") &&
        (kind === "kimi-code" ||
          kind === "devin" ||
          (kind === "kilo" && process.platform === "linux"));
      expect(Boolean(driver.beginAuthentication)).toBe(allowed);
      expect(driver.signOutCli).toBeUndefined();
      if (allowed) {
        await expect(runProbe(driver)).rejects.toThrow(/ACP process selected/);
        const launch = f.acpStart.mock.calls[0]?.[0] as AcpProcessStartInput;
        expect(prepare).toHaveBeenCalledExactlyOnceWith({
          kind,
          binaryPath: "/opt/tools/agent",
          managedHome: launch.managedHome,
        });
      } else expect(prepare).not.toHaveBeenCalled();
    },
  );

  it("reads Antigravity quota after a refusal only for the personal Google sign-in", () => {
    const build = (driverKind: "antigravity" | "kimi-code", authentication?: string) => {
      acpDriverBuilds.options.length = 0;
      const account = decodeProviderInstance({
        ...provider("codex"),
        driverKind,
        configuration:
          driverKind === "antigravity"
            ? {
                kind: "antigravity-acp",
                binaryPath: "/opt/tools/agy",
                ...(authentication === undefined ? {} : { authentication }),
                ...(authentication === "agent-platform"
                  ? { googleCloud: { project: "octant-test", location: "global" } }
                  : {}),
              }
            : { kind: "kimi-code-acp", binaryPath: "/opt/tools/kimi" },
      });
      makeProviderDriver(account, factoryFixture().options);
      return acpDriverBuilds.options.at(-1)?.usageLimitAfterRefusal;
    };
    expect(build("antigravity")).toBeTypeOf("function");
    expect(build("antigravity", "provider-owned")).toBeTypeOf("function");
    for (const authentication of ["api-key", "agent-platform", "isolated-google"])
      expect(build("antigravity", authentication)).toBeUndefined();
    expect(build("kimi-code")).toBeUndefined();
  });

  it("selects the Codex process only for a Codex instance", async () => {
    const fixture = factoryFixture();
    const driver = makeProviderDriver(provider("codex"), fixture.options);

    await expect(runProbe(driver)).rejects.toThrow(/Codex process selected/);
    expect(fixture.codexStart).toHaveBeenCalledOnce();
    expect(fixture.openCodeStart).not.toHaveBeenCalled();
  });

  it("refuses to construct a Codex driver without the account snapshot", () => {
    const fixture = factoryFixture();
    const { codexInstances: _ignored, ...withoutSnapshot } = fixture.options;

    expect(() => makeProviderDriver(provider("codex"), withoutSnapshot)).toThrowError(
      ProviderDriverConfigurationError,
    );
    expect(fixture.codexStart).not.toHaveBeenCalled();
  });

  it("refuses a replayed secondary Codex account that still lacks its own home", () => {
    const fixture = factoryFixture();
    const owner = provider("codex");
    const secondary = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000062",
      displayName: "Codex secondary",
      driverKind: "codex",
      configuration: {
        kind: "codex-cli",
        binaryPath: "/missing/codex",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-16T11:00:00.000Z",
      updatedAt: "2026-07-16T11:00:00.000Z",
    });

    expect(() =>
      makeProviderDriver(secondary, { ...fixture.options, codexInstances: [owner, secondary] }),
    ).toThrow(/own home directory/);
    expect(fixture.codexStart).not.toHaveBeenCalled();
  });

  it("starts each Codex account as its own app-server with an isolated home", async () => {
    const fixture = factoryFixture();
    const extraId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000062");
    const extraHome = "/Users/test/.codex-accounts/80000000-0000-4000-8000-000000000062";
    const owner = provider("codex");
    const extra = decodeProviderInstance({
      id: extraId,
      displayName: "Codex work",
      driverKind: "codex",
      configuration: {
        kind: "codex-cli",
        binaryPath: "/missing/codex",
        codexHome: extraHome,
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-16T11:00:00.000Z",
      updatedAt: "2026-07-16T11:00:00.000Z",
    });
    const options = {
      ...fixture.options,
      codexInstances: [owner, extra],
      codexHostEnvironment: {
        PATH: "/usr/bin",
        CODEX_HOME: "/Users/test/.codex",
        OPENAI_API_KEY: "inherited-must-not-cross",
        CODEX_ACCESS_TOKEN: "inherited-must-not-cross",
        CODEX_API_KEY: "inherited-must-not-cross",
        AWS_BEARER_TOKEN_BEDROCK: "inherited-must-not-cross",
      },
    };

    await expect(runProbe(makeProviderDriver(owner, options))).rejects.toThrow(
      /Codex process selected/,
    );
    expect(fixture.codexStart).toHaveBeenCalledOnce();
    const ownerLaunch = fixture.codexStart.mock.calls[0]?.[0] as {
      readonly environment?: NodeJS.ProcessEnv;
    };
    expect(ownerLaunch.environment?.CODEX_HOME).toBe("/Users/test/.codex");
    expect(ownerLaunch.environment?.OPENAI_API_KEY).toBe("inherited-must-not-cross");
    expect(ownerLaunch.environment?.CODEX_ACCESS_TOKEN).toBe("inherited-must-not-cross");
    expect(ownerLaunch.environment?.CODEX_API_KEY).toBe("inherited-must-not-cross");
    expect(ownerLaunch.environment?.AWS_BEARER_TOKEN_BEDROCK).toBe("inherited-must-not-cross");

    fixture.codexStart.mockClear();
    await expect(
      Effect.runPromise(
        Effect.scoped(makeProviderDriver(extra, options).probe({ instanceId: extraId })),
      ),
    ).rejects.toThrow(/Codex process selected/);
    expect(fixture.codexStart).toHaveBeenCalledOnce();
    const extraLaunch = fixture.codexStart.mock.calls[0]?.[0] as {
      readonly environment?: NodeJS.ProcessEnv;
    };
    expect(extraLaunch.environment?.CODEX_HOME).toBe(extraHome);
    expect(extraLaunch.environment?.OPENAI_API_KEY).toBeUndefined();
    expect(extraLaunch.environment?.CODEX_HOME).not.toBe(ownerLaunch.environment?.CODEX_HOME);
  });

  it("injects only a broker-resolved Codex API key into that account's app-server", async () => {
    const fixture = factoryFixture();
    const owner = provider("codex");
    await expect(
      runProbe(
        makeProviderDriver(owner, {
          ...fixture.options,
          codexInstances: [owner],
          codexHostEnvironment: {
            PATH: "/usr/bin",
            OPENAI_API_KEY: "inherited-must-not-cross",
          },
          credentialResolver: {
            has: async () => true,
            resolve: async () => "broker-resolved-key",
          },
        }),
      ),
    ).rejects.toThrow(/Codex process selected/);
    const launch = fixture.codexStart.mock.calls[0]?.[0] as {
      readonly environment?: NodeJS.ProcessEnv;
    };
    expect(launch.environment?.OPENAI_API_KEY).toBe("broker-resolved-key");
    expect(launch.environment?.CODEX_ACCESS_TOKEN).toBeUndefined();
  });

  it("offers Settings sign-in for Codex and Claude subscription accounts and not for a Claude API key", () => {
    const fixture = factoryFixture();
    const apiKey = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000065",
      displayName: "Claude API key",
      driverKind: "claude",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/missing/claude",
        authentication: "api-key",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-16T11:00:00.000Z",
      updatedAt: "2026-07-16T11:00:00.000Z",
    });

    const codex = makeProviderDriver(provider("codex"), fixture.options);
    const claude = makeProviderDriver(provider("claude"), fixture.options);
    const keyed = makeProviderDriver(apiKey, { ...fixture.options, claudeInstances: [apiKey] });

    expect(codex.beginAuthentication).toBeTypeOf("function");
    expect(codex.completeAuthentication).toBeTypeOf("function");
    expect(claude.beginAuthentication).toBeTypeOf("function");
    expect(keyed.beginAuthentication).toBeUndefined();
  });

  it("selects the injected Claude ports only for a Claude instance", async () => {
    const fixture = factoryFixture();
    const driver = makeProviderDriver(provider("claude"), fixture.options);

    await expect(runProbe(driver)).rejects.toThrow(/Claude process selected/);
    expect(fixture.claudeProbeVersion).toHaveBeenCalledOnce();
    expect(fixture.codexStart).not.toHaveBeenCalled();
    expect(fixture.openCodeStart).not.toHaveBeenCalled();
  });

  it("refuses to construct a Claude driver without the account snapshot", () => {
    const fixture = factoryFixture();
    const { claudeInstances: _ignored, ...withoutSnapshot } = fixture.options;

    expect(() => makeProviderDriver(provider("claude"), withoutSnapshot)).toThrowError(
      ProviderDriverConfigurationError,
    );
    expect(fixture.claudeProbeVersion).not.toHaveBeenCalled();
  });

  it("refuses a replayed secondary Claude account that still lacks its own directory", () => {
    const fixture = factoryFixture();
    const owner = provider("claude");
    const secondary = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000062",
      displayName: "Claude secondary",
      driverKind: "claude",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/missing/claude",
        authentication: "subscription",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-16T11:00:00.000Z",
      updatedAt: "2026-07-16T11:00:00.000Z",
    });

    expect(() =>
      makeProviderDriver(secondary, { ...fixture.options, claudeInstances: [owner, secondary] }),
    ).toThrow(/own config directory/);
    expect(fixture.claudeProbeVersion).not.toHaveBeenCalled();
  });

  it("refuses the implicit Claude account when the host overlay is a relative directory", () => {
    const fixture = factoryFixture();
    const owner = provider("claude");
    expect(() =>
      makeProviderDriver(owner, {
        ...fixture.options,
        claudeInstances: [owner],
        claudeHostEnvironment: { CLAUDE_CONFIG_DIR: "relative-claude" },
      }),
    ).toThrow(/must be absolute/);
    expect(fixture.claudeProbeVersion).not.toHaveBeenCalled();
  });

  it("builds an isolated Claude driver when the host overlay is relative", () => {
    const fixture = factoryFixture();
    const isolated = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000063",
      displayName: "Claude isolated",
      driverKind: "claude",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/missing/claude",
        authentication: "subscription",
        configDirectory: "/tmp/octant-claude-isolated",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-16T11:00:00.000Z",
      updatedAt: "2026-07-16T11:00:00.000Z",
    });

    expect(() =>
      makeProviderDriver(isolated, {
        ...fixture.options,
        claudeInstances: [isolated],
        claudeHostEnvironment: { CLAUDE_CONFIG_DIR: "relative-claude" },
      }),
    ).not.toThrow();
  });

  it("builds a directory-less API-key Claude driver when the host overlay is relative", () => {
    const fixture = factoryFixture();
    const apiKey = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000064",
      displayName: "Claude API key",
      driverKind: "claude",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/missing/claude",
        authentication: "api-key",
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-16T11:00:00.000Z",
      updatedAt: "2026-07-16T11:00:00.000Z",
    });

    expect(() =>
      makeProviderDriver(apiKey, {
        ...fixture.options,
        claudeInstances: [apiKey],
        claudeHostEnvironment: { CLAUDE_SECURESTORAGE_CONFIG_DIR: "relative-secure" },
      }),
    ).not.toThrow();
  });

  it("refuses a Claude driver whose host overlay now matches another account directory", () => {
    const fixture = factoryFixture();
    const owner = provider("claude");
    const directory = "/tmp/octant-claude-peer-dir";
    const secondary = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000062",
      displayName: "Claude secondary",
      driverKind: "claude",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/missing/claude",
        authentication: "subscription",
        configDirectory: directory,
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-16T11:00:00.000Z",
      updatedAt: "2026-07-16T11:00:00.000Z",
    });
    const previous = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = directory;
    try {
      expect(() =>
        makeProviderDriver(owner, {
          ...fixture.options,
          claudeInstances: [owner, secondary],
          claudeHostEnvironment: { ...process.env },
        }),
      ).toThrow(/already uses that config directory/);
      expect(fixture.claudeProbeVersion).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) {
        delete process.env.CLAUDE_CONFIG_DIR;
      } else {
        process.env.CLAUDE_CONFIG_DIR = previous;
      }
    }
  });

  it("does not treat a resume overlay as the host Claude directory", async () => {
    const fixture = factoryFixture();
    const owner = provider("claude");
    const directory = "/tmp/octant-claude-overlay-dir";
    const secondary = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000062",
      displayName: "Claude secondary",
      driverKind: "claude",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/missing/claude",
        authentication: "subscription",
        configDirectory: directory,
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-07-16T11:00:00.000Z",
      updatedAt: "2026-07-16T11:00:00.000Z",
    });
    const previousConfig = process.env.CLAUDE_CONFIG_DIR;
    const previousSecure = process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
    delete process.env.CLAUDE_CONFIG_DIR;
    delete process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
    await snapshotClaudeHostEnvironment();
    process.env.CLAUDE_CONFIG_DIR = directory;
    try {
      expect(() =>
        makeProviderDriver(owner, { ...fixture.options, claudeInstances: [owner, secondary] }),
      ).not.toThrow();
    } finally {
      if (previousConfig === undefined) {
        delete process.env.CLAUDE_CONFIG_DIR;
      } else {
        process.env.CLAUDE_CONFIG_DIR = previousConfig;
      }
      if (previousSecure === undefined) {
        delete process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
      } else {
        process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = previousSecure;
      }
    }
  });

  it.each([
    ["kimi-code", "/missing/kimi"],
    ["mistral-vibe", "/missing/vibe-acp"],
    ["devin", "/missing/devin"],
    ["kilo", "/missing/kilo"],
  ] as const)(
    "selects the shared ACP process and per-kind managed home for %s",
    async (driverKind, binaryPath) => {
      const fixture = factoryFixture();
      const driver = makeProviderDriver(provider(driverKind), fixture.options);

      await expect(runProbe(driver)).rejects.toThrow(/ACP process selected/);
      expect(fixture.acpStart).toHaveBeenCalledWith({
        profile: expect.objectContaining({ kind: driverKind }),
        binaryPath,
        root: `/managed/${driverKind}/${instanceId}`,
        managedHome: `/managed/${driverKind}/${instanceId}`,
        mode: "chat",
        executionPolicy: "approval-gated",
        purpose: "probe",
        onProcessStarted: expect.any(Function),
      });
      expect(fixture.codexStart).not.toHaveBeenCalled();
      expect(fixture.openCodeStart).not.toHaveBeenCalled();
    },
  );

  it("attaches Vibe account-usage facts so remaining quota can be read", () => {
    const fixture = factoryFixture();
    const driver = makeProviderDriver(provider("mistral-vibe"), fixture.options);
    expect(driver.contextFacts?.observeServiceLimits).toBeTypeOf("function");
  });

  it.each([
    ["glm", "glm-acp", "/missing/glm"],
    ["gemini", "gemini-acp", "/missing/gemini"],
    ["cline", "cline-acp", "/missing/cline"],
    ["qwen", "qwen-acp", "/missing/qwen"],
  ] as const)(
    "reaches the ACP process for a provider-owned %s instance without consulting the credential broker",
    async (driverKind, configurationKind, binaryPath) => {
      const fixture = factoryFixture();
      const credentialResolver = {
        has: vi.fn(async () => true),
        resolve: vi.fn(async () => "secret-provider-key"),
      };
      const driver = makeProviderDriver(
        dualAuthCliInstance(driverKind, configurationKind, binaryPath, "provider-owned"),
        { ...fixture.options, credentialResolver },
      );

      await expect(runProbe(driver)).rejects.toThrow(/ACP process selected/);
      expect(credentialResolver.has).not.toHaveBeenCalled();
      expect(credentialResolver.resolve).not.toHaveBeenCalled();
      expect(fixture.acpStart).toHaveBeenCalledWith({
        profile: expect.objectContaining({ kind: driverKind }),
        binaryPath,
        root: `/managed/${driverKind}/${instanceId}`,
        managedHome: `/managed/${driverKind}/${instanceId}`,
        mode: "chat",
        executionPolicy: "approval-gated",
        purpose: "probe",
        onProcessStarted: expect.any(Function),
      });
      expect(fixture.acpStart.mock.calls[0]?.[0]).not.toHaveProperty("apiKey");
    },
  );

  it.each([
    ["glm", "glm-acp", "/missing/glm"],
    ["gemini", "gemini-acp", "/missing/gemini"],
    ["cline", "cline-acp", "/missing/cline"],
    ["qwen", "qwen-acp", "/missing/qwen"],
  ] as const)(
    "resolves a broker API key only for an explicit %s api-key instance",
    async (driverKind, configurationKind, binaryPath) => {
      const fixture = factoryFixture();
      const credentialResolver = {
        has: vi.fn(async () => true),
        resolve: vi.fn(async () => "secret-provider-key"),
      };
      const driver = makeProviderDriver(
        dualAuthCliInstance(driverKind, configurationKind, binaryPath, "api-key"),
        { ...fixture.options, credentialResolver },
      );

      await expect(runProbe(driver)).rejects.toThrow(/ACP process selected/);
      expect(credentialResolver.has).toHaveBeenCalledWith(instanceId);
      expect(credentialResolver.resolve).toHaveBeenCalledWith(instanceId);
      expect(fixture.acpStart).toHaveBeenCalledWith(
        expect.objectContaining({
          binaryPath,
          apiKey: "secret-provider-key",
        }),
      );
    },
  );

  it("selects the Pi process and managed home only for a Pi instance", async () => {
    const fixture = factoryFixture();
    const driver = makeProviderDriver(provider("pi"), fixture.options);

    await expect(runProbe(driver)).rejects.toThrow(/Pi process selected/);
    expect(fixture.piStart).toHaveBeenCalledWith(
      expect.objectContaining({
        binaryPath: "/missing/pi",
        root: `/managed/pi/${instanceId}`,
        piHome: `/managed/pi/${instanceId}`,
        mode: "chat",
        executionPolicy: "approval-gated",
        onProcessStarted: expect.any(Function),
      }),
    );
    expect(fixture.codexStart).not.toHaveBeenCalled();
    expect(fixture.openCodeStart).not.toHaveBeenCalled();
  });

  it("selects the native Ollama HTTP driver only for an Ollama instance", async () => {
    const fixture = factoryFixture();
    const driver = makeProviderDriver(provider("ollama"), fixture.options);

    await expect(runProbe(driver)).rejects.toThrow(/Ollama endpoint selected/);
    expect(fixture.ollamaFetch).toHaveBeenCalledWith(
      "http://127.0.0.1:11434/api/version",
      expect.objectContaining({ method: "GET", redirect: "manual" }),
    );
    expect(fixture.piStart).not.toHaveBeenCalled();
  });

  it.each(["openai-image", "gemini-native-image", "bfl-image", "ideogram-image"] as const)(
    "refuses to construct a chat driver for an %s image profile",
    (driverKind) => {
      const fixture = factoryFixture();
      const displayName =
        driverKind === "openai-image"
          ? "GPT Image"
          : driverKind === "gemini-native-image"
            ? "Gemini Image"
            : driverKind === "bfl-image"
              ? "FLUX"
              : "Ideogram";
      const configuration =
        driverKind === "openai-image"
          ? {
              kind: "openai-image-http" as const,
              modelAllowlist: ["gpt-image-2"],
              defaultModel: "gpt-image-2",
            }
          : driverKind === "gemini-native-image"
            ? {
                kind: "gemini-native-image-http" as const,
                modelAllowlist: ["gemini-3.1-flash-image"],
                defaultModel: "gemini-3.1-flash-image",
              }
            : driverKind === "bfl-image"
              ? {
                  kind: "bfl-image-http" as const,
                  modelAllowlist: ["flux-pro-1.1"],
                  defaultModel: "flux-pro-1.1",
                }
              : {
                  kind: "ideogram-image-http" as const,
                  modelAllowlist: ["ideogram-v3"],
                  defaultModel: "ideogram-v3",
                };
      const instance = decodeProviderInstance({
        id: instanceId,
        displayName,
        driverKind,
        configuration,
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
      });

      expect(() => makeProviderDriver(instance, fixture.options)).toThrowError(
        ProviderDriverConfigurationError,
      );
      expect(fixture.openCodeStart).not.toHaveBeenCalled();
      expect(fixture.codexStart).not.toHaveBeenCalled();
    },
  );

  it.each(["opencode", "codex", "claude", "pi", "kilo", "devin", "ollama"] as const)(
    "agrees with the shared rule on whether %s keeps the conversation itself",
    (kind) => {
      // The renderer's picker reads providerKeepsConversation to know which
      // switches a started text or folder thread can take; it must say what the
      // driver the host actually builds says.
      const driver = makeProviderDriver(provider(kind), factoryFixture().options);
      expect(driver.conversationOwnership === "provider").toBe(providerKeepsConversation(kind));
    },
  );

  it("builds a driver that can bring a session over for every provider the shared rule says copies one between accounts", () => {
    // The window reads providerCopiesSessionBetweenAccounts to say, before a
    // thread moved to another account sends, whether its session may come
    // along. The host's carrier keeps the text handoff for every kind the rule
    // does not name, so the rule only has to hold for the kinds it names:
    // each must build a driver that can carry. A kind added to the rule
    // without a fixture here fails until one is written.
    const fixtures: Partial<Record<ProviderDriverKind, ProviderInstance>> = {
      claude: provider("claude"),
    };
    // The Claude driver offers its sessions only where the SDK can list them.
    const unused = () =>
      Effect.fail({ category: "unavailable" as const, message: "Not used here." });
    const named = ProviderDriverKind.literals.filter(providerCopiesSessionBetweenAccounts);
    expect(named).toContain("claude");
    for (const kind of named) {
      const instance = fixtures[kind];
      if (instance === undefined) throw new Error(`Add a ${kind} account fixture to this test.`);
      const driver = makeProviderDriver(instance, {
        ...factoryFixture().options,
        claudeSdk: {
          openQuery: unused,
          findSession: unused,
          listSessions: () => Effect.succeed([]),
        },
      });
      expect(driver.nativeSessions?.carry, kind).toBeDefined();
    }
  });

  it("fails closed for an impossible provider kind", () => {
    const fixture = factoryFixture();
    const impossible = {
      ...provider("opencode"),
      driverKind: "unknown",
    } as unknown as ProviderInstance;

    expect(() => makeProviderDriver(impossible, fixture.options)).toThrowError(
      ProviderDriverConfigurationError,
    );
    try {
      makeProviderDriver(impossible, fixture.options);
    } catch (error) {
      expect(error).toMatchObject({
        failure: {
          category: "invalid-configuration",
          message: "Provider driver configuration is invalid.",
        },
      });
    }
    expect(fixture.openCodeStart).not.toHaveBeenCalled();
    expect(fixture.codexStart).not.toHaveBeenCalled();
  });
});

function factoryFixture(): {
  readonly options: ProviderDriverFactoryOptions;
  readonly openCodeStart: ReturnType<typeof vi.fn>;
  readonly codexStart: ReturnType<typeof vi.fn>;
  readonly claudeProbeVersion: ReturnType<typeof vi.fn>;
  readonly acpStart: ReturnType<typeof vi.fn>;
  readonly piStart: ReturnType<typeof vi.fn>;
  readonly ollamaFetch: ReturnType<typeof vi.fn>;
} {
  const openCodeStart = vi.fn(() =>
    Effect.fail({ category: "unavailable" as const, message: "OpenCode process selected." }),
  );
  const codexStart = vi.fn(() =>
    Effect.fail({ category: "unavailable" as const, message: "Codex process selected." }),
  );
  const claudeProbeVersion = vi.fn(() =>
    Effect.fail({ category: "unavailable" as const, message: "Claude process selected." }),
  );
  const acpStart = vi.fn(() =>
    Effect.fail({ category: "unavailable" as const, message: "ACP process selected." }),
  );
  const piStart = vi.fn(() =>
    Effect.fail({ category: "unavailable" as const, message: "Pi process selected." }),
  );
  const ollamaFetch = vi.fn<OllamaFetch>(async () => {
    throw { category: "unavailable", message: "Ollama endpoint selected." };
  });
  const options = {
    runtimeRegistry: new ProviderRuntimeRegistry(),
    openCodeProcess: { start: openCodeStart } as OpenCodeProcessPort,
    codexProcess: { start: codexStart } as CodexProcessPort,
    claudeProcess: {
      probeVersion: claudeProbeVersion,
      forget: () => undefined,
    } as unknown as ClaudeProcessPort,
    acpProcess: { start: acpStart } as unknown as AcpProcessPort,
    acpHome: (kind: string, id: typeof instanceId) => `/managed/${kind}/${id}`,
    piProcess: { start: piStart } as unknown as PiProcessPort,
    piHome: (id: typeof instanceId) => `/managed/pi/${id}`,
    ollamaFetch,
    claudeSdk: {} as ClaudeAgentSdkPort,
    claudeResumeIdentityPort: {
      lookup: async () => undefined,
      put: async () => undefined,
      remove: async () => undefined,
    },
    isProjectConfinedPath: (root: string, path: string) => path.startsWith(`${root}/`),
    permissionPersistence: () => "current-session" as const,
    claudeInstances: [provider("claude")],
    codexInstances: [provider("codex")],
  } as unknown as ProviderDriverFactoryOptions;
  return {
    openCodeStart,
    codexStart,
    claudeProbeVersion,
    acpStart,
    piStart,
    ollamaFetch,
    options,
  };
}

function provider(
  driverKind:
    | "opencode"
    | "codex"
    | "claude"
    | "kimi-code"
    | "mistral-vibe"
    | "devin"
    | "kilo"
    | "pi"
    | "ollama",
  binaryPath = `/missing/${driverKind}`,
): ProviderInstance {
  return decodeProviderInstance({
    id: instanceId,
    displayName:
      driverKind === "opencode"
        ? "OpenCode local"
        : driverKind === "codex"
          ? "Codex local"
          : driverKind === "claude"
            ? "Claude local"
            : driverKind === "kimi-code"
              ? "Kimi local"
              : driverKind === "mistral-vibe"
                ? "Mistral Vibe local"
                : driverKind === "devin"
                  ? "Devin local"
                  : driverKind === "kilo"
                    ? "Kilo local"
                    : driverKind === "pi"
                      ? "Pi local"
                      : "Ollama local",
    driverKind,
    configuration:
      driverKind === "opencode"
        ? { kind: "opencode-cli", binaryPath }
        : driverKind === "codex"
          ? { kind: "codex-cli", binaryPath: "/missing/codex" }
          : driverKind === "claude"
            ? {
                kind: "claude-agent-sdk",
                binaryPath: "/missing/claude",
                authentication: "subscription",
              }
            : driverKind === "kimi-code"
              ? { kind: "kimi-code-acp", binaryPath: "/missing/kimi" }
              : driverKind === "mistral-vibe"
                ? {
                    kind: "mistral-vibe-acp",
                    binaryPath: "/missing/vibe-acp",
                    authentication: "subscription",
                  }
                : driverKind === "devin"
                  ? {
                      kind: "devin-acp",
                      binaryPath: "/missing/devin",
                      authentication: "subscription",
                    }
                  : driverKind === "kilo"
                    ? { kind: "kilo-acp", binaryPath: "/missing/kilo" }
                    : driverKind === "pi"
                      ? { kind: "pi-rpc", binaryPath: "/missing/pi" }
                      : {
                          kind: "ollama-native-http",
                          baseUrl: "http://127.0.0.1:11434",
                        },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

function dualAuthCliInstance(
  driverKind: "glm" | "gemini" | "cline" | "qwen",
  configurationKind: "glm-acp" | "gemini-acp" | "cline-acp" | "qwen-acp",
  binaryPath: string,
  authentication: "provider-owned" | "api-key",
): ProviderInstance {
  return decodeProviderInstance({
    id: instanceId,
    displayName: `${driverKind} local`,
    driverKind,
    configuration: { kind: configurationKind, binaryPath, authentication },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

function runProbe(driver: ReturnType<typeof makeProviderDriver>): Promise<unknown> {
  return Effect.runPromise(Effect.scoped(driver.probe({ instanceId })));
}

describe("Codex's open launch environment", () => {
  const hostEnvironment = {
    PATH: "/usr/bin",
    AWS_ACCESS_KEY_ID: "AKIAEXAMPLE",
    AWS_SECRET_ACCESS_KEY: "aws-secret",
    AWS_BEARER_TOKEN_BEDROCK: "bedrock-token",
    OPENAI_API_KEY: "codex-own",
    GEMINI_API_KEY: "other-provider-key",
    OCTANT_HOST_PORT: "4100",
  };

  it("keeps the person's AWS keys, Bedrock key and another model provider's key outside Strict for the account on the host profile, and none of Octant's variables", () => {
    const { OCTANT_HOST_PORT: _octant, ...kept } = hostEnvironment;
    const environment = openCodexAccountEnvironment({
      binaryPath: "/opt/homebrew/bin/codex",
      hostEnvironment,
      codexHome: "/Users/provider-user/.codex",
      inheritHostAuth: true,
    });
    expect(environment).toMatchObject({ ...kept, PATH: "/opt/homebrew/bin:/usr/bin" });
    expect(environment).not.toHaveProperty("OCTANT_HOST_PORT");
  });

  it("keeps the host's Codex sign-in variables from an extra account outside Strict, and still hands it another model provider's key", () => {
    const environment = openCodexAccountEnvironment({
      binaryPath: "/opt/homebrew/bin/codex",
      hostEnvironment,
      codexHome: "/Users/provider-user/.codex-work",
    });
    expect(environment).not.toHaveProperty("OPENAI_API_KEY");
    expect(environment).not.toHaveProperty("AWS_BEARER_TOKEN_BEDROCK");
    expect(environment).toMatchObject({
      AWS_ACCESS_KEY_ID: "AKIAEXAMPLE",
      GEMINI_API_KEY: "other-provider-key",
    });
  });
});
