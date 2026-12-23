import { createHash, randomUUID } from "node:crypto";
import { Schema } from "effect";
import { htmlToText } from "../harness/nativeHarnessWebFetch";
import {
  bindingKey,
  boundedContent,
  boundedOperation,
  matchesFormat,
  refused,
  replacementSupported,
  resolve,
  scopeKey,
  sourceKey,
  stillAllowed,
  validAnchor,
} from "./cloudDocumentAuthority";
import {
  createCloudDocumentBrowser,
  issueChild,
  openCloudDocumentLink,
} from "./cloudDocumentBrowser";
import type {
  CloudDocumentAccess,
  CloudDocumentContent,
  CloudDocumentDestination,
  CloudDocumentDraft,
  CloudDocumentEdit,
  CloudDocumentMutation,
  CloudDocumentOpenResult,
  CloudDocumentOptions,
  CloudDocumentReceipt,
  CloudDocumentResult,
  CloudDocumentSave,
  CloudDocumentScope,
} from "./cloudDocumentTypes";

const unconfirmed = { outcome: "unconfirmed" } as const;
const conflict = { outcome: "conflict" } as const;
const isGuid = Schema.is(Schema.String.check(Schema.isGUID()));
type Format = CloudDocumentDestination["format"];
type Open = { readonly opaqueRef: string; readonly anchor?: string };
type Recover = { readonly opaqueRef: string; readonly operationId: string };
type Create = CloudDocumentDestination & Pick<CloudDocumentSave, "operationId" | "edit">;

interface Selection {
  readonly scope: string;
  readonly binding: string;
  readonly opaqueRef: string;
  readonly version: string;
  readonly anchor: string | undefined;
  readonly format: Format | undefined;
  readonly canSave: boolean;
  readonly canCopy: boolean;
}

interface Change {
  readonly kind: CloudDocumentMutation["kind"];
  readonly operationId: string;
  readonly edit: CloudDocumentEdit;
  readonly scope: string;
  readonly targetKey: string;
  readonly originalKey?: string;
  readonly originalRef?: string;
  readonly targetRef: string;
  readonly originalItem?: string;
  readonly revision: string;
  readonly version?: string;
  readonly format: Format;
}

interface Retained {
  readonly change: Change;
  readonly outcome: CloudDocumentDraft["outcome"];
  readonly receipt?: CloudDocumentReceipt;
}

function scopeDigest(scope: CloudDocumentScope) {
  return createHash("sha256").update(scopeKey(scope)).digest("hex");
}

function anchorOf(content: CloudDocumentContent) {
  return content.kind === "bytes" || content.kind === "message" ? undefined : content.anchor;
}

function matchesEdit(content: CloudDocumentContent, edit: CloudDocumentEdit) {
  if (content.kind === "bytes")
    return edit.kind === "bytes" && Buffer.from(content.bytes).equals(edit.bytes);
  return (
    edit.kind !== "bytes" &&
    content.kind === edit.kind &&
    content.anchor === edit.anchor &&
    content.text === edit.text
  );
}

function copyEdit(edit: CloudDocumentEdit): CloudDocumentEdit {
  return edit.kind === "bytes"
    ? { kind: "bytes", bytes: new Uint8Array(edit.bytes) }
    : { kind: edit.kind, anchor: edit.anchor, text: edit.text };
}

function sizeOf(edit: CloudDocumentEdit) {
  return edit.kind === "bytes"
    ? edit.bytes.byteLength
    : 2 * (edit.text.length + edit.anchor.length);
}

function allowedDestination(
  target: CloudDocumentAccess,
  { format, name }: CloudDocumentDestination,
) {
  return (
    target.source.kind === "folder" &&
    target.exclusiveCreate === true &&
    name.trim() === name &&
    name.length > 0 &&
    name.length <= 255 &&
    name !== "." &&
    name !== ".." &&
    !name.includes("\0") &&
    !/[\\/\r\n]/.test(name) &&
    (format === "docs" || format === "slides" || format === "sheets"
      ? target.source.service === "drive"
      : target.source.service === "onedrive")
  );
}

