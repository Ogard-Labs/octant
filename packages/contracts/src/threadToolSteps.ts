import { Schema } from "effect";
import { ForgeHost, ForgeRepositoryPath } from "./forgeIdentity";
import { GithubRepositoryName, GithubRepositoryOwner } from "./githubCatalogue";
import { GithubRepositoryHost } from "./githubOnboarding";
import { LinearIssueIdentifier, LinearIssueUrl } from "./linearIssues";

const encoder = new TextEncoder();
const boundedNonEmptyText = (maximumBytes: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.makeFilter((value) => encoder.encode(value).byteLength <= maximumBytes),
  );

/**
 * How many tool calls one folderless or folder turn keeps below Full access until a
 * person changes it, as many as a checkout turn does.
 */
export const DEFAULT_THREAD_TOOL_STEPS_PER_TURN = 64;
/** The most a person may set either tool-step limit to. */
export const MAX_THREAD_TOOL_STEPS_SETTING = 4_096;
/**
 * How many discrete runtime events a turn may handle for each tool step its
 * limit keeps; streamed text deltas do not count. The turn's event budget
 * follows the person's tool-step limit, so the default 64 steps keep the
 * 4,096 events a turn has always had, and a limit that is off (Full access
 * by default) stops no turn (maintainer decision, 2026-11-14).
 */
export const RUNTIME_EVENTS_PER_TOOL_STEP = 64;
/**
 * How many turns a runtime may start by itself inside one person's turn below
 * Full access until a person changes it: generous, since a watch the person
 * asked for may report many times (maintainer decision, 2026-11-14; it was a
 * fixed 16).
 */
export const DEFAULT_RUNTIME_TURNS_PER_TURN = 256;
/** The most a person may set the runtime-turn count to. */
export const MAX_RUNTIME_TURNS_PER_TURN_SETTING = 4_096;
/** The most a step's progress or result message keeps. */
export const MAX_THREAD_TOOL_STEP_SUMMARY_BYTES = 2_048;

/**
 * The most of a published file the host keeps as its snapshot: the size an
 * HTML page brought into a Canvas may have (`CANVAS_HTML_IMPORT_MAX_BYTES`),
 * since the snapshot is drawn through that same import. A larger file keeps
 * only its link.
 */
export const MAX_THREAD_PUBLISHED_SNAPSHOT_BYTES = 262_144;

/**
 * The Project file a publish sent, as the host read it when the person
 * approved the publish: what the page held then. Later edits on the service
 * never reach it, and nothing here is fetched from the service.
 */
export const ThreadPublishedSnapshot = Schema.Struct({
  format: Schema.Literals(["html", "markdown"]),
  content: Schema.String.check(
    Schema.makeFilter(
      (value) =>
        value.length > 0 && encoder.encode(value).byteLength <= MAX_THREAD_PUBLISHED_SNAPSHOT_BYTES,
    ),
  ),
});
export type ThreadPublishedSnapshot = typeof ThreadPublishedSnapshot.Type;

/**
 * A page a tool published outside this host, such as a Claude artifact on the
 * person's claude.ai account: its `https` address, the title the service gave
 * it, and the host's snapshot of the file it sent. The live page is never
 * fetched or framed; a transcript links to it, opening in the person's
 * browser, and draws the snapshot.
 */
export const ThreadPublishedPage = Schema.Struct({
  url: boundedNonEmptyText(2_048).check(
    Schema.makeFilter((value) => {
      try {
        const url = new URL(value);
        return url.protocol === "https:" && url.username === "" && url.password === "";
      } catch {
        return false;
      }
    }),
  ),
  title: Schema.optional(boundedNonEmptyText(256)),
  snapshot: Schema.optional(ThreadPublishedSnapshot),
  /**
   * The provider account that published the page: its provider instance id.
   * Absent on a page journaled before the account was recorded.
   */
  account: Schema.optional(boundedNonEmptyText(128)),
  /**
   * The Claude artifact type the publishing call named (Design, Slides and the
   * others an account offers), read from the call; absent for a plain page.
   */
  artifactType: Schema.optional(boundedNonEmptyText(64)),
});
export type ThreadPublishedPage = typeof ThreadPublishedPage.Type;

/**
 * The Canvas version an agent's `preview` call drew, kept on that call's step
 * so the transcript can show what the agent checked. Only the reference is
 * kept: the step draws the version itself, read under the window's own
 * Canvas authority, and the picture the agent was shown is never journaled.
 */
export const ThreadCanvasPreviewReceipt = Schema.Struct({
  canvasId: boundedNonEmptyText(255),
  versionId: boundedNonEmptyText(255),
});
export type ThreadCanvasPreviewReceipt = typeof ThreadCanvasPreviewReceipt.Type;

/**
 * The interactive app a connector's tool named, kept on that call's step. Only
 * the page's SHA-256 digest is journaled: the address, page, input and result
 * live in the host's connector-app store, which no event carries and a rebuild
 * does not touch.
 */
