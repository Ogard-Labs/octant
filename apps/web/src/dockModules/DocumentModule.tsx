import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { CloudDocumentsView } from "../cloudDocuments/CloudDocumentsView";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { useFileDisplay } from "../privacy/displayMask";
import { unavailable } from "./moduleState";
import { DockDocumentTool } from "../shell/DockDocumentTool";
import { decodeThreadId } from "@octant/contracts";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PreviewManifest } from "@octant/contracts/previews";
import { DocumentComposerContext } from "../preview/documentComposer";
import { OfficeEditorScope } from "../preview/OfficeEditor";
import { DocumentQuoteScope } from "../preview/DocumentQuote";
import { PreviewShell } from "../preview/PreviewShell";
import { usePreviewController } from "../preview/usePreviewController";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { noticeTouches, useCodeFileChangeWatch } from "../checkout/useCodeFileChangeWatch";
import type { LocalDocument } from "../shell/writtenDocuments";

type Props = Pick<
  ThreadUtilityDockContentProps,
  | "cloudDocuments"
  | "checkoutThreadClient"
  | "onOpenFile"
  | "serverUrl"
  | "subject"
  | "windowCapability"
  | "writtenDocumentPath"
  | "localDocuments"
  | "previewClient"
  | "onOpenDocument"
  | "onOpenPreview"
>;

type OfficePreview = {
  readonly manifest: PreviewManifest | undefined;
  readonly denied: boolean;
  readonly canRetry: boolean;
  readonly refresh: () => void;
};
type ViewProps = Props & {
  readonly publishOfficePreview: ((preview: OfficePreview | undefined) => void) | undefined;
};

// A grant refresh can replace the wrapper around the local viewer. Keep the
// edit and its authority bound to the selected local file above that wrapper.
export default function DocumentModule(props: Props) {
  const [preview, publish] = useState<OfficePreview>();
  const composer = useContext(DocumentComposerContext);
  const { subject } = props;
  const { target, checkoutPath } = props.localDocuments?.[0] ?? {};
  const editor =
    composer?.mode === subject.mode &&
    composer.canEditOffice &&
    target?.kind === "file" &&
    (subject.mode === THREAD_ROUTE.checkout
      ? target.checkoutThreadId === subject.threadId &&
        subject.checkoutId !== undefined &&
        composer.checkoutId === subject.checkoutId &&
        checkoutPath !== undefined &&
        !checkoutPath.startsWith("/") &&
        !checkoutPath.split("/").some((part) => part.toLowerCase() === ".git")
      : subject.mode === THREAD_ROUTE.folder && target.checkoutThreadId === undefined) &&
    target.projectId === subject.projectId &&
    composer.projectId === target.projectId &&
    composer.threadId === subject.threadId &&
    /\.(docx|xlsx|pptx)$/i.test(target.displayName)
      ? props.previewClient?.text
      : undefined;
  const officeOpen = composer?.officeOpen;
  const localOffice = editor !== undefined && preview !== undefined && !preview.denied;
  useLayoutEffect(() => {
    if (!officeOpen || !localOffice) return;
    officeOpen.current = true;
    return () => {
      officeOpen.current = false;
    };
  }, [officeOpen, localOffice]);
  return (
    <OfficeEditorScope
      text={
        preview?.denied ||
        (preview?.manifest && preview.manifest.target.checkoutThreadId !== target?.checkoutThreadId)
          ? undefined
          : editor
      }
      scope={JSON.stringify([
        composer?.scope,
        subject.mode,
        subject.threadId,
        subject.checkoutId,
        subject.hostId,
        target?.hostId,
        target?.projectId,
        target?.targetId,
        target?.opaqueRef,
      ])}
      reconnecting={composer?.reconnecting === true}
      manifest={preview?.manifest}
      canRetry={preview?.canRetry === true}
      refresh={preview?.refresh}
    >
      <DocumentViews {...props} publishOfficePreview={editor ? publish : undefined} />
    </OfficeEditorScope>
  );
}

function DocumentViews(props: ViewProps) {
  const { subject, cloudDocuments } = props;
  if (
    cloudDocuments?.roots.length &&
    subject.projectId &&
    subject.threadId &&
    (subject.mode === THREAD_ROUTE.folder ||
      (subject.mode === THREAD_ROUTE.checkout && subject.checkoutId))
  ) {
    const local = props.localDocuments?.[0]?.target;
    const localKey =
      local?.targetId ??
      (subject.mode === THREAD_ROUTE.checkout ? props.writtenDocumentPath : undefined);
    return (
      <CloudDocumentsView
        key={JSON.stringify([
          cloudDocuments.scopeKey,
          subject.mode,
          subject.projectId,
          subject.threadId,
          subject.checkoutId,
          subject.hostId,
        ])}
        documents={cloudDocuments}
        localKey={localKey}
      >
        <LocalDocumentView {...props} />
      </CloudDocumentsView>
    );
  }
  return <LocalDocumentView {...props} />;
}

