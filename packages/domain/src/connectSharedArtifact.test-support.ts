import { createHash } from "node:crypto";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  type CanvasDefinition,
} from "@octant/contracts";
import { ConnectSharedArtifact } from "@octant/contracts/connect-shared-version";
import { SchemaAST } from "effect";
import { validateCanvasDefinition } from "./canvasPolicy";

// Where in the artifact format something stands that could point home: every
// field that holds an id, and every field that is named like a path.

const isGuidCheck = (check: SchemaAST.Check<unknown>): boolean =>
  check._tag === "FilterGroup"
    ? check.checks.some(isGuidCheck)
    : (check.annotations?.representation as { readonly id?: unknown } | undefined)?.id ===
      "effect/schema/isGUID";

const PATH_NAMES = new Set(["path", "file", "folder", "url", "href"]);

/** Each as `block kind.field.field`, with `[]` for the items of a list. */
export function placesThatPointHome(): ReadonlyArray<string> {
  const found = new Set<string>();
  const seen = new Map<SchemaAST.AST, Set<string>>();
  const walk = (ast: SchemaAST.AST, at: string): void => {
    const known = seen.get(ast) ?? new Set();
    // A shape within itself, such as a group in a group, says nothing new further in.
    if (known.has(at) || at.split(".").length > 14) return;
    seen.set(ast, known.add(at));
    switch (ast._tag) {
      case "String": {
        const name =
          at
            .split(".")
            .at(-1)
            ?.replace(/\[\]|\?/g, "") ?? "";
        if (ast.checks?.some(isGuidCheck) === true) found.add(at);
        else if (PATH_NAMES.has(name)) found.add(at);
        return;
      }
      case "Objects": {
        const kind = ast.propertySignatures.find(({ name }) => name === "kind")?.type;
        const literal = kind?._tag === "Literal" ? String(kind.literal) : undefined;
        const here = literal === undefined ? at : `${at}<${literal}>`;
        for (const { name, type } of ast.propertySignatures) walk(type, `${here}.${String(name)}`);
        for (const { type } of ast.indexSignatures) walk(type, `${here}.*`);
        return;
      }
      case "Arrays":
        for (const each of [...ast.elements, ...ast.rest]) walk(each, `${at}[]`);
        return;
      case "Union":
        for (const type of ast.types) walk(type, at);
        return;
      case "Suspend":
        walk(ast.thunk(), at);
        return;
      default:
        return;
    }
  };
  walk(ConnectSharedArtifact.ast, "");
  return [...found].sort();
}

export const digestOf = (text: string): string => createHash("sha256").update(text).digest("hex");

/** An id that is the same for the same number, and says where it came from in a failed test. */
export const homeId = (number: number): string =>
  `aaaaaaaa-0000-4000-8000-${String(number).padStart(12, "0")}`;

export const HOME = {
  host: homeId(1),
  project: homeId(2),
  thread: homeId(3),
  provider: homeId(4),
  actor: homeId(5),
  picture: homeId(6),
  otherPicture: homeId(7),
  capture: homeId(8),
  otherCapture: homeId(9),
  video: homeId(10),
  candidate: homeId(11),
  linkedArtifact: homeId(12),
  linkedThread: homeId(13),
  versionBefore: homeId(14),
  picturePath: "home/pictures/Hero one.png",
  fontPath: "home/fonts/own.woff2",
  lookFontPath: "home/fonts/look.woff2",
  linkedPath: "home/notes/a%20plan.md",
  source: (number: number): string => homeId(100 + number),
} as const;

const SOURCES = 18;
const at = (blockId: string) => ({ blockId, schemaVersion: CANVAS_SCHEMA_VERSION });

