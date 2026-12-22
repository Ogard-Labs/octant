import { ArtifactLibraryImageEntry } from "@octant/contracts/artifact-library";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasActor,
  decodeCanvasDefinition,
  decodeCanvasId,
  type CanvasDesignSystem,
} from "@octant/contracts/canvas";
import { decodeCanvasLibraryResult } from "@octant/contracts/canvas-library";
import { decodeCanvasChoiceAnswersOutcome, decodeProjectId } from "@octant/contracts";
import { canvasChoiceQuestionFingerprint } from "@octant/domain";
import { canvasContributedLookSource } from "@octant/domain/canvas-library-policy";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
import { Schema } from "effect";
import { ArtifactLibraryHeader } from "../artifacts/ArtifactLibraryView";
import { CanvasDesignSystemPanel } from "../canvas/CanvasDesignSystemPanel";
import { CanvasDocument } from "../canvas/CanvasDocument";
import { CanvasGeneratorDialog } from "../canvas/CanvasGeneratorDialog";
import { chatProvenance } from "../canvas/test-fixtures";
import { modelPickerGroups, VISUAL_NOW } from "./fixtures";

const noop = (): void => undefined;

const CANVAS_ID = decodeCanvasId("00000000-0000-4000-8000-000000000701");
const CALM_ID = decodeCanvasId("00000000-0000-4000-8000-000000000702");
const HARBOR_ID = decodeCanvasId("00000000-0000-4000-8000-000000000703");

const picture = (n: number, mime: string, more: Record<string, string>) => ({
  jobId: `00000000-0000-4000-8000-00000000071${String(n)}`,
  attachmentId: `00000000-0000-4000-8000-00000000072${String(n)}`,
  threadKind: "chat-thread",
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

function GeneratorScene() {
  const groups = modelPickerGroups();
  return (
    <CanvasGeneratorDialog
      groups={groups}
      initialKind="look"
      onClose={noop}
      onStart={async () => undefined}
      pictures={{ list: async () => PICTURES, read: async () => new Blob() }}
      project={{
        mode: "code",
        projectId: decodeProjectId("00000000-0000-4000-8000-000000000101"),
        name: "Storefront",
        groups,
      }}
    />
  );
}

/** One of Octant's looks under another name, as a kept or offered look carries it. */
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

/** The person's own look, then two a skill offers, as the host lists them. */
const SKILL_LOOKS_LIBRARY = decodeCanvasLibraryResult({
  kind: "canvas-library",
  library: {
    looks: [
      {
        lookId: "00000000-0000-4000-8000-000000000741",
        savedAt: VISUAL_NOW,
        designSystem: named("editorial", "light", "Client reports"),
      },
    ],
    templates: [],
    contributed: {
      looks: [
        { lookId: HARBOR_ID, skill: "Brand kit", designSystem: HARBOR },
        {
          lookId: "00000000-0000-4000-8000-000000000742",
          skill: "Brand kit",
          designSystem: named("studio", "light", "Harbor light"),
        },
      ],
      templates: [],
    },
  },
});

function LookSkillsScene() {
  return (
    <div className="visual-check__pane visual-check__pane--padded">
      <CanvasDesignSystemPanel
        canvasId={CANVAS_ID}
        client={{
          library: async () => SKILL_LOOKS_LIBRARY,
          changeLibrary: async () => SKILL_LOOKS_LIBRARY,
        }}
        current={{ ...HARBOR, source: canvasContributedLookSource(HARBOR_ID) }}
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
  provenance: chatProvenance,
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

export const CANVAS_MAKING_RENDERERS = [
  { id: "canvas-generator-references", render: () => <GeneratorScene /> },
  { id: "canvas-look-skills", render: () => <LookSkillsScene /> },
  { id: "canvas-choice-keep", render: () => <ChoiceKeepScene /> },
  {
    id: "artifacts-header-generator",
    render: () => (
      <div className="visual-check__pane visual-check__pane--padded">
        <ArtifactLibraryHeader
          onCreate={noop}
          onNewDesign={noop}
          onNewLook={noop}
          onNewTemplate={noop}
          onOpenImageStudio={noop}
        />
      </div>
    ),
  },
  {
    id: "artifacts-header-quick-start",
    render: () => (
      <div className="visual-check__pane visual-check__pane--padded">
        <ArtifactLibraryHeader onCreate={noop} onNewDesign={noop} onQuickStart={noop} />
      </div>
    ),
  },
];
