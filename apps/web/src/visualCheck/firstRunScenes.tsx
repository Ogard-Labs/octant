import { decodeProjectId } from "@octant/contracts/projects";
import { FirstRunOnboarding, type FirstRunOnboardingProps } from "../onboarding/FirstRunOnboarding";
import type { OctantHostBridge } from "../shell/hostBridge";
import {
  FIRST_RUN_READINESS,
  FIRST_RUN_READINESS_NEW_COMPUTER,
  FIRST_RUN_READINESS_WITHOUT_PROVIDER,
  FIRST_RUN_SETUP,
  FIRST_RUN_SETUP_NEW_COMPUTER,
  FIRST_RUN_SETUP_WITHOUT_PROVIDER,
  modelPickerGroups,
} from "./fixtures";

const noop = (): void => undefined;
const never = new Promise<never>(noop);

function FirstRunScene(props: Partial<FirstRunOnboardingProps>) {
  return (
    <FirstRunOnboarding
      allowNoProject
      codeModelGroups={modelPickerGroups()}
      controller={{
        pending: true,
        visible: true,
        submitting: undefined,
        blockedMessage: undefined,
        refused: false,
        complete: noop,
        skip: noop,
        defer: noop,
      }}
      folderThreadsEnabled
      onCreateProject={noop}
      onOpenProviderSettings={noop}
      onRescan={async () => undefined}
      onSelectModel={async () => true}
      onSetDefaultMode={async () => true}
      onSetProviderEnabled={async () => true}
      onStartThread={noop}
      projects={[]}
      providerSetup={FIRST_RUN_SETUP}
      readiness={FIRST_RUN_READINESS}
      scanning={false}
      workModelGroups={[]}
      {...props}
    />
  );
}

/** A desktop window, which alone may sign its computer in and update itself. */
const DESKTOP: Partial<OctantHostBridge> = Object.fromEntries(
  [
    "hubAdministrationRequest",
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
  ].map((name) => [name, () => never]),
);

const PROJECTS = ["Notes", "Weather station"].map((name, index) => ({
  id: decodeProjectId(`00000000-0000-4000-8000-00000000060${String(index)}`),
  name,
  type: "code" as const,
  lifecycle: "active" as const,
  gitRemoteObserved: true,
}));

/** An installer that is still at work on Claude Code, and one that failed on Codex. */
const INSTALLER = {
  execute: async ({ driverKind }: { readonly driverKind: string }) =>
    driverKind === "codex"
      ? {
          kind: "provider-cli-installed",
          status: "failed",
          message: "The installer stopped: this computer is offline.",
        }
      : never,
} as never;

export const FIRST_RUN_RENDERERS = [
  {
    // A usable provider opens a draft with no required folder.
    id: "first-run",
    render: () => <FirstRunScene />,
  },
  {
    // Everything the last step can hold: a Project, the update question and other devices.
    id: "first-run-project",
    render: () => (
      <FirstRunScene
        allowNoProject={false}
        connect={{
          bridge: DESKTOP as OctantHostBridge,
          settings: { userProfile: { displayName: "" } } as never,
          onSettingsChange: async () => true,
        }}
        onSetUpdateChecks={async () => true}
        projects={PROJECTS}
      />
    ),
  },
  {
    // A new person whose computer has no provider that can answer yet.
    id: "first-run-no-provider",
    render: () => (
      <FirstRunScene
        codeModelGroups={[]}
        providerSetup={FIRST_RUN_SETUP_WITHOUT_PROVIDER}
        readiness={FIRST_RUN_READINESS_WITHOUT_PROVIDER}
      />
    ),
  },
  {
    // A new computer with nothing on it, where Octant installs what is missing.
    id: "first-run-installing",
    render: () => (
      <FirstRunScene
        codeModelGroups={[]}
        providerClient={INSTALLER}
        providerSetup={FIRST_RUN_SETUP_NEW_COMPUTER}
        readiness={FIRST_RUN_READINESS_NEW_COMPUTER}
      />
    ),
  },
];