/** The blocks of an artifact in which every place that can point home does. */
const blocksThatPointHome = () => {
  const { source } = HOME;
  const reference = (kind: string, number: number) => ({
    ...at(kind),
    kind,
    sourceId: source(number),
    label: `What ${kind} says`,
    detail: "And more of it",
  });
  return [
    {
      ...at("words"),
      kind: "rich-text",
      text: [
        `See [the other one](octant:canvas/${HOME.linkedArtifact}), [the talk](octant:thread/${HOME.linkedThread})`,
        `and [the plan](octant:file/${HOME.linkedPath}).`,
        "",
        `Written out it is \`octant:thread/${HOME.linkedThread}\`.`,
      ].join("\n"),
    },
    {
      ...at("cells"),
      kind: "table",
      columns: [{ id: "where", label: "Where", type: "text" }],
      rows: [[`octant:canvas/${HOME.linkedArtifact}`]],
    },
    { ...at("link"), kind: "link", label: "Home page", href: "https://example.org/a" },
    { ...at("citation"), kind: "citation", sourceId: source(1), label: "Said", quote: "So" },
    reference("source-reference", 2),
    reference("artifact-reference", 3),
    reference("file-reference", 4),
    reference("preview-reference", 5),
    reference("browser-reference", 6),
    reference("evidence-reference", 7),
    { ...at("code"), kind: "code-excerpt", language: "ts", code: "let a", sourceId: source(8) },
    {
      ...at("diff"),
      kind: "diff",
      sourceId: source(9),
      hunks: [{ header: "@@ a", lines: [{ kind: "add", text: "a" }] }],
    },
    { ...at("described"), kind: "image", sourceId: source(10), alt: "Only described" },
    { ...at("drawn"), kind: "image", generatedImageId: HOME.picture, alt: "A drawn one" },
    { ...at("captured"), kind: "image", browserCaptureId: HOME.capture, alt: "A page" },
    {
      ...at("kept"),
      kind: "image",
      keptImage: { sha256: "ab".repeat(32), byteLength: 5 },
      alt: "One by its content",
    },
    { ...at("video"), kind: "video", generatedVideoJobId: HOME.video, alt: "It moves" },
    {
      ...at("plan"),
      kind: "plan",
      title: "Plan",
      phases: [{ phaseId: "one", title: "One" }],
      tasks: [
        {
          taskId: "first",
          phaseId: "one",
          title: "First",
          status: "todo",
          sourceIds: [source(11), source(12)],
        },
        { taskId: "second", phaseId: "one", title: "Second", status: "done" },
      ],
    },
    {
      ...at("treemap"),
      kind: "treemap",
      measures: [{ measureId: "loc", label: "Lines" }],
      sizeBy: "loc",
      colorBy: "loc",
      nodes: [
        { nodeId: "root", label: "All" },
        {
          nodeId: "leaf",
          label: "One",
          parentId: "root",
          values: { loc: 2 },
          sourceId: source(13),
        },
      ],
    },
    {
      ...at("bars"),
      kind: "bar-list",
      rows: [
        { label: "Most", value: 3, sourceId: source(14) },
        { label: "Less", value: 1 },
      ],
    },
    {
      ...at("choice"),
      kind: "choice",
      prompt: "Which one?",
      questions: [
        {
          id: "look",
          prompt: "Which look?",
          selection: "single",
          options: [
            { id: "a", label: "The first" },
            { id: "b", label: "The second" },
          ],
        },
      ],
      candidates: [
        { questionId: "look", optionId: "a", canvasId: HOME.candidate, keep: "look" },
        { questionId: "look", optionId: "b", canvasId: HOME.linkedArtifact, keep: "look" },
      ],
    },
    {
      ...at("design"),
      kind: "design",
      title: "Screen",
      size: "desktop",
      assets: [
        { assetId: "one", source: { kind: "generated-image", imageId: HOME.otherPicture } },
        { assetId: "two", source: { kind: "project-file", path: HOME.picturePath } },
        { assetId: "three", source: { kind: "browser-capture", captureId: HOME.otherCapture } },
      ],
      fonts: [
        { family: "Own", source: { kind: "project-file", path: HOME.fontPath } },
        { family: "Source Serif 4", source: { kind: "google-font", weights: [400] } },
      ],
      frames: [{ frameId: "home", title: "Home", html: "<p>Hello</p>", notes: "Say hello" }],
    },
  ];
};

/** An artifact in which every place that can point home does. A change to nothing leaves a field out. */
export function artifactOfHome(change: Readonly<Record<string, unknown>> = {}): CanvasDefinition {
  const made = {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Shared words",
    provenance: {
      mode: "work",
      hostId: HOME.host,
      projectId: HOME.project,
      threadId: HOME.thread,
      actor: { kind: "agent", actorId: HOME.actor },
      providerInstanceId: HOME.provider,
      modelId: "home-model",
      createdAt: "2026-12-01T00:00:00.000Z",
    },
    sourceManifest: Array.from({ length: SOURCES }, (_, number) => ({
      sourceId: HOME.source(number),
      kind: "file",
      hostId: HOME.host,
      projectId: HOME.project,
      opaqueRef: `home-ref-${String(number)}`,
      displayName: `home source ${String(number)}`,
    })),
    presentation: "inline",
    agentEdits: "suggest",
    designSystem: {
      name: "Look",
      source: "home look of a customer",
      brand: {},
      fonts: [{ family: "Look", source: { kind: "project-file", path: HOME.lookFontPath } }],
    },
    document: { subtitle: "Under it" },
    directions: [
      {
        directionId: "first",
        name: "The first way",
        status: "active",
        origin: { versionId: HOME.versionBefore, sequence: 7, blockId: "words" },
        blockIds: ["words"],
        createdAt: "2026-12-02T00:00:00.000Z",
      },
    ],
    blocks: blocksThatPointHome(),
    ...change,
  };
  // Decoded first, since that says which field is wrong.
  return validateCanvasDefinition(decodeCanvasDefinition(JSON.parse(JSON.stringify(made))));
}
