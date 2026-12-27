import type { CloudDocumentReconciliation } from "@octant/contracts/cloud-documents";
import { createHash, randomUUID } from "node:crypto";
import { Schema } from "effect";
import { htmlToText } from "../harness/nativeHarnessWebFetch";
import {
  bindingKey,
  boundedContent,
  boundedOperation,
  recoveryIdentity,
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
  CloudDocumentBindings,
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
type Open = { readonly opaqueRef: string; readonly anchor?: string; readonly checkCopyId?: string };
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
  readonly bindings: CloudDocumentBindings;
  readonly kind: CloudDocumentMutation["kind"];
  readonly operationId: string;
  readonly edit: CloudDocumentEdit;
  readonly scope: string;
  readonly targetKey: string;
  readonly originalKey?: string;
  readonly originalRef?: string;
  readonly targetRef: string;
  readonly originalIdentity?: string;
  readonly targetIdentity: string;
  readonly sharedGrant?: boolean;
  readonly originalItem?: string;
  readonly revision: string;
  readonly version?: string;
  readonly format: Format;
  // Only checks already holding this change can see it after a newer draft replaces it.
  superseded?: "conflict" | "copy-only";
}

interface Retained {
  readonly change: Change;
  readonly outcome: CloudDocumentDraft["outcome"];
  readonly receipt?: CloudDocumentReceipt;
}

function scopeDigest(scope: CloudDocumentScope) {
  return createHash("sha256").update(scopeKey(scope)).digest("hex");
}

