import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { resolveAutomationLocalMinute } from "@octant/domain";
import {
  decodeScriptedWorkflowProposedSchedules,
  type ScriptedWorkflowTriggerChoices,
  type ScriptedWorkflowTriggerPlan,
} from "@octant/contracts/scripted-workflow-triggers";
import { workflowBindingId } from "./scriptedWorkflowBindings";
import { checkWorkflowTriggerInput } from "./scriptedWorkflowTriggerStart";
import { classifyPathContainment } from "@octant/domain";
import { canonicalizeScriptedWorkflowJson } from "@octant/domain/scripted-workflow-canonical-json";
import {
  countScriptedWorkflowCallSites,
  type ScriptedWorkflowCallSites,
} from "@octant/domain/scripted-workflow-source-policy";
import {
  MAX_SCRIPTED_WORKFLOW_DECLARATION_BYTES,
  MAX_SCRIPTED_WORKFLOW_EVENT_BYTES,
  MAX_SCRIPTED_WORKFLOW_KEY_BYTES,
  MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES,
  MAX_SCRIPTED_WORKFLOW_SNAPSHOT_BYTES,
  MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES,
  SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_EVENT_NAMES,
  SCRIPTED_WORKFLOW_LEVELS,
  SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE,
  decodeScriptedWorkflowDefinitionEnabled,
  scriptedWorkflowJsonBytes,
  type ScriptedWorkflowApprovalSnapshot,
  type ScriptedWorkflowDefinitionEnabled,
  type ScriptedWorkflowLevel,
  type ScriptedWorkflowPrincipal,
} from "@octant/contracts/scripted-workflows";
import { ConcurrencyConflict, DuplicateEventIdentity } from "../persistence/journalErrors";
import {
  liveCodeDirectoryPort,
  liveCodeTestSourcePort,
  type CodeDirectoryPort,
  type CodeDirectoryStat,
  type CodeTestSourcePort,
} from "../checkout/codeDirectoryPort";
import {
  isAbsolutePosixPath,
  joinCodePath,
  readContainedDirectoryNames,
} from "../checkout/codePathConfinement";
import type { ScriptedWorkflowDescription } from "./scriptedWorkflowActivations";
import { reviewScriptedWorkflowCommands } from "./scriptedWorkflowCommandDeclaration";
import {
  readScriptedWorkflowAuthorityFacts,
  scriptedWorkflowFactsDigest,
  scriptedWorkflowProjectLimitRefusal,
  type ScriptedWorkflowAuthorityFactSources,
} from "./scriptedWorkflowAuthorityFacts";
import {
  scriptedWorkflowReceiptId,
  type ScriptedWorkflowEventStore,
} from "./scriptedWorkflowEventStore";
import type { ScriptedWorkflowOwnership } from "./scriptedWorkflowOwnership";
import {
  fitRedactedText,
  redactScriptedWorkflowSource,
  requireScriptedWorkflowPayloadWithoutSecrets,
  scriptedWorkflowTextHoldsSecret,
  scriptedWorkflowJsonHoldsSecret,
} from "./scriptedWorkflowRedaction";
import {
  isSamePrincipal,
  principalActor,
  scriptedWorkflowDigest,
} from "./scriptedWorkflowRunDriver";

/*
 * Definitions: what a Project's `.octant/workflows` folder offers, what the
 * person reviews, and the one command that turns a reviewed file into a
 * revision. The file on disk is only a candidate. A run replays the journaled
 * source of its own revision, so everything here exists to journal exactly what
 * the person saw, or to refuse and say why.
 */

const WORKFLOWS_FOLDER = ".octant/workflows";
/** A folder holding more files than this lists the first of them. */
const MAX_DISCOVERED_FILES = 256;
const FILE_NAME = /^([a-z0-9][a-z0-9-]{0,62})\.ts$/;
const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The filesystem as discovery reads it: the confined directory port plus a no-follow open. */
export type ScriptedWorkflowFilePort = CodeDirectoryPort & Pick<CodeTestSourcePort, "openFile">;

export const liveScriptedWorkflowFilePort: ScriptedWorkflowFilePort = {
  ...liveCodeDirectoryPort,
  openFile: liveCodeTestSourcePort.openFile,
};

export interface ScriptedWorkflowEnableChoices {
  readonly level: ScriptedWorkflowLevel;
  readonly defaultModel: ScriptedWorkflowApprovalSnapshot["defaultModel"];
  /** One choice for each model key the declaration names. */
  readonly models: ScriptedWorkflowApprovalSnapshot["models"];
}

export interface ScriptedWorkflowDefinitionsOptions {
  readonly store: ScriptedWorkflowEventStore;
  readonly ownership: Pick<ScriptedWorkflowOwnership, "isErasing">;
  readonly files?: ScriptedWorkflowFilePort;
  /** The Project's root folder, as its binding records it; undefined when the Project is unknown. */
  readonly projectRoot: (projectId: string) => string | undefined;
  /** Evaluates a source in a worker in `describe` mode. Never called while Workflows is off. */
  readonly describe: (source: string, instanceId: string) => Promise<ScriptedWorkflowDescription>;
  readonly switchedOn: () => boolean;
  readonly platformSupported: () => boolean;
  readonly facts: ScriptedWorkflowAuthorityFactSources;
  /** A provider whose personal sign-in refuses turns nobody is present for. */
  readonly providerRefusesUnattended: (providerInstanceId: string) => boolean;
  readonly uuid: () => string;
}

// ---------------------------------------------------------------------------
// Results

export type ScriptedWorkflowFileOutcome =
  | { readonly status: "read"; readonly digest: string; readonly bytes: number }
  | { readonly status: "link" | "too-large" | "unreadable" | "invalid-text" };

export type ScriptedWorkflowDefinitionState =
  | "needs-review"
  | "enabled"
  | "changed-since-review"
  | "disabled";

export type ScriptedWorkflowDiscovery =
  | {
      readonly status: "discovered";
      readonly workflows: ReadonlyArray<
        { readonly name: string } & (
          | (Extract<ScriptedWorkflowFileOutcome, { status: "read" }> & {
              readonly state: ScriptedWorkflowDefinitionState;
            })
          | Exclude<ScriptedWorkflowFileOutcome, { status: "read" }>
        )
      >;
    }
  | { readonly status: FolderRefusal };

type FolderRefusal = "project-unavailable" | "no-folder" | "folder-link" | "folder-unreadable";
type FileRefusal =
  | "file-missing"
  | "file-link"
  | "file-too-large"
  | "file-unreadable"
  | "file-invalid-text";

