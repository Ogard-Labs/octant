import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  CloudDocumentClient,
  CloudDocumentSetupClient,
} from "@octant/client-runtime/cloud-documents";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import {
  decodeExtensionEffectiveSnapshot,
  decodeExtensionSnapshot,
} from "@octant/contracts/extension-rpc";
import type { CloudDocumentPassage } from "@octant/contracts/cloud-documents";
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
const FOLDER_THREAD = {
  mode: THREAD_ROUTE.folder,
  projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
  threadId: "cloud-documents",
} as const;

const ORIGINAL = "Sales grew 12% in the third quarter, led by the new storefront.";

/** The report as the host read it beside the selection. */
const REPORT = (current: string): ReadonlyArray<CloudDocumentPassage> => [
  { anchor: "1", text: "Quarterly report", style: "title" },
  { anchor: "2", text: "Prepared for the board meeting on 25 August." },
  { anchor: "3", text: "Sales", style: "heading" },
  { anchor: "4", text: current },
  {
    anchor: "5",
    text: "Returning customers placed two orders in three, and the average order rose for the fourth quarter in a row.",
  },
  { anchor: "6", text: "What comes next", style: "heading" },
  { anchor: "7", text: "Open the storefront in Denmark and Finland", style: "bullet" },
  { anchor: "8", text: "Move stock counts to the new warehouse", style: "bullet" },
  // A picture stands in this one, so it is read and never edited here.
  { text: "Orders by month, January to June" },
  { anchor: "10", text: "Costs stayed within the plan. Shipping was the one item above it." },
];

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
  open: async ({ anchor = "1" }) => ({
    outcome: "opened",
    revision: REVISION,
    content: {
      kind: "paragraph",
      anchor,
      text: REPORT(ORIGINAL).find((passage) => passage.anchor === anchor)?.text ?? "",
    },
    canSave: true,
    canCopy: true,
    copyFormat: "docs",
    passages: REPORT(ORIGINAL),
  }),
  openLink: async () => ({ outcome: "refused" }),
  save: never,
  saveCopy: never,
  create: never,
  reconcile: never,
};