function bindingDigest(access: CloudDocumentAccess) {
  return createHash("sha256").update(bindingKey(access)).digest("hex");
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
  const owner = (scope: CloudDocumentScope) => options.owner?.() ?? scopeKey(scope);
  const selections = new Map<string, Selection>();
  const drafts = new Map<string, Retained>();
  const writes = new Map<string, Promise<void>>();
  const inFlight = new Map<string, Change>();

  // A check can arrive before the baseline read has produced a draft or a
  // journal claim. Let it join the same queue without disclosing the edit.
  async function serializeWrite(change: Change, task: () => Promise<CloudDocumentResult>) {
    if (inFlight.has(change.operationId)) return refused;
    inFlight.set(change.operationId, change);
    try {
      return await serial(change, task);
    } finally {
      inFlight.delete(change.operationId);
    }
  }

  // Reserve both sides before waiting. Concurrent copies must respect a pending original
  // even when they choose different destination folders.
  async function serial<Result extends CloudDocumentReconciliation>(
    change: Change,
    task: () => Promise<Result>,
  ): Promise<Result> {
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
    guards: { readonly allowDefault?: () => boolean; readonly authorized?: () => boolean } = {},
  ) {
    const { source } = access;
    if (
      source.kind === "folder" ||
      source.kind === "reference" ||
      (anchor !== undefined && !validAnchor(anchor)) ||
      !stillAllowed(options, scope, ref, "read", access)
    )
      return undefined;
    const result = await boundedOperation(async (signal) => {
      const selected = await adapter.read(access, anchor, signal, guards.authorized);
      if (selected)
        return anchor === undefined || anchorOf(selected.content) === anchor ? selected : undefined;
      // Only an inferred pending region can fall back to the same item's default.
      // Keep both reads inside one deadline and recheck the original grant.
      if (
        anchor === undefined ||
        signal.aborted ||
        !guards.allowDefault?.() ||
        !stillAllowed(options, scope, ref, "read", access)
      )
        return undefined;
      return adapter.read(access, undefined, signal, guards.authorized);
    });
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
    if (content.kind === "message") {
      if (source.kind !== "message") return undefined;
      return {
        version,
        content: {
          kind: "message" as const,
          text: content.html ? htmlToText(content.text) : content.text,
        },
        passages: undefined,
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
      passages: result.passages,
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
      scope: owner(scope),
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

  // The draft itself includes the operation ID. A pending copy made with
  // independent grants must stay hidden until the destination is authorized too.
  function canRevealDraft(
    scope: CloudDocumentScope,
    opaqueRef: string,
    { change, outcome }: Retained,
  ) {
    return (
      outcome !== "unconfirmed" ||
      change.kind !== "copy" ||
      change.sharedGrant ||
      copyPair(scope, opaqueRef, change) !== undefined
    );
  }

  function draft(scope: CloudDocumentScope, { opaqueRef, operationId }: Recover) {
    const access = resolve(options, scope, opaqueRef, "read");
    const stored = drafts.get(operationId);
    if (
      !access ||
      !stored ||
      stored.change.scope !== owner(scope) ||
      stored.change.originalKey !== sourceKey(access.source) ||
      stored.change.originalIdentity !== recoveryIdentity(access) ||
      !canRevealDraft(scope, opaqueRef, stored)
    )
      return undefined;
    return asDraft(stored);
  }

  async function open(
    caller: CloudDocumentScope,
    { opaqueRef, anchor, checkCopyId }: Open,
  ): Promise<CloudDocumentOpenResult> {
    const scope = { ...caller };
    const access = resolve(options, scope, opaqueRef, "read");
    if (!access) return refused;
    const key = sourceKey(access.source);
    const identity = recoveryIdentity(access);
    const owns = (change: Change) =>
      change.scope === owner(scope) &&
      change.originalKey === key &&
      change.originalIdentity === identity;
    // The reader cannot switch selections until an uncertain save is resolved.
    // Reopen its region on the first read, without overriding an explicit choice.
    const interrupted =
      anchor === undefined && scope.actor === "person"
        ? Array.from(drafts.values()).find(
            (stored) =>
              stored.outcome === "unconfirmed" &&
              anchorOf(stored.change.edit) !== undefined &&
              owns(stored.change) &&
              canRevealDraft(scope, opaqueRef, stored),
          )
        : undefined;
    const snapshot = await read(
      scope,
      opaqueRef,
      access,
      interrupted ? anchorOf(interrupted.change.edit) : anchor,
      interrupted && {
        allowDefault: () =>
          owns(interrupted.change) && journal.pending(key) === interrupted.change.operationId,
      },
    );
    if (!snapshot || !stillAllowed(options, scope, opaqueRef, "read", access)) return refused;
    const { version, content, format } = snapshot;
    const pending = journal.pending(key);
    const current = pending ? drafts.get(pending) : undefined;
    // Keep the write barrier even when the operation is hidden.
    const showPending = current
      ? owns(current.change) && canRevealDraft(scope, opaqueRef, current)
      : pending && authorizedRecord(scope, opaqueRef, pending, access)?.outcome === "unconfirmed";
    // A saved copy can outlive the source format. Only its own scoped
    // receipt can restore a check, never a draft for an older format.
    const receipt =
      checkCopyId &&
      isGuid(checkCopyId) &&
      scope.actor === "person" &&
      !pending &&
      content.kind === "bytes" &&
      !format
        ? authorizedRecord(scope, opaqueRef, checkCopyId, access)
        : undefined;
    const checkingSavedCopy = receipt?.kind === "copy" && receipt.outcome === "saved";
    const retained = checkingSavedCopy
      ? undefined
      : Array.from(drafts.values()).findLast(
          ({ change }) =>
            (pending ? showPending && change.operationId === pending : owns(change)) &&
            anchorOf(change.edit) === anchorOf(content),
        );
    let proposal = retained && asDraft(retained);
    if (retained && proposal?.outcome === "conflict" && proposal.edit.kind === "bytes") {
      // Compare host versions, even when a metadata-only change left the bytes identical.
      proposal = { ...proposal, sourceChanged: retained.change.version !== version };
    }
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
    const pendingOperationId =
      showPending && pending ? pending : checkingSavedCopy ? checkCopyId : undefined;
    return {
      outcome: "opened",
      content,
      revision: remember(scope, opaqueRef, access, version, content, format, snapshot),
      canSave,
      canCopy,
      ...(canCopy && format !== undefined ? { copyFormat: format } : {}),
      ...(snapshot.passages && scope.actor === "person" ? { passages: snapshot.passages } : {}),
      ...(pendingOperationId ? { pendingOperationId } : {}),
      ...(proposal ? { draft: proposal } : {}),
    };
  }

  /** A corrected proposal replaces only a resolved draft on the same selection. */
  function retain(
    change: Change,
    outcome: "conflict" | "copy-only" | "unconfirmed",
    claim?: () => boolean,
  ) {
    if (drafts.has(change.operationId)) return false;
    const superseded: Retained[] = [];
    let bytes = sizeOf(change.edit);
    for (const stored of drafts.values()) {
      if (
        stored.outcome !== "unconfirmed" &&
        change.originalKey !== undefined &&
        stored.change.scope === change.scope &&
        stored.change.originalKey === change.originalKey &&
        stored.change.originalIdentity === change.originalIdentity &&
        stored.change.format === change.format &&
        anchorOf(stored.change.edit) === anchorOf(change.edit)
      )
        superseded.push(stored);
      else bytes += sizeOf(stored.change.edit);
    }
    if (drafts.size - superseded.length >= 64 || bytes > 32 * 1024 * 1024) return false;
    // No await between capacity check, durable claim and reservation. A rejected claim
    // leaves any previous proposal untouched.
    if (claim && !claim()) return false;
    for (const prior of superseded) {
      if (prior.outcome === "conflict" || prior.outcome === "copy-only")
        prior.change.superseded = prior.outcome;
      drafts.delete(prior.change.operationId);
    }
    drafts.set(change.operationId, { change, outcome });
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
    const observed = await read(scope, opaqueRef, access, anchorOf(change.edit), {
      authorized: active,
    });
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
    verifiedBindings?: CloudDocumentBindings,
  ): CloudDocumentResult {
    let evidence: CloudDocumentReceipt | undefined =
      receipt?.outcome === "committed" ? receipt : undefined;
    try {
      journal.finish(
        change.targetKey,
        change.operationId,
        result.outcome,
        result.outcome === "saved" ? result.revision : undefined,
        ...(result.outcome === "saved" && verifiedBindings ? [verifiedBindings] : []),
      );
    } catch {
      // A failed journal append must not erase a definitive negative result.
      if (result.outcome === "conflict" || result.outcome === "refused")
        evidence = { outcome: result.outcome };
      result = unconfirmed;
    }
    if (
      result.outcome === "saved" ||
      result.outcome === "refused" ||
      (change.kind === "create" && result.outcome !== "unconfirmed")
    ) {
      drafts.delete(change.operationId);
    } else {
      drafts.set(change.operationId, {
        change,
        outcome: result.outcome,
        ...(evidence && { receipt: evidence }),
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
        !retain(change, "unconfirmed", () =>
          journal.claim({
            operationId,
            kind,
            actor: scope.actor,
            scopeDigest: scopeDigest(scope),
            ...change.bindings,
            ...(request.kind === "copy" ? { originalKey: sourceKey(request.original.source) } : {}),
            sourceKey: targetKey,
            ...(kind === "create" ? {} : { expectedRevision: change.revision }),
          }),
        )
      )
        return refused;
    } catch {
      return refused;
    }
    // A denied host check proves nothing was sent. A late adapter reply cannot prove that.
    const { authorizeDispatch } = options;
    if (authorizeDispatch && !(await boundedOperation(() => authorizeDispatch(operationId))))
      return finish(change, refused);
    if (!request.authorized()) return finish(change, refused);
    let hasDispatched: (() => boolean) | undefined;
    const receipt = await boundedOperation((signal) =>
      adapter.write(
        {
          ...request,
          edit: copyEdit(change.edit),
          authorized: () => !signal.aborted && request.authorized(),
          observeDispatch: (check) => {
            hasDispatched = check;
          },
        },
        signal,
      ),
    );
    try {
      // A timeout aborts the adapter before we inspect its dispatch state.
      // Release both claims only with positive proof that no write could have left.
      if (!receipt || !request.authorized())
        return finish(change, hasDispatched?.() === false ? refused : unconfirmed);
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
      selection.scope !== owner(scope) ||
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
      scope: owner(scope),
      targetKey,
      bindings: {
        bindingDigest: bindingDigest(target),
        ...(destination && { originalBindingDigest: bindingDigest(original) }),
      },
      originalKey,
      originalRef: opaqueRef,
      targetRef,
      originalIdentity: recoveryIdentity(original),
      targetIdentity: recoveryIdentity(target),
      sharedGrant:
        original.connectionId === target.connectionId && original.generation === target.generation,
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
    return serializeWrite(change, async () => {
      if (
        !authorized() ||
        journal.pending(targetKey) !== undefined ||
        journal.pending(originalKey) !== undefined ||
        journal.recorded?.(operationId, scopeDigest(scope), bindingDigest(original)) !==
          undefined ||
        Array.from(drafts.values()).some(
          (stored) => stored.outcome === "unconfirmed" && stored.change.originalKey === originalKey,
        )
      )
        return refused;
      if (
        !destination &&
        (!selection.canSave || !replacementSupported(target, selection.version))
      ) {
        if (!selection.canCopy || !stillAllowed(options, scope, opaqueRef, "copy", original))
          return refused;
        return retain(change, "copy-only") ? { outcome: "copy-only" } : refused;
      }
      const baseline = await read(scope, opaqueRef, original, selection.anchor, { authorized });
      if (!baseline || !authorized() || (destination ? !baseline.canCopy : !baseline.canSave))
        return refused;
      if (baseline.version !== selection.version) {
        return retain(change, "conflict") ? conflict : refused;
      }
      if (baseline.format !== selection.format) return refused;
      if (original.source.kind === "attachment" && !matchesEdit(baseline.content, edit))
        return refused;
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
      bindings: { bindingDigest: bindingDigest(target) },
      targetRef: destinationRef,
      targetIdentity: recoveryIdentity(target),
      operationId,
      scope: owner(scope),
      targetKey,
      revision: randomUUID(),
      format,
      edit,
    };
    const authorized = () => stillAllowed(options, scope, destinationRef, "create", target);
    return serializeWrite(change, async () => {
      if (!authorized() || journal.pending(targetKey) !== undefined) return refused;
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

  // A destination can also be blocked by a copy or a different grant to the
  // same folder. Only offer recovery of a creation under its original grant.
  function pendingCreation(scope: CloudDocumentScope, opaqueRef: string) {
    const target = resolve(options, scope, opaqueRef, "create");
    if (scope.actor !== "person" || !target?.exclusiveCreate || target.source.kind !== "folder")
      return;
    const pending = journal.pending(sourceKey(target.source), scopeDigest(scope), {
      bindingDigest: bindingDigest(target),
      kind: "create",
    });
    const retained = pending && drafts.get(pending);
    return retained && retained.change.scope !== owner(scope) ? undefined : pending;
  }

  function authorizedRecord(
    scope: CloudDocumentScope,
    opaqueRef: string,
    operationId: string,
    current: CloudDocumentAccess,
  ) {
    const recorded = journal.recorded?.(
      operationId,
      scopeDigest(scope),
      bindingDigest(current),
      sourceKey(current.source),
    );
    if (!recorded) return;
    const action = current.source.kind === "folder" ? "create" : "read";
    if (recorded.kind === "copy") {
      const peer = uniqueCopyPeer(
        scope,
        action === "create" ? "read" : "create",
        (candidate) => bindingDigest(candidate) === recorded.peerBindingDigest,
      );
      if (!peer) return;
    }
    if (stillAllowed(options, scope, opaqueRef, action, current)) return recorded;
  }

  function recordedResult(
    scope: CloudDocumentScope,
    opaqueRef: string,
    operationId: string,
  ): CloudDocumentReconciliation {
    let current = resolve(options, scope, opaqueRef, "read");
    if (!current || current.source.kind === "folder") {
      current = resolve(options, scope, opaqueRef, "create");
      if (current?.source.kind !== "folder") return refused;
    }
    const recorded = authorizedRecord(scope, opaqueRef, operationId, current);
    if (!recorded) return refused;
    if (recorded.outcome === "conflict") return conflict;
    if (recorded.outcome === "unconfirmed") return unconfirmed;
    if (recorded.outcome === "refused")
      return { outcome: "write-refused", operation: recorded.kind };
    const selection = selections.get(recorded.verifiedRevision);
    if (selection && selection.scope === owner(scope)) {
      const item = resolve(options, scope, selection.opaqueRef, "read");
      if (item && bindingKey(item) === selection.binding)
        return {
          outcome: "saved",
          opaqueRef: selection.opaqueRef,
          revision: recorded.verifiedRevision,
        };
    }
    // After restart the receipt proves success, but cannot mint a fresh selection.
    return { outcome: "confirmed", operation: recorded.kind };
  }

  function uniqueCopyPeer(
    scope: CloudDocumentScope,
    action: "read" | "create",
    matches: (access: CloudDocumentAccess) => boolean,
  ) {
    let found: { readonly ref: string; readonly access: CloudDocumentAccess } | undefined;
    for (const [ref, candidate] of options.copyRefs?.() ?? []) {
      if (!matches(candidate)) continue;
      const access = resolve(options, scope, ref, action);
      if (!access || !matches(access)) continue;
      if (found) return;
      found = { ref, access };
    }
    return found;
  }

  // Prefer the chosen peer while it remains live. After retirement only a
  // uniquely matching, independently authorized reference can replace it.
  function copyPair(scope: CloudDocumentScope, opaqueRef: string, change: Change) {
    const source = resolve(options, scope, opaqueRef, "read");
    const fromOriginal = source && recoveryIdentity(source) === change.originalIdentity;
    const selected = fromOriginal ? source : resolve(options, scope, opaqueRef, "create");
    if (!selected || (!fromOriginal && recoveryIdentity(selected) !== change.targetIdentity))
      return;
    const identity = fromOriginal ? change.targetIdentity : change.originalIdentity;
    const action = fromOriginal ? "create" : "read";
    const previous = fromOriginal ? change.targetRef : change.originalRef;
    const matches = (access: CloudDocumentAccess) =>
      (!change.sharedGrant ||
        (access.connectionId === selected.connectionId &&
          access.generation === selected.generation)) &&
      recoveryIdentity(access) === identity;
    const pair = (ref: string, peer: CloudDocumentAccess) =>
      fromOriginal
        ? { originalRef: opaqueRef, original: selected, targetRef: ref, target: peer }
        : { originalRef: ref, original: peer, targetRef: opaqueRef, target: selected };
    const existing = previous && resolve(options, scope, previous, action);
    if (previous && existing && matches(existing)) return pair(previous, existing);
    const peer = uniqueCopyPeer(scope, action, matches);
    return peer && pair(peer.ref, peer.access);
  }

  async function reconcile(
    caller: CloudDocumentScope,
    { opaqueRef, operationId }: Recover,
  ): Promise<CloudDocumentReconciliation> {
    if (!isGuid(operationId)) return refused;
    const scope = { ...caller };
    const change = drafts.get(operationId)?.change ?? inFlight.get(operationId);
    if (!change) return recordedResult(scope, opaqueRef, operationId);
    if (change.scope !== owner(scope)) return refused;
    const action = change.kind === "replace" ? "read" : "create";
    const pair = change.kind === "copy" ? copyPair(scope, opaqueRef, change) : undefined;
    if (change.kind === "copy" && !pair) return refused;
    const targetRef = pair?.targetRef ?? opaqueRef;
    const access = pair?.target ?? resolve(options, scope, targetRef, action);
    if (!access || recoveryIdentity(access) !== change.targetIdentity) return refused;
    const sameBindings = () =>
      bindingDigest(access) === change.bindings.bindingDigest &&
      (!pair || bindingDigest(pair.original) === change.bindings.originalBindingDigest);
    const active = () =>
      change.scope === owner(scope) &&
      stillAllowed(options, scope, targetRef, action, access) &&
      (!pair || stillAllowed(options, scope, pair.originalRef, "read", pair.original));
    return serial<CloudDocumentReconciliation>(change, async () => {
      if (!active()) return refused;
      // Save may have recorded a result or obtained a receipt while we waited.
      const current = drafts.get(operationId);
      if (!current && change.superseded)
        return sameBindings() ? { outcome: change.superseded } : refused;
      if (!current) return recordedResult(scope, opaqueRef, operationId);
      if (current.change !== change) return refused;
      if (current.outcome !== "unconfirmed") return { outcome: current.outcome };
      const pending =
        change.kind === "create"
          ? pendingCreation(scope, targetRef)
          : journal.pending(change.targetKey, scopeDigest(scope));
      if (pending !== operationId) return refused;
      const evidence = adapter.evidence;
      const receipt =
        current.receipt ??
        (evidence && (await boundedOperation((signal) => evidence(access, operationId, signal))));
      if (!receipt || !active()) return unconfirmed;
      if (receipt.outcome === "refused" && !sameBindings()) return refused;
      const result = await verify(scope, targetRef, access, change, receipt, active);
      const finished = finish(change, result, receipt, {
        bindingDigest: bindingDigest(access),
        ...(pair && { originalBindingDigest: bindingDigest(pair.original) }),
      });
      if (finished.outcome === "refused" && receipt.outcome === "refused" && active())
        return { outcome: "write-refused", operation: change.kind };
      return finished;
    });
  }

  return {
    open,
    create,
    reconcile,
    pendingCreation,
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
