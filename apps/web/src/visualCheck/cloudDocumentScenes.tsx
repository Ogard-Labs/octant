import type {
  CloudDocumentClient,
  CloudDocumentSetupClient,
} from "@octant/client-runtime/cloud-documents";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import {
  decodeExtensionEffectiveSnapshot,
  decodeExtensionSnapshot,
} from "@octant/contracts/extension-rpc";
import { decodeProjectId } from "@octant/contracts/projects";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CloudDocuments } from "../cloudDocuments/cloudDocuments";
import DocumentModule from "../dockModules/DocumentModule";
import { SettingsView } from "../shell/SettingsView";
import type { OctantHostBridge } from "../shell/hostBridge";

const noop = (): void => undefined;
const never = async () => await new Promise<never>(() => {});
const REVISION = "30000000-0000-4000-8000-000000000003";
const WORK_THREAD = {
  mode: "work",
  projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
  threadId: "cloud-documents",
} as const;

const ORIGINAL = "Sales grew 12% in the third quarter, led by the new storefront.";

/** A service that answers fixed data and never saves. */
const client: CloudDocumentClient = {
  browse: async () => ({
    outcome: "listed",
    items: [
      { kind: "folder", opaqueRef: "finance", title: "Finance" },
      { kind: "folder", opaqueRef: "plans", title: "Plans" },
      { kind: "document", opaqueRef: "report", title: "Quarterly report" },
      {
        kind: "document",
        opaqueRef: "launch",
        title: "Launch checklist for the storefront, with every owner and date",
      },
    ],
    cursor: REVISION,
  }),
  open: async () => ({
    outcome: "opened",
    revision: REVISION,
    content: { kind: "paragraph", anchor: "4", text: ORIGINAL },
    canSave: true,
    canCopy: true,
    copyFormat: "docs",
    draft: {
      operationId: REVISION,
      revision: REVISION,
      outcome: "conflict",
      edit: {
        kind: "paragraph",
        anchor: "4",
        text: "Sales grew 14% in the third quarter, led by the new storefront and two reorders.",
      },
    },
  }),
  openLink: async () => ({ outcome: "refused" }),
  save: never,
  saveCopy: never,
  create: never,
  reconcile: never,
};

const DOCUMENTS: CloudDocuments = {
  scopeKey: "scene",
  client,
  roots: [
    {
      opaqueRef: "drive",
      label: "Google Drive",
      account: "ada@example.com",
      service: "files",
      route: "Your client",
      access: "read-write",
      canOpenLink: true,
    },
    {
      opaqueRef: "onedrive",
      label: "OneDrive",
      account: "ada@work.example",
      service: "files",
      route: "Microsoft",
      access: "read-only",
    },
    {
      opaqueRef: "mail",
      label: "Outlook Mail",
      account: "ada@work.example",
      service: "mail",
      route: "Microsoft",
      access: "read-only",
    },
  ],
  destinations: [
    {
      opaqueRef: "my-drive",
      label: "My Drive",
      account: "ada@example.com",
      formats: ["docs", "sheets", "slides"],
    },
  ],
};

/** The Document tool at a side panel's width, opened as a person would press through it. */
function Panel(props: { readonly presses: ReadonlyArray<string> }) {
  const panel = useRef<HTMLElement>(null);
  const { presses } = props;
  useEffect(() => {
    let step = 0;
    let frame = requestAnimationFrame(function press() {
      const name = presses[step];
      if (name === undefined) return;
      const button = [...(panel.current?.querySelectorAll("button") ?? [])].find((candidate) =>
        candidate.textContent?.startsWith(name),
      );
      if (button !== undefined) {
        button.click();
        step += 1;
      }
      frame = requestAnimationFrame(press);
    });
    return () => cancelAnimationFrame(frame);
  }, [presses]);
  return (
    <section aria-label="Document" className="visual-check__cloud-panel" ref={panel}>
      <div className="right-utility-dock__tool">
        <DocumentModule cloudDocuments={DOCUMENTS} onOpenFile={noop} subject={WORK_THREAD} />
      </div>
    </section>
  );
}

