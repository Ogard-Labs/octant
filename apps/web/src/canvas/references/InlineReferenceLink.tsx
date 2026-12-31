import { canvasInlineReference } from "@octant/domain/canvas-document-policy";
import { useContext, useEffect, useState, type ReactNode } from "react";
import { ThreadReferenceChip } from "../../threadReferences/ThreadReferenceChip";
import { useThreadReferences } from "../../threadReferences/useThreadReferences";
import { OctantButton } from "../../ui/base/OctantButton";
import { FileGlyph } from "../../checkout/FileGlyph";
import { Layers } from "../../ui/icons";
import { INLINE_REFERENCE_CLASS, InlineReferenceFace } from "../../ui/InlineReference";
import {
  CanvasInlineReferencesContext,
  type CanvasInlineReferenceTarget,
} from "./canvasInlineReferences";

export interface InlineReferenceLinkProps {
  /** An `octant:` link that names a Canvas, a thread or a Project file. */
  readonly href: string;
  /** The name as the text writes it. */
  readonly name: string;
  readonly children: ReactNode;
}

/**
 * A Canvas, a thread or a Project file a document names inline. It is drawn
 * as a reference only where this window may open what it names, and as the
 * text alone everywhere else, so a name never reveals more than the reader
 * may see.
 */
export function InlineReferenceLink(props: InlineReferenceLinkProps) {
  const reference = canvasInlineReference(props.href);
  if (reference === undefined) return <>{props.children}</>;
  if (reference.kind === "file") {
    return (
      <FileInlineReference name={props.name} path={reference.path}>
        {props.children}
      </FileInlineReference>
    );
  }
  return reference.kind === "thread" ? (
    <ThreadInlineReference name={props.name} threadId={reference.id}>
      {props.children}
    </ThreadInlineReference>
  ) : (
    <CanvasInlineReference canvasId={reference.id} name={props.name}>
      {props.children}
    </CanvasInlineReference>
  );
}

/**
 * A file of the Canvas's Project, drawn as a reference that opens it where
 * this window has the Project's file surface; the host checks the reader
 * again as it opens. Anywhere else it is the name the text writes.
 */
function FileInlineReference(props: {
  readonly path: string;
  readonly name: string;
  readonly children: ReactNode;
}) {
  const open = useContext(CanvasInlineReferencesContext)?.openFile;
  if (open === undefined) return <>{props.children}</>;
  return (
    <OctantButton
      aria-label={`Open file ${props.path}`}
      className={INLINE_REFERENCE_CLASS}
      onClick={() => open(props.path)}
      title={props.path}
      type="button"
      variant="bare"
    >
      <InlineReferenceFace glyph={<FileGlyph path={props.path} />} label={props.name} />
    </OctantButton>
  );
}

/** A thread the window lists is drawn as the thread's reference; any other is its name. */
function ThreadInlineReference(props: {
  readonly threadId: string;
  readonly name: string;
  readonly children: ReactNode;
}) {
  const references = useThreadReferences();
  if (
    references.find(props.threadId) === undefined &&
    references.findElsewhere(props.threadId) === undefined
  )
    return <>{props.children}</>;
  return <ThreadReferenceChip look="reference" threadId={props.threadId} title={props.name} />;
}

/** A Canvas the host says this window may open is drawn as a reference that opens it. */
function CanvasInlineReference(props: {
  readonly canvasId: string;
  readonly name: string;
  readonly children: ReactNode;
}) {
  const references = useContext(CanvasInlineReferencesContext);
  const [target, setTarget] = useState<CanvasInlineReferenceTarget | undefined>(undefined);
  useEffect(() => {
    if (references === undefined) return;
    let live = true;
    references.check(props.canvasId).then(
      (answer) => {
        if (live) setTarget(answer);
      },
      () => {
        if (live) setTarget({ kind: "closed" });
      },
    );
    return () => {
      live = false;
    };
  }, [references, props.canvasId]);
  if (references === undefined || target?.kind !== "open") return <>{props.children}</>;
  const face = (
    <InlineReferenceFace glyph={<Layers aria-hidden="true" size={16} />} label={props.name} />
  );
  const open = target.open;
  if (open === undefined) {
    return (
      <span className={INLINE_REFERENCE_CLASS} title={`Artifact: ${target.title}`}>
        {face}
      </span>
    );
  }
  return (
    <OctantButton
      aria-label={`Open artifact ${target.title}`}
      className={INLINE_REFERENCE_CLASS}
      onClick={open}
      type="button"
      variant="bare"
    >
      {face}
    </OctantButton>
  );
}
