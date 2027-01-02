import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import type { StorageLink, StorageResult } from "@octant/contracts/storage";
import { storageWritePolicy } from "@octant/domain/storage";
import type { CloudDocumentJournal } from "../documents/cloudDocumentTypes";
import type { FileHistory } from "./local/fileHistory";
import { LocalStorageError } from "./local/localStorage";
import { StorageOnlineFailure } from "./providers";
import { digest, type LinkRecord } from "./storageJournal";
import {
  Selected,
  StorageProfiles,
  requireAccess,
  failure,
  type Snapshot,
  type Allowed,
} from "./storageProfiles";
import { fitsStorageTool } from "./storageTools";
import { storageText, replaceStorageText } from "./storageContent";

export interface Scope {
  readonly projectId?: string | undefined;
  readonly threadId: string;
  readonly binding: string;
  readonly recipient: string;
  readonly current: Allowed;
  readonly strict: boolean;
  readonly plan: boolean;
  readonly attached: (id: string) => boolean;
  readonly posture: string;
  readonly forTurn?: boolean;
}
const Saved = Schema.Struct({
  item: Selected,
  target: Schema.String,
  revision: Schema.String,
  local: Schema.optional(
    Schema.Struct({ identity: Schema.String, parent: Schema.String, revision: Schema.String }),
  ),
  attachmentId: Schema.optional(Schema.String),
  initial: Schema.String,
  savedRevision: Schema.optional(Schema.String),
  needsReview: Schema.optional(Schema.Boolean),
});
export type Saved = typeof Saved.Type;
const decodeSaved = Schema.decodeUnknownSync(Saved, { onExcessProperty: "error" });
const Pending = Schema.Struct({
  operationId: Schema.String,
  digest: Schema.String,
  entryId: Schema.optional(Schema.String),
  linkId: Schema.String,
  previousRevision: Schema.String,
  localIdentity: Schema.optional(Schema.String),
  regionKey: Schema.optional(Schema.String),
});
const decodePending = Schema.decodeUnknownSync(Pending, { onExcessProperty: "error" });

function matchesPendingWrite(current: Snapshot, pending: typeof Pending.Type) {
  return (
    current.local?.identity === pending.localIdentity && digest(current.bytes) === pending.digest
  );
}

function attachmentDigest(linkId: string, attachmentId: string) {
  return digest(linkId + ":" + attachmentId);
}