export type ScriptedWorkflowDeclarationRead =
  | { readonly status: "described"; readonly declaration: unknown; readonly digest: string }
  | { readonly status: "invalid"; readonly message: string }
  /**
   * The source holds a secret, so it was not described: redaction can break
   * the code it rewrites, and a declaration of the broken text says nothing
   * about the file.
   */
  | { readonly status: "withheld"; readonly reason: "source-contains-secret" }
  /** Never described in this process and Workflows cannot describe now: no worker was started. */
  | {
      readonly status: "unavailable";
      readonly reason: "workflows-off" | "unsupported-platform" | "runtime-unavailable";
    };

export type ScriptedWorkflowFactsRead =
  | {
      readonly status: "read";
      readonly facts: Readonly<Record<string, unknown>>;
      readonly factsDigest: string;
    }
  | { readonly status: "unreadable"; readonly source: string }
  /** The facts depend on the person's choices, so the sheet asks for them first. */
  | { readonly status: "choices-needed" };

export type ScriptedWorkflowReview =
  | {
      readonly status: "reviewed";
      readonly name: string;
      readonly file: { readonly digest: string; readonly bytes: number };
      /** The source as shown, diffed and described: redacted by the narrow rule. */
      readonly source: string;
      readonly redactionChanged: boolean;
      readonly callSites: ScriptedWorkflowCallSites;
      readonly declaration: ScriptedWorkflowDeclarationRead;
      readonly facts: ScriptedWorkflowFactsRead;
      readonly state: ScriptedWorkflowDefinitionState;
      readonly enabled?: {
        readonly definitionId: string;
        readonly revisionId: string;
        readonly sourceDigest: string;
        readonly declarationDigest: string;
        readonly epoch: number;
        readonly active: boolean;
      };
    }
  | { readonly status: FolderRefusal | FileRefusal };

export interface ScriptedWorkflowValidateRequest {
  readonly projectId: string;
  readonly name: string;
  readonly principal: ScriptedWorkflowPrincipal;
  readonly choices: ScriptedWorkflowEnableChoices;
}

type DescribeRefusal = "workflows-off" | "unsupported-platform" | "runtime-unavailable";
type PayloadPart = "source" | "declaration" | "snapshot" | "event";

export type ScriptedWorkflowValidation =
  | { readonly status: "valid"; readonly eventBytes: number }
  | {
      readonly status: "refused";
      readonly reason:
        | DescribeRefusal
        | FolderRefusal
        | FileRefusal
        | "invalid"
        | "invalid-choices"
        | "source-contains-secret"
        | "secret-in-control-value"
        | "provider-refuses-unattended"
        | "too-large"
        | "facts-unreadable";
      readonly part?: PayloadPart;
      readonly message?: string;
    };

/**
 * What checking a file answers an agent: the file's shape, never its source or
 * digests, and no model choices were needed to get it.
 */
export type ScriptedWorkflowCheck =
  | {
      readonly status: "valid";
      readonly callSites: ScriptedWorkflowCallSites;
      readonly models: ReadonlyArray<string>;
      readonly declarationBytes: number;
      readonly input: boolean;
      readonly output: boolean;
    }
  | {
      readonly status: "refused";
      readonly reason:
        | DescribeRefusal
        | FolderRefusal
        | FileRefusal
        | "invalid"
        | "source-contains-secret"
        | "too-large";
      readonly part?: "declaration";
      readonly message?: string;
    };

export interface ScriptedWorkflowEnableRequest extends ScriptedWorkflowValidateRequest {
  /** What the person reviewed: the file's digest, the declaration's and the facts'. */
  readonly sourceDigest: string;
  readonly declarationDigest: string;
  readonly commandsReviewed?: true;
  readonly factsDigest: string;
  readonly commandId: string;
  readonly expectedGeneration?: number;
  readonly triggers?: ScriptedWorkflowTriggerChoices;
  /**
   * The caller's live check of its principal, asked in the same synchronous
   * section as the append so authority cannot lapse in between.
   */
  readonly admit: () => boolean;
}

export type ScriptedWorkflowEnableRefusal =
  | DescribeRefusal
  | FolderRefusal
  | FileRefusal
  | "invalid-command-id"
  | "secret-in-control-value"
  | "command-id-reused"
  | "unauthorized"
  | "erasing"
  | "invalid"
  | "invalid-choices"
  | "changed-since-review"
  | "source-contains-secret"
  | "provider-refuses-unattended"
  | "too-large"
  | "facts-changed"
  | "stale-generation"
  | "conflict";

export type ScriptedWorkflowEnableOutcome =
  | {
      readonly status: "enabled";
      readonly definitionId: string;
      readonly revisionId: string;
      readonly version: number;
      readonly repeated: boolean;
    }
  | {
      readonly status: "refused";
      readonly reason: ScriptedWorkflowEnableRefusal;
      /** `changed-since-review`: which digest differed. */
      readonly changed?: "source" | "declaration";
      /** `too-large`: the part of the payload that failed. */
      readonly part?: PayloadPart;
      readonly message?: string;
      /** `facts-changed`: the facts now, so the sheet shows them and the person acts again. */
      readonly facts?: Readonly<Record<string, unknown>>;
      readonly factsDigest?: string;
    };

export interface ScriptedWorkflowDisableRequest {
  readonly projectId: string;
  readonly name: string;
  readonly commandId: string;
  readonly principal: ScriptedWorkflowPrincipal;
  readonly admit: () => boolean;
}

export type ScriptedWorkflowDisableOutcome =
  | { readonly status: "disabled"; readonly epoch: number; readonly repeated: boolean }
  | {
      readonly status: "refused";
      readonly reason:
        | "invalid-command-id"
        | "secret-in-control-value"
        | "command-id-reused"
        | "unauthorized"
        | "erasing"
        | "not-found"
        | "not-enabled"
        | "conflict";
    };

// ---------------------------------------------------------------------------

type FileRead =
  | {
      readonly status: "read";
      readonly text: string;
      readonly digest: string;
      readonly bytes: number;
    }
  | { readonly status: FolderRefusal | FileRefusal };

type FolderRead =
  | { readonly status: "folder"; readonly path: string }
  | { readonly status: FolderRefusal };

type Prepared =
  | {
      readonly status: "prepared";
      readonly file: { readonly digest: string; readonly bytes: number };
      /** The redacted source: what is described, shown and, when unchanged, journaled. */
      readonly source: string;
      readonly redactionChanged: boolean;
      readonly declaration: ScriptedWorkflowDeclarationRead;
    }
  | { readonly status: FolderRefusal | FileRefusal };

/** A declaration's described and canonical form, remembered for a read while Workflows is off. */
interface KnownDeclaration {
  readonly declaration: unknown;
  readonly digest: string;
}