const PANELS: ReadonlyArray<ReadonlyArray<string>> = [
  [],
  ["Google Drive"],
  ["Google Drive", "Quarterly report"],
  ["New document"],
];

/** Every panel's own last part, so the picture waits until each was pressed through. */
async function panelsDrawn(): Promise<void> {
  const deadline = performance.now() + 10_000;
  const ready = () =>
    document.querySelector(
      '.visual-check__cloud:has(input[type="search"]):has(.cloud-document-body .callout):has(textarea:disabled)',
    ) !== null;
  while (!ready()) {
    if (performance.now() > deadline) throw new Error("The cloud documents were never drawn.");
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

const setupClient: CloudDocumentSetupClient = {
  list: async () => [
    {
      connectionId: "40000000-0000-4000-8000-000000000001",
      route: "personal",
      service: "drive",
      permission: "read-write",
      picker: true,
      offline: false,
      account: "ada@example.com",
    },
    {
      connectionId: "40000000-0000-4000-8000-000000000002",
      route: "microsoft",
      service: "onedrive",
      permission: "read-only",
      picker: false,
      offline: true,
      tenant: "consumers",
      account: "ada@work.example",
    },
  ],
  start: never,
  status: never,
  cancel: never,
  disconnect: never,
};

const NO_EXTENSIONS = {
  sequence: 1,
  snapshotAt: "2026-08-18T09:00:00.000Z",
  packages: [],
  collisions: [],
};
const EXTENSIONS = decodeExtensionSnapshot(NO_EXTENSIONS);

/** A computer with no extension installed: the page around the section. */
const extensionClient: Partial<ExtensionClient> = {
  snapshot: async () => EXTENSIONS,
  effectiveState: async ({ scope }) =>
    decodeExtensionEffectiveSnapshot({
      ...NO_EXTENSIONS,
      scope,
      catalogEpoch: `sha256:${"0".repeat(64)}`,
      catalogStatus: "available",
      stale: false,
    }),
  execute: async () => ({ kind: "extension-state-updated", snapshot: EXTENSIONS }),
  mcpServerConnections: async () => ({ servers: [] }),
  listDiscoveredTooling: async () => ({ servers: [], plugins: [], notes: [] }),
};

const hostBridge: Partial<OctantHostBridge> = { openBrowserExternal: async () => undefined };

function CloudDocumentSettingsScene() {
  const [clients] = useState(() => ({ extensionClient, setupClient, hostBridge }));
  return (
    <SettingsView
      cloudDocumentSetupClient={clients.setupClient}
      extensionClient={clients.extensionClient as ExtensionClient}
      hostBridge={clients.hostBridge as OctantHostBridge}
      initialDeepLink={{ section: "skills", setting: "cloud-documents" }}
      nativeBoundsAvailable
      onResetLayout={noop}
      onResetNativeBounds={noop}
      onSearchChange={noop}
      onSettingsChange={noop}
      search=""
      settings={defaultShellSettings()}
      sidebarVibrancySupported
    />
  );
}

export const CLOUD_DOCUMENT_RENDERERS: ReadonlyArray<{
  readonly id: string;
  readonly render: () => ReactNode;
  readonly settled?: () => Promise<void>;
}> = [
  {
    id: "cloud-documents-panel",
    render: () => (
      <div className="visual-check__cloud">
        {PANELS.map((presses) => (
          <Panel key={presses.join()} presses={presses} />
        ))}
      </div>
    ),
    settled: panelsDrawn,
  },
  { id: "settings-cloud-documents", render: () => <CloudDocumentSettingsScene /> },
  { id: "settings-cloud-documents-connect", render: () => <CloudDocumentSettingsScene /> },
];
