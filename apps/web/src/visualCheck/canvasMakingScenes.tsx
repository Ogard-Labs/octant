import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { ArtifactLibraryImageEntry } from "@octant/contracts/artifact-library";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasActor,
  decodeCanvasDefinition,
  decodeCanvasId,
  decodeCanvasVersionId,
  type CanvasDesignSystem,
} from "@octant/contracts/canvas";
import { decodeCanvasLibraryResult } from "@octant/contracts/canvas-library";
import {
  decodeCanvasChoiceAnswersOutcome,
  decodeProjectId,
  decodeUtcTimestamp,
} from "@octant/contracts";
import { canvasChoiceQuestionFingerprint } from "@octant/domain";
import { canvasSavedLookSource } from "@octant/domain/canvas-library-policy";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
import { Schema } from "effect";
import type { ArtifactLibraryListing } from "@octant/contracts/artifact-library";
import { ArtifactLibraryHeader, ArtifactLibraryView } from "../artifacts/ArtifactLibraryView";
import { ArtifactTemplateDialog } from "../artifacts/ArtifactTemplateDialog";
import { INITIAL_ARTIFACT_FILTERS } from "../artifacts/useArtifactLibrary";
import { CanvasDesignSystemPanel } from "../canvas/CanvasDesignSystemPanel";
import { CanvasDocument } from "../canvas/CanvasDocument";
import { CanvasGeneratorDialog } from "../canvas/CanvasGeneratorDialog";
import { CanvasPowerPointDownloadDialog } from "../canvas/CanvasPowerPointDownloadDialog";
import { CanvasWordDownloadDialog } from "../canvas/CanvasWordDownloadDialog";
import { CanvasSpreadsheetDownloadDialog } from "../canvas/CanvasSpreadsheetDownloadDialog";
import { folderlessProvenance } from "../canvas/test-fixtures";
import { Surface } from "../surface/SurfaceHeader";
import { ARTIFACT_PREVIEWS } from "./artifactPreviewFixtures";
import { CANVAS_RECIPES } from "./canvasRecipeFixtures";
import { ARTIFACT_LISTING, modelPickerGroups, VISUAL_NOW } from "./fixtures";

const noop = (): void => undefined;

const CANVAS_ID = decodeCanvasId("00000000-0000-4000-8000-000000000701");
const CALM_ID = decodeCanvasId("00000000-0000-4000-8000-000000000702");
const HARBOR_ID = decodeCanvasId("00000000-0000-4000-8000-000000000703");

const picture = (n: number, mime: string, more: Record<string, string>) => ({
  jobId: `00000000-0000-4000-8000-00000000071${String(n)}`,
  attachmentId: `00000000-0000-4000-8000-00000000072${String(n)}`,
  threadKind: "thread.text",
  scopeId: "00000000-0000-4000-8000-000000000730",
  mime,
  size: 182_000,
  createdAt: VISUAL_NOW,
  ...more,
});

/** Three pictures the person generated earlier, as the Artifacts library lists them. */
const PICTURES = Schema.decodeUnknownSync(Schema.Array(ArtifactLibraryImageEntry))([
  picture(1, "image/png", {
    prompt: "Ink-blue moodboard with paper textures",
    projectName: "Storefront",
  }),
  picture(2, "image/webp", { prompt: "Product hero on warm sand" }),
  picture(3, "image/png", {}),
]);

/** The bytes of each: a drawn stand-in, in the colours its request names. */
async function pictureBytes(entry: ArtifactLibraryImageEntry): Promise<Blob> {
  const at = PICTURES.findIndex((candidate) => candidate.attachmentId === entry.attachmentId);
  const [ground, shape] = PICTURE_COLOURS[at] ?? PICTURE_COLOURS[2];
  const canvas = document.createElement("canvas");
  canvas.width = 240;
  canvas.height = 240;
  const pen = canvas.getContext("2d");
  if (pen !== null) {
    pen.fillStyle = ground;
    pen.fillRect(0, 0, 240, 240);
    pen.fillStyle = shape;
    pen.beginPath();
    pen.arc(150, 100, 56, 0, Math.PI * 2);
    pen.fill();
    pen.fillRect(0, 176, 240, 64);
  }
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob ?? new Blob()), entry.mime);
  });
}