export class ScriptedWorkflowDefinitions {
  readonly #store: ScriptedWorkflowEventStore;
  readonly #ownership: Pick<ScriptedWorkflowOwnership, "isErasing">;
  readonly #files: ScriptedWorkflowFilePort;
  readonly #options: ScriptedWorkflowDefinitionsOptions;
  /**
   * One describe at a time, host-wide: describes are the only workers a
   * person's click can start, and a queue makes the worst case one extra
   * process however many sheets are open.
   */
  #describing: Promise<unknown> = Promise.resolve();
  /** Identical files can refer to different saved actions in different Projects. */
  readonly #described = new Map<string, KnownDeclaration>();

  constructor(options: ScriptedWorkflowDefinitionsOptions) {
    this.#options = options;
    this.#store = options.store;
    this.#ownership = options.ownership;
    this.#files = options.files ?? liveScriptedWorkflowFilePort;
  }

  // -------------------------------------------------------------------------
  // Discovery

  /**
   * Names and digests, read when asked: nothing watches the folder or polls
   * it. A file is never described here, so a scan never starts a worker.
   */
  async discover(projectId: string): Promise<ScriptedWorkflowDiscovery> {
    const folder = await this.#folder(projectId);
    if (folder.status !== "folder") return { status: folder.status };
    let names: ReadonlyArray<string> | undefined;
    try {
      const stat = await this.#files.stat(folder.path);
      names = await readContainedDirectoryNames(
        this.#files,
        folder.path,
        stat,
        MAX_DISCOVERED_FILES,
      );
    } catch {
      names = undefined;
    }
    if (names === undefined) return { status: "folder-unreadable" };
    const workflows: Array<
      Extract<ScriptedWorkflowDiscovery, { status: "discovered" }>["workflows"][number]
    > = [];
    for (const fileName of names) {
      const name = FILE_NAME.exec(fileName)?.[1];
      if (name === undefined) continue;
      const read = await this.#readFile(folder.path, name);
      if (read.status === "read") {
        workflows.push({
          name,
          status: "read",
          digest: read.digest,
          bytes: read.bytes,
          state: this.#stateOf(projectId, name, read.digest),
        });
      } else if (read.status === "file-link") workflows.push({ name, status: "link" });
      else if (read.status === "file-too-large") workflows.push({ name, status: "too-large" });
      else if (read.status === "file-invalid-text") {
        workflows.push({ name, status: "invalid-text" });
      } else workflows.push({ name, status: "unreadable" });
    }
    return { status: "discovered", workflows };
  }

  /**
   * The file's digest as it is on disk now. A start compares it with the
   * enabled revision's before it begins, so a file edited since review starts
   * nothing new. It reads the file and never describes it.
   */
  async currentDigest(
    projectId: string,
    name: string,
  ): Promise<
    | { readonly status: "read"; readonly digest: string }
    | { readonly status: FolderRefusal | FileRefusal }
  > {
    const read = await this.#readByName(projectId, name);
    return read.status === "read"
      ? { status: "read", digest: read.digest }
      : { status: read.status };
  }

  /** Trigger starts pin the reviewed revision while readable edits await review. */
  async readTriggerSource(
    projectId: string,
    name: string,
    approvedDigest: string,
  ): Promise<"readable" | "unavailable"> {
    const file = await this.currentDigest(projectId, name);
    if (file.status !== "read") return "unavailable";
    if (file.digest !== approvedDigest && !this.#described.has(file.digest)) {
      await this.check(projectId, name);
      if ((await this.currentDigest(projectId, name)).status !== "read") return "unavailable";
    }
    return "readable";
  }

  // -------------------------------------------------------------------------
  // Review and validation

  /**
   * What the person's sheet shows: the file's digest, its redacted source, the
   * declaration (described now, unless Workflows cannot describe), the facts
   * the choices would approve with their digest, and the revision enabled now.
   */
  async review(
    projectId: string,
    name: string,
    options: {
      readonly principal: ScriptedWorkflowPrincipal;
      readonly choices?: ScriptedWorkflowEnableChoices;
    },
  ): Promise<ScriptedWorkflowReview> {
    const prepared = await this.#prepare(projectId, name, { describe: "when-possible" });
    if (prepared.status !== "prepared") return { status: prepared.status };
    const definitionId = this.#store.projection.definitionIdByName(projectId, name);
    const definition =
      definitionId === undefined ? undefined : this.#store.projection.definition(definitionId);
    const enabled = definition?.enabled;
    return {
      status: "reviewed",
      name,
      file: prepared.file,
      source: prepared.source,
      redactionChanged: prepared.redactionChanged,
      callSites: countScriptedWorkflowCallSites(prepared.source),
      declaration: prepared.declaration,
      facts:
        options.choices === undefined
          ? { status: "choices-needed" }
          : this.#readFacts(projectId, options.principal, options.choices),
      state: this.#stateOf(projectId, name, prepared.file.digest, prepared.declaration),
      ...(definition === undefined || enabled === undefined
        ? {}
        : {
            enabled: {
              definitionId: definition.definitionId,
              revisionId: enabled.revisionId,
              sourceDigest: enabled.sourceDigest,
              declarationDigest: enabled.declarationDigest,
              epoch: definition.epoch,
              active: definition.active,
            },
          }),
    };
  }

