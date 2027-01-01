import { useId, useRef, type ReactNode } from "react";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantButton } from "../ui/base/OctantButton";
import { MaskedIdentity } from "../privacy/MaskedIdentity";
import "./storage.css";

export function StorageDialog(props: {
  readonly title: string;
  readonly children: ReactNode;
  readonly onClose: () => void;
  readonly actions?: ReactNode;
  readonly message?: string | undefined;
  readonly busy?: boolean;
}) {
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  return (
    <OctantDialog
      open
      label={props.title}
      labelledBy={id}
      initialFocus={title}
      onClose={props.onClose}
      className="storage-dialog"
    >
      <OctantDialogHeader title={props.title} titleId={id} titleRef={title} />
      <div className="storage-body" aria-busy={props.busy}>
        {props.children}
      </div>
      <div role="status">{props.message ?? (props.busy ? "Loading…" : null)}</div>
      <OctantDialogFooter>
        <OctantButton type="button" variant="secondary" onClick={props.onClose}>
          {props.actions ? "Cancel" : "Close"}
        </OctantButton>
        {props.actions}
      </OctantDialogFooter>
    </OctantDialog>
  );
}
export function StorageLocation(props: {
  readonly provider: string;
  readonly name: string;
  readonly interactive?: boolean;
}) {
  const provider =
    (
      {
        local: "Local folder",
        folder: "Local folder",
        "google-drive": "Google Drive",
        onedrive: "OneDrive",
        dropbox: "Dropbox",
        jottacloud: "Jottacloud online",
        webdav: "WebDAV",
        s3: "S3 archive",
      } as Readonly<Record<string, string>>
    )[props.provider] ?? props.provider;
  return (
    <span>
      {provider} ·{" "}
      <MaskedIdentity kind="account" value={props.name} interactive={props.interactive !== false} />
    </span>
  );
}
export function Comparison(props: {
  readonly before: string;
  readonly after: string;
  readonly left: string;
  readonly right: string;
}) {
  return (
    <div className="storage-comparison">
      <div>
        <strong>{props.left}</strong>
        <pre>{props.before}</pre>
      </div>
      <div>
        <strong>{props.right}</strong>
        <pre>{props.after}</pre>
      </div>
    </div>
  );
}
