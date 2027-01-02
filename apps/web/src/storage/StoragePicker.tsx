import type { PickerGroup } from "@octant/domain";
import { providerModelLabel } from "../providers/providerModelLabel";
import type { StorageProfile, StorageItem, StorageResult } from "@octant/contracts/storage";
import { useEffect, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { File, FolderOpen } from "../ui/icons";
import { StorageDialog, StorageLocation } from "./StorageDialog";
import { StorageSetup } from "./StorageSetup";
import { storageMessage, useStorageRequest, type Preview } from "./storageHost";
import { stageStorageFile, useStorageChoiceExpired } from "./storageDraft";

export interface StorageTarget {
  readonly groups?: ReadonlyArray<PickerGroup> | undefined;
  readonly threadId?: string | undefined;
  readonly remote?: boolean;
  readonly projectId?: string | undefined;
  readonly createsScratchProject?: boolean;
  readonly model?: string | undefined;
  readonly provider?: string | undefined;
}
interface PickerProps extends StorageTarget {
  readonly onClose: () => void;
  readonly onAttach?: ((file: globalThis.File) => void) | undefined;
  readonly initial?: StorageProfile;
  readonly copy?: Preview;
}

function fileOf(preview: Preview) {
  const bytes = Uint8Array.from(atob(preview.base64), (c) => c.charCodeAt(0));
  const extension = preview.name.split(".").pop()?.toLowerCase();
  const types: Readonly<Record<string, string>> = {
    md: "text/markdown",
    markdown: "text/markdown",
    txt: "text/plain",
    pdf: "application/pdf",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
  };
  const fallback = types[extension ?? ""] ?? "application/octet-stream";
  return new globalThis.File([bytes], preview.name, { type: preview.mimeType ?? fallback });
}

export function StoragePicker(props: PickerProps) {
  const { host, run, stop, busy, message, setMessage } = useStorageRequest();
  const target =
    props.onAttach && props.model && props.provider && !props.remote
      ? {
          model: props.model,
          provider: props.provider,
          ...(props.threadId ? { threadId: props.threadId } : {}),
          ...(props.projectId ? { projectId: props.projectId } : {}),
        }
      : undefined;
  const [profiles, setProfiles] = useState<ReadonlyArray<StorageProfile>>([]);
  const [profile, setProfile] = useState(props.initial);
  const [path, setPath] = useState<ReadonlyArray<StorageItem>>([]);
  const [query, setQuery] = useState("");
  const [listing, setListing] = useState<Extract<StorageResult, { outcome: "list" }>>();
  const [opened, setOpened] = useState<Preview>();
  const expired = useStorageChoiceExpired(opened?.choiceExpiresAt);
  const [pins, setPins] = useState<ReadonlyArray<StorageItem>>([]);
  const [adding, setAdding] = useState<"folder" | "start">();
  const [name, setName] = useState(props.copy?.name ?? "");
  const [receipt, setReceipt] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string>();
  const choice = useRef<string | undefined>(undefined);
  const folderRef = path.at(-1)?.ref;
  const profileId = profile?.id;
  const location = folderRef ? { folderRef } : {};
  const forCopy = props.copy !== undefined;

  useEffect(
    () => () => {
      if (choice.current) void host.request({ kind: "cancel-choice", choiceId: choice.current });
    },
    [host],
  );
  useEffect(() => {
    setListing(undefined);
    if (!profileId) {
      void run({ kind: "profiles" }).then((result) => {
        if (result?.outcome === "profiles") setProfiles(result.profiles);
        else if (result) setMessage(storageMessage(result));
      });
    } else {
      setPins(host.pins.get(profileId) ?? []);
      void run({
        kind: "list",
        profileId,
        ...(folderRef ? { folderRef } : {}),
        ...(search ? { query: search } : {}),
        ...(cursor ? { cursor } : {}),
      }).then((result) => {
        if (result?.outcome === "list") setListing(result);
        else if (result) setMessage(storageMessage(result));
      });
    }
    return stop;
  }, [cursor, folderRef, host, profileId, revision, run, search, setMessage, stop]);

  function back() {
    stop();
    if (choice.current) void host.request({ kind: "cancel-choice", choiceId: choice.current });
    choice.current = undefined;
    setOpened(undefined);
  }
  function navigate(next: ReadonlyArray<StorageItem>, destination = profile) {
    back();
    setProfile(destination);
    setPath(next);
    setCursor(undefined);
    setSearch("");
    setQuery("");
    setListing(undefined);
    setRevision((n) => n + 1);
  }
  function home() {
    navigate([]);
    setProfile(undefined);
  }
  async function open(item: StorageItem) {
    if (!profile) return;
    if (item.folder) {
      navigate([...path, item]);
      return;
    }
    const result = await run({
      kind: "preview",
      profileId: profile.id,
      ref: item.ref,
      ...(target && !props.createsScratchProject ? { target } : {}),
    });
    if (!result) return;
    if (result.outcome !== "preview") {
      setMessage(storageMessage(result));
      return;
    }
    if (result.name !== item.name) {
      if (result.choiceId) void host.request({ kind: "cancel-choice", choiceId: result.choiceId });
      setMessage("This file changed. Refresh the folder and choose it again.");
      return;
    }
    host.recents.set(
      profile.id,
      [item, ...(host.recents.get(profile.id) ?? []).filter((f) => f.ref !== item.ref)].slice(0, 8),
    );
    choice.current = result.choiceId;
    setOpened(
      props.createsScratchProject && item.canEdit
        ? {
            ...result,
            reason:
              "To work on the original, choose a Project before attaching it, or start the thread and attach it there. You can attach a copy now.",
          }
        : result,
    );
  }
  const canLink =
    !props.createsScratchProject &&
    !!target &&
    opened?.canEdit &&
    !!opened.choiceId &&
    opened.choiceExpiresAt !== undefined &&
    !expired &&
    opened.text !== undefined;
  function attach(original: boolean) {
    if (!opened || !props.onAttach || !profile) return;
    const file = fileOf(opened);
    if (original) {
      if (
        !canLink ||
        !opened.choiceId ||
        choice.current !== opened.choiceId ||
        opened.choiceExpiresAt === undefined ||
        opened.choiceExpiresAt <= Date.now()
      )
        return;
      stageStorageFile(file, {
        host,
        choiceId: opened.choiceId,
        choiceExpiresAt: opened.choiceExpiresAt,
        projectId: props.projectId,
        threadId: props.threadId,
        model: props.model,
        provider: props.provider,
      });
      choice.current = undefined;
    }
    props.onAttach(file);
    props.onClose();
  }
  async function saveCopy() {
    if (!profile?.writable || !props.copy || busy || receipt) return;
    const result = await run({
      kind: "save-copy",
      profileId: profile.id,
      ...location,
      name: name.trim(),
      base64: props.copy.base64,
    });
    if (!result) return;
    if (
      result.outcome === "saved-locally" ||
      result.outcome === "saved-to-provider" ||
      result.outcome === "unconfirmed"
    )
      setReceipt(storageMessage(result));
    else setMessage(storageMessage(result));
  }
  const canCopy = name.trim() !== "" && !/[\\/]/.test(name) && name !== "." && name !== "..";
  const recent = profile ? (host.recents.get(profile.id) ?? []) : [];
  const [copying, setCopying] = useState(false);
  const shortList = path.length === 0 && !cursor && !search;
  const pin = (item: StorageItem) => {
    if (!profile) return;
    const next = pins.some((p) => p.ref === item.ref)
      ? pins.filter((p) => p.ref !== item.ref)
      : [...pins, item];
    host.pins.set(profile.id, next);
    setPins(next);
  };
  const row = (item: StorageItem, shortcut = false) => (
    <div key={item.ref} className="storage-row">
      <OctantButton variant="ghost" disabled={busy} onClick={() => void open(item)}>
        {item.folder ? (
          <FolderOpen aria-hidden="true" size={16} />
        ) : (
          <File aria-hidden="true" size={16} />
        )}
        {item.name}
      </OctantButton>
      {item.folder ? (
        <OctantButton variant="ghost" disabled={busy} onClick={() => pin(item)}>
          {pins.some((p) => p.ref === item.ref) ? "Unpin" : "Pin folder"}
        </OctantButton>
      ) : shortcut ? null : (
        <span>{item.canEdit ? "Supports edits" : "Copy only"}</span>
      )}
    </div>
  );
  const title = forCopy
    ? "Save a copy"
    : props.onAttach
      ? "Attach from storage"
      : "Open from storage";
  return (
    <StorageDialog
      title={title}
      onClose={props.onClose}
      busy={busy}
      message={receipt ?? message}
      actions={
        receipt ? undefined : opened && props.onAttach ? (
          <>
            <OctantButton variant="secondary" onClick={() => attach(false)}>
              Attach a copy
            </OctantButton>
            <OctantButton disabled={!canLink} onClick={() => attach(true)}>
              Work on original
            </OctantButton>
          </>
        ) : forCopy && profile ? (
          <OctantButton
            disabled={!canCopy || !profile.writable || !listing || busy}
            onClick={() => void saveCopy()}
          >
            Save a copy
          </OctantButton>
        ) : undefined
      }
    >
      {!profile ? (
        <>
          {profiles.map((account, index) => {
            const unavailable = account.provider === "s3" || (forCopy && !account.writable);
            return (
              <div className="storage-row" key={account.id}>
                <OctantButton
                  variant="ghost"
                  disabled={unavailable}
                  onClick={() => navigate([], account)}
                >
                  <StorageLocation
                    provider={account.provider}
                    name={account.name}
                    interactive={false}
                  />{" "}
                  · {index + 1}
                </OctantButton>
                <span>
                  {account.provider === "s3"
                    ? "Artifact destinations only"
                    : account.writable
                      ? "Read and save"
                      : "Read only"}
                </span>
              </div>
            );
          })}
          {!busy && !profiles.length && !message ? <p>No storage locations yet.</p> : null}
          <OctantButton variant="secondary" onClick={() => setAdding("start")}>
            Add storage
          </OctantButton>
        </>
      ) : (
        <>
          <div className="storage-actions">
            <OctantButton variant="ghost" onClick={home} disabled={!!receipt}>
              Locations
            </OctantButton>
            <StorageLocation provider={profile.provider} name={profile.name} />
            {path.map((p, i) => (
              <OctantButton
                variant="ghost"
                key={p.ref}
                onClick={() => navigate(path.slice(0, i + 1))}
                disabled={!!receipt}
              >
                {p.name}
              </OctantButton>
            ))}
          </div>
          {opened ? (
            <>
              <h3>{opened.name}</h3>
              {opened.text === undefined ? (
                <p>Text preview unavailable. Review the file in its own app before sharing it.</p>
              ) : (
                <pre>{opened.text}</pre>
              )}
              <p role="status">
                {expired
                  ? "This selection expired. Go back to files and choose the original again."
                  : (opened.reason ??
                    (canLink
                      ? "You can review edits to this original."
                      : "This file can only be copied."))}
              </p>
              {props.onAttach ? (
                <p>
                  Attaching sends a snapshot of the entire file to{" "}
                  {target
                    ? providerModelLabel(props.groups ?? [], {
                        providerInstanceId: target.provider,
                        modelId: target.model,
                      })
                    : "the selected model"}
                  . A copy gives no edit access.{" "}
                  {canLink ? (
                    <>
                      Work on original links only this file to{" "}
                      {props.threadId ? "this thread" : "one new thread"}.{" "}
                      {!props.threadId
                        ? "Sending opens that thread, even with the stay shortcut. "
                        : ""}
                      The model can propose changes. Review them before saving.
                    </>
                  ) : !target ? (
                    "Select a provider and model to work on an original."
                  ) : null}
                </p>
              ) : null}
              <div className="storage-actions">
                <OctantButton variant="secondary" onClick={back}>
                  Back to files
                </OctantButton>
                <OctantButton variant="secondary" onClick={() => setCopying(true)}>
                  Save a copy
                </OctantButton>
                {profile.provider === "jottacloud" ? (
                  <OctantButton variant="secondary" onClick={() => setAdding("folder")}>
                    Choose file in Sync
                  </OctantButton>
                ) : null}
              </div>
            </>
          ) : (
            <>
              {path.length ? (
                <OctantButton variant="ghost" onClick={() => navigate(path.slice(0, -1))}>
                  Up one folder
                </OctantButton>
              ) : null}
              {forCopy ? (
                <>
                  <label>
                    New file name
                    <OctantInput
                      value={name}
                      disabled={!!receipt}
                      onChange={(e) => setName(e.currentTarget.value)}
                      maxLength={255}
                    />
                  </label>
                  <p>
                    Creates a new file in this folder. People with access to the folder may see the
                    copy. Your sync app handles uploads from a local folder.
                  </p>
                </>
              ) : null}
              <form
                noValidate
                className="storage-actions"
                onSubmit={(e) => {
                  e.preventDefault();
                  setSearch(query.trim());
                  setCursor(undefined);
                  setRevision((n) => n + 1);
                }}
              >
                <OctantInput
                  aria-label="Search in this folder"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.currentTarget.value)}
                  maxLength={256}
                />
                <OctantButton type="submit" variant="secondary">
                  Search
                </OctantButton>
              </form>
              {shortList && pins.length > 0 ? (
                <section>
                  <h3>Pinned folders</h3>
                  {pins.map((p) => row(p, true))}
                </section>
              ) : null}
              {shortList && !forCopy && recent.length > 0 ? (
                <section>
                  <h3>Recent files</h3>
                  {recent.map((p) => row(p, true))}
                </section>
              ) : null}
              {listing ? (
                <section>
                  <h3>{search ? "Search results" : "This folder"}</h3>
                  {listing.items.filter((i) => !forCopy || i.folder).map((i) => row(i))}
                  {listing.items.length === 0 ? (
                    <p>{search ? "No matches in this folder." : "This folder is empty."}</p>
                  ) : null}
                  {listing.cursor ? (
                    <OctantButton variant="secondary" onClick={() => setCursor(listing.cursor)}>
                      Next page
                    </OctantButton>
                  ) : null}
                  {cursor ? (
                    <OctantButton variant="ghost" onClick={() => setCursor(undefined)}>
                      First page
                    </OctantButton>
                  ) : null}
                </section>
              ) : null}
            </>
          )}
        </>
      )}
      {message ? (
        <OctantButton
          variant="secondary"
          onClick={() => {
            setCursor(undefined);
            setRevision((n) => n + 1);
          }}
        >
          Refresh
        </OctantButton>
      ) : null}
      <OctantDialogPresence>
        {adding ? (
          <StorageSetup
            folder={adding === "folder"}
            onClose={() => setAdding(undefined)}
            onConnected={() => {
              setAdding(undefined);
              home();
            }}
          />
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {copying && opened ? (
          <StoragePicker copy={opened} onClose={() => setCopying(false)} />
        ) : null}
      </OctantDialogPresence>
    </StorageDialog>
  );
}
