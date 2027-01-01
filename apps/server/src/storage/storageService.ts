import { join } from "node:path";
import type { StorageCommand, StorageResult } from "@octant/contracts/storage";
import type { Journal } from "../persistence/journal";
import {
  cloudOperationSettled,
  createCloudDocumentJournal,
} from "../documents/cloudDocumentJournal";
import { FileHistory } from "./local/fileHistory";
import { createStorageOnline, type StorageOnline } from "./providers";
import { storageText } from "./storageContent";
import { StorageJournal, digest } from "./storageJournal";
import { StorageLinks, historyScope, type Scope, type Grant } from "./storageLinks";
import {
  Choices,
  StorageProfiles,
  failure,
  requireAccess,
  type Access,
  type Snapshot,
  type Vault,
} from "./storageProfiles";
import { fitsStorageTool, type StorageToolPort } from "./storageTools";
import { createStorageVault } from "./storageVault";

type Admission = (
  windowId: string,
  threadId: string,
  signal: AbortSignal,
) => Promise<Scope | undefined>;
const ok = { outcome: "ok" } as const;
const refused = { outcome: "refused" } as const;
function preview(
  file: Snapshot,
  text: string | undefined,
  choice?: { id: string; expires: number },
  recoveryId?: string,
): StorageResult {
  const canEdit = file.canEdit && fitsStorageTool(text);
  return {
    outcome: "preview",
    name: file.item.name,
    revision: file.revision,
    base64: Buffer.from(file.bytes).toString("base64"),
    canEdit,
    text,
    ...(canEdit
      ? {
          ...(choice ? { choiceId: choice.id, choiceExpiresAt: choice.expires } : {}),
          ...(recoveryId ? { recoveryId } : {}),
        }
      : {
          reason: !file.canEdit
            ? "This location allows copies only. For Jottacloud edits, choose the file in Sync."
            : "This file cannot be edited safely. Attach a copy instead.",
        }),
  };
}
interface Options {
  readonly directory: string;
  readonly credentialBrokerUrl?: string | undefined;
  readonly credentialBrokerToken?: string | undefined;
  readonly journal: Journal;
  readonly vault?: Vault;
  readonly online?: StorageOnline;
}