  /**
   * Describes the file and checks the whole `definition-enabled` payload Enable
   * would journal: declaration, model choices and snapshot together, each part
   * and the event against its bound. It appends nothing.
   */
  async validate(request: ScriptedWorkflowValidateRequest): Promise<ScriptedWorkflowValidation> {
    const prepared = await this.#prepare(request.projectId, request.name, { describe: "required" });
    if (prepared.status !== "prepared") return { status: "refused", reason: prepared.status };
    if (prepared.declaration.status === "withheld") {
      return { status: "refused", reason: prepared.declaration.reason };
    }
    if (prepared.declaration.status !== "described") {
      return prepared.declaration.status === "invalid"
        ? { status: "refused", reason: "invalid", message: prepared.declaration.message }
        : { status: "refused", reason: prepared.declaration.reason };
    }
    const choices = this.#checkChoices(
      request.projectId,
      prepared.declaration.declaration,
      request.choices,
    );
    if (choices !== undefined) {
      return { status: "refused", reason: "invalid-choices", message: choices };
    }
    if (this.#refusesUnattended(request.choices)) {
      return { status: "refused", reason: "provider-refuses-unattended" };
    }
    const read = this.#readFacts(request.projectId, request.principal, request.choices);
    if (read.status !== "read") {
      return { status: "refused", reason: "facts-unreadable" };
    }
    const assembled = this.#assemble({
      projectId: request.projectId,
      name: request.name,
      definitionId: this.#options.uuid(),
      revisionId: this.#options.uuid(),
      source: prepared.source,
      sourceDigest: prepared.file.digest,
      declaration: prepared.declaration,
      choices: request.choices,
      facts: read,
      epoch: 1,
      principal: request.principal,
    });
    return assembled.status === "assembled"
      ? { status: "valid", eventBytes: assembled.eventBytes }
      : { status: "refused", ...assembled.refusal };
  }

  /**
   * Describes the file and answers its shape: call sites, declared model keys
   * and whether it declares an input and an output. It needs no model choices
   * or facts and returns neither source nor digests, which is why an agent may
   * ask. It appends nothing.
   */
  async check(projectId: string, name: string): Promise<ScriptedWorkflowCheck> {
    const prepared = await this.#prepare(projectId, name, { describe: "required" });
    if (prepared.status !== "prepared") return { status: "refused", reason: prepared.status };
    const described = prepared.declaration;
    if (described.status === "withheld") return { status: "refused", reason: described.reason };
    if (described.status === "invalid") {
      return {
        status: "refused",
        reason: "invalid",
        message: fitRedactedText(described.message, MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
      };
    }
    if (described.status !== "described") return { status: "refused", reason: described.reason };
    const declarationBytes = scriptedWorkflowJsonBytes(described.declaration);
    if (declarationBytes > MAX_SCRIPTED_WORKFLOW_DECLARATION_BYTES) {
      return { status: "refused", reason: "too-large", part: "declaration" };
    }
    const declaration = described.declaration;
    return {
      status: "valid",
      callSites: countScriptedWorkflowCallSites(prepared.source),
      models:
        isRecord(declaration) && isRecord(declaration.models)
          ? Object.keys(declaration.models)
          : [],
      declarationBytes,
      input: isRecord(declaration) && "input" in declaration,
      output: isRecord(declaration) && "output" in declaration,
    };
  }

  // -------------------------------------------------------------------------
  // Enable

  /**
   * Enables the file the person reviewed. Every await comes first: the file is
   * read and described again, then one synchronous section checks the erasure
   * barrier, reads the authority facts, asks the caller's live check and
   * appends, so nothing can change between the check and the journal.
   */
  async enable(request: ScriptedWorkflowEnableRequest): Promise<ScriptedWorkflowEnableOutcome> {
    const refusedId = commandIdRefusal(request.commandId);
    if (refusedId !== undefined) return refused(refusedId);
    if (this.#ownership.isErasing(request.projectId)) return refused("erasing");
    const receiptId = scriptedWorkflowReceiptId("command", request.commandId);
    const valueDigest = enableValueDigest(request);
    // A retried command answers its first outcome before the switch and the
    // file are read, so neither Workflows being off nor an edit made since
    // turns a lost answer into a refusal.
    const first = this.#answerEnableFromReceipt(request, receiptId, valueDigest);
    if (first !== undefined) return first;
    if (!this.#options.switchedOn()) return refused("workflows-off");
    if (!this.#options.platformSupported()) return refused("unsupported-platform");

    const prepared = await this.#prepare(request.projectId, request.name, { describe: "required" });
    if (prepared.status !== "prepared") return refused(prepared.status);
    if (prepared.declaration.status === "invalid") {
      return refused("invalid", { message: prepared.declaration.message });
    }
    if (prepared.declaration.status === "unavailable") return refused(prepared.declaration.reason);
    if (prepared.file.digest !== request.sourceDigest) {
      return refused("changed-since-review", { changed: "source" });
    }
    if (prepared.declaration.status === "withheld") return refused(prepared.declaration.reason);
    if (prepared.declaration.digest !== request.declarationDigest) {
      return refused("changed-since-review", { changed: "declaration" });
    }
    const described = prepared.declaration;
    if (hasCommands(described.declaration) && !request.commandsReviewed)
      return refused("invalid-choices", {
        message: "Review the commands in a client that can show their execution details.",
      });
    const choicesProblem = this.#checkChoices(
      request.projectId,
      described.declaration,
      request.choices,
    );
    if (choicesProblem !== undefined)
      return refused("invalid-choices", { message: choicesProblem });
    if (this.#refusesUnattended(request.choices)) return refused("provider-refuses-unattended");

    // Everything below is synchronous, from the barrier to the append.
    if (this.#ownership.isErasing(request.projectId)) return refused("erasing");
    // Switched off during the awaits above: nothing new is enabled meanwhile.
    if (!this.#options.switchedOn()) return refused("workflows-off");
    const read = readScriptedWorkflowAuthorityFacts(this.#options.facts, {
      projectId: request.projectId,
      principal: request.principal,
      level: request.choices.level,
      snapshot: request.choices,
    });
    const factsDigest =
      read.status === "read" ? scriptedWorkflowFactsDigest(read.facts) : undefined;
    if (read.status !== "read" || factsDigest === undefined) {
      // A fact that cannot be read cannot have been approved.
      return refused("facts-changed", { message: "An authority fact could not be read." });
    }
    if (factsDigest !== request.factsDigest) {
      return refused("facts-changed", { facts: read.facts, factsDigest });
    }
    if (!request.admit()) return refused("unauthorized");
    // Directory checks await the filesystem. A saved action can change during that read.
    if (hasCommands(described.declaration)) {
      const project = this.#options.facts.readProject(request.projectId);
      if (project === undefined || project.type === THREAD_ROUTE.text)
        return refused("facts-changed", { message: "The Project is no longer available." });
      for (const entry of Object.values(described.declaration.commands)) {
        if (!isRecord(entry) || !("action" in entry)) continue;
        const current = project.actions?.find((candidate) => candidate.name === entry.action);
        if (
          current === undefined ||
          current.command !== entry.run ||
          current.directory !== entry.folder
        )
          return refused("changed-since-review", { changed: "declaration" });
      }
    }
    const repeated = this.#answerEnableFromReceipt(request, receiptId, valueDigest);
    if (repeated !== undefined) return repeated;

    const projection = this.#store.projection;
    const priorId = projection.definitionIdByName(request.projectId, request.name);
    // A definition recreated after an erasure is a new generation: the old id
    // is gone from the projection, so a command still bound to it finds nothing.
    const definitionId = priorId ?? this.#options.uuid();
    const prior = priorId === undefined ? undefined : projection.definition(priorId);
    const priorPlan = prior?.triggerPlan;
    const generation = priorPlan?.generation ?? 0;
    // An omitted generation can only confirm a workflow with no plan yet.
    if ((request.expectedGeneration ?? 0) !== generation) return refused("stale-generation");
    const revisionId = this.#options.uuid();
    const assembled = this.#assemble({
      projectId: request.projectId,
      name: request.name,
      definitionId,
      revisionId,
      source: prepared.source,
      sourceDigest: prepared.file.digest,
      declaration: described,
      choices: request.choices,
      facts: { status: "read", facts: read.facts, factsDigest },
      // The first Enable is epoch 1; a re-Enable keeps the epoch Disable raised.
      epoch: prior?.epoch ?? 1,
      principal: request.principal,
    });
    if (assembled.status !== "assembled") {
      const { reason, part, message } = assembled.refusal;
      return refused(reason, {
        ...(part === undefined ? {} : { part }),
        ...(message === undefined ? {} : { message }),
      });
    }
    const triggerPlan = this.#triggerPlan(
      described.declaration,
      request.triggers ?? priorPlan?.items ?? [],
      generation + 1,
    );
    if (triggerPlan.status === "invalid")
      return refused("invalid-choices", { message: triggerPlan.message });
    // The revision and its desired triggers publish as one unit. A separate
    // event gives each its own encoded limit without changing Enable receipts.
    const version = (prior?.version ?? 0) + 1;
    try {
      this.#store.transaction(() => {
        this.#store.append(
          SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
          definitionId,
          prior?.version ?? 0,
          [
            {
              eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.definitionEnabled,
              payload: assembled.payload,
            },
            ...(request.triggers !== undefined || priorPlan !== undefined
              ? [
                  {
                    eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.triggersChanged,
                    payload: { triggerPlan: triggerPlan.value },
                  },
                ]
              : []),
          ],
          principalActor(request.principal),
        );
        this.#store.appendReceipt(
          receiptId,
          {
            scope: "command",
            id: request.commandId,
            kind: "enable",
            principal: request.principal,
            target: { kind: "definition", definitionId: assembled.payload.definitionId },
            valueDigest,
            projectId: assembled.payload.projectId,
            definitionId: assembled.payload.definitionId,
            outcome: {
              aggregateType: SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
              aggregateId: definitionId,
              aggregateVersion: version,
            },
          },
          principalActor(request.principal),
        );
      });
    } catch (error) {
      if (!isRace(error)) {
        // The event store refuses a payload that holds a secret outside the source.
        if (error instanceof Error && /holds a secret/.test(error.message)) {
          return refused("secret-in-control-value");
        }
        throw error;
      }
      this.#store.reload(SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE, definitionId);
      this.#store.reload(SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE, receiptId);
      return this.#answerEnableFromReceipt(request, receiptId, valueDigest) ?? refused("conflict");
    }
    return { status: "enabled", definitionId, revisionId, version, repeated: false };
  }

  /** Whether a chosen provider's personal sign-in refuses turns nobody is present for. */
  #refusesUnattended(choices: ScriptedWorkflowEnableChoices): boolean {
    return [choices.defaultModel, ...Object.values(choices.models)].some((choice) =>
      this.#options.providerRefusesUnattended(choice.providerInstanceId),
    );
  }

  #answerEnableFromReceipt(
    request: ScriptedWorkflowEnableRequest,
    receiptId: string,
    valueDigest: string,
  ): ScriptedWorkflowEnableOutcome | undefined {
    const receipt = this.#store.projection.receipt(receiptId)?.payload;
    if (receipt === undefined) return undefined;
    const definitionId = this.#store.projection.definitionIdByName(request.projectId, request.name);
    const same =
      receipt.kind === "enable" &&
      isSamePrincipal(receipt.principal, request.principal) &&
      receipt.valueDigest === valueDigest &&
      definitionId !== undefined &&
      receipt.target.kind === "definition" &&
      String(receipt.target.definitionId) === definitionId;
    const revisionId =
      definitionId === undefined
        ? undefined
        : this.#store.projection.revisionIdByVersion(
            definitionId,
            receipt.outcome.aggregateVersion,
          );
    if (!same || definitionId === undefined || revisionId === undefined) {
      return refused("command-id-reused");
    }
    // The caller's authority is checked again before the first outcome is told.
    if (!request.admit()) return refused("unauthorized");
    return {
      status: "enabled",
      definitionId,
      revisionId,
      version: receipt.outcome.aggregateVersion,
      repeated: true,
    };
  }

  changeTriggers(request: {
    readonly projectId: string;
    readonly name: string;
    readonly expectedRevisionId: string;
    readonly expectedGeneration: number;
    readonly triggers: ScriptedWorkflowTriggerChoices;
    readonly principal: ScriptedWorkflowPrincipal;
    readonly admit: () => boolean;
  }):
    | { readonly status: "changed" }
    | { readonly status: "refused"; readonly reason: string; readonly message?: string } {
    if (!this.#options.platformSupported())
      return { status: "refused", reason: "unsupported-platform" };
    if (!this.#options.switchedOn()) return { status: "refused", reason: "workflows-off" };
    if (this.#ownership.isErasing(request.projectId))
      return { status: "refused", reason: "erasing" };
    const definitionId = this.#store.projection.definitionIdByName(request.projectId, request.name);
    const definition =
      definitionId === undefined ? undefined : this.#store.projection.definition(definitionId);
    if (definition?.active !== true || definition.enabled === undefined)
      return { status: "refused", reason: "not-enabled" };
    const generation = definition.triggerPlan?.generation ?? 0;
    // Until the first trigger is saved, several approved revisions can all have generation zero.
    if (
      request.expectedRevisionId !== String(definition.enabled.revisionId) ||
      request.expectedGeneration !== generation
    )
      return { status: "refused", reason: "stale-generation" };
    const plan = this.#triggerPlan(
      definition.enabled.declaration,
      request.triggers,
      generation + 1,
    );
    if (plan.status === "invalid")
      return { status: "refused", reason: "invalid-choices", message: plan.message };
    if (!request.admit()) return { status: "refused", reason: "unauthorized" };
    try {
      this.#store.append(
        SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
        definition.definitionId,
        definition.version,
        [
          {
            eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.triggersChanged,
            payload: { triggerPlan: plan.value },
          },
        ],
        principalActor(request.principal),
      );
    } catch (error) {
      if (!isRace(error)) throw error;
      this.#store.reload(SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE, definition.definitionId);
      return { status: "refused", reason: "conflict" };
    }
    return { status: "changed" };
  }

  #triggerPlan(
    declaration: unknown,
    items: ScriptedWorkflowTriggerChoices,
    generation: number,
  ):
    | { readonly status: "valid"; readonly value: ScriptedWorkflowTriggerPlan }
    | { readonly status: "invalid"; readonly message: string } {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const anchorAt = this.#store.now();
    const plan = { generation, timeZone, anchorAt, items };
    if (
      scriptedWorkflowJsonBytes({ triggerPlan: plan }) > MAX_SCRIPTED_WORKFLOW_EVENT_BYTES ||
      scriptedWorkflowJsonHoldsSecret(plan)
    ) {
      return {
        status: "invalid",
        message: "Keep reviewed trigger settings within 192 KiB of JSON and free of secrets.",
      };
    }
    const sources = new Set(items.map((choice) => workflowBindingId("review", choice, timeZone)));
    if (sources.size !== items.length)
      return {
        status: "invalid",
        message: "Each trigger must name a different source or schedule.",
      };
    for (const { trigger, input } of items) {
      const result = checkWorkflowTriggerInput(declaration, input === undefined ? {} : input);
      if (result.status === "invalid") return result;
      if (
        trigger.kind === "once" &&
        resolveAutomationLocalMinute(trigger.at, timeZone) === undefined
      ) {
        return {
          status: "invalid",
          message: "Choose a valid local date and time for each one-time trigger.",
        };
      }
    }
    return { status: "valid", value: plan };
  }

  // -------------------------------------------------------------------------
  // Disable

  /**
   * Journals `definition-disabled`, which raises the epoch so every older run
   * is Revoked. Allowed while Workflows is off: it only removes authority.
   */
  async disable(request: ScriptedWorkflowDisableRequest): Promise<ScriptedWorkflowDisableOutcome> {
    const refusedId = commandIdRefusal(request.commandId);
    if (refusedId !== undefined) return { status: "refused", reason: refusedId };
    if (this.#ownership.isErasing(request.projectId))
      return { status: "refused", reason: "erasing" };
    const projection = this.#store.projection;
    const definitionId = projection.definitionIdByName(request.projectId, request.name);
    if (definitionId === undefined) return { status: "refused", reason: "not-found" };
    const receiptId = scriptedWorkflowReceiptId("command", request.commandId);
    const valueDigest = scriptedWorkflowDigest(`disable:${definitionId}`);
    const answerFromReceipt = (): ScriptedWorkflowDisableOutcome | undefined => {
      const receipt = projection.receipt(receiptId)?.payload;
      if (receipt === undefined) return undefined;
      if (
        receipt.kind !== "disable" ||
        !isSamePrincipal(receipt.principal, request.principal) ||
        receipt.valueDigest !== valueDigest
      ) {
        return { status: "refused", reason: "command-id-reused" };
      }
      if (!request.admit()) return { status: "refused", reason: "unauthorized" };
      const epoch = projection.definition(definitionId)?.epoch;
      return epoch === undefined
        ? { status: "refused", reason: "not-found" }
        : { status: "disabled", epoch, repeated: true };
    };
    const first = answerFromReceipt();
    if (first !== undefined) return first;
    const definition = projection.definition(definitionId);
    const enabled = definition?.enabled;
    if (definition === undefined || enabled === undefined) {
      return { status: "refused", reason: "not-found" };
    }
    if (!definition.active) return { status: "refused", reason: "not-enabled" };
    if (!request.admit()) return { status: "refused", reason: "unauthorized" };
    const epoch = definition.epoch + 1;
    try {
      this.#store.transaction(() => {
        const version = this.#store.append(
          SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
          definitionId,
          definition.version,
          [
            {
              eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.definitionDisabled,
              payload: { definitionId, authorizationEpoch: epoch },
            },
          ],
          principalActor(request.principal),
        );
        this.#store.appendReceipt(
          receiptId,
          {
            scope: "command",
            id: request.commandId,
            kind: "disable",
            principal: request.principal,
            target: { kind: "definition", definitionId: enabled.definitionId },
            valueDigest,
            projectId: enabled.projectId,
            definitionId: enabled.definitionId,
            outcome: {
              aggregateType: SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
              aggregateId: definitionId,
              aggregateVersion: version,
            },
          },
          principalActor(request.principal),
        );
      });
    } catch (error) {
      if (!isRace(error)) throw error;
      this.#store.reload(SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE, definitionId);
      this.#store.reload(SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE, receiptId);
      return answerFromReceipt() ?? { status: "refused", reason: "conflict" };
    }
    return { status: "disabled", epoch, repeated: false };
  }

  // -------------------------------------------------------------------------
  // Reading the file

  #stateOf(
    projectId: string,
    name: string,
    digest: string,
    review?: ScriptedWorkflowDeclarationRead,
  ): ScriptedWorkflowDefinitionState {
    const definitionId = this.#store.projection.definitionIdByName(projectId, name);
    const definition =
      definitionId === undefined ? undefined : this.#store.projection.definition(definitionId);
    if (definition?.enabled === undefined) return "needs-review";
    if (!definition.active) return "disabled";
    if (
      review?.status === "invalid" ||
      (review?.status === "described" && review.digest !== definition.enabled.declarationDigest)
    ) {
      return "changed-since-review";
    }
    return definition.enabled.sourceDigest === digest ? "enabled" : "changed-since-review";
  }

  /**
   * The folder must canonicalize to the canonical Project root plus
   * `.octant/workflows`, with no symbolic link on the way: a link would let a
   * Project's files name a folder outside it.
   */
  async #folder(projectId: string): Promise<FolderRead> {
    const root = this.#options.projectRoot(projectId);
    if (root === undefined || !isAbsolutePosixPath(root)) return { status: "project-unavailable" };
    let canonicalRoot: string;
    try {
      canonicalRoot = await this.#files.realpath(root);
      if (!(await this.#files.stat(canonicalRoot)).isDirectory) {
        return { status: "project-unavailable" };
      }
    } catch {
      return { status: "project-unavailable" };
    }
    // A filesystem-root binding would classify every path as contained.
    if (classifyPathContainment(canonicalRoot, canonicalRoot) === "escapes-root") {
      return { status: "project-unavailable" };
    }
    let path = canonicalRoot;
    for (const segment of WORKFLOWS_FOLDER.split("/")) {
      path = joinCodePath(path, segment);
      let stat: CodeDirectoryStat;
      try {
        stat = await this.#files.lstat(path);
      } catch (error) {
        return { status: isMissing(error) ? "no-folder" : "folder-unreadable" };
      }
      if (stat.isSymbolicLink) return { status: "folder-link" };
      if (!stat.isDirectory) return { status: "no-folder" };
    }
    try {
      if ((await this.#files.realpath(path)) !== path) return { status: "folder-link" };
    } catch {
      return { status: "folder-unreadable" };
    }
    return { status: "folder", path };
  }

  async #readByName(projectId: string, name: string): Promise<FileRead> {
    const folder = await this.#folder(projectId);
    if (folder.status !== "folder") return { status: folder.status };
    return this.#readFile(folder.path, name);
  }

  /**
   * One handle decides everything: opened without following a link, it must be
   * the regular file the path named a moment ago (device and inode), within
   * the source bound, and read to exactly the size it reported.
   */
  async #readFile(folder: string, name: string): Promise<FileRead> {
    const path = joinCodePath(folder, `${name}.ts`);
    let named: CodeDirectoryStat;
    try {
      named = await this.#files.lstat(path);
    } catch (error) {
      return { status: isMissing(error) ? "file-missing" : "file-unreadable" };
    }
    if (named.isSymbolicLink) return { status: "file-link" };
    if (!named.isFile) return { status: "file-unreadable" };
    if (named.size > MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES) return { status: "file-too-large" };
    let file: Awaited<ReturnType<ScriptedWorkflowFilePort["openFile"]>>;
    try {
      file = await this.#files.openFile(path);
    } catch {
      // A link swapped in after the check is refused by the open itself.
      return { status: "file-unreadable" };
    }
    try {
      const opened = await file.stat();
      if (!opened.isFile) return { status: "file-unreadable" };
      if (opened.device !== named.device || opened.inode !== named.inode) {
        return { status: "file-unreadable" };
      }
      if (opened.size > MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES) return { status: "file-too-large" };
      const bytes = await file.read(opened.size + 1);
      if (bytes.byteLength !== opened.size) return { status: "file-unreadable" };
      const text = utf8.decode(bytes);
      // JSON writes each of these as six bytes, so a file made of them could
      // not fit the answer that carries its source.
      if (holdsControlCharacter(text)) return { status: "file-invalid-text" };
      return { status: "read", text, digest: scriptedWorkflowDigest(text), bytes: opened.size };
    } catch {
      return { status: "file-unreadable" };
    } finally {
      await file.close().catch(() => undefined);
    }
  }

  // -------------------------------------------------------------------------
  // Describe

  /** Why a describe cannot start now, or undefined. */
  #describeGate(): DescribeRefusal | undefined {
    if (!this.#options.switchedOn()) return "workflows-off";
    if (!this.#options.platformSupported()) return "unsupported-platform";
    return undefined;
  }

  /**
   * The file, redacted, and its declaration. `required` refuses when a worker
   * cannot start; `when-possible` shows a declaration described before and
   * otherwise says it is unavailable, starting no worker.
   */
  async #prepare(
    projectId: string,
    name: string,
    mode: { readonly describe: "required" | "when-possible" },
  ): Promise<Prepared> {
    const read = await this.#readByName(projectId, name);
    if (read.status !== "read") return { status: read.status };
    const redaction = redactScriptedWorkflowSource(read.text);
    const file = { digest: read.digest, bytes: read.bytes };
    const cacheKey = `${projectId}:${read.digest}`;
    const gate = this.#describeGate();
    // Redaction can break the code it rewrites, so a source it changed is
    // refused as holding a secret without being described.
    // A command that cannot describe is refused for that first.
    if (redaction.changed && (gate === undefined || mode.describe === "when-possible")) {
      return {
        status: "prepared",
        file,
        source: redaction.source,
        redactionChanged: true,
        declaration: { status: "withheld", reason: "source-contains-secret" },
      };
    }
    if (gate !== undefined) {
      // A read may show what was described before; a command never acts on it.
      const known = mode.describe === "required" ? undefined : this.#described.get(cacheKey);
      return {
        status: "prepared",
        file,
        source: redaction.source,
        redactionChanged: redaction.changed,
        declaration:
          known === undefined
            ? { status: "unavailable", reason: gate }
            : { status: "described", declaration: known.declaration, digest: known.digest },
      };
    }
    const described = await this.#describeSerialized(redaction.source);
    let declaration: ScriptedWorkflowDeclarationRead;
    if (described.status === "refused" || described.status === "gated") {
      declaration = { status: "unavailable", reason: described.reason };
    } else if (described.status === "invalid") {
      declaration = { status: "invalid", message: described.message };
    } else {
      const candidate = described.declaration;
      if (candidate !== null && typeof candidate === "object" && "triggers" in candidate) {
        try {
          decodeScriptedWorkflowProposedSchedules(candidate.triggers);
        } catch {
          return {
            status: "prepared",
            file,
            source: redaction.source,
            redactionChanged: false,
            declaration: {
              status: "invalid",
              message:
                "Workflow files can propose only once, interval, and weekly-local schedules.",
            },
          };
        }
      }
      const review = await reviewScriptedWorkflowCommands(
        described.declaration,
        () => this.#options.facts.readProject(projectId),
        this.#files,
      );
      if (review.status === "invalid") {
        declaration = review;
      } else {
        const canonical = canonicalizeScriptedWorkflowJson(review.declaration);
        if (canonical.status !== "canonical") {
          declaration = {
            status: "invalid",
            message: `The declaration holds ${canonical.reason} at ${canonical.path}.`,
          };
        } else {
          declaration = {
            status: "described",
            declaration: review.declaration,
            digest: scriptedWorkflowDigest(canonical.text),
          };
          this.#remember(cacheKey, declaration);
        }
      }
    }
    return {
      status: "prepared",
      file,
      source: redaction.source,
      redactionChanged: redaction.changed,
      declaration,
    };
  }

  #remember(
    cacheKey: string,
    declaration: Extract<ScriptedWorkflowDeclarationRead, { status: "described" }>,
  ): void {
    // A bounded memory: the newest descriptions only.
    if (this.#described.size >= 64) {
      const oldest = this.#described.keys().next().value;
      if (oldest !== undefined) this.#described.delete(oldest);
    }
    this.#described.set(cacheKey, {
      declaration: declaration.declaration,
      digest: declaration.digest,
    });
  }

  /**
   * Describes run one after another. The switch and platform are read again
   * when a queued describe's turn comes, so a describe waiting while the
   * person switches Workflows off never starts a worker.
   */
  #describeSerialized(
    source: string,
  ): Promise<
    ScriptedWorkflowDescription | { readonly status: "gated"; readonly reason: DescribeRefusal }
  > {
    const turn = this.#describing.then(async () => {
      const gate = this.#describeGate();
      if (gate !== undefined) return { status: "gated" as const, reason: gate };
      try {
        return await this.#options.describe(source, `describe-${this.#options.uuid()}`);
      } catch {
        return { status: "invalid" as const, message: "The worker could not describe the file." };
      }
    });
    this.#describing = turn.catch(() => undefined);
    return turn;
  }

  // -------------------------------------------------------------------------
  // The payload

  #readFacts(
    projectId: string,
    principal: ScriptedWorkflowPrincipal,
    choices: ScriptedWorkflowEnableChoices,
  ): ScriptedWorkflowFactsRead {
    if (!SCRIPTED_WORKFLOW_LEVELS.includes(choices.level)) {
      return { status: "unreadable", source: "the chosen level" };
    }
    const read = readScriptedWorkflowAuthorityFacts(this.#options.facts, {
      projectId,
      principal,
      level: choices.level,
      snapshot: choices,
    });
    if (read.status !== "read") return { status: "unreadable", source: read.source };
    const factsDigest = scriptedWorkflowFactsDigest(read.facts);
    return factsDigest === undefined
      ? { status: "unreadable", source: "facts that are not JSON data" }
      : { status: "read", facts: read.facts, factsDigest };
  }

  /** A choice for each declared model key and no other, at a level that exists and the Project allows. */
  #checkChoices(
    projectId: string,
    declaration: unknown,
    choices: ScriptedWorkflowEnableChoices,
  ): string | undefined {
    if (!SCRIPTED_WORKFLOW_LEVELS.includes(choices.level)) return "That level does not exist.";
    const aboveLimit = scriptedWorkflowProjectLimitRefusal(
      this.#options.facts,
      projectId,
      choices.level,
    );
    if (aboveLimit !== undefined) return aboveLimit;
    if (hasCommands(declaration) && choices.level !== "auto" && choices.level !== "full-access") {
      return "Reviewed commands require Auto or Full access.";
    }
    const declared =
      isRecord(declaration) && isRecord(declaration.models) ? Object.keys(declaration.models) : [];
    const chosen = Object.keys(choices.models);
    const missing = declared.filter((key) => !chosen.includes(key));
    const extra = chosen.filter((key) => !declared.includes(key));
    if (missing.length > 0) return `No choice for the model ${missing.join(", ")}.`;
    if (extra.length > 0) return `The workflow declares no model ${extra.join(", ")}.`;
    return undefined;
  }

  /**
   * The full payload the event would hold, decoded as the journal decodes it
   * and measured against its bounds. A part that is too large is named.
   */
  #assemble(input: {
    readonly projectId: string;
    readonly name: string;
    readonly definitionId: string;
    readonly revisionId: string;
    readonly source: string;
    readonly sourceDigest: string;
    readonly declaration: Extract<ScriptedWorkflowDeclarationRead, { status: "described" }>;
    readonly choices: ScriptedWorkflowEnableChoices;
    readonly facts: Extract<ScriptedWorkflowFactsRead, { status: "read" }>;
    readonly epoch: number;
    readonly principal: ScriptedWorkflowPrincipal;
  }):
    | {
        readonly status: "assembled";
        readonly payload: ScriptedWorkflowDefinitionEnabled;
        readonly eventBytes: number;
      }
    | {
        readonly status: "refused";
        readonly refusal: {
          readonly reason: "too-large" | "invalid" | "secret-in-control-value";
          readonly part?: PayloadPart;
          readonly message?: string;
        };
      } {
    const snapshot = {
      level: input.choices.level,
      defaultModel: input.choices.defaultModel,
      models: input.choices.models,
      facts: { ...input.facts.facts },
    };
    const tooLarge = (part: PayloadPart) => ({
      status: "refused" as const,
      refusal: { reason: "too-large" as const, part },
    });
    if (scriptedWorkflowJsonBytes(input.source) > MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES) {
      return tooLarge("source");
    }
    if (
      scriptedWorkflowJsonBytes(input.declaration.declaration) >
      MAX_SCRIPTED_WORKFLOW_DECLARATION_BYTES
    ) {
      return tooLarge("declaration");
    }
    if (scriptedWorkflowJsonBytes(snapshot) > MAX_SCRIPTED_WORKFLOW_SNAPSHOT_BYTES) {
      return tooLarge("snapshot");
    }
    const declaration = input.declaration.declaration;
    const commandReview = hasCommands(declaration) ? { commandsReviewed: true as const } : {};
    const approvalDigest = digestOfJson({
      ...commandReview,
      sourceDigest: input.sourceDigest,
      declarationDigest: input.declaration.digest,
      snapshot,
    });
    const payload = {
      ...commandReview,
      definitionId: input.definitionId,
      projectId: input.projectId,
      name: input.name,
      revisionId: input.revisionId,
      sourceDigest: input.sourceDigest,
      source: input.source,
      declaration: input.declaration.declaration,
      declarationDigest: input.declaration.digest,
      snapshot,
      factsDigest: input.facts.factsDigest,
      approvalDigest,
      authorizationEpoch: input.epoch,
      principal: input.principal,
    };
    let decoded: ScriptedWorkflowDefinitionEnabled;
    try {
      decoded = decodeScriptedWorkflowDefinitionEnabled(payload);
    } catch (error) {
      return {
        status: "refused",
        refusal: {
          reason: "invalid",
          message: error instanceof Error ? error.message.slice(0, 512) : "The payload is invalid.",
        },
      };
    }
    try {
      requireScriptedWorkflowPayloadWithoutSecrets(decoded);
    } catch {
      return {
        status: "refused",
        refusal: { reason: "secret-in-control-value" },
      };
    }
    const eventBytes = scriptedWorkflowJsonBytes(decoded);
    if (eventBytes > MAX_SCRIPTED_WORKFLOW_EVENT_BYTES) return tooLarge("event");
    return { status: "assembled", payload: decoded, eventBytes };
  }
}