/** The same report after someone else changed the paragraph being edited. */
const changedClient: CloudDocumentClient = {
  ...client,
  open: async () => ({
    outcome: "opened",
    revision: REVISION,
    content: { kind: "paragraph", anchor: "4", text: ORIGINAL },
    canSave: true,
    canCopy: true,
    copyFormat: "docs",
    passages: REPORT(ORIGINAL),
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
};

const SHEET_RANGE = "Sales!B2:E10";
const SHEET_TEXT = [
  "Region\tUnits\tRevenue\tClosed",
  ...Array.from({ length: 8 }, (_, at) =>
    [
      ["North", "South and islands", "West"][at % 3],
      String(120 + at * 13),
      `=C${String(at + 3)}*1.2`,
      `2026-08-0${String(at + 1)}`,
    ].join("\t"),
  ),
].join("\n");

/** The same service with one spreadsheet, opened on a range in the state asked for. */
function sheetClient(state: "opened" | "changed" | "uncertain"): CloudDocumentClient {
  const range = (text: string) => ({ kind: "formula", anchor: SHEET_RANGE, text }) as const;
  return {
    ...client,
    browse: async () => ({
      outcome: "listed",
      items: [{ kind: "document", opaqueRef: "totals", title: "Regional totals" }],
      cursor: REVISION,
    }),
    open: async () => ({
      outcome: "opened",
      revision: REVISION,
      content: range(state === "uncertain" ? `${SHEET_TEXT}\nTotal` : SHEET_TEXT),
      // A spreadsheet has no revision to save over safely, so it is only ever copied.
      canSave: false,
      canCopy: true,
      copyFormat: "sheets",
      ...(state === "changed"
        ? {
            draft: {
              operationId: REVISION,
              revision: REVISION,
              outcome: "conflict",
              edit: range(SHEET_TEXT.replace("North", "Northern")),
            },
          }
        : {}),
    }),
  };
}

const CHANGE = "Sales grew 14% in the third quarter.";

/** The same service with a save that was interrupted, and what checking it answers. */
function interruptedClient(
  answer: Awaited<ReturnType<CloudDocumentClient["reconcile"]>>,
  after: string,
): CloudDocumentClient {
  let checked = false;
  const paragraph = (text: string) => ({ kind: "paragraph", anchor: "4", text }) as const;
  const opened = (text: string) =>
    ({
      outcome: "opened",
      revision: REVISION,
      content: paragraph(text),
      canSave: true,
      canCopy: true,
      copyFormat: "docs",
      passages: REPORT(text),
    }) as const;
  return {
    ...client,
    open: async () =>
      checked
        ? opened(after)
        : {
            ...opened(ORIGINAL),
            pendingOperationId: REVISION,
            draft: {
              operationId: REVISION,
              revision: REVISION,
              outcome: "unconfirmed",
              edit: paragraph(CHANGE),
            },
          },
    reconcile: async () => {
      checked = true;
      return answer;
    },
  };
}

const DOCUMENTS: CloudDocuments = {
  scopeKey: "scene",
  client,
  roots: [
    {
      opaqueRef: "drive",
      label: "Google Drive",
      account: "ada@example.com",
      service: "files",
      route: "Personal",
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

interface SheetEdit {
  /** The cell that takes the value through the bar. */
  readonly cell: string;
  readonly value: string;
  /** The cell left open. */
  readonly open: string;
}

/** Changes one cell in the bar and opens another, and answers whether both are done. */
function editSheet(panel: HTMLElement | null, { cell, value, open }: SheetEdit): boolean {
  const at = (address: string) =>
    panel?.querySelector<HTMLElement>(`td[aria-label^="${address} "]`) ?? undefined;
  if (at(cell)?.dataset.changed === undefined) {
    at(cell)?.focus();
    const field = panel?.querySelector<HTMLTextAreaElement>(
      `textarea[aria-label="Cell ${cell} contents"]`,
    );
    if (!field) return false;
    // React reads a typed value off the element's own setter.
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      field,
      value,
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    return false;
  }
  at(open)?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  return true;
}

/** The Document tool at a side panel's width, opened as a person would press through it. */
function Panel(props: {
  readonly presses: ReadonlyArray<string>;
  readonly documents?: CloudDocuments;
  readonly edit?: SheetEdit;
}) {
  const panel = useRef<HTMLElement>(null);
  const { presses, edit } = props;
  useEffect(() => {
    let step = 0;
    let frame = requestAnimationFrame(function press() {
      const name = presses[step];
      if (name === undefined) {
        if (edit && !editSheet(panel.current, edit)) frame = requestAnimationFrame(press);
        return;
      }
      const button = [
        ...(panel.current?.querySelectorAll<HTMLElement>("button, summary") ?? []),
      ].find((candidate) =>
        (candidate.getAttribute("aria-label") ?? candidate.textContent)?.startsWith(name),
      );
      if (button !== undefined) {
        button.click();
        step += 1;
      }
      frame = requestAnimationFrame(press);
    });
    return () => cancelAnimationFrame(frame);
  }, [presses, edit]);
  return (
    <section aria-label="Document" className="visual-check__cloud-panel" ref={panel}>
      <div className="right-utility-dock__tool">
        <DocumentModule
          cloudDocuments={props.documents ?? DOCUMENTS}
          onOpenFile={noop}
          subject={FOLDER_THREAD}
        />
      </div>
    </section>
  );
}

const PANELS: ReadonlyArray<ReadonlyArray<string>> = [[], ["Google Drive"], ["New document"]];

const OPEN_SHEET = ["Google Drive", "Regional totals"];
const SHEET_PANELS: ReadonlyArray<{
  readonly id: string;
  readonly presses: ReadonlyArray<string>;
  readonly documents: CloudDocuments;
  readonly edit?: SheetEdit;
}> = [
  { id: "opened", presses: OPEN_SHEET, documents: sheetDocuments("opened") },
  {
    id: "editing",
    presses: OPEN_SHEET,
    documents: sheetDocuments("opened"),
    edit: { cell: "B3", value: "Northern", open: "C4" },
  },
  { id: "changed", presses: OPEN_SHEET, documents: sheetDocuments("changed") },
  { id: "uncertain", presses: OPEN_SHEET, documents: sheetDocuments("uncertain") },
];

const OPEN_REPORT = ["Google Drive", "Quarterly report"];
const TEXT_PANELS = [
  { id: "reading", presses: OPEN_REPORT, client },
  { id: "editing", presses: [...OPEN_REPORT, "Edit paragraph 5"], client },
  { id: "changed", presses: OPEN_REPORT, client: changedClient },
].map(({ client: service, ...panel }) => ({
  ...panel,
  documents: { ...DOCUMENTS, scopeKey: `text-${panel.id}`, client: service },
}));
const CHECKED_REPORT = [...OPEN_REPORT, "Check result"];
const SAVE_PANELS = [
  {
    id: "unconfirmed",
    presses: OPEN_REPORT,
    client: interruptedClient({ outcome: "unconfirmed" }, ORIGINAL),
  },
  {
    id: "saved",
    presses: CHECKED_REPORT,
    client: interruptedClient({ outcome: "confirmed", operation: "replace" }, CHANGE),
  },
  {
    id: "not-saved",
    presses: CHECKED_REPORT,
    client: interruptedClient({ outcome: "write-refused", operation: "replace" }, ORIGINAL),
  },
  {
    id: "changed",
    presses: CHECKED_REPORT,
    client: interruptedClient(
      { outcome: "conflict" },
      "Sales grew 13% in the third quarter, led by returning customers.",
    ),
  },
].map(({ client: service, ...panel }) => ({
  ...panel,
  documents: { ...DOCUMENTS, scopeKey: `save-${panel.id}`, client: service },
}));

function sheetDocuments(state: Parameters<typeof sheetClient>[0]): CloudDocuments {
  return { ...DOCUMENTS, scopeKey: `sheet-${state}`, client: sheetClient(state) };
}

/** Every panel's own last part, so the picture waits until each was pressed through. */
function panelsDrawn(...parts: ReadonlyArray<string>): () => Promise<void> {
  return async () => {
    const deadline = performance.now() + 10_000;
    const panels = `.visual-check__cloud${parts.map((part) => `:has(${part})`).join("")}`;
    while (document.querySelector(panels) === null) {
      if (performance.now() > deadline) throw new Error("The cloud documents were never drawn.");
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  };
}

/** The first save still waits for its check; every other panel has its answer. */
async function resultsKnown(): Promise<void> {
  await panelsDrawn("section:first-child .cloud-document-body .callout")();
  const deadline = performance.now() + 10_000;
  const waiting = () =>
    [...document.querySelectorAll(".visual-check__cloud-panel")].filter(
      (panel) =>
        panel.querySelector(".cloud-document-body") === null ||
        [...panel.querySelectorAll("button")].some(
          (button) => button.textContent === "Check result",
        ),
    ).length;
  while (waiting() !== 1) {
    if (performance.now() > deadline) throw new Error("The saves were never checked.");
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
    settled: panelsDrawn('input[type="search"]', "textarea:disabled"),
  },
  {
    id: "cloud-documents-text",
    render: () => (
      <div className="visual-check__cloud">
        {TEXT_PANELS.map(({ id, documents, presses }) => (
          <Panel documents={documents} key={id} presses={presses} />
        ))}
      </div>
    ),
    settled: panelsDrawn(
      ".cloud-text__passage:nth-child(10)",
      "section:nth-child(2) .cloud-text__editor textarea",
      ".cloud-text__editor .callout",
    ),
  },
  {
    id: "cloud-documents-sheet",
    render: () => (
      <div className="visual-check__cloud">
        {SHEET_PANELS.map(({ id, ...panel }) => (
          <Panel key={id} {...panel} />
        ))}
      </div>
    ),
    settled: panelsDrawn(
      ".cloud-document-body td[data-changed]",
      ".cloud-document-body td[data-editing] input",
      ".cloud-document-body .callout",
      ".cloud-document-body textarea.cloud-document-cells",
    ),
  },
  {
    id: "cloud-documents-save",
    render: () => (
      <div className="visual-check__cloud">
        {SAVE_PANELS.map(({ id, documents, presses }) => (
          <Panel documents={documents} key={id} presses={presses} />
        ))}
      </div>
    ),
    settled: resultsKnown,
  },
  { id: "settings-cloud-documents", render: () => <CloudDocumentSettingsScene /> },
  { id: "settings-cloud-documents-connect", render: () => <CloudDocumentSettingsScene /> },
];
