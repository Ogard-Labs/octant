import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ContextClient } from "@octant/client-runtime/context-client";
import type { ThemeSettings } from "@octant/contracts/theme";
import {
  decodeThreadExternalContentClearOutcome,
  decodeThreadExternalContentState,
  type ThreadExternalContentState,
} from "@octant/contracts/content-provenance";
import type { CodeComparisonChoice } from "@octant/domain";
import { useRef, type ReactNode } from "react";
import type { ComposerPendingHandoff } from "../composer/ThreadComposer";
import type { ComposerSuggestionOffer } from "../composer/useComposerSuggestionInput";
import CodeComparisonDialog from "../checkout/composer/CodeComparisonDialog";
import AttachmentFileDialog from "../composer/AttachmentFileDialog";
import { AttachmentStrip, type StripAttachment } from "../composer/AttachmentStrip";
import { OutsideContentProvider } from "../composer/OutsideContentNotice";
import { ReviewOutsideContentDialog } from "../composer/ReviewOutsideContentDialog";
import { providerModelLabel } from "../providers/providerModelLabel";
import { pendingTranscriptHandoff } from "../transcript/TranscriptHandoff";
import { CODE_PROJECT, modelPickerGroups } from "./fixtures";

/**
 * Scenes for the composer's Outside content mark at rest (in each look it
 * takes: the plain window, Glass and Mono), its review dialog, the suggested
 * next message in an empty prompt, the provider the next message goes to, the one
 * attachment strip in a composer and on a sent message, a PDF attachment open
 * in its dialog, drawn by the real PDF renderer, whole and damaged, and the
 * setup that compares models before a thread starts.
 * Nothing is pressed; the client answers the mark's read and refuses nothing
 * else it is asked.
 */

const THREAD_ID = "00000000-0000-4000-8000-000000000611";
const noop = (): void => undefined;

const MARKED: ThreadExternalContentState = decodeThreadExternalContentState({
  threadId: THREAD_ID,
  externalContentIngested: true,
  version: 4,
  ingestionCount: 6,
  sources: [
    {
      sourceLabel: "web-fetch",
      ingestionCount: 3,
      firstIngestedAt: "2026-08-18T08:12:00.000Z",
      lastIngestedAt: "2026-08-18T08:40:00.000Z",
    },
    { sourceLabel: "bash", ingestionCount: 2, lastIngestedAt: "2026-08-18T08:44:00.000Z" },
    { sourceLabel: "github-issue", ingestionCount: 1 },
  ],
});

const MARKED_CLIENT: ContextClient = {
  externalContentAvailable: true,
  readExternalContent: async () => MARKED,
  clearExternalContent: async () =>
    decodeThreadExternalContentClearOutcome({ kind: "refused", reason: "turn-active" }),
  inspect: () => Promise.reject(new Error("The visual check reads no context.")),
  execute: () => Promise.reject(new Error("The visual check runs no context command.")),
  readCompaction: () => Promise.reject(new Error("The visual check reads no compaction.")),
};

function Marked(props: { readonly children: ReactNode }) {
  return (
    <OutsideContentProvider
      thread={{ client: MARKED_CLIENT, mode: THREAD_ROUTE.checkout, threadId: THREAD_ID }}
    >
      {props.children}
    </OutsideContentProvider>
  );
}

/** A picture the app already bundles, so the scene loads nothing from outside it. */
const PICTURE = "zen-backgrounds/soft-sunset.jpg";

const FILES: ReadonlyArray<StripAttachment> = [
  { id: "a", name: "composer-focus.jpg", mediaType: "image/jpeg", url: PICTURE },
  { id: "b", name: "focus-trace.log", mediaType: "text/plain" },
  { id: "c", name: "editor-spec.pdf", mediaType: "application/pdf" },
  { id: "d", name: "session.trace", mediaType: "application/octet-stream" },
];

/**
 * A three-page PDF written out here, so the picture needs no file in the
 * repository and nothing from outside: each US Letter page has one line in
 * Helvetica, a standard font every reader carries, over a filled rectangle of
 * its own colour. The first two pages are drawn as the dialog opens; the third
 * sits further down than the viewer draws ahead.
 */
