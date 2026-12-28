import { decodeImportedTerminalSession, decodeProviderInstanceId } from "@octant/contracts";
import { AggregateId } from "@octant/contracts/events";
import { decodeSafeNetworksView } from "@octant/contracts/safe-networks";
import { decodeSecretStoresResult } from "@octant/contracts/secret-stores";
import type { ShieldServer, MemberInstallResult } from "@octant/contracts/shield-servers";
import { createRoot } from "react-dom/client";
import { XtermTerminalAdapter, type TerminalOutputSink } from "../checkout/XtermTerminalAdapter";
import { TerminalDisplayMaskContext } from "../checkout/terminalDisplayMask";
import "../checkout/code-terminal-pane.css";
import { ComposerContextMeter } from "../context/ComposerContextMeter";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
} from "../context/composerContextMeterScope";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { ProviderLinkedKeyEditor } from "../providers/ProviderLinkedKeyEditor";
import { DesktopSpendCapSettings } from "../settings/DesktopSpendCapSettings";
import { RemoteSetupChecks } from "../settings/RemoteSetupChecks";
import { SafeNetworksSettings } from "../settings/SafeNetworksSettings";
import { SecretStoresClientContext } from "../settings/SecretStoresClientContext";
import { SshHostSessionSheet } from "../settings/SshHostSessionSheet";
import "../styles/extensions-settings.css";
import { CreateFromTerminalSessionPicker } from "../terminalSessions/CreateFromTerminalSessionPicker";
import { ImportedTerminalHistory } from "../terminalSessions/ImportedTerminalHistory";
import { TranscriptDisplayMaskContext } from "../transcript/displayMask";
import { IconDefaults } from "../ui/IconDefaults";
import { ProjectSpendCeilingSection } from "../usage/ProjectSpendCeilingSection";
import { ProviderUsageHistoryWorkspace } from "../usage/ProviderUsageHistoryWorkspace";
import { ProviderUsageLimitsPanel } from "../usage/ProviderUsageLimitsPanel";
import {
  CODE_PROJECT,
  USAGE_LIMIT_ACCOUNTS,
  VISUAL_NOW,
  localUsageHistoryFixture,
  usageLimitsClient,
} from "./fixtures";

const session = decodeImportedTerminalSession({
  provider: "codex",
  sessionId: "session-1001",
  title: "Build for mira@build.test",
  updatedAt: VISUAL_NOW,
  importedAt: VISUAL_NOW,
  workingDirectory: "/Users/privateuser/project",
  entries: [{ role: "assistant", text: "Deployed to 192.0.2.12" }],
  truncated: false,
});
const sessions = { list: async () => [session], history: async () => session };
const server: ShieldServer = {
  serverId: AggregateId.make("50000000-0000-4000-8000-000000000001"),
  alias: "testbuilder",
  user: "privateuser",
  profile: "operate",
  deployCommands: [],
};
const inspect = async (): Promise<MemberInstallResult> => ({
  kind: "ssh-host-session-plan",
  plan: {
    planId: AggregateId.make("50000000-0000-4000-8000-000000000002"),
    serverId: server.serverId,
    alias: server.alias,
    user: server.user,
    remoteUser: "remoteuser",
    system: "Linux",
    target: "linux-x64",
    existing: {
      kind: "running-compatible",
      hostId: "computer-42",
      owner: "self-managed",
      listenPort: 40211,
      version: "1.2.3",
      fingerprint: "b".repeat(64),
    },
    recommendedAction: "reuse-running",
    consequences: "Keeps the existing service running.",
  },
});

const gateway = decodeProviderInstanceId("80000000-0000-4000-8000-000000000501");
const unexpectedChange = async (): Promise<never> => {
  throw new Error("Changing the display must not write settings.");
};

