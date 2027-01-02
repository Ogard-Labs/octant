import type { BlockedToolsClient } from "@octant/client-runtime/blocked-tools-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { OctantInstructionsClient } from "@octant/client-runtime/octant-instructions-client";
import {
  decodeNativeHarnessRoutingSettings,
  decodeProviderInstance,
  decodeProviderObservedState,
  LOCAL_HOST_ID,
  NATIVE_HARNESS_BUILT_IN_SLOTS,
  SHELL_SETTINGS_PATH,
  type ProviderInstance,
} from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { buildModelPickerGroups } from "@octant/domain";
import {
  defaultOctantHarnessSettings,
  OCTANT_HARNESS_OFF_MESSAGE,
} from "@octant/domain/octant-harness-policy";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { ComposerInput } from "../composer/ComposerInput";
import { ThreadComposer } from "../composer/ThreadComposer";
import { FolderlessComposer } from "../folderless/FolderlessComposer";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { HostProviderAccountsContext } from "../providers/hostProviderAccounts";
import type { ProviderController } from "../providers/useProviderController";
import { RemoteHarnessSettings } from "../remote/RemoteHarnessSettings";
import { settingId } from "../settings/registry";
import { SettingsView, type SettingsViewProps } from "../shell/SettingsView";
import { USAGE_LIMIT_ACCOUNTS, VISUAL_NOW } from "./fixtures";
import { drawn } from "./surfaceScenes";

/**
 * Models › Octant Harness and its one row among the providers, drawn by the
 * real pages over fixed data with no host behind them.
 */

const noop = (): void => undefined;

const CAPABILITIES = {
  streaming: "supported",
  resume: "supported",
  interruption: "supported",
  approvals: "supported",
  userQuestions: "supported",
  reasoning: "supported",
  usage: "supported",
  toolActivity: "supported",
  fileChanges: "unavailable",
  diffs: "unavailable",
  taskProgress: "supported",
  nativeChildAgents: "unavailable",
  harnessAutoReview: "unsupported",
  nativeAttachments: "unavailable",
  nativeWebResearch: "unavailable",
  appManagedTools: "unsupported",
  citations: "unavailable",
} as const;

function endpoint(
  id: string,
  displayName: string,
  driverKind: "ollama" | "openai-compatible",
  configuration: object,
): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName,
    driverKind,
    configuration,
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: VISUAL_NOW,
    updatedAt: VISUAL_NOW,
  });
}

const OPENROUTER = endpoint(
  "44444444-4444-4444-8444-444444444401",
  "OpenRouter",
  "openai-compatible",
  {
    kind: "openai-compatible-http",
    baseUrl: "https://openrouter.ai/api/v1",
    authentication: "bearer",
    protocol: "auto",
    manualModelIds: [],
  },
);

const LOCAL = endpoint("44444444-4444-4444-8444-444444444402", "Ollama on this Mac", "ollama", {
  kind: "ollama-native-http",
  baseUrl: "http://127.0.0.1:11434",
});

function model(id: string, displayName: string, contextLimit: number, facts: object = {}) {
  return {
    id,
    displayName,
    source: "discovered",
    verification: "verified",
    reasoning: "unavailable",
    inputModalities: ["text"],
    options: [],
    contextLimit,
    ...facts,
  };
}

const OBSERVED = new Map(
  [
    decodeProviderObservedState({
      instanceId: OPENROUTER.id,
      readiness: "ready",
      processState: "stopped",
      models: [
        model("anthropic/claude-sonnet-4.5", "Claude Sonnet 4.5", 200_000, {
          priceOverride: { input: 3, output: 15 },
        }),
        model("moonshotai/kimi-k2", "Kimi K2", 131_072, {
          priceOverride: { input: 0.6, output: 2.5 },
        }),
        model("z-ai/glm-4.6", "GLM 4.6", 200_000),
      ],
      capabilities: CAPABILITIES,
      verifiedToolModelIds: ["anthropic/claude-sonnet-4.5", "moonshotai/kimi-k2"],
      observedAt: VISUAL_NOW,
      lastSuccessfulProbeAt: VISUAL_NOW,
    }),
    decodeProviderObservedState({
      instanceId: LOCAL.id,
      readiness: "ready",
      processState: "stopped",
      models: [model("qwen3-coder:30b", "qwen3-coder:30b", 32_768)],
      capabilities: CAPABILITIES,
      verifiedToolModelIds: ["qwen3-coder:30b"],
      observedAt: VISUAL_NOW,
      lastSuccessfulProbeAt: VISUAL_NOW,
    }),
  ].map((state) => [state.instanceId, state] as const),
);