export function pdfFixture(): Uint8Array<ArrayBuffer> {
  const pages = [
    { line: "Page one: the editor spec", fill: "0.16 0.42 0.86" },
    { line: "Page two: focus and selection", fill: "0.18 0.62 0.36" },
    { line: "Page three: open questions", fill: "0.84 0.30 0.24" },
  ];
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${String(4 + index * 2)} 0 R`).join(" ")}] /Count ${String(pages.length)} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    ...pages.flatMap((page, index) => {
      const content = `${page.fill} rg 72 360 468 300 re f 0 0 0 rg BT /F1 28 Tf 72 700 Td (${page.line}) Tj ET`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${String(5 + index * 2)} 0 R >>`,
        `<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream`,
      ];
    }),
  ];
  // Every character is ASCII, so a string offset is a byte offset.
  let text = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(text.length);
    text += `${String(index + 1)} 0 obj\n${body}\nendobj\n`;
  });
  const xref = text.length;
  text += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets) text += `${String(offset).padStart(10, "0")} 00000 n \n`;
  text += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return new TextEncoder().encode(text);
}

const PDF_NAME = "editor-spec.pdf";

/** Resolves once `ready` holds, or rejects after twenty seconds: what it waits for loads on demand. */
function until(ready: () => boolean, what: string): () => Promise<void> {
  return async () => {
    const deadline = performance.now() + 20_000;
    while (!ready()) {
      if (performance.now() > deadline) throw new Error(`${what} never happened.`);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  };
}

/**
 * Every chip in `strips` strips drawn in full: the icon for a file's type loads
 * on demand behind a plain page, and a photo's thumbnail loads on its own.
 * Each strip here holds one PDF, whose icon differs from the plain page.
 */
function chipsDrawn(strips: number): boolean {
  const photos = document.querySelectorAll<HTMLImageElement>(".attachment-strip img");
  return (
    document.querySelectorAll(".attachment-strip .octant-icon-file-text").length === strips &&
    [...photos].every((photo) => photo.complete && photo.naturalWidth > 0)
  );
}

const ATTACHMENTS_DRAWN = until(() => chipsDrawn(2), "Drawing every attachment chip");

/** The first two pages, the ones the viewer draws as it opens, both drawn. */
const PDF_PAGES_DRAWN = until(
  () =>
    chipsDrawn(1) &&
    document.querySelectorAll(
      ".pdf-attachment > .pdf-attachment__page:nth-child(-n + 2)[data-state='drawn']",
    ).length === 2,
  "Drawing the PDF's first two pages",
);

const PDF_DAMAGED = until(
  () =>
    chipsDrawn(1) &&
    document.querySelector(".attachment-file-dialog")?.textContent?.includes("damaged") === true,
  "Refusing the damaged PDF",
);

/** A sent message carrying the PDF, with the PDF open over it in the attachment dialog. */
function PdfScene(props: { readonly bytes: Uint8Array<ArrayBuffer> }) {
  const read = () => Promise.resolve(new Blob([props.bytes], { type: "application/pdf" }));
  const pdf: StripAttachment = {
    id: "pdf",
    name: PDF_NAME,
    mediaType: "application/pdf",
    bytes: props.bytes.byteLength,
    read,
  };
  return (
    <>
      <AttachmentStrip attachments={[pdf]} label="Attached files" placement="message" />
      <AttachmentFileDialog
        bytes={props.bytes.byteLength}
        kind="pdf"
        name={PDF_NAME}
        onClose={noop}
        read={read}
      />
    </>
  );
}

const PDF_BYTES = pdfFixture();
// Cut short of its cross-reference table and of two of its pages.
const DAMAGED_PDF_BYTES = PDF_BYTES.slice(0, 120);

function DialogScene() {
  const opener = useRef<HTMLElement | null>(null);
  return (
    <ReviewOutsideContentDialog
      busy={false}
      client={MARKED_CLIENT}
      effective
      initial={MARKED}
      mode={THREAD_ROUTE.checkout}
      onClose={noop}
      onSettled={noop}
      restoreFocus={opener}
      threadId={THREAD_ID}
    />
  );
}

/** The nth model of each account the picker lists, as the draft hands it over. */
function comparisonChoices(
  groups: ReturnType<typeof modelPickerGroups>,
  models: ReadonlyArray<number>,
): ReadonlyArray<CodeComparisonChoice> {
  return models.flatMap((at) => {
    const group = groups[at];
    const model = group?.sections[0]?.models[0]?.model;
    if (group === undefined || model === undefined) return [];
    const pair = { providerInstanceId: group.instance.id, modelId: model.id };
    return [
      { ...pair, providerVersion: group.instance.version, label: providerModelLabel(groups, pair) },
    ];
  });
}

/** The comparison's setup with these accounts' first models chosen, or with one model in all. */
function ComparisonScene(props: {
  readonly models: ReadonlyArray<number>;
  readonly oneModel?: boolean;
}) {
  const groups = modelPickerGroups();
  const listed =
    props.oneModel === true
      ? groups.slice(0, 1).map((group) => ({
          ...group,
          sections: group.sections
            .slice(0, 1)
            .map((section) => ({ ...section, models: section.models.slice(0, 1) })),
        }))
      : groups;
  if (CODE_PROJECT.type !== THREAD_ROUTE.checkout) return null;
  return (
    <CodeComparisonDialog
      groups={listed}
      initial={comparisonChoices(groups, props.models)}
      onClose={noop}
      onOpenSettings={noop}
      project={CODE_PROJECT}
    />
  );
}

const glass = (plain: ThemeSettings): ThemeSettings => ({
  ...plain,
  reducedTransparency: false,
  sidebarBackground: { ...plain.sidebarBackground, vibrancyMode: "strong" },
});

function handoffToAnotherProvider(): ComposerPendingHandoff {
  const providerGroups = modelPickerGroups();
  const end = (group: (typeof providerGroups)[number] | undefined) => ({
    providerInstanceId: group?.instance.id,
    modelId: group?.sections[0]?.models[0]?.model.id,
  });
  return {
    entry: pendingTranscriptHandoff({
      kind: "context-handoff",
      from: end(providerGroups[0]),
      to: end(providerGroups[1]),
    }),
    providerGroups,
  };
}

export function composerRenderers(
  thread: (parts: {
    readonly chips?: ReactNode;
    readonly sent?: ReactNode;
    readonly suggestion?: ComposerSuggestionOffer;
    readonly handoff?: ComposerPendingHandoff;
  }) => ReactNode,
) {
  const marked = () => <Marked>{thread({})}</Marked>;
  return [
    { id: "composer-outside-mark", render: marked },
    {
      id: "composer-outside-mark-glass",
      render: marked,
      theme: glass,
      desktop: "glass" as const,
    },
    {
      id: "composer-outside-mark-mono",
      render: marked,
      theme: (plain: ThemeSettings): ThemeSettings => ({ ...plain, style: "mono" }),
    },
    {
      id: "composer-suggestion",
      render: () =>
        thread({
          suggestion: {
            text: "Yes, fix the focus loss and add a test for it",
            description: "Tab puts this in your message",
            accept: noop,
          },
        }),
    },
    { id: "composer-handoff", render: () => thread({ handoff: handoffToAnotherProvider() }) },
    { id: "outside-content-dialog", render: () => <DialogScene /> },
    { id: "code-comparison", render: () => <ComparisonScene models={[0, 1]} /> },
    { id: "code-comparison-twice", render: () => <ComparisonScene models={[0, 0]} /> },
    { id: "code-comparison-too-few", render: () => <ComparisonScene models={[0]} oneModel /> },
    {
      id: "composer-attachments",
      render: () =>
        thread({
          chips: (
            <AttachmentStrip
              attachments={FILES}
              label="Attached files"
              onRemove={noop}
              placement="composer"
            />
          ),
          sent: <AttachmentStrip attachments={FILES} label="Attached files" placement="message" />,
        }),
      settled: ATTACHMENTS_DRAWN,
    },
    {
      id: "attachment-pdf",
      render: () => thread({ sent: <PdfScene bytes={PDF_BYTES} /> }),
      settled: PDF_PAGES_DRAWN,
    },
    {
      id: "attachment-pdf-damaged",
      render: () => thread({ sent: <PdfScene bytes={DAMAGED_PDF_BYTES} /> }),
      settled: PDF_DAMAGED,
    },
  ];
}