const PICTURE_COLOURS = [
  ["linen", "midnightblue"],
  ["wheat", "sienna"],
  ["beige", "darkolivegreen"],
] as const;

function GeneratorScene() {
  const groups = modelPickerGroups();
  return (
    <CanvasGeneratorDialog
      groups={groups}
      initialKind="look"
      onClose={noop}
      onStart={async () => undefined}
      pictures={{ list: async () => PICTURES, read: pictureBytes }}
      project={{
        mode: THREAD_ROUTE.checkout,
        projectId: decodeProjectId("00000000-0000-4000-8000-000000000101"),
        name: "Storefront",
        groups,
      }}
    />
  );
}

/** One of Octant's looks under another name, as a kept look carries it. */
function named(
  look: Parameters<typeof canvasLookDesignSystem>[0],
  scheme: "light" | "dark",
  name: string,
): CanvasDesignSystem {
  const designSystem = canvasLookDesignSystem(look, scheme);
  if (designSystem === undefined) throw new Error(`No ${look} look in ${scheme}.`);
  const { source: _source, ...tokens } = designSystem;
  return { ...tokens, name };
}

const HARBOR = named("studio", "dark", "Harbor");

/** Personal looks as the host lists them. */
const SAVED_LOOKS_LIBRARY = decodeCanvasLibraryResult({
  kind: "canvas-library",
  library: {
    looks: [
      {
        lookId: "00000000-0000-4000-8000-000000000741",
        savedAt: VISUAL_NOW,
        designSystem: named("editorial", "light", "Client reports"),
      },
      { lookId: HARBOR_ID, savedAt: VISUAL_NOW, designSystem: HARBOR },
    ],
    templates: [],
  },
});

function SavedLooksScene() {
  return (
    <div className="visual-check__pane visual-check__pane--padded">
      <CanvasDesignSystemPanel
        canvasId={CANVAS_ID}
        client={{
          library: async () => SAVED_LOOKS_LIBRARY,
          changeLibrary: async () => SAVED_LOOKS_LIBRARY,
        }}
        current={{ ...HARBOR, source: canvasSavedLookSource(HARBOR_ID) }}
        expectedSequence={1}
        hasProject={false}
        onApplied={async () => undefined}
      />
    </div>
  );
}

const LOOK_QUESTION = {
  id: "look",
  prompt: "Which look should the client reports wear?",
  selection: "single",
  options: [
    { id: "calm", label: "Calm", description: "Paper ground, a serif heading, ink-blue accent." },
    { id: "harbor", label: "Harbor", description: "Dark, cool greys, one teal accent." },
  ],
};

const CHOICE_DOCUMENT = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Looks for the client reports",
  provenance: folderlessProvenance,
  sourceManifest: [],
  blocks: [
    {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "pick-look",
      kind: "choice",
      prompt: "Two looks for the client reports",
      questions: [LOOK_QUESTION],
      candidates: [
        { questionId: "look", optionId: "calm", canvasId: CALM_ID, keep: "look" },
        { questionId: "look", optionId: "calm", canvasId: CALM_ID, keep: "template" },
        { questionId: "look", optionId: "harbor", canvasId: HARBOR_ID, keep: "look" },
      ],
    },
  ],
});

const [CHOICE_BLOCK] = CHOICE_DOCUMENT.blocks.flatMap((block) =>
  block.kind === "choice" ? [block] : [],
);
const CHOICE_QUESTION = CHOICE_BLOCK?.questions[0];
if (CHOICE_BLOCK === undefined || CHOICE_QUESTION === undefined) {
  throw new Error("The scene's choice has no question.");
}

/** The version of the Calm specimen the host pinned when the person chose it. */
const CALM_VERSION_ID = "00000000-0000-4000-8000-0000000000c2";

