import type {
  CloudDocumentConnect,
  CloudDocumentConnection,
} from "@octant/contracts/cloud-documents";
import { useId, useState } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { MaskedIdentity } from "../privacy/MaskedIdentity";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import {
  OctantField,
  OctantFieldDescription,
  OctantFieldError,
  OctantFieldLabel,
} from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { GoogleClientGuidance } from "./GoogleClientGuidance";
import { SettingsFormDialog } from "./SettingsFormDialog";

export interface DocumentSetup {
  readonly service: "drive" | "onedrive" | "outlook";
  readonly picker: boolean;
  readonly current?: CloudDocumentConnection;
}

// The broker returns the verified tenant GUID for a personal Microsoft grant.
const consumerTenant = "9188040d-6c67-4c5b-b112-36a304b66dad";
const guid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const desktopId = /^[A-Za-z0-9_-]{1,200}\.apps\.googleusercontent\.com$/;

export function documentPermission(
  service: DocumentSetup["service"],
  picker: boolean,
  write: boolean,
) {
  if (service === "outlook") return "Mail.Read";
  if (service === "onedrive") return write ? "Files.ReadWrite" : "Files.Read";
  if (picker) return "drive.file";
  return write ? "drive.readonly and drive.file" : "drive.readonly";
}

export function CloudDocumentConnectDialog(props: {
  readonly setup: DocumentSetup;
  readonly onStart: (input: CloudDocumentConnect) => void;
  readonly onClose: () => void;
}) {
  const { service, current } = props.setup;
  const display = useSettingsDisplay();
  const google = service === "drive";
  const mail = service === "outlook";
  const id = useId();
  const [clientId, setClientId] = useState("");
  const [personal, setPersonal] = useState(
    !current?.tenant ||
      current.tenant === "consumers" ||
      current.tenant.toLowerCase() === consumerTenant,
  );
  const [tenant, setTenant] = useState(personal ? "" : (current?.tenant ?? ""));
  const [library, setLibrary] = useState(current?.libraryId ?? "");
  const [picker, setPicker] = useState(props.setup.picker);
  const [write, setWrite] = useState(!mail && current?.permission === "read-write");
  const [offline, setOffline] = useState(false);
  const invalidClient = !(google ? desktopId : guid).test(clientId.trim());
  const invalidTenant =
    !google &&
    !personal &&
    (!guid.test(tenant.trim()) || tenant.trim().toLowerCase() === consumerTenant);
  const invalidLibrary = !/^[a-zA-Z0-9_!-]{0,256}$/.test(library.trim());
  const reason = invalidClient
    ? "Enter a valid client ID."
    : invalidTenant
      ? "Enter a valid tenant ID."
      : invalidLibrary
        ? "Check the library ID."
        : undefined;
  const label = google ? "Google Drive" : mail ? "Outlook Mail" : "OneDrive";
  const scope = documentPermission(service, picker, write);
  const clientLabel = google ? "Desktop client ID" : "Application (client) ID";
  const submit = () => {
    if (reason !== undefined) return;
    props.onStart({
      route: google ? "personal" : "microsoft",
      clientId: clientId.trim(),
      service,
      picker,
      offline,
      permission: picker || write ? "read-write" : "read-only",
      ...(google ? {} : { tenant: personal ? "consumers" : tenant.trim().toLowerCase() }),
      ...(service === "onedrive" && !personal && library.trim()
        ? { libraryId: library.trim() }
        : {}),
      ...(current === undefined ? {} : { replaces: current.connectionId }),
    });
  };
  return (
    <SettingsFormDialog
      open
      title={(current === undefined ? "Connect " : "Manage ") + label}
      description={
        current === undefined ? (
          "Sign in through your system browser. Octant keeps credentials on this computer."
        ) : (
          <>
            Reconnect or switch account in your browser to replace this connection for{" "}
            <MaskedIdentity
              className="wrap-anywhere"
              kind="account"
              value={display.text(current.account, "account")}
            />
            .
          </>
        )
      }
      onClose={props.onClose}
      onSubmit={submit}
      submitDisabled={reason !== undefined}
      reason={reason}
      submitLabel={
        picker ? "Open Google Picker" : google ? "Continue to Google" : "Continue to Microsoft"
      }
    >
      {google ? null : (
        <fieldset className="settings-form-dialog__choices settings-form-dialog__choice-row">
          <legend>Account type</legend>
          <OctantToggleGroup
            aria-label="Account type"
            value={[personal ? "personal" : "organization"]}
            onValueChange={([value]) => {
              if (!value) return;
              setPersonal(value === "personal");
              setTenant("");
              setLibrary("");
              setWrite(false);
              setOffline(false);
            }}
          >
            <OctantToggleGroupItem value="personal">Personal</OctantToggleGroupItem>
            <OctantToggleGroupItem value="organization">Work or school</OctantToggleGroupItem>
          </OctantToggleGroup>
        </fieldset>
      )}
      {google && current !== undefined && (
        <fieldset className="settings-form-dialog__choices settings-form-dialog__choice-row">
          <legend>Files</legend>
          <OctantToggleGroup
            aria-label="Drive access"
            value={[picker ? "picker" : "drive"]}
            onValueChange={([value]) => {
              if (!value) return;
              setPicker(value === "picker");
              setWrite(false);
            }}
          >
            <OctantToggleGroupItem value="picker">Selected files</OctantToggleGroupItem>
            <OctantToggleGroupItem value="drive">All Drive files</OctantToggleGroupItem>
          </OctantToggleGroup>
        </fieldset>
      )}
      <fieldset className="settings-form-dialog__choices cloud-document-access">
        <legend>Access</legend>
        {!picker && !mail && (
          <label>
            <OctantCheckbox
              checked={write}
              onChange={(event) => setWrite(event.currentTarget.checked)}
            />
            {google ? "Allow writes to app-authorized files" : "Allow writes to files"}
          </label>
        )}
        <OctantFieldDescription>
          {google
            ? picker
              ? "Google grants read and write access to files authorized for this app, including previous selections. Octant uses only the files you choose here."
              : "Google grants read access across Drive. This includes files outside your selection."
            : mail
              ? "Read messages and attachments in your primary Outlook.com or Exchange Online mailbox. No sending or changes."
              : "Microsoft can grant access to all your files, beyond the selected item or library."}{" "}
          Octant requests {google ? "" : "openid and "}
          {scope}.
        </OctantFieldDescription>
        <label>
          <OctantCheckbox
            checked={offline}
            onChange={(event) => setOffline(event.currentTarget.checked)}
          />
          Keep access after restart {google ? "with offline access" : "(offline_access)"}
        </label>
        {picker && offline && (
          <OctantFieldDescription>
            Windows has a credential size limit. If saving this selection fails, choose fewer files.
          </OctantFieldDescription>
        )}
      </fieldset>
      <OctantField>
        <OctantFieldLabel htmlFor={id}>{clientLabel}</OctantFieldLabel>
        <OctantInput
          autoComplete="off"
          id={id}
          spellCheck={false}
          {...display.field(clientId, setClientId, "account")}
          maxLength={256}
          aria-invalid={clientId.length > 0 && invalidClient}
        />
        <OctantCollapsible
          className="cloud-document-client-help"
          summary="Where to get this ID"
          summaryClassName="oct-meta"
        >
          {google ? (
            <ol>
              <li>
                <GoogleClientGuidance />
              </li>
              <li>Enable the Google Picker and Drive APIs, and Docs, Sheets or Slides if used.</li>
              <li>Create a standard Desktop client separate from your MCP client.</li>
              <li>Paste its public ID above. Leave the secret out.</li>
            </ol>
          ) : (
            <ol>
              <li>
                In Microsoft Entra, register separate public desktop apps for Files and Mail.
                Reusing one can combine permissions or invalidate access.
              </li>
              <li>Match your account type, with delegated permissions and no secret.</li>
              <li>
                Add this redirect URI:{" "}
                <span className="cloud-document-client-help__uri">
                  http://localhost/octant/documents/microsoft
                </span>
              </li>
              <li>Paste the app's ID above.</li>
            </ol>
          )}
        </OctantCollapsible>
        {current !== undefined && (
          <OctantFieldDescription>
            To narrow access, you may need a different client ID if earlier permissions still apply.
          </OctantFieldDescription>
        )}
        {clientId.length > 0 && invalidClient && (
          <OctantFieldError>
            {google
              ? "Use the Desktop client ID ending in .apps.googleusercontent.com."
              : "Enter the application ID as a GUID."}
          </OctantFieldError>
        )}
      </OctantField>
      {!google && !personal && (
        <>
          <OctantField>
            <OctantFieldLabel htmlFor={id + "-tenant"}>Directory (tenant) ID</OctantFieldLabel>
            <OctantInput
              autoComplete="off"
              id={id + "-tenant"}
              spellCheck={false}
              maxLength={36}
              {...display.field(tenant, setTenant, "account")}
              aria-invalid={tenant.length > 0 && invalidTenant}
            />
            {tenant.length > 0 && invalidTenant && (
              <OctantFieldError>
                Enter the tenant GUID for a work or school account.
              </OctantFieldError>
            )}
          </OctantField>
          {service === "onedrive" && (
            <OctantField>
              <OctantFieldLabel htmlFor={id + "-library"}>
                SharePoint library drive ID (optional)
              </OctantFieldLabel>
              <OctantInput
                autoComplete="off"
                id={id + "-library"}
                spellCheck={false}
                maxLength={256}
                {...display.field(library, setLibrary, "account")}
                aria-invalid={invalidLibrary}
              />
              {invalidLibrary ? (
                <OctantFieldError>Enter a drive ID without a URL or path.</OctantFieldError>
              ) : (
                <OctantFieldDescription>
                  Leave blank for your OneDrive. Enter an ID to use only that authorized library.
                </OctantFieldDescription>
              )}
            </OctantField>
          )}
        </>
      )}
    </SettingsFormDialog>
  );
}
