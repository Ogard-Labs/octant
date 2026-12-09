import type { ContextClient } from "@octant/client-runtime/context-client";
import type { ThemeSettings } from "@octant/contracts/theme";
import {
  decodeThreadExternalContentClearOutcome,
  decodeThreadExternalContentState,
  type ThreadExternalContentState,
} from "@octant/contracts/content-provenance";
import { useRef, type ReactNode } from "react";
import { AttachmentStrip, type StripAttachment } from "../composer/AttachmentStrip";
import { OutsideContentProvider } from "../composer/OutsideContentNotice";
import { ReviewOutsideContentDialog } from "../composer/ReviewOutsideContentDialog";

/**
 * Scenes for the composer's Outside content mark at rest (in each look it
 * takes: the plain window, Glass and Mono), its review dialog, and the one
 * attachment strip in a composer and on a sent message. Nothing is pressed;
 * the client answers the mark's read and refuses nothing else it is asked.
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
    <OutsideContentProvider thread={{ client: MARKED_CLIENT, mode: "code", threadId: THREAD_ID }}>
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

function DialogScene() {
  const opener = useRef<HTMLElement | null>(null);
  return (
    <ReviewOutsideContentDialog
      busy={false}
      client={MARKED_CLIENT}
      effective
      initial={MARKED}
      mode="code"
      onClose={noop}
      onSettled={noop}
      restoreFocus={opener}
      threadId={THREAD_ID}
    />
  );
}

const glass = (plain: ThemeSettings): ThemeSettings => ({
  ...plain,
  reducedTransparency: false,
  sidebarBackground: { ...plain.sidebarBackground, vibrancyMode: "strong" },
});

export function composerRenderers(
  thread: (parts: { readonly chips?: ReactNode; readonly sent?: ReactNode }) => ReactNode,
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
    { id: "outside-content-dialog", render: () => <DialogScene /> },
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
    },
  ];
}