export const ThreadConnectorAppReceipt = Schema.Struct({
  pageDigest: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
});
export type ThreadConnectorAppReceipt = typeof ThreadConnectorAppReceipt.Type;

/**
 * What a tool call did to a pull request or an issue. Every write is
 * recorded. `viewed` is a read of one pull request the call named (its view,
 * diff, checks or checkout): a thread asked to assess pull requests lists
 * them as it reads them (maintainer request, 2026-11-30). A list or a search
 * names none and records nothing, or a thread would list every open pull
 * request its agent glanced at; a read of an issue records nothing either.
 */
export const ThreadForgeAction = Schema.Literals([
  "created",
  "merged",
  "reviewed",
  "commented",
  "edited",
  "closed",
  "reopened",
  "viewed",
]);
export type ThreadForgeAction = typeof ThreadForgeAction.Type;

/** At most this many references cross on one finished tool call. */
export const MAX_THREAD_FORGE_REFERENCES_PER_CALL = 10;

/**
 * A GitHub pull request or issue a finished tool call wrote to, or a pull
 * request it read, taken by the adapter from the call's command and result. Owner, repository and number
 * are exact identity; the title and state are what the result said at the
 * time and only describe it.
 */
export const ThreadGithubForgeReference = Schema.Struct({
  forge: Schema.Literal("github"),
  kind: Schema.Literals(["pull-request", "issue"]),
  action: ThreadForgeAction,
  /**
   * The host the call named: an address's, `--repo HOST/OWNER/REPO`'s, or
   * `GH_HOST`'s. Absent when the call named none and gh chose the host; the
   * server then reads it as the thread's own repository, or github.com.
   */
  host: Schema.optional(GithubRepositoryHost),
  owner: GithubRepositoryOwner,
  repository: GithubRepositoryName,
  number: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999_999_999 })),
  title: Schema.optional(boundedNonEmptyText(256)),
  state: Schema.optional(boundedNonEmptyText(64)),
});
export type ThreadGithubForgeReference = typeof ThreadGithubForgeReference.Type;

/** A Linear issue a finished tool call wrote to, by its issue key. */
export const ThreadLinearForgeReference = Schema.Struct({
  forge: Schema.Literal("linear"),
  kind: Schema.Literal("issue"),
  action: ThreadForgeAction,
  identifier: LinearIssueIdentifier,
  /** The issue's page, when the call's result gave it; Linear addresses need the workspace. */
  url: Schema.optional(LinearIssueUrl),
  title: Schema.optional(boundedNonEmptyText(256)),
  state: Schema.optional(boundedNonEmptyText(64)),
});
export type ThreadLinearForgeReference = typeof ThreadLinearForgeReference.Type;

/**
 * A pull request a finished tool call read by its number alone (`gh pr diff
 * 12`), where neither the command nor its result named the repository. `gh`
 * resolves such a number against the folder it ran in, so the host reads it
 * as one of the thread's own repository's, as it reads the numbers of
 * Octant's own pull-request operations. Only a read is recorded this way: a
 * write is left out until its repository is known.
 */
export const ThreadGithubPullRequestNumberReference = Schema.Struct({
  forge: Schema.Literal("github"),
  kind: Schema.Literal("pull-request-number"),
  action: Schema.Literal("viewed"),
  number: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999_999_999 })),
});
export type ThreadGithubPullRequestNumberReference =
  typeof ThreadGithubPullRequestNumberReference.Type;

/**
 * A GitLab merge request a finished `glab` call wrote to, named by its
 * address: the host and the project's whole path (nested groups included)
 * are exact identity. It carries no title or state, since glab prints a title
 * only on a terminal. Consumers that read `pull-request` references skip it.
 */
export const ThreadGitlabForgeReference = Schema.Struct({
  forge: Schema.Literal("gitlab"),
  kind: Schema.Literal("merge-request"),
  action: ThreadForgeAction,
  host: ForgeHost,
  path: ForgeRepositoryPath,
  number: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999_999_999 })),
});
export type ThreadGitlabForgeReference = typeof ThreadGitlabForgeReference.Type;

export const ThreadForgeReference = Schema.Union([
  ThreadGithubForgeReference,
  ThreadGithubPullRequestNumberReference,
  ThreadLinearForgeReference,
  ThreadGitlabForgeReference,
]);
export type ThreadForgeReference = typeof ThreadForgeReference.Type;

export const ThreadForgeReferences = Schema.Array(ThreadForgeReference).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_THREAD_FORGE_REFERENCES_PER_CALL),
);

/**
 * How a folder or checkout thread delivers a document it makes: as a Canvas, or
 * with the runtime's own artifact tool, which publishes it to the person's
 * account with the model's provider (Claude artifacts). Absent on a thread
 * means the person has not chosen: it delivers Canvases, and Octant may offer
 * the choice once. Only a thread whose provider account enabled the tool can
 * use `native-artifacts`; anywhere else it delivers Canvases too.
 */
export const ThreadDocumentDelivery = Schema.Literals(["canvas", "native-artifacts"]);
export type ThreadDocumentDelivery = typeof ThreadDocumentDelivery.Type;