/** The endpoints as a host reports them while Octant Harness is off. */
const OBSERVED_OFF = new Map(
  [...OBSERVED].map(
    ([id, state]) => [id, { ...state, threadsOff: "octant-harness-off" as const }] as const,
  ),
);

function providerController(
  endpoints: ReadonlyArray<ProviderInstance>,
  enabled = true,
): ProviderController {
  const observed = enabled ? OBSERVED : OBSERVED_OFF;
  return {
    status: "ready",
    snapshot: undefined,
    instances: [...USAGE_LIMIT_ACCOUNTS, ...endpoints],
    defaults: { permissionPersistence: "current-session", hiddenModels: [], version: 0 },
    observedByInstance: observed,
    presentationObservedByInstance: observed,
    busy: false,
    probingIds: new Set(),
    updatingIds: new Set(),
    probeFailures: new Map(),
    credentialManagementAvailable: true,
    providerCredentialStatus: async () => "stored",
    checkModelTools: async () => ({ outcome: "supported" }),
    verifyModelTools: async () => ({ outcome: "supported" }),
    setModelContextWindow: async () => undefined,
    setModelPrice: async () => undefined,
    refresh: async () => undefined,
  } as never;
}

const ROLES = decodeNativeHarnessRoutingSettings({
  configuration: {
    slots: [
      {
        id: "advisor",
        candidates: [
          {
            hostId: LOCAL_HOST_ID,
            providerInstanceId: OPENROUTER.id,
            modelId: "anthropic/claude-sonnet-4.5",
          },
        ],
      },
    ],
    jobSlots: [],
  },
  version: 1,
  updatedAt: VISUAL_NOW,
});

const nativeHarnessClient: NativeHarnessClient = {
  routing: async () => ROLES,
  updateRouting: async () => ({ kind: "routing-settings", settings: ROLES }),
} as never;

const INSTRUCTIONS = {
  kind: "harness-instructions",
  instructions: "Run the tests before you say something is done.\nKeep your answers short.",
  version: 1,
  canChange: true,
};

const octantInstructionsClient: OctantInstructionsClient = {
  readHarness: async () => INSTRUCTIONS,
} as never;

const BLOCKED_TOOLS = {
  kind: "blocked-tools-settings",
  tools: [],
  harnessTools: ["web-search"],
  version: 1,
};

const blockedToolsClient: BlockedToolsClient = { settings: async () => BLOCKED_TOOLS } as never;

/** What a paired computer answers for the page, by the path it is asked at. */
const PAIRED_ANSWERS: Readonly<Record<string, unknown>> = {
  [SHELL_SETTINGS_PATH]: {
    version: 1,
    settings: { ...defaultShellSettings(), octantHarness: defaultOctantHarnessSettings(true) },
  },
  "/api/blocked-tools": BLOCKED_TOOLS,
  "/api/native-harness/routing": { settings: ROLES },
  "/api/octant-instructions/commands": INSTRUCTIONS,
};

const PAIRED_PORT = {
  baseUrl: "http://paired.invalid",
  windowCapability: "visual-check",
  fetch: async (input: RequestInfo | URL) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    return Response.json(PAIRED_ANSWERS[pathname] ?? {});
  },
} as never;

const PAIRED_CONTROLLER = providerController([OPENROUTER, LOCAL]);

/** The page in a browser the computer's own person paired, with that page's field sizes. */
function PairedHarnessScene() {
  return (
    <div className="visual-check__pane">
      <main className="remote-shell">
        <section aria-label="Computer settings" className="remote-shell__device-panel min-w-0">
          <RemoteHarnessSettings
            discoveryController={undefined}
            externalUrlHost={undefined}
            keyHost={null}
            port={PAIRED_PORT}
            providerController={PAIRED_CONTROLLER}
            providerDeviceSignIn={null}
            providerOAuth={async () => undefined}
          />
        </section>
      </main>
    </div>
  );
}

/** One server and no Project on it yet, so the form that binds a folder is what there is to do. */
const SERVERS = {
  serverProjectsClient: { read: async () => ({ projects: [] }) } as never,
  shieldServersClient: {
    read: async () => ({
      servers: [
        {
          serverId: "5e7e0000-0000-4000-8000-000000000001",
          alias: "web-1",
          user: "deploy",
          profile: "operate",
          deployCommands: [],
        },
      ],
      sshAgent: "available",
    }),
    memberInstall: () => new Promise(noop),
  } as never,
} satisfies Partial<SettingsViewProps>;