let terminal: TerminalOutputSink | undefined;
const surfaces = {
  history: (
    <div className="visual-check__pane visual-check__pane--padded">
      <CreateFromTerminalSessionPicker
        client={sessions}
        projectId={CODE_PROJECT.id}
        disabled={false}
        onSelect={() => {}}
      />
      <ImportedTerminalHistory client={sessions} threadId="00000000-0000-4000-8000-000000000010" />
    </div>
  ),
  usage: (
    <ProviderUsageHistoryWorkspace client={{ load: async () => localUsageHistoryFixture() }} />
  ),
  billing: (
    <div className="visual-check__pane visual-check__pane--padded">
      <ProjectSpendCeilingSection
        projectId={CODE_PROJECT.id}
        inSettings
        client={{
          snapshot: async () => ({}),
          execute: async () => {
            throw new Error("The draft must stay local");
          },
        }}
      />
      <ComposerContextMeterProvider
        status="not-planned"
        fallback={{
          inputTokens: 400,
          outputTokens: 25,
          contextTokens: 328,
          costUsd: 12.37,
          limits: [],
        }}
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>
    </div>
  ),
  settings: (
    <div
      className="visual-check__pane visual-check__pane--padded"
      style={{ container: "settings-content / inline-size" }}
    >
      <div className="setgroup">
        <DesktopSpendCapSettings
          client={{
            request: async (request) =>
              request.kind === "spend"
                ? {
                    status: "spend",
                    summary: { month: "2026-10", spentUsdCents: 3217, monthlyCapUsdCents: 9600 },
                  }
                : unexpectedChange(),
          }}
        />
      </div>
      <SecretStoresClientContext
        value={{
          read: async () =>
            decodeSecretStoresResult({
              kind: "secret-stores-view",
              brokerAvailable: true,
              stores: [
                {
                  kind: "onepassword",
                  label: "1Password",
                  linked: true,
                  linkedAt: VISUAL_NOW,
                  tool: "ready",
                },
              ],
            }),
          execute: async (command) =>
            command.kind === "read-provider-key-reference"
              ? decodeSecretStoresResult({
                  kind: "secret-stores-provider-reference",
                  instanceId: gateway,
                  reference: { store: "onepassword", reference: "op://WorkVault/Gateway/token" },
                })
              : unexpectedChange(),
        }}
      >
        <ProviderLinkedKeyEditor instanceId={gateway} displayName="Build provider" />
      </SecretStoresClientContext>
      <SafeNetworksSettings
        projectNames={new Map()}
        client={{
          read: async () =>
            decodeSafeNetworksView({
              enforced: true,
              limitsOn: true,
              account: [{ kind: "host", host: "registry.example.org", port: 443 }],
              refused: [
                {
                  host: "cdn.example.org",
                  port: 8443,
                  runtime: "codex",
                  requests: 7,
                  lastRefusedAt: VISUAL_NOW,
                },
              ],
            }),
          command: unexpectedChange,
        }}
      />
    </div>
  ),
  limits: (
    <div className="visual-check__pane" style={{ container: "settings-content / inline-size" }}>
      <ProviderUsageLimitsPanel
        instances={USAGE_LIMIT_ACCOUNTS}
        client={{
          ...usageLimitsClient(new Date().toISOString()),
          listLimitsCaptures: async () => ({
            "20000000-0000-4000-8000-000000000003": {
              connected: true,
              planTier: "Private plan",
              summary: "Local reading",
              connectedHint: "Connected",
              disconnectedHint: "Disconnected",
              connectLabel: "Connect",
            },
          }),
        }}
      />
    </div>
  ),
  setup: (
    <div
      className="visual-check__pane visual-check__pane--padded"
      style={{ container: "settings-content / inline-size" }}
    >
      <div className="setgroup remote-setup">
        <RemoteSetupChecks
          intent="server-folder"
          servers={{ read: async () => ({ sshAgent: "available", servers: [server] }) }}
          client={{
            check: async (input) => {
              if (input.serverId !== server.serverId || input.folder !== "/srv/private-source") {
                throw new Error("Unexpected check target");
              }
              return { status: "connected", reason: "ready", folder: "/home/remoteuser/resolved" };
            },
          }}
        />
      </div>
    </div>
  ),
  terminal: (
    <div className="visual-check__tool">
      <section className="code-delivery-pane code-terminal-pane">
        <XtermTerminalAdapter
          ariaLabel="Project terminal"
          interactive={false}
          startingDirectory={session.workingDirectory}
          onData={() => {
            throw new Error("The terminal is read-only.");
          }}
          onResize={() => {}}
          onOutputSink={(sink) => {
            terminal = sink;
          }}
          output={"Build ready\r\nContact: mira@\x1b[32mbuild.test\x1b[0m\r\nStatus OK\r\n"}
        />
      </section>
    </div>
  ),
  ssh: (
    <SshHostSessionSheet
      server={server}
      maskedServerLabel="Server 2"
      memberInstall={inspect}
      onClose={() => {}}
    />
  ),
};

declare global {
  interface Window {
    showDisplayMask: (surface: keyof typeof surfaces, enabled: boolean) => void;
    appendDisplayOutput: (chunk: string) => void;
  }
}

// Toggle the scope around the mounted component so drafts and open panels survive.
const host = document.createElement("div");
host.className = "visual-check";
host.dataset.maskProbe = "";
document.getElementById("root")?.setAttribute("hidden", "");
document.body.append(host);
const root = createRoot(host);
window.appendDisplayOutput = (chunk) => {
  if (!terminal) throw new Error("No mounted terminal");
  terminal.append(chunk, "live");
};
window.showDisplayMask = (surface, enabled) => {
  const scope = { enabled };
  root.render(
    <IconDefaults>
      <SettingsDisplayMaskContext value={scope}>
        <TranscriptDisplayMaskContext value={scope}>
          <TerminalDisplayMaskContext value={scope}>{surfaces[surface]}</TerminalDisplayMaskContext>
        </TranscriptDisplayMaskContext>
      </SettingsDisplayMaskContext>
    </IconDefaults>,
  );
};