/** The person's saved answer: Calm, chosen against the question as it reads now. */
const CHOSEN_CALM = decodeCanvasChoiceAnswersOutcome({
  kind: "ready",
  canvasId: CANVAS_ID,
  sequence: 1,
  answers: [
    {
      blockId: "pick-look",
      questionId: "look",
      questionFingerprint: canvasChoiceQuestionFingerprint(CHOICE_QUESTION, CHOICE_BLOCK),
      selectedOptionIds: ["calm"],
      selectedLabels: ["Calm"],
      keeps: [
        {
          optionId: "calm",
          label: "Calm",
          canvasId: CALM_ID,
          versionId: CALM_VERSION_ID,
          keep: "look",
        },
        {
          optionId: "calm",
          label: "Calm",
          canvasId: CALM_ID,
          versionId: CALM_VERSION_ID,
          keep: "template",
        },
      ],
      author: decodeCanvasActor({
        kind: "local-user",
        actorId: "00000000-0000-4000-8000-000000000002",
      }),
      answeredAt: VISUAL_NOW,
    },
  ],
});

function ChoiceKeepScene() {
  return (
    <div className="visual-check__pane visual-check__pane--padded">
      <CanvasDocument
        choiceRuntime={{
          kind: "read-only",
          reason: "Answer from a window on the host.",
          answers: {
            canvasId: CANVAS_ID,
            load: async () => CHOSEN_CALM,
          },
          keep: { keep: async () => ({ status: "kept", message: "Calm is in your looks now." }) },
        }}
        definition={CHOICE_DOCUMENT}
      />
    </div>
  );
}

const STARTS = {
  onStart: noop,
  onOpenImageStudio: noop,
  onFromTemplate: noop,
  onNewLook: noop,
};

const NOTHING_MADE: ArtifactLibraryListing = {
  ...ARTIFACT_LISTING,
  entries: [],
  projects: [],
  tags: [],
  matchCount: 0,
};

/** Pictures for the first cards; a card the host drew nothing for shows its kind. */
const GALLERY: ArtifactLibraryListing = {
  ...ARTIFACT_LISTING,
  entries: ARTIFACT_LISTING.entries.map((entry) => {
    if (entry.title === "Checkout flow") {
      return {
        ...entry,
        kind: "prototype",
        title: "Cart prototype (phone size)",
        preview: { format: "svg", markup: ARTIFACT_PREVIEWS.phone },
      };
    }
    const markup =
      entry.title === "Launch plan"
        ? ARTIFACT_PREVIEWS.chart
        : entry.title === "Q3 report"
          ? ARTIFACT_PREVIEWS.document
          : entry.title === "Build times by week"
            ? ARTIFACT_PREVIEWS.dark
            : undefined;
    return markup === undefined ? entry : { ...entry, preview: { format: "svg", markup } };
  }),
};

function ArtifactsScene(props: {
  readonly listing: ArtifactLibraryListing;
  readonly view?: "gallery" | "list";
}) {
  return (
    <Surface ariaLabel="Artifact library" header={<ArtifactLibraryHeader {...STARTS} />}>
      <ArtifactLibraryView
        {...STARTS}
        busy={false}
        filters={{ ...INITIAL_ARTIFACT_FILTERS, tab: "all" }}
        listing={props.listing}
        observedAt={VISUAL_NOW}
        onFiltersChange={noop}
        onOpen={noop}
        onViewChange={noop}
        pageHeader="shell"
        view={props.view ?? "gallery"}
      />
    </Surface>
  );
}

function TemplatesScene() {
  return (
    <ArtifactTemplateDialog
      client={{ recipes: async () => ({ recipes: [...CANVAS_RECIPES] }) }}
      onClose={noop}
      onNewTemplate={noop}
      onStart={noop}
    />
  );
}

const VERSION_ID = decodeCanvasVersionId("00000000-0000-4000-8000-000000000740");
const base = { schemaVersion: CANVAS_SCHEMA_VERSION } as const;