export class StorageService implements StorageToolPort {
  readonly profiles: StorageProfiles;
  readonly #links: StorageLinks;
  readonly #records: StorageJournal;
  readonly #history: FileHistory;
  readonly #choices = new Choices<{
    item: Snapshot["item"];
    revision: string;
    target: string;
    owner?: string | undefined;
    threadId?: string | undefined;
    projectId?: string | undefined;
  }>(256);
  readonly #restores = new Choices<{ grant: Grant; source: string; digest: string }>(64);
  readonly #recoveries = new Choices<{
    linkId: string;
    fileRef: string;
    revision: string;
    operationId: string;
  }>(64);
  #admit?: Admission;
  constructor(options: Options) {
    const vault = options.vault ?? createStorageVault(options);
    this.#records = new StorageJournal(options.journal);
    const online = options.online ?? createStorageOnline({ ...options, vault });
    this.profiles = new StorageProfiles(this.#records, vault, online);
    this.#history = new FileHistory({
      directory: join(options.directory, "history"),
      key: vault.key,
      record: (event) => this.#records.historyEvent(event),
      isRetired: (id) => this.#records.historyRetired(id),
      isSettled: (id) => cloudOperationSettled(options.journal, id),
    });
    this.#links = new StorageLinks(
      this.profiles,
      createCloudDocumentJournal(options.journal),
      this.#history,
    );
  }
  bind(admit: Admission) {
    requireAccess(!this.#admit);
    this.#admit = admit;
  }
  hasLinks(threadId: string) {
    return this.#links.hasLinks(threadId);
  }
  pauseChanged(threadId: string, posture?: string) {
    this.#links.pauseChanged(threadId, posture);
  }
  releaseQueuedLinks(
    threadId: string,
    attachmentIds: readonly string[],
    isOwned: (id: string) => boolean,
  ) {
    return this.#links.releaseQueuedLinks(threadId, attachmentIds, isOwned);
  }
  async purge(threadId: string) {
    const links = [...this.#records.links.values()].filter((link) => link.threadId === threadId);
    if (!links.length && !this.#records.hasHistoryPolicy(threadId)) return;
    requireAccess(!this.#links.busy);
    for (const link of links) {
      if (link.active) await this.#links.unlink(link);
      // Unlink retires the grant before removing its private binding. A retry
      // must also clean up retired grants, even after a host restart.
      for (const ref of this.#records.fileRefsForPurge(link)) {
        if (!link.active || ref !== link.fileRef) await this.profiles.vault.remove(ref);
      }
    }
    if (this.#records.historyEnabled(threadId)) this.#records.historyPolicy(threadId, false);
    this.#history.purge(this.#records.historyEntries(threadId));
  }
  async requestForTurn(input: Parameters<StorageToolPort["requestForTurn"]>[0]): Promise<unknown> {
    try {
      if (!input.current() || input.plan) return refused;
      const { windowId, threadId, command } = input;
      const live = await this.#admit?.(windowId, threadId, AbortSignal.timeout(30000));
      requireAccess(live && !live.plan && live.recipient === digest(input.recipient));
      this.pauseChanged(threadId, live.posture);
      const scope = {
        ...live,
        forTurn: true,
        current: () => input.current() && live.current(),
        strict: input.strict || live.strict,
      };
      requireAccess(scope.current());
      if (command.kind === "list") {
        const state = await this.#links.state(scope);
        requireAccess(scope.current() && state.outcome === "state");
        return {
          files: state.links
            .filter(
              (l) =>
                l.revision &&
                !l.needsReview &&
                l.status !== "conflict" &&
                l.status !== "unconfirmed",
            )
            .map(({ name, linkId, revision }) => ({ name, linkId, revision })),
        };
      }
      const grant = await this.#links.grant(scope, command.linkId);
      if (command.kind === "read") {
        const file = await this.#links.baseline(grant, true);
        const text = await storageText(file.item.name, file.bytes);
        requireAccess(grant.allowed() && fitsStorageTool(text));
        return { linkId: command.linkId, revision: file.revision, text };
      }
      return await this.#links.propose(scope, grant, command, input.turnId, input.canAutoSave);
    } catch {
      return refused;
    }
  }
  async request(access: Access, command: StorageCommand): Promise<StorageResult> {
    try {
      await this.profiles.ready();
      requireAccess(access.current());
      const result = await this.#request(access, command);
      return access.current() ? result : refused;
    } catch (error) {
      return failure(error);
    }
  }
  async #request(access: Access, command: StorageCommand): Promise<StorageResult> {
    const { windowId } = access;
    const session = access.windowSession ?? windowId;
    if (command.kind === "disconnect") {
      for (const link of this.#records.links.values()) {
        if (link.active && link.profileId === command.profileId) await this.#links.unlink(link);
      }
      requireAccess(access.current());
      await this.profiles.disconnect(command.profileId);
      return ok;
    }
    if (command.kind === "preview") {
      const file = await this.profiles.preview(access, command.profileId, command.ref);
      const text = await storageText(file.item.name, file.bytes);
      const { item, revision, target } = file;
      const intended = command.target;
      const owner = intended && access.reviewTarget?.(intended);
      if (!file.canEdit || !fitsStorageTool(text) || (access.reviewTarget && !owner))
        return preview({ ...file, canEdit: false }, text);
      return preview(
        file,
        text,
        this.#choices.issue(session, {
          item,
          revision,
          target,
          owner,
          threadId: intended?.threadId,
          projectId: intended?.projectId,
        }),
      );
    }
    if (command.kind === "cancel-choice") {
      this.#choices.get(session, command.choiceId, true);
      return ok;
    }
    if (!("threadId" in command)) return this.profiles.request(access, command);
    const { threadId } = command;
    const live = await this.#admit?.(windowId, threadId, access.signal);
    requireAccess(live);
    const scope = { ...live, current: () => live.current() && access.current() };
    requireAccess(scope.current());
    this.pauseChanged(threadId, scope.posture);
    if (command.kind === "state") return this.#links.state(scope);
    if (command.kind === "history-policy") {
      requireAccess(!scope.plan && !this.#links.busy);
      if (command.enabled) await this.profiles.vault.key();
      requireAccess(scope.current() && !this.#links.busy);
      this.#records.historyPolicy(threadId, command.enabled);
      return ok;
    }
    if (command.kind === "clear-history") {
      requireAccess(!scope.plan && !this.#links.busy);
      await this.#history.clear(threadId);
      return ok;
    }
    if (command.kind === "link") {
      requireAccess(!scope.plan);
      const choice = this.#choices.get(session, command.choiceId, true);
      if (access.reviewTarget)
        requireAccess(
          command.attachmentId &&
            choice.owner === scope.recipient &&
            (!choice.threadId || choice.threadId === threadId) &&
            choice.projectId === scope.projectId,
        );
      const file = await this.profiles.read(choice.item, scope.current);
      requireAccess(
        file.target === choice.target && file.revision === choice.revision && file.canEdit,
      );
      const text = await storageText(file.item.name, file.bytes);
      requireAccess(fitsStorageTool(text) && scope.current());
      await this.#links.link(scope, file, command.attachmentId);
      return ok;
    }
    if (command.kind === "unlink" || command.kind === "revoke") {
      const link = this.#records.links.get(command.linkId);
      requireAccess(link?.active && link.threadId === threadId);
      if (command.kind === "unlink") await this.#links.unlink(link);
      else this.#links.revoke(link);
      return ok;
    }
    const grant = await this.#links.grant(scope, command.linkId);
    const { link, saved, allowed } = grant;
    if (command.kind === "open") {
      const file = await this.#links.open(grant);
      const text = await storageText(saved.item.name, file.bytes);
      const active = this.#records.links.get(link.linkId);
      requireAccess(scope.current() && active?.active && active.fileRef === link.fileRef);
      const operationId = await this.#links.superseded(active, file);
      requireAccess(scope.current() && this.#records.links.get(link.linkId) === active);
      return preview(
        file,
        text,
        undefined,
        operationId
          ? this.#recoveries.put(session, {
              linkId: active.linkId,
              fileRef: active.fileRef,
              revision: file.revision,
              operationId,
            })
          : undefined,
      );
    }
    if (command.kind === "check") return this.#links.reconcile(grant);
    requireAccess(!scope.plan);
    if (command.kind === "proposal-copy") {
      // The proposal belongs to this grant. Rescuing its reviewed bytes
      // must also work after a local editor moved or replaced the original.
      requireAccess(allowed());
      const proposal = this.#links.proposal(link, command.proposalId);
      return {
        outcome: "preview",
        name: saved.item.name,
        canEdit: false,
        base64: Buffer.from(proposal.bytes).toString("base64"),
        text: proposal.after,
      };
    }
    if (command.kind === "dismiss") {
      this.#links.take(link, command.proposalId);
      return ok;
    }
    if (command.kind === "refresh") {
      const review = command.recoveryId && this.#recoveries.get(session, command.recoveryId, true);
      if (review)
        requireAccess(
          review.linkId === link.linkId &&
            review.fileRef === link.fileRef &&
            review.revision === command.expectedRevision,
        );
      await this.#links.refresh(
        grant,
        command.expectedRevision,
        review ? review.operationId : undefined,
      );
      return ok;
    }
    if (command.kind === "save")
      return this.#links.save(scope, grant, command.proposalId, command.remember);
    const history = historyScope(link, saved);
    if (command.kind === "history") {
      const entries = await this.#history.list(history, allowed);
      requireAccess(allowed());
      return {
        outcome: "history",
        entries: entries
          .filter((entry) => entry.phase !== "captured")
          .map(({ id, createdAt, expiresAt, size, actor, turnId, restoredFrom, revision }) => ({
            id,
            createdAt,
            expiresAt,
            size,
            actor,
            turnId,
            restoredFrom,
            first: revision === saved.initial,
          })),
      };
    }
    if (command.kind === "compare") {
      const current = await this.#links.baseline(grant);
      requireAccess(current.canRetain);
      const read = (id: string) =>
        id === "current" ? current.bytes : this.#history.read(history, id, allowed);
      const from = await read(command.from);
      const to = await read(command.to);
      const before = await storageText(saved.item.name, from);
      const after = await storageText(saved.item.name, to);
      requireAccess(before !== undefined && after !== undefined && allowed());
      const canRestore =
        command.to === "current" &&
        command.from !== "current" &&
        digest(from) !== digest(current.bytes) &&
        this.#records.historyEnabled(threadId);
      return {
        outcome: "compare",
        before,
        after,
        ...(canRestore
          ? {
              restoreId: this.#restores.put(session, {
                grant,
                source: command.from,
                digest: digest(from),
              }),
            }
          : {}),
      };
    }
    if (command.kind === "restore") {
      const choice = this.#restores.get(session, command.restoreId, true);
      requireAccess(choice.grant.link === link && this.#records.historyEnabled(threadId));
      const bytes = await this.#history.read(history, choice.source, allowed);
      requireAccess(allowed() && digest(bytes) === choice.digest);
      return this.#links.commit(grant, {
        bytes,
        remember: false,
        actor: "person",
        restoredFrom: choice.source,
      });
    }
    return refused;
  }
}
