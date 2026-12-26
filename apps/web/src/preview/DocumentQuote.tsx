import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { PreviewManifest, PreviewSelection } from "@octant/contracts/previews";
import { loadComposerQuoteTools } from "../composer/composerQuoteMark";
import type { ThreadUtilityDockSubject } from "../shell/dockModuleContext";
import { OctantButton } from "../ui/base/OctantButton";
import { DocumentComposerContext } from "./documentComposer";
import type { PreviewController } from "./usePreviewController";

const QuoteContext = createContext<PreviewController["checkSelection"] | undefined>(undefined);

export function DocumentQuoteScope(props: {
  readonly subject: ThreadUtilityDockSubject;
  readonly preview: PreviewController;
  readonly children: ReactNode;
}) {
  const composer = useContext(DocumentComposerContext);
  const { subject, preview } = props;
  const { status, manifest } = preview.model;
  const enabled =
    (status === "ready" || status === "limited-fidelity") &&
    manifest?.capabilities.canSelect &&
    composer &&
    !composer.reconnecting &&
    composer.mode === subject.mode &&
    composer.threadId === subject.threadId &&
    composer.projectId === subject.projectId &&
    composer.checkoutId === subject.checkoutId;
  return (
    <QuoteContext value={enabled ? preview.checkSelection : undefined}>
      {props.children}
    </QuoteContext>
  );
}

export function useDocumentQuoteAvailable() {
  return useContext(QuoteContext) !== undefined;
}

type QuoteKind = "document" | "slides" | "pdf" | "workbook";
type Region = {
  [K in QuoteKind]: Omit<Extract<PreviewSelection, { kind: K }>, "targetId" | "sourceVersion">;
}[QuoteKind];

const messages = {
  idle: "",
  checking: "Checking access…",
  added: "Added to draft.",
  failed: "Could not add this quote. Refresh and try again.",
};

function prefix(value: string, length: number) {
  // Keep a trailing surrogate pair intact at the excerpt and attribution limits.
  return value.slice(0, length).replace(/[\uD800-\uDBFF]$/u, "");
}

export const DOCUMENT_QUOTE_LIMIT = 4000;

/** A deliberate copy into the existing draft. Never send or grant access to the file. */
export function DocumentQuote(props: {
  readonly manifest: PreviewManifest;
  readonly region: Region;
  readonly label: string;
  readonly text: string;
  readonly location?: string;
}) {
  const { manifest, region, label, text, location = label } = props;
  const check = useContext(QuoteContext);
  const composer = useContext(DocumentComposerContext);
  const [status, setStatus] = useState<keyof typeof messages>("idle");
  const operation = useRef(0);
  const enabled = check !== undefined;
  useLayoutEffect(() => {
    setStatus("idle");
    return () => {
      operation.current += 1;
    };
  }, [manifest, location, text, composer, enabled]);
  if (!check || !composer || !text.trim()) return null;
  const message = messages[status];
  const clipped = text.length > DOCUMENT_QUOTE_LIMIT;
  return (
    <>
      <OctantButton
        type="button"
        variant="secondary"
        size="sm"
        disabled={status === "checking"}
        onClick={async () => {
          const request = ++operation.current;
          setStatus("checking");
          try {
            const tools = await loadComposerQuoteTools();
            if (request !== operation.current) return;
            const { target, sourceVersion } = manifest;
            const valid = await check({ ...region, targetId: target.targetId, sourceVersion });
            if (request !== operation.current) return;
            // Attribution is capped at 200 characters. Keep both complete IDs
            // even for a long filename, and never copy the opaque reference.
            const identity = target.targetId + " @ " + sourceVersion.contentSha256;
            const from = location + " · " + target.displayName;
            const source = prefix(from, 200 - identity.length - 3) + " · " + identity;
            const added =
              valid &&
              composer.append(tools, {
                source,
                text: clipped ? prefix(text, DOCUMENT_QUOTE_LIMIT) + "…" : text,
                comment: "",
              });
            setStatus(added ? "added" : "failed");
          } catch {
            if (request === operation.current) setStatus("failed");
          }
        }}
      >
        Quote {label}
        {clipped ? " (excerpt)" : ""}
      </OctantButton>
      {message ? (
        <span role="status" className="oct-meta">
          {message}
        </span>
      ) : null}
    </>
  );
}