function HarnessScene(props: {
  readonly enabled: boolean;
  readonly endpoints: ReadonlyArray<ProviderInstance>;
  readonly link?: SettingsViewProps["initialDeepLink"];
  readonly page?: Partial<SettingsViewProps>;
}) {
  return (
    <SettingsView
      blockedToolsClient={blockedToolsClient}
      initialDeepLink={props.link ?? { section: "harness" }}
      nativeBoundsAvailable
      nativeHarnessClient={nativeHarnessClient}
      octantInstructionsClient={octantInstructionsClient}
      onResetLayout={noop}
      onResetNativeBounds={noop}
      onSearchChange={noop}
      onSettingsChange={noop}
      providerController={providerController(props.endpoints, props.enabled)}
      search=""
      settings={{
        ...defaultShellSettings(),
        octantHarness: defaultOctantHarnessSettings(props.enabled),
      }}
      sidebarVibrancySupported
      {...props.page}
    />
  );
}

const ENDPOINTS = [OPENROUTER, LOCAL];

/** Two accounts an agent's own program runs, with what each one named. */
const AGENT_ACCOUNTS = USAGE_LIMIT_ACCOUNTS.filter((_, at) => at === 0 || at === 2);
const AGENT_MODELS = [
  [model("claude-opus-4", "Claude Opus 4", 200_000)],
  [model("gpt-5", "GPT-5", 400_000)],
];

/** Every provider a thread may run on, the endpoints last and only while Octant Harness is on. */
function pickerGroups(enabled = true) {
  return buildModelPickerGroups({
    instances: [...AGENT_ACCOUNTS, ...ENDPOINTS],
    observedByInstance: new Map([
      ...AGENT_ACCOUNTS.map(
        (account, at) =>
          [
            account.id,
            decodeProviderObservedState({
              instanceId: account.id,
              readiness: "ready",
              processState: "running",
              models: AGENT_MODELS[at] ?? [],
              capabilities: { ...CAPABILITIES, appManagedTools: "supported" },
              observedAt: VISUAL_NOW,
              lastSuccessfulProbeAt: VISUAL_NOW,
            }),
          ] as const,
      ),
      ...(enabled ? OBSERVED : OBSERVED_OFF),
    ]),
    mode: THREAD_ROUTE.checkout,
  });
}

/** A Code thread on an endpoint's model, its picker beside the accounts that bring their own agent. */
function HarnessPickerScene() {
  return (
    <section aria-label="Thread conversation" className="checkout-workspace">
      <div className="checkout-workspace__conversation transcript-scroll" />
      <ThreadComposer
        className="thread-composer checkout-workspace__composer thread-column"
        input={
          <ComposerInput
            aria-label="Follow-up message"
            className="composer-input"
            onChange={noop}
            placeholder="Reply…"
            value=""
          />
        }
        notices={[]}
        row={{
          actions: { kind: "send", send: { ariaLabel: "Send", disabled: true } },
          model: (
            <ComposerModelPicker
              groups={pickerGroups()}
              onSelect={noop}
              selectedModelId={"moonshotai/kimi-k2" as never}
              selectedProviderInstanceId={OPENROUTER.id}
            />
          ),
        }}
      />
    </section>
  );
}

/** A Chat thread on an endpoint while Octant Harness is off: why it cannot send, above its box. */
function HeldChatScene() {
  return (
    <section aria-label="Thread workspace" className="conversation-workspace">
      <div className="conversation-workspace__conversation" style={{ flex: 1 }} />
      <FolderlessComposer
        draft="Read the thread again and say what is left."
        isSending={false}
        model={{ options: [{ id: "moonshotai/kimi-k2", label: "Kimi K2" }], value: "" }}
        onDraftChange={noop}
        onFileSelected={() => ({ status: "accepted" })}
        onModelChange={noop}
        onProviderChange={noop}
        onResearchChange={noop}
        onSelectModel={noop}
        onSend={async () => false}
        provider={{ options: [{ id: OPENROUTER.id, label: "OpenRouter" }], value: OPENROUTER.id }}
        providerDisabledReason={OCTANT_HARNESS_OFF_MESSAGE}
        providerGroups={pickerGroups(false)}
        research={{ backend: { kind: "disabled" }, enabled: false, routing: "automatic" }}
        selectedModelId={"moonshotai/kimi-k2" as never}
        selectedProviderInstanceId={OPENROUTER.id}
        sendDisabledStands
      />
    </section>
  );
}

