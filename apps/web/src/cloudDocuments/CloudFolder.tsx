import type { CloudDocumentClient } from "@octant/client-runtime/cloud-documents";
import type {
  CloudDocumentBrowseResult,
  CloudDocumentEntry,
} from "@octant/contracts/cloud-documents";
import { useEffect, useRef, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { FileText, Folder, Link, Mail, Paperclip, Search, X } from "../ui/icons";
import type { CloudRoot } from "./cloudDocuments";

interface Listing {
  readonly client: CloudDocumentClient;
  readonly opaqueRef: string;
  readonly query: string;
  readonly onChoose: (entry: CloudDocumentEntry) => void;
}

const icons = {
  document: FileText,
  folder: Folder,
  message: Mail,
  attachment: Paperclip,
  reference: Link,
};

export function CloudFolder(
  props: Listing & {
    readonly root: CloudRoot;
    readonly onQuery: (query: string) => void;
  },
) {
  const [term, setTerm] = useState(props.query);
  const [fromLink, setFromLink] = useState(false);
  const mail = props.root.service === "mail";
  const label = mail ? "Search mail" : "Search files";
  const openLink = !mail && props.root.canOpenLink ? props.client.openLink : undefined;
  return (
    <>
      {fromLink && openLink ? (
        <OpenLink
          resolve={openLink}
          rootRef={props.root.opaqueRef}
          onChoose={props.onChoose}
          onClose={() => setFromLink(false)}
        />
      ) : (
        <form
          noValidate
          role="search"
          className="flex min-w-0 items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            props.onQuery(term.trim());
          }}
        >
          <OctantInput
            type="search"
            autoComplete="off"
            aria-label={label}
            placeholder={label}
            maxLength={256}
            value={term}
            onChange={(event) => setTerm(event.currentTarget.value)}
          />
          <OctantIconButton type="submit" label="Search">
            <Search size={16} aria-hidden="true" />
          </OctantIconButton>
          {openLink && (
            <OctantIconButton
              type="button"
              label="Open from link"
              onClick={() => setFromLink(true)}
            >
              <Link size={16} aria-hidden="true" />
            </OctantIconButton>
          )}
        </form>
      )}
      <CloudEntries key={props.query} {...props} />
    </>
  );
}

export function CloudEntries({ client, opaqueRef, query, onChoose }: Listing) {
  const [cursor, setCursor] = useState<string>();
  const [page, setPage] = useState<CloudDocumentBrowseResult>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void client
      .browse({ opaqueRef, ...(query ? { query } : {}), ...(cursor ? { cursor } : {}) }, signal)
      .then((result) => {
        if (!signal.aborted) setPage(result);
      })
      .catch(() => {
        if (!signal.aborted) setPage({ outcome: "refused" });
      });
    return () => controller.abort();
  }, [client, opaqueRef, query, cursor]);

  if (!page) return <OctantEmpty state="loading" title="Loading items" />;
  if (page.outcome === "refused")
    return (
      <OctantEmpty
        state="warning"
        title="These items are unavailable"
        message="Check this account’s access."
      />
    );
  return (
    <>
      {page.items.length === 0 && <p role="status">{query ? "No matches" : "No items"}</p>}
      {page.items.map((item) => {
        const Icon = icons[item.kind];
        if (item.kind === "reference") {
          return (
            <div key={item.opaqueRef}>
              <p>{item.title}</p>
              <p className="oct-meta">Linked attachment. Open it separately with Files access.</p>
            </div>
          );
        }
        return (
          <OctantButton
            key={item.opaqueRef}
            className="cloud-document-row"
            variant="ghost"
            onClick={() => onChoose(item)}
          >
            <Icon size={16} aria-hidden="true" />
            <span>{item.title}</span>
          </OctantButton>
        );
      })}
      {(cursor || page.cursor) && (
        <div className="flex flex-wrap gap-2">
          {cursor && (
            <OctantButton
              variant="outline"
              onClick={() => {
                setPage(undefined);
                setCursor(undefined);
              }}
            >
              First page
            </OctantButton>
          )}
          {page.cursor && (
            <OctantButton
              variant="outline"
              onClick={() => {
                setPage(undefined);
                setCursor(page.cursor);
              }}
            >
              Next page
            </OctantButton>
          )}
        </div>
      )}
    </>
  );
}

function OpenLink(props: {
  readonly resolve: NonNullable<CloudDocumentClient["openLink"]>;
  readonly rootRef: string;
  readonly onChoose: Listing["onChoose"];
  readonly onClose: () => void;
}) {
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => request.current?.abort(), []);
  const [link, setLink] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "refused">("idle");
  const open = async () => {
    if (state === "busy" || !link.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setState("busy");
    const result = await props
      .resolve({ opaqueRef: props.rootRef, link: link.trim() }, controller.signal)
      .catch(() => undefined);
    if (controller.signal.aborted) return;
    if (result?.outcome === "resolved" && result.item.kind === "document")
      props.onChoose(result.item);
    else setState("refused");
  };
  return (
    <>
      <form
        noValidate
        className="flex min-w-0 items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          void open();
        }}
      >
        <OctantInput
          autoComplete="off"
          spellCheck={false}
          aria-label="Document link"
          maxLength={2048}
          placeholder="Document link"
          value={link}
          onChange={(event) => setLink(event.currentTarget.value)}
          disabled={state === "busy"}
        />
        <OctantButton type="submit" disabled={state === "busy" || !link.trim()}>
          Open
        </OctantButton>
        <OctantIconButton type="button" label="Back to search" onClick={props.onClose}>
          <X size={16} aria-hidden="true" />
        </OctantIconButton>
      </form>
      {state === "refused" && (
        <OctantAlert layout="row" tone="warning">
          This account couldn’t open that link.
        </OctantAlert>
      )}
    </>
  );
}