function metadata(file: Snapshot, previous?: Saved): Saved {
  const { item, target, revision, local } = file;
  return {
    item,
    target,
    revision,
    local,
    initial: previous?.initial ?? revision,
    savedRevision: previous?.savedRevision,
    attachmentId: previous?.attachmentId,
  };
}
export function historyScope(link: LinkRecord, saved: Saved) {
  return {
    threadId: link.threadId,
    target: saved.target,
    grant: link.linkId,
    ...(link.scope === "selection" ? { region: saved.item.key } : {}),
  };
}
interface Proposal {
  readonly id: string;
  readonly link: LinkRecord;
  readonly before: string;
  readonly after: string;
  readonly bytes: Uint8Array;
  readonly turnId: string;
}
export interface Grant {
  readonly posture: string;
  readonly link: LinkRecord;
  readonly saved: Saved;
  readonly allowed: Allowed;
}
export class StorageLinks {
  readonly #review = new Map<string, Proposal>();
  readonly #snapshots = new Map<string, Snapshot>();
  // Only display polling reuses decrypted metadata. An updated link record
  // automatically invalidates the cache, and actions always check the vault.
  readonly #display = new WeakMap<LinkRecord, Saved>();
  readonly #conflicts = new Set<string>();
  readonly #busy = new Set<string>();
  readonly #records;
  readonly #vault;
  constructor(
    readonly profiles: StorageProfiles,
    readonly operations: CloudDocumentJournal,
    readonly history: FileHistory,
  ) {
    this.#records = profiles.records;
    this.#vault = profiles.vault;
  }
  get busy() {
    return this.#busy.size > 0;
  }
  hasLinks(threadId: string) {
    return [...this.#records.links.values()].some((l) => l.active && l.threadId === threadId);
  }
  async link(scope: Scope, file: Snapshot, attachmentId?: string) {
    const p = this.profiles.profile(file.item.profileId);
    const current = () => scope.current() && this.profiles.current(p);
    requireAccess(!scope.plan && current() && file.canEdit);
    const latest = await this.profiles.read(file.item, current, file.local);
    requireAccess(
      current() &&
        latest.canEdit &&
        latest.target === file.target &&
        latest.revision === file.revision,
    );
    const linkId = randomUUID();
    const link: LinkRecord = {
      linkId,
      ...(attachmentId ? { attachmentDigest: attachmentDigest(linkId, attachmentId) } : {}),
      threadId: scope.threadId,
      profileId: p.id,
      fileRef: randomUUID(),
      recipient: scope.recipient,
      posture: scope.posture,
      binding: scope.binding,
      policy: "review",
      operation: "replace",
      scope: p.provider === "google-drive" ? "selection" : "file",
      revision: latest.revision,
      active: true,
    };
    try {
      if (p.online) await this.profiles.online.rememberItem(p.id, file.item.key);
      requireAccess(current());
      await this.#vault.put(link.fileRef, { ...metadata(latest), attachmentId });
      requireAccess(current());
      this.#records.link(link, undefined);
      this.#cache(link, latest);
    } catch (error) {
      await this.#vault.remove(link.fileRef);
      if (p.online && this.profiles.current(p)) await this.#forgetItem(link, file.item.key);
      throw error;
    }
  }
  #cache(link: LinkRecord, file: Snapshot) {
    if (file.local) return;
    // A turn can only see these already reviewed bytes. It cannot use the owner's online session.
    this.#snapshots.delete(link.linkId);
    let size = file.bytes.length;
    for (const value of this.#snapshots.values()) size += value.bytes.length;
    if (size <= 32 * 1024 * 1024 && this.#snapshots.size < 64)
      this.#snapshots.set(link.linkId, file);
  }
  pauseChanged(threadId: string, posture?: string) {
    for (const link of this.#records.links.values()) {
      if (
        link.active &&
        link.threadId === threadId &&
        !link.paused &&
        (!posture || posture !== link.posture)
      ) {
        this.#records.link({ ...link, policy: "review", paused: true }, link);
        this.#review.delete(link.linkId);
        this.#snapshots.delete(link.linkId);
      }
    }
  }
  async grant(scope: Scope, id: string, display = false): Promise<Grant> {
    const link = this.#records.links.get(id);
    requireAccess(
      link?.active &&
        link.threadId === scope.threadId &&
        link.binding === scope.binding &&
        link.recipient === scope.recipient,
    );
    const p = this.profiles.profile(link.profileId);
    const current = () =>
      this.#records.links.get(id) === link && this.profiles.current(p) && scope.current();
    requireAccess(current());
    const cached = display && !scope.forTurn ? this.#display.get(link) : undefined;
    const saved = cached ?? decodeSaved(await this.#vault.read(link.fileRef));
    const allowed = () =>
      current() && (!scope.forTurn || (!!saved.attachmentId && scope.attached(saved.attachmentId)));
    requireAccess(allowed() && saved.revision === link.revision && saved.item.profileId === p.id);
    if (display && !scope.forTurn) this.#display.set(link, saved);
    return { link, saved, allowed, posture: scope.posture };
  }
  async releaseQueuedLinks(
    threadId: string,
    ids: readonly string[],
    isOwned: (id: string) => boolean,
  ) {
    if (!ids.length) return;
    let incomplete = false;
    for (const link of this.#records.links.values()) {
      if (!link.active || link.threadId !== threadId) continue;
      // Only open candidate bindings. Older links have no digest and still
      // need the private record to determine ownership.
      try {
        const candidate = link.attachmentDigest
          ? ids.find((id) => attachmentDigest(link.linkId, id) === link.attachmentDigest)
          : undefined;
        if (link.attachmentDigest && (!candidate || isOwned(candidate))) continue;
        const saved = decodeSaved(await this.#vault.read(link.fileRef));
        const id = saved.attachmentId;
        if (candidate) requireAccess(id === candidate);
        if (!id || !ids.includes(id) || isOwned(id)) continue;
        requireAccess(!this.#busy.has(saved.target));
        await this.unlink(link);
      } catch {
        // Retire other unowned links now. The queue can retry this one.
        incomplete = true;
      }
    }
    requireAccess(!incomplete);
  }
  async unlink(link: LinkRecord) {
    this.#records.link({ ...link, active: false, policy: "review" }, link);
    this.#review.delete(link.linkId);
    this.#snapshots.delete(link.linkId);
    this.#conflicts.delete(link.linkId);
    const saved = await this.#vault
      .read(link.fileRef)
      .then(decodeSaved)
      .catch(() => undefined);
    await this.#vault.remove(link.fileRef);
    // Recovery belongs to the operation. It contains only identifiers and
    // digests, so an explicit new selection can check it without this grant.
    // The link is already retired. A session-only account may no longer
    // exist, or a locked vault may prevent pruning a shared selection.
    if (saved && !saved.local) await this.#forgetItem(link, saved.item.key).catch(() => undefined);
  }
  async #forgetItem(link: LinkRecord, key: string) {
    for (const other of this.#records.links.values()) {
      if (!other.active || other.profileId !== link.profileId) continue;
      const item = decodeSaved(await this.#vault.read(other.fileRef));
      if (item.item.key === key) return;
    }
    await this.profiles.online.forgetItem(link.profileId, key);
  }
  #pause(link: LinkRecord) {
    this.#snapshots.delete(link.linkId);
    if (link.policy === "remember") {
      const next = { ...link, policy: "review" as const };
      this.#records.link(next, link);
      const proposal = this.#review.get(link.linkId);
      if (proposal) this.#review.set(link.linkId, { ...proposal, link: next });
    }
  }
  revoke(link: LinkRecord) {
    if (link.policy === "remember") this.#records.link({ ...link, policy: "review" }, link);
    this.#review.delete(link.linkId);
  }
  #pending(grant: Grant) {
    return this.operations.pending(grant.saved.target);
  }
  #policy(scope: Scope, grant: Grant, mayAutomate = false) {
    return storageWritePolicy({
      plan: scope.plan,
      strict: scope.strict,
      local: !!grant.saved.local,
      canEdit: grant.saved.item.canEdit,
      remembered: grant.link.policy === "remember",
      mayAutomate,
      baselineCurrent: !this.#conflicts.has(grant.link.linkId) && !this.#pending(grant),
    });
  }
  async state(scope: Scope): Promise<StorageResult> {
    const links: StorageLink[] = [];
    for (const link of this.#records.links.values()) {
      if (!link.active || link.threadId !== scope.threadId) continue;
      try {
        const grant = await this.grant(scope, link.linkId, true);
        const { saved } = grant;
        const profile = this.profiles.profile(link.profileId);
        const proposal = this.#review.get(link.linkId);
        const status = this.#pending(grant)
          ? "unconfirmed"
          : this.#conflicts.has(link.linkId)
            ? "conflict"
            : saved.savedRevision !== link.revision
              ? "linked"
              : profile.online
                ? "saved-to-provider"
                : "saved-locally";
        links.push({
          threadId: link.threadId,
          linkId: link.linkId,
          name: saved.item.name,
          profile: profile.name,
          provider: profile.provider,
          status,
          revision: link.revision,
          attachmentId: saved.attachmentId,
          scope: link.scope,
          remembered: link.policy === "remember",
          needsReview:
            link.paused === true ||
            saved.needsReview === true ||
            (profile.online && !this.#snapshots.has(link.linkId)),
          canRemember: this.#policy(scope, grant).mayRemember,
          ...(proposal?.link === link
            ? {
                proposal: {
                  proposalId: proposal.id,
                  before: proposal.before,
                  after: proposal.after,
                },
              }
            : {}),
        });
      } catch {
        links.push({
          threadId: scope.threadId,
          linkId: link.linkId,
          name: "Choose the file again",
          profile: "Access changed",
          provider: "Unavailable",
          status: "unavailable",
          remembered: false,
          canRemember: false,
        });
      }
    }
    requireAccess(scope.current());
    return {
      outcome: "state",
      links,
      historyEnabled: this.#records.historyEnabled(scope.threadId),
    };
  }
  async baseline(grant: Grant, forTurn = false) {
    const { link, saved, allowed } = grant;
    requireAccess(allowed() && !this.#pending(grant));
    if (forTurn)
      requireAccess(!link.paused && !saved.needsReview && !this.#conflicts.has(link.linkId));
    if (forTurn && !saved.local) {
      const cached = this.#snapshots.get(link.linkId);
      requireAccess(cached && cached.revision === link.revision);
      return cached;
    }
    try {
      const file = await this.profiles.read(saved.item, allowed, saved.local);
      requireAccess(allowed());
      if (file.revision !== link.revision || file.target !== saved.target || !file.canEdit)
        throw new LocalStorageError("conflict");
      return file;
    } catch (error) {
      const result = failure(error);
      if (allowed() && result.outcome !== "unavailable") {
        if (result.outcome === "conflict") this.#conflicts.add(link.linkId);
        this.#pause(link);
      }
      throw error;
    }
  }
  async #advance(
    grant: Grant,
    saved: Saved,
    remember: boolean,
    receipt?: { id: string; outcome: "saved" | "conflict" },
  ) {
    const { link, allowed } = grant;
    const fileRef = randomUUID();
    const updated: LinkRecord = {
      ...link,
      fileRef,
      paused: false,
      posture: grant.posture,
      revision: saved.revision,
      policy: remember ? "remember" : "review",
    };
    await this.#vault.put(
      fileRef,
      receipt?.outcome === "saved" ? { ...saved, savedRevision: saved.revision } : saved,
    );
    try {
      requireAccess(allowed() && this.#pending(grant) === receipt?.id);
      this.#records.link(
        updated,
        link,
        receipt
          ? () =>
              this.operations.finish(
                saved.target,
                receipt.id,
                receipt.outcome,
                receipt.outcome === "saved" ? randomUUID() : undefined,
              )
          : undefined,
      );
    } catch (error) {
      await this.#vault.remove(fileRef);
      throw error;
    }
    this.#review.delete(link.linkId);
    this.#conflicts.delete(link.linkId);
    this.#snapshots.delete(link.linkId);
    // Once the link and receipt commit, cleanup cannot reverse a confirmed save.
    await this.#vault.remove(link.fileRef).catch(() => undefined);
    if (receipt) await this.#vault.remove("pending-" + receipt.id).catch(() => undefined);
    return updated;
  }
  async open(grant: Grant) {
    const { link, saved, allowed } = grant;
    const file = await this.profiles.read(saved.item, allowed);
    // The target pins the parent and name. An editor can replace the file
    // itself. Only the person can inspect and adopt that new revision.
    requireAccess(allowed() && file.target === saved.target);
    if (file.revision !== link.revision) {
      this.#conflicts.add(link.linkId);
      this.#pause(link);
    }
    return file;
  }
  async superseded(link: LinkRecord, current: Snapshot) {
    const op = this.operations.pending(current.target);
    if (!op || this.#busy.has(current.target)) return;
    const pending = decodePending(await this.#vault.read("pending-" + op));
    if (
      pending.operationId === op &&
      pending.regionKey === current.regionKey &&
      pending.previousRevision !== current.revision &&
      !matchesPendingWrite(current, pending) &&
      this.#records.links.get(link.linkId) === link
    )
      return op;
  }
  async refresh(grant: Grant, expectedRevision: string, superseded?: string) {
    const { link, saved, allowed } = grant;
    requireAccess(this.#pending(grant) === superseded && !this.#busy.has(saved.target));
    const latest = await this.profiles.read(saved.item, allowed);
    requireAccess(
      allowed() &&
        latest.canEdit &&
        latest.target === saved.target &&
        latest.revision === expectedRevision &&
        (!superseded || (await this.superseded(link, latest)) === superseded),
    );
    const text = await storageText(latest.item.name, latest.bytes);
    requireAccess(
      fitsStorageTool(text) &&
        allowed() &&
        this.#pending(grant) === superseded &&
        !this.#busy.has(saved.target),
    );
    const updated = await this.#advance(
      grant,
      metadata(latest, saved),
      false,
      superseded ? { id: superseded, outcome: "conflict" } : undefined,
    );
    if (this.#records.links.get(link.linkId) === updated) this.#cache(updated, latest);
  }
  async propose(
    scope: Scope,
    grant: Grant,
    command: { revision: string; before: string; after: string },
    turnId: string,
    canAutoSave: boolean,
  ) {
    const { link, saved, allowed } = grant;
    const policy = this.#policy(scope, grant, canAutoSave);
    requireAccess(
      policy.maySave && command.revision === link.revision && !this.#busy.has(saved.target),
    );
    const file = await this.baseline(grant, true);
    const bytes = await replaceStorageText(
      saved.item.name,
      file.bytes,
      command.before,
      command.after,
    );
    requireAccess(bytes && allowed());
    const before = await storageText(saved.item.name, file.bytes);
    const after = await storageText(saved.item.name, bytes);
    requireAccess(
      fitsStorageTool(before) &&
        fitsStorageTool(after) &&
        allowed() &&
        !this.#busy.has(saved.target),
    );
    const id = randomUUID();
    let size = bytes.length;
    for (const draft of this.#review.values()) if (draft.link !== link) size += draft.bytes.length;
    requireAccess(size <= 32 * 1024 * 1024 && this.#review.size < 64);
    this.#review.set(link.linkId, { id, link, turnId, bytes, before, after });
    if (!policy.automatic) return { outcome: "review" };
    const result = await this.save(scope, grant, id, true, true);
    return result.outcome === "saved-locally" ? { outcome: "saved" } : result;
  }
  proposal(link: LinkRecord, id: string) {
    const proposal = this.#review.get(link.linkId);
    requireAccess(proposal && proposal.id === id && proposal.link === link);
    return proposal;
  }
  take(link: LinkRecord, id: string) {
    const proposal = this.proposal(link, id);
    this.#review.delete(link.linkId);
    return proposal;
  }
  async save(scope: Scope, grant: Grant, id: string, remember: boolean, automatic = false) {
    const policy = this.#policy(scope, grant, automatic);
    requireAccess(
      policy.maySave && (!remember || policy.mayRemember) && (!automatic || policy.automatic),
    );
    requireAccess(!this.#busy.has(grant.saved.target));
    const proposal = this.take(grant.link, id);
    const result = await this.commit(grant, {
      bytes: proposal.bytes,
      remember,
      turnId: proposal.turnId,
      actor: automatic ? "agent" : "person",
    });
    // Preserve the exact proposal for comparison. A fresh approval is required.
    const active = this.#records.links.get(grant.link.linkId);
    if (
      (result.outcome === "conflict" ||
        result.outcome === "expired" ||
        result.outcome === "refused" ||
        result.outcome === "unavailable" ||
        result.outcome === "too-large") &&
      active?.active &&
      !active.paused &&
      this.#records.profiles.get(active.profileId)?.active &&
      active.fileRef === grant.link.fileRef &&
      !this.#review.has(active.linkId) &&
      scope.current()
    ) {
      this.#review.set(active.linkId, { ...proposal, link: active, id: randomUUID() });
    }
    return result;
  }
  async commit(
    grant: Grant,
    change: {
      readonly bytes: Uint8Array;
      readonly remember: boolean;
      readonly actor: "person" | "agent";
      readonly turnId?: string;
      readonly restoredFrom?: string;
    },
  ): Promise<StorageResult> {
    const { link, saved, allowed } = grant;
    const { target } = saved;
    requireAccess(allowed() && !this.#busy.has(target));
    this.#busy.add(target);
    const history = historyScope(link, saved);
    const operationId = randomUUID();
    const enabled = this.#records.historyEnabled(link.threadId);
    const live = () => allowed() && this.#records.historyEnabled(link.threadId) === enabled;
    let entryId: string | undefined;
    const ref = "pending-" + operationId;
    let dispatched = false,
      returned = false;
    try {
      requireAccess(!change.restoredFrom || enabled);
      const baseline = await this.baseline(grant);
      requireAccess(
        live() &&
          (!enabled || baseline.canRetain) &&
          digest(change.bytes) !== digest(baseline.bytes),
      );
      if (enabled)
        entryId = await this.history.capture(
          history,
          {
            operationId,
            revision: link.revision,
            actor: change.actor,
            bytes: baseline.bytes,
            ...(change.turnId ? { turnId: change.turnId } : {}),
            ...(change.restoredFrom ? { restoredFrom: change.restoredFrom } : {}),
          },
          live,
        );
      const pending = {
        operationId,
        linkId: link.linkId,
        previousRevision: link.revision,
        regionKey: baseline.regionKey,
        entryId,
        digest: digest(change.bytes),
      };
      await this.#vault.put(ref, pending);
      requireAccess(live());
      const dispatch = () => {
        requireAccess(
          !dispatched &&
            live() &&
            this.operations.claim({
              operationId,
              actor: change.actor,
              kind: "replace",
              scopeDigest: digest(link.linkId),
              sourceKey: target,
              bindingDigest: digest(link.fileRef),
            }),
        );
        dispatched = true;
      };
      const result = await this.profiles.replace(
        baseline,
        change.bytes,
        live,
        dispatch,
        (localIdentity) => this.#vault.put(ref, { ...pending, localIdentity }),
      );
      // Losing authority after the writer returns must not release the
      // dispatch barrier. The original may already have changed.
      returned = true;
      requireAccess(
        dispatched &&
          live() &&
          result.target === target &&
          result.revision !== link.revision &&
          digest(result.bytes) === pending.digest,
      );
      const next = { ...metadata(result, saved), needsReview: change.restoredFrom !== undefined };
      if (entryId)
        await this.history.confirm(history, entryId, result.revision, live, result.bytes);
      requireAccess(live());
      const updated = await this.#advance(grant, next, change.remember, {
        id: operationId,
        outcome: "saved",
      });
      if (!change.restoredFrom && this.#records.links.get(link.linkId) === updated)
        this.#cache(updated, result);
      return { outcome: result.local ? "saved-locally" : "saved-to-provider" };
    } catch (error) {
      const result = failure(error);
      const uncertain =
        returned ||
        (dispatched &&
          result.outcome !== "conflict" &&
          !(error instanceof StorageOnlineFailure && error.rejectedWrite) &&
          !(error instanceof LocalStorageError && error.code !== "unconfirmed"));
      if (dispatched && this.operations.pending(target) === operationId)
        this.operations.finish(
          target,
          operationId,
          uncertain ? "unconfirmed" : result.outcome === "conflict" ? "conflict" : "refused",
        );
      if (!uncertain) await this.#vault.remove(ref).catch(() => undefined);
      if (!uncertain && entryId) await this.history.discard(history, entryId, () => true);
      if (allowed()) {
        this.revoke(link);
        if (result.outcome === "conflict") this.#conflicts.add(link.linkId);
      }
      return uncertain ? { outcome: "unconfirmed" } : result;
    } finally {
      this.#busy.delete(target);
    }
  }
  async reconcile(grant: Grant): Promise<StorageResult> {
    const { saved, link, allowed } = grant;
    const op = this.#pending(grant);
    if (!op) return { outcome: "ok" };
    requireAccess(!this.#busy.has(saved.target));
    const pending = decodePending(await this.#vault.read("pending-" + op));
    requireAccess(allowed() && pending.operationId === op);
    const current = await this.profiles.read(saved.item, allowed);
    requireAccess(allowed());
    if (
      current.target !== saved.target ||
      pending.regionKey !== current.regionKey ||
      current.revision === pending.previousRevision ||
      (pending.linkId !== link.linkId && current.revision !== saved.revision) ||
      !matchesPendingWrite(current, pending)
    )
      return { outcome: "unconfirmed" };
    if (pending.entryId)
      await this.history.reconcile(
        saved.target,
        op,
        pending.entryId,
        current.revision,
        current.bytes,
        allowed,
      );
    await this.#advance(grant, { ...metadata(current, saved), needsReview: true }, false, {
      id: op,
      outcome: "saved",
    });
    return { outcome: current.local ? "saved-locally" : "saved-to-provider" };
  }
}