// ---------------------------------------------------------------------------

function refused(
  reason: ScriptedWorkflowEnableRefusal,
  detail: Omit<
    Extract<ScriptedWorkflowEnableOutcome, { status: "refused" }>,
    "status" | "reason"
  > = {},
): ScriptedWorkflowEnableOutcome {
  return { status: "refused", reason, ...detail };
}

export function commandIdRefusal(
  commandId: string,
): "invalid-command-id" | "secret-in-control-value" | undefined {
  if (
    commandId.length === 0 ||
    new TextEncoder().encode(commandId).byteLength > MAX_SCRIPTED_WORKFLOW_KEY_BYTES
  ) {
    return "invalid-command-id";
  }
  // Before the receipt's id is derived from it.
  return scriptedWorkflowTextHoldsSecret(commandId) ? "secret-in-control-value" : undefined;
}

/** What an Enable asked for, so a repeat with other content is told from a retry. */
function enableValueDigest(request: ScriptedWorkflowEnableRequest): string {
  return digestOfJson({
    kind: "enable",
    projectId: request.projectId,
    name: request.name,
    sourceDigest: request.sourceDigest,
    declarationDigest: request.declarationDigest,
    ...(request.commandsReviewed ? { commandsReviewed: true } : {}),
    factsDigest: request.factsDigest,
    choices: request.choices,
    ...(request.expectedGeneration === undefined
      ? {}
      : { expectedGeneration: request.expectedGeneration }),
    ...(request.triggers === undefined ? {} : { triggers: request.triggers }),
  });
}

/** A control character other than tab, line feed and carriage return. */
function holdsControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) return true;
  }
  return false;
}

function digestOfJson(value: unknown): string {
  const canonical = canonicalizeScriptedWorkflowJson(value);
  return scriptedWorkflowDigest(canonical.status === "canonical" ? canonical.text : "");
}

function isRace(error: unknown): boolean {
  return error instanceof ConcurrencyConflict || error instanceof DuplicateEventIdentity;
}

function isMissing(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  return error.code === "ENOENT" || error.code === "ENOTDIR";
}

function hasCommands(
  declaration: unknown,
): declaration is { readonly commands: Readonly<Record<string, unknown>> } {
  return (
    isRecord(declaration) &&
    isRecord(declaration.commands) &&
    Object.keys(declaration.commands).length > 0
  );
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