/** A workbook of two sheets and a deck of two slides, as one version holds them. */
const DOWNLOADS = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Quarterly sales",
  sourceManifest: [],
  provenance: folderlessProvenance,
  blocks: [
    {
      ...base,
      kind: "spreadsheet",
      blockId: "sales",
      title: "Quarterly sales",
      sheets: [
        ["regions", "By region", 9],
        ["forecast", "Forecast", 2],
      ].map(([sheetId, name, rows]) => ({
        sheetId,
        name,
        columns: [
          { id: "region", label: "Region", type: "text" },
          { id: "units", label: "Units sold this quarter", type: "number" },
          { id: "revenue", label: "Revenue", type: "number" },
          { id: "owner", label: "Owner", type: "text" },
        ],
        rows: Array.from({ length: Number(rows) }, (_, at) => ({
          id: `row-${String(at)}`,
          cells: [
            ["North", "South and islands", "West"][at % 3],
            120 + at * 13,
            1839.5 * (at + 1),
            "Ada",
          ],
        })),
      })),
    },
    {
      ...base,
      kind: "rich-text",
      blockId: "results",
      text: "The storefront opened in three regions.\n- North\n- South and islands",
    },
    { ...base, kind: "metric", blockId: "retention", label: "Retention", value: 87, unit: "%" },
    {
      ...base,
      kind: "deck",
      blockId: "review",
      title: "Launch review",
      header: "Freight review",
      footer: "Q3",
      slides: [
        {
          slideId: "results",
          blockId: "results",
          title: "Results",
          takeaway: "Every region grew this quarter",
        },
        { slideId: "retention", blockId: "retention", title: "Retention" },
      ],
    },
  ],
});

function SaveSpreadsheetScene(props: { readonly format: "csv" | "xlsx" }) {
  const workbooks = DOWNLOADS.blocks.filter((block) => block.kind === "spreadsheet");
  return (
    <CanvasSpreadsheetDownloadDialog
      format={props.format}
      headVersionId={VERSION_ID}
      onClose={noop}
      onDownload={noop}
      source={{ versionId: VERSION_ID, sequence: 3, definition: DOWNLOADS, workbooks }}
    />
  );
}

function SavePowerPointScene() {
  const decks = DOWNLOADS.blocks.filter((block) => block.kind === "deck");
  return (
    <CanvasPowerPointDownloadDialog
      headVersionId={VERSION_ID}
      onClose={noop}
      onDownload={noop}
      onPrint={noop}
      source={{
        versionId: VERSION_ID,
        sequence: 3,
        definition: DOWNLOADS,
        createdAt: decodeUtcTimestamp(VISUAL_NOW),
        decks,
      }}
    />
  );
}

function SaveWordScene() {
  return (
    <CanvasWordDownloadDialog
      definition={DOWNLOADS}
      headVersionId={VERSION_ID}
      onClose={noop}
      onDownload={noop}
      sequence={3}
      versionId={VERSION_ID}
    />
  );
}

export const CANVAS_MAKING_RENDERERS = [
  { id: "canvas-generator-references", render: () => <GeneratorScene /> },
  { id: "canvas-saved-looks", render: () => <SavedLooksScene /> },
  { id: "canvas-choice-keep", render: () => <ChoiceKeepScene /> },
  { id: "artifacts-header-generator", render: () => <ArtifactsScene listing={NOTHING_MADE} /> },
  { id: "artifacts-header-quick-start", render: () => <ArtifactsScene listing={GALLERY} /> },
  { id: "artifacts-gallery", render: () => <ArtifactsScene listing={GALLERY} /> },
  {
    id: "artifacts-table",
    render: () => <ArtifactsScene listing={ARTIFACT_LISTING} view="list" />,
  },
  { id: "artifacts-templates", render: () => <TemplatesScene /> },
  { id: "canvas-save-excel", render: () => <SaveSpreadsheetScene format="xlsx" /> },
  { id: "canvas-save-csv", render: () => <SaveSpreadsheetScene format="csv" /> },
  { id: "canvas-save-powerpoint", render: () => <SavePowerPointScene /> },
  { id: "canvas-save-word", render: () => <SaveWordScene /> },
];