const { default: builder, slow: reviewer } = NATIVE_HARNESS_BUILT_IN_SLOTS;

/** Model roles that name an endpoint's models, which keep their names while the harness is off. */
const ENDPOINT_ROLES = decodeNativeHarnessRoutingSettings({
  configuration: {
    slots: [
      {
        id: builder,
        candidates: [
          {
            hostId: LOCAL_HOST_ID,
            providerInstanceId: OPENROUTER.id,
            modelId: "moonshotai/kimi-k2",
          },
        ],
      },
      {
        id: reviewer,
        candidates: [
          {
            hostId: LOCAL_HOST_ID,
            providerInstanceId: OPENROUTER.id,
            modelId: "anthropic/claude-sonnet-4.5",
          },
          { hostId: LOCAL_HOST_ID, providerInstanceId: LOCAL.id, modelId: "qwen3-coder:30b" },
        ],
      },
    ],
    jobSlots: [],
  },
  version: 1,
  updatedAt: VISUAL_NOW,
});

const endpointRolesClient: NativeHarnessClient = {
  routing: async () => ENDPOINT_ROLES,
  updateRouting: async () => ({ kind: "routing-settings", settings: ENDPOINT_ROLES }),
} as never;

/** Everything on the page that is read from the host has arrived. */
const PAGE = '#settings-harness [data-setting-id="harness-tools"] [role="switch"]';

export const HARNESS_RENDERERS = [
  {
    id: "settings-harness",
    render: () => <HarnessScene enabled endpoints={ENDPOINTS} />,
    settled: drawn(PAGE),
  },
  {
    id: "settings-harness-tools",
    render: () => <HarnessScene enabled endpoints={ENDPOINTS} />,
    settled: drawn(PAGE),
  },
  {
    id: "settings-harness-off",
    render: () => <HarnessScene enabled={false} endpoints={ENDPOINTS} />,
    settled: drawn(PAGE),
  },
  {
    id: "settings-harness-empty",
    render: () => <HarnessScene enabled endpoints={[]} />,
    settled: drawn(PAGE),
  },
  {
    id: "settings-harness-provider",
    render: () => <HarnessScene enabled endpoints={ENDPOINTS} link={{ section: "providers" }} />,
    settled: drawn('article[aria-label="Octant Harness"]'),
  },
  {
    id: "settings-harness-provider-off",
    render: () => (
      <HarnessScene enabled={false} endpoints={ENDPOINTS} link={{ section: "providers" }} />
    ),
    settled: drawn('article[aria-label="Octant Harness"]'),
  },
  {
    id: "remote-harness",
    render: () => <PairedHarnessScene />,
    settled: drawn('#settings-remote-harness [data-setting-id="harness-tools"] [role="switch"]'),
  },
  { id: "thread-model-picker-harness", render: () => <HarnessPickerScene /> },
  {
    id: "thread-harness-off",
    render: () => (
      <HostProviderAccountsContext value={[...AGENT_ACCOUNTS, ...ENDPOINTS]}>
        <HeldChatScene />
      </HostProviderAccountsContext>
    ),
  },
  {
    id: "settings-harness-roles-off",
    render: () => (
      <HarnessScene
        enabled={false}
        endpoints={ENDPOINTS}
        link={{ section: "orchestration" }}
        page={{ nativeHarnessClient: endpointRolesClient }}
      />
    ),
    settled: drawn(".model-role-row"),
  },
  {
    id: "settings-harness-experimental",
    render: () => (
      <HarnessScene enabled={false} endpoints={[]} link={{ section: "experimental" }} />
    ),
    settled: drawn('[data-setting-id="octant-harness"]'),
  },
  {
    id: "settings-harness-add-provider",
    render: () => <HarnessScene enabled={false} endpoints={[]} link={{ section: "providers" }} />,
    settled: drawn('.provider-settings button[aria-haspopup="dialog"]'),
  },
  {
    id: "settings-harness-server-project",
    render: () => (
      <HarnessScene
        enabled={false}
        endpoints={[]}
        link={{ section: "remote-access", setting: settingId("server-projects") }}
        page={SERVERS}
      />
    ),
    settled: drawn(".server-projects__bind"),
  },
];