function LocalDocumentView(props: ViewProps) {
  const selected = props.localDocuments?.[0];
  if (selected !== undefined) {
    const { target } = selected;
    if (
      !props.previewClient ||
      target.projectId !== props.subject.projectId ||
      target.kind !== "file" ||
      (props.subject.mode === THREAD_ROUTE.checkout
        ? target.checkoutThreadId !== props.subject.threadId || !props.subject.checkoutId
        : props.subject.mode !== THREAD_ROUTE.folder || target.checkoutThreadId !== undefined)
    ) {
      return unavailable("document", "This thread can't show the document.");
    }
    return (
      <LocalFileDocument
        key={JSON.stringify([
          props.subject.threadId,
          target.hostId,
          target.projectId,
          target.targetId,
          target.opaqueRef,
        ])}
        {...props}
        selected={selected}
      />
    );
  }
  if (props.subject.mode !== THREAD_ROUTE.checkout || props.checkoutThreadClient === undefined) {
    return unavailable("document", "This thread can't show the document.");
  }
  if (props.writtenDocumentPath === undefined) {
    return unavailable(
      "document",
      "A document the agent writes in this thread shows here.",
      "No document yet",
    );
  }
  return (
    <DockDocumentTool
      key={JSON.stringify([
        props.subject.threadId,
        props.subject.checkoutId,
        props.writtenDocumentPath,
      ])}
      {...(props.subject.checkoutId === undefined ? {} : { checkoutId: props.subject.checkoutId })}
      client={props.checkoutThreadClient}
      onOpenFile={props.onOpenFile}
      path={props.writtenDocumentPath}
      {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
      threadId={decodeThreadId(props.subject.threadId)}
      {...(props.windowCapability === undefined
        ? {}
        : { windowCapability: props.windowCapability })}
    />
  );
}

function LocalFileDocument(props: ViewProps & { readonly selected: LocalDocument }) {
  const { target, origin, checkoutPath } = props.selected;
  const preview = usePreviewController({
    client: props.previewClient,
    target,
    enabled: true,
    scope: JSON.stringify([props.subject.mode, props.subject.threadId, props.subject.checkoutId]),
  });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const ready = preview.model.status === "ready" || preview.model.status === "limited-fidelity";
  const watching = ready || preview.model.status === "refreshing";
  useEffect(() => () => clearTimeout(timer.current), [watching]);
  useCodeFileChangeWatch({
    enabled: checkoutPath !== undefined && !checkoutPath.startsWith("/") && watching,
    threadId: target.checkoutThreadId,
    checkoutId: props.subject.checkoutId,
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    onChanged: (notice) => {
      if (checkoutPath === undefined || !noticeTouches(notice, checkoutPath)) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(preview.retry, 300);
    },
  });
  const display = useFileDisplay();
  const publish = props.publishOfficePreview;
  const manifest = ready ? preview.model.manifest : undefined;
  const denied = preview.model.status === "unauthorized";
  const canRetry = preview.model.canRetry;
  useLayoutEffect(() => {
    if (!publish) return;
    publish({ manifest, denied, canRetry, refresh: preview.retry });
    return () => publish(undefined);
  }, [publish, manifest, denied, canRetry, preview.retry]);
  const choices = props.localDocuments ?? [];
  const heading = (
    <div className="preview-shell__document">
      {choices.length > 1 ? (
        <OctantSelectField
          aria-label="Document"
          value={target.targetId}
          variant="bare"
          options={choices.map((choice) => ({
            id: choice.target.targetId,
            label: display.text(choice.target.displayName) + " · " + display.text(choice.origin),
          }))}
          onValueChange={(id) => {
            const choice = choices.find((item) => item.target.targetId === id);
            if (choice) props.onOpenDocument?.(choice);
          }}
        />
      ) : (
        <h2 title={display.text(target.displayName)}>{display.text(target.displayName)}</h2>
      )}
      <span className="oct-meta">
        {choices.length === 1 ? display.text(origin) + " · " : ""}
        {publish && !denied && !display.enabled ? "Preview" : "Read only"}
      </span>
    </div>
  );
  return (
    <DocumentQuoteScope subject={props.subject} preview={preview}>
      <PreviewShell
        heading={heading}
        target={target}
        model={preview.model}
        {...(props.onOpenPreview === undefined
          ? {}
          : { onOpenTab: () => props.onOpenPreview?.(target) })}
        onRetry={preview.retry}
        onCancel={preview.cancel}
        onHandoff={preview.handoff}
        handoffPending={preview.handoffPending}
        onCancelHandoff={preview.cancelHandoff}
        {...(preview.handoffMessage === undefined
          ? {}
          : { handoffMessage: preview.handoffMessage })}
      />
    </DocumentQuoteScope>
  );
}