export function createCloudDocumentOperations(options: CloudDocumentOptions) {
  const { adapter, journal } = options;
  const selections = new Map<string, Selection>();
  const drafts = new Map<string, Retained>();
  const writes = new Map<string, Promise<void>>();

  // Reserve both sides before waiting. Concurrent copies must respect a pending original
  // even when they choose different destination folders.
  async function serial(
    change: Change,
    task: () => Promise<CloudDocumentResult>,
  ): Promise<CloudDocumentResult> {
    const keys = new Set([change.targetKey]);
    if (change.originalKey) keys.add(change.originalKey);
    const previous = new Set<Promise<void>>();
    const { promise, resolve: release } = Promise.withResolvers<void>();
    for (const key of keys) {
      const active = writes.get(key);
      if (active) previous.add(active);
      writes.set(key, promise);
    }
    try {
      if (previous.size) await Promise.all(previous);
      return await task();
    } finally {
      release();
      for (const key of keys) if (writes.get(key) === promise) writes.delete(key);
    }
  }

  async function read(
    scope: CloudDocumentScope,
    ref: string,
    access: CloudDocumentAccess,
    anchor: string | undefined,
  ) {
    const { source } = access;
    if (
      source.kind === "folder" ||
      source.kind === "reference" ||
      (anchor !== undefined && !validAnchor(anchor)) ||
      !stillAllowed(options, scope, ref, "read", access)
    )
      return undefined;
    const result = await boundedOperation((signal) => adapter.read(access, anchor, signal));
    if (
      !result ||
      !stillAllowed(options, scope, ref, "read", access) ||
      sourceKey(result.source) !== sourceKey(source) ||
      !result.version.trim() ||
      result.version.length > 1024 ||
      !boundedContent(result.content)
    )
      return undefined;
    const { content, version } = result;
    if (anchor !== undefined && anchorOf(content) !== anchor) return undefined;
    if (content.kind === "message") {
      if (source.kind !== "message") return undefined;
      return {
        version,
        content: {
          kind: "message" as const,
          text: content.html ? htmlToText(content.text) : content.text,
        },
        format: undefined,
        canSave: false,
        canCopy: false,
      };
    }
    const format =
      source.service === "onedrive" || source.kind === "attachment"
        ? result.copyFormat
        : source.service;
    if (
      format === "drive" ||
      format === "outlook" ||
      (format === undefined ? content.kind !== "bytes" : !matchesFormat(content, format))
    )
      return undefined;
    return {
      version,
      content: copyEdit(content),
      format,
      canSave: result.canSave !== false,
      canCopy: result.canCopy !== false,
    };
  }

  function remember(
    scope: CloudDocumentScope,
    opaqueRef: string,
    access: CloudDocumentAccess,
    version: string,
    content: CloudDocumentContent,
    format: Format | undefined,
    permissions: { readonly canSave: boolean; readonly canCopy: boolean },
  ) {
    if (selections.size >= 512) {
      const oldest = selections.keys().next();
      if (!oldest.done) selections.delete(oldest.value);
    }
    const revision = randomUUID();
    selections.set(revision, {
      scope: scopeKey(scope),
      opaqueRef,
      binding: bindingKey(access),
      version,
      anchor: anchorOf(content),
      canSave: permissions.canSave,
      canCopy: permissions.canCopy,
      format,
    });
    return revision;
  }

  function asDraft(retained: Retained): CloudDocumentDraft {
    const {
      change: { operationId, edit, revision },
      outcome,
    } = retained;
    return { operationId, edit: copyEdit(edit), revision, outcome };
  }

  function draft(scope: CloudDocumentScope, { opaqueRef, operationId }: Recover) {
    const access = resolve(options, scope, opaqueRef, "read");
    const stored = drafts.get(operationId);
    if (
      !access ||
      !stored ||
      stored.change.scope !== scopeKey(scope) ||
      stored.change.originalKey !== sourceKey(access.source)
    )
      return undefined;
    return asDraft(stored);
  }

  async function open(
    caller: CloudDocumentScope,
    { opaqueRef, anchor }: Open,
  ): Promise<CloudDocumentOpenResult> {
    const scope = { ...caller };
    const access = resolve(options, scope, opaqueRef, "read");
    if (!access) return refused;
    const snapshot = await read(scope, opaqueRef, access, anchor);
    if (!snapshot || !stillAllowed(options, scope, opaqueRef, "read", access)) return refused;
    const { version, content, format } = snapshot;
    const key = sourceKey(access.source);
    const retained = Array.from(drafts.values()).findLast(
      ({ change }) =>
        change.scope === scopeKey(scope) &&
        change.originalKey === key &&
        anchorOf(change.edit) === anchorOf(content),
    );
    let proposal = retained && asDraft(retained);
    if (retained && proposal && retained.change.version && retained.change.format === format) {
      const previous = selections.get(proposal.revision);
      if (
        !previous ||
        previous.binding !== bindingKey(access) ||
        previous.opaqueRef !== opaqueRef
      ) {
        // A fresh reference can recover this proposal only at the originally observed version.
        proposal = {
          ...proposal,
          revision: remember(
            scope,
            opaqueRef,
            access,
            retained.change.version,
            proposal.edit,
            format,
            snapshot,
          ),
        };
      }
    }
    const pending = journal.pending(key);
    const pendingOperationId = pending && journal.pending(key, scopeDigest(scope));
    const canCopy =
      pending === undefined &&
      snapshot.canCopy &&
      format !== undefined &&
      stillAllowed(options, scope, opaqueRef, "copy", access);
    const canSave =
      snapshot.canSave &&
      format !== undefined &&
      replacementSupported(access, version) &&
      stillAllowed(options, scope, opaqueRef, "replace", access) &&
      pending === undefined;
    return {
      outcome: "opened",
      content,
      revision: remember(scope, opaqueRef, access, version, content, format, snapshot),
      canSave,
      canCopy,
      ...(canCopy && format !== undefined ? { copyFormat: format } : {}),
      ...(pendingOperationId ? { pendingOperationId } : {}),
      ...(proposal ? { draft: proposal } : {}),
    };
  }

  /** Capacity is reserved before dispatch. Never evict another unresolved edit to admit a write. */
  function reserve(change: Change) {
    if (drafts.has(change.operationId) || drafts.size >= 64) return false;
    let bytes = sizeOf(change.edit);
    for (const stored of drafts.values()) bytes += sizeOf(stored.change.edit);
    if (bytes > 32 * 1024 * 1024) return false;
    drafts.set(change.operationId, { change, outcome: "refused" });
    return true;
  }

  async function verify(
    scope: CloudDocumentScope,
    ref: string,
    target: CloudDocumentAccess,
    change: Change,
    receipt: CloudDocumentReceipt | undefined,
    active: () => boolean,
  ): Promise<CloudDocumentResult> {
    if (!receipt || !active()) return unconfirmed;
    if (receipt.outcome === "conflict") return conflict;
    if (receipt.outcome === "refused") return refused;
    if (receipt.outcome !== "committed") return unconfirmed;
    let opaqueRef = ref;
    let access = target;
    if (change.kind === "replace") {
      if (receipt.version === change.version || sourceKey(receipt.source) !== change.targetKey)
        return unconfirmed;
    } else {
      const { created } = receipt;
      if (
        !created ||
        receipt.parentItem !== target.source.item ||
        created.source.kind !== "document" ||
        sourceKey(receipt.source) !== sourceKey(created.source) ||
        receipt.source.item === change.originalItem ||
        sourceKey(receipt.source) === change.originalKey
      )
        return unconfirmed;
      const issued = issueChild(options, scope, ref, target, created);
      if (!issued || issued.opaqueRef === change.originalRef) return unconfirmed;
      const child = resolve(options, scope, issued.opaqueRef, "read");
      if (!child || sourceKey(child.source) !== sourceKey(receipt.source)) return unconfirmed;
      opaqueRef = issued.opaqueRef;
      access = child;
    }
    const observed = await read(scope, opaqueRef, access, anchorOf(change.edit));
    if (
      !observed ||
      observed.version !== receipt.version ||
      observed.format !== change.format ||
      !matchesEdit(observed.content, change.edit) ||
      !active() ||
      !stillAllowed(options, scope, opaqueRef, "read", access)
    )
      return unconfirmed;
    return {
      outcome: "saved",
      opaqueRef,
      revision: remember(
        scope,
        opaqueRef,
        access,
        observed.version,
        observed.content,
        observed.format,
        observed,
      ),
    };
  }

  function finish(
    change: Change,
    result: CloudDocumentResult,
    receipt?: CloudDocumentReceipt,
  ): CloudDocumentResult {
    try {
      journal.finish(
        change.targetKey,
        change.operationId,
        result.outcome,
        result.outcome === "saved" ? result.revision : undefined,
      );
    } catch {
      result = unconfirmed;
    }
    if (result.outcome === "saved") {
      drafts.delete(change.operationId);
      for (const [id, prior] of drafts) {
        if (
          prior.outcome !== "unconfirmed" &&
          prior.change.scope === change.scope &&
          prior.change.originalKey === change.originalKey &&
          (change.originalKey !== undefined || prior.change.targetKey === change.targetKey) &&
          matchesEdit(prior.change.edit, change.edit)
        )
          drafts.delete(id);
      }
    } else {
      drafts.set(change.operationId, {
        change,
        outcome: result.outcome,
        ...(receipt?.outcome === "committed" ? { receipt } : {}),
      });
    }
    return result;
  }

  async function dispatch(
    scope: CloudDocumentScope,
    ref: string,
    change: Change,
    request: CloudDocumentMutation,
  ): Promise<CloudDocumentResult> {
    const { operationId, kind, targetKey } = change;
    if (!request.authorized()) return refused;
    try {
      if (
        !journal.claim({
          operationId,
          kind,
          actor: scope.actor,
          scopeDigest: scopeDigest(scope),
          ...(kind === "copy" && change.originalKey ? { originalKey: change.originalKey } : {}),
          sourceKey: targetKey,
          ...(kind === "create" ? {} : { expectedRevision: change.revision }),
        })
      ) {
        drafts.delete(operationId);
        return refused;
      }
    } catch {
      return refused;
    }
    if (!request.authorized()) return finish(change, refused);
    drafts.set(operationId, { change, outcome: "unconfirmed" });
    const receipt = await boundedOperation((signal) =>
      adapter.write(
        {
          ...request,
          edit: copyEdit(change.edit),
          authorized: () => !signal.aborted && request.authorized(),
        },
        signal,
      ),
    );
    try {
      if (!request.authorized()) return finish(change, unconfirmed);
      const result = await verify(scope, ref, request.target, change, receipt, request.authorized);
      return finish(change, result, receipt);
    } catch {
      return finish(change, unconfirmed);
    }
  }

  async function save(
    caller: CloudDocumentScope,
    input: CloudDocumentSave,
    destination?: CloudDocumentDestination,
  ): Promise<CloudDocumentResult> {
    const scope = { ...caller };
    const { opaqueRef, operationId, revision } = input;
    const selection = selections.get(revision);
    const action = destination ? "copy" : "replace";
    const original = resolve(options, scope, opaqueRef, action);
    if (
      !original ||
      !selection?.format ||
      (destination && !selection.canCopy) ||
      selection.scope !== scopeKey(scope) ||
      selection.opaqueRef !== opaqueRef ||
      selection.binding !== bindingKey(original) ||
      !isGuid(operationId) ||
      !boundedContent(input.edit) ||
      !matchesFormat(input.edit, selection.format) ||
      anchorOf(input.edit) !== selection.anchor
    )
      return refused;
    const edit = copyEdit(input.edit);
    const targetRef = destination?.destinationRef ?? opaqueRef;
    const target = destination ? resolve(options, scope, targetRef, "create") : original;
    if (
      !target ||
      (destination &&
        (!allowedDestination(target, destination) || selection.format !== destination.format))
    )
      return refused;
    const originalKey = sourceKey(original.source);
    const targetKey = sourceKey(target.source);
    const change: Change = {
      kind: action,
      operationId,
      scope: scopeKey(scope),
      targetKey,
      originalKey,
      originalRef: opaqueRef,
      targetRef,
      originalItem: original.source.item,
      revision,
      version: selection.version,
      format: selection.format,
      edit,
    };
    const authorized = () =>
      stillAllowed(options, scope, opaqueRef, action, original) &&
      stillAllowed(options, scope, opaqueRef, "read", original) &&
      (!destination || stillAllowed(options, scope, targetRef, "create", target));
    return serial(change, async () => {
      if (
        !authorized() ||
        journal.pending(targetKey) !== undefined ||
        journal.pending(originalKey) !== undefined ||
        Array.from(drafts.values()).some(
          (stored) => stored.outcome === "unconfirmed" && stored.change.originalKey === originalKey,
        ) ||
        !reserve(change)
      )
        return refused;
      if (
        !destination &&
        (!selection.canSave || !replacementSupported(target, selection.version))
      ) {
        if (!selection.canCopy || !stillAllowed(options, scope, opaqueRef, "copy", original))
          return refused;
        drafts.set(operationId, { change, outcome: "copy-only" });
        return { outcome: "copy-only" };
      }
      const baseline = await read(scope, opaqueRef, original, selection.anchor);
      if (
        !baseline ||
        !authorized() ||
        baseline.format !== selection.format ||
        (destination ? !baseline.canCopy : !baseline.canSave)
      )
        return refused;
      if (
        baseline.version !== selection.version &&
        (!destination || original.source.kind === "attachment")
      ) {
        drafts.set(operationId, { change, outcome: "conflict" });
        return conflict;
      }
      if (original.source.kind === "attachment" && !matchesEdit(baseline.content, edit)) {
        drafts.delete(operationId);
        return refused;
      }
      const request = { target, operationId, authorized, expectedVersion: selection.version, edit };
      return dispatch(
        scope,
        targetRef,
        change,
        destination
          ? {
              ...request,
              kind: "copy",
              original,
              format: destination.format,
              name: destination.name,
            }
          : { ...request, kind: "replace" },
      );
    });
  }

  async function create(caller: CloudDocumentScope, input: Create): Promise<CloudDocumentResult> {
    const scope = { ...caller };
    const { operationId, destinationRef, name, format } = input;
    const target = resolve(options, scope, destinationRef, "create");
    if (
      !target ||
      !allowedDestination(target, input) ||
      !isGuid(operationId) ||
      !boundedContent(input.edit) ||
      !matchesFormat(input.edit, format)
    )
      return refused;
    const edit = copyEdit(input.edit);
    const targetKey = sourceKey(target.source);
    const change: Change = {
      kind: "create",
      targetRef: destinationRef,
      operationId,
      scope: scopeKey(scope),
      targetKey,
      revision: randomUUID(),
      format,
      edit,
    };
    const authorized = () => stillAllowed(options, scope, destinationRef, "create", target);
    return serial(change, async () => {
      if (!authorized() || journal.pending(targetKey) !== undefined || !reserve(change))
        return refused;
      return dispatch(scope, destinationRef, change, {
        kind: "create",
        operationId,
        target,
        name,
        format,
        edit,
        authorized,
      });
    });
  }

  async function reconcile(
    caller: CloudDocumentScope,
    { opaqueRef, operationId }: Recover,
  ): Promise<CloudDocumentResult> {
    const scope = { ...caller };
    const saved = drafts.get(operationId);
    if (!saved) {
      // On restart the journal can prove dispatch, but has neither the edit nor a provider receipt.
      const current = resolve(options, scope, opaqueRef, "read");
      return current &&
        journal.pending(sourceKey(current.source), scopeDigest(scope)) === operationId
        ? unconfirmed
        : refused;
    }
    if (saved.outcome !== "unconfirmed" || saved.change.scope !== scopeKey(scope)) return refused;
    const { change } = saved;
    const action = change.kind === "replace" ? "read" : "create";
    // A copy may be reopened at the original document or at the chosen destination.
    const candidate =
      change.kind === "copy" ? resolve(options, scope, opaqueRef, "read") : undefined;
    const fromOriginal =
      candidate !== undefined && sourceKey(candidate.source) === change.originalKey;
    const targetRef = fromOriginal ? change.targetRef : opaqueRef;
    const originalRef = fromOriginal ? opaqueRef : change.originalRef;
    const access = resolve(options, scope, targetRef, action);
    if (!access || sourceKey(access.source) !== change.targetKey) return refused;
    const original =
      change.kind === "copy" && originalRef
        ? resolve(options, scope, originalRef, "read")
        : undefined;
    if (change.kind === "copy" && (!original || sourceKey(original.source) !== change.originalKey))
      return refused;
    const active = () =>
      stillAllowed(options, scope, targetRef, action, access) &&
      (change.kind !== "copy" ||
        !!(original && originalRef && stillAllowed(options, scope, originalRef, "read", original)));
    return serial(change, async () => {
      if (!active() || journal.pending(change.targetKey, scopeDigest(scope)) !== operationId)
        return refused;
      const evidence = adapter.evidence;
      const receipt =
        saved.receipt ??
        (evidence && (await boundedOperation((signal) => evidence(access, operationId, signal))));
      if (!receipt || !active()) return unconfirmed;
      const result = await verify(scope, targetRef, access, change, receipt, active);
      return finish(change, result, receipt);
    });
  }

  return {
    open,
    create,
    reconcile,
    draft,
    browse: createCloudDocumentBrowser(options),
    openLink: (
      scope: CloudDocumentScope,
      input: { readonly opaqueRef: string; readonly link: string },
    ) => openCloudDocumentLink(options, { ...scope }, input),
    save: (scope: CloudDocumentScope, input: CloudDocumentSave) => save(scope, input),
    saveCopy: (scope: CloudDocumentScope, input: CloudDocumentSave & CloudDocumentDestination) =>
      save(scope, input, {
        destinationRef: input.destinationRef,
        name: input.name,
        format: input.format,
      }),
  };
}
