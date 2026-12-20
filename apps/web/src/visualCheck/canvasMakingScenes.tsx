import type { ArtifactLibraryImageEntry } from "@octant/contracts/artifact-library";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasActor,
  decodeCanvasDefinition,
  decodeCanvasId,
  type CanvasChoiceBlock,
  type CanvasDesignSystem,
} from "@octant/contracts/canvas";
import type { CanvasChoiceAnswer } from "@octant/contracts";
import type { ProjectId } from "@octant/contracts/projects";
import { canvasChoiceQuestionFingerprint } from "@octant/domain";
import { canvasContributedLookSource } from "@octant/domain/canvas-library-policy";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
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

/** Three pictures the person generated earlier, as the Artifacts library lists them. */
const PICTURES = [
  {
    jobId: "00000000-0000-4000-8000-000000000711",
    attachmentId: "00000000-0000-4000-8000-000000000712",
    prompt: "Ink-blue moodboard with paper textures",
    projectName: "Storefront",
    mime: "image/png",
  },
  {
    jobId: "00000000-0000-4000-8000-000000000713",
    attachmentId: "00000000-0000-4000-8000-000000000714",
    prompt: "Product hero on warm sand",
    mime: "image/webp",
  },
  {
    jobId: "00000000-0000-4000-8000-000000000715",
    attachmentId: "00000000-0000-4000-8000-000000000716",
    mime: "image/png",
  },
] as unknown as ReadonlyArray<ArtifactLibraryImageEntry>;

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
        projectId: "00000000-0000-4000-8000-000000000101" as ProjectId,
        name: "Storefront",
        groups,
      }}
    />
  );
}

const named = (
  look: Parameters<typeof canvasLookDesignSystem>[0],
  scheme: "light" | "dark",
  name: string,
): CanvasDesignSystem => ({
  ...(canvasLookDesignSystem(look, scheme) as CanvasDesignSystem),
  name,
});

function LookSkillsScene() {
  const harbor = named("studio", "dark", "Harbor");
  const library = {
    kind: "canvas-library" as const,
    library: {
      looks: [
        {
          lookId: "00000000-0000-4000-8000-000000000721",
          savedAt: VISUAL_NOW,
          designSystem: named("editorial", "light", "Client reports"),
        },
      ],
      templates: [],
      contributed: {
        looks: [
          { lookId: HARBOR_ID, skill: "Brand kit", designSystem: harbor },
          {
            lookId: "00000000-0000-4000-8000-000000000722",
            skill: "Brand kit",
            designSystem: named("studio", "light", "Harbor light"),
          },
        ],
        templates: [],
      },
    },
  };
  const client = {
    listDesignSystems: async () => ({ systems: [], truncated: false }),
    applyDesignSystem: async () => ({ kind: "refused" }),
    library: async () => library,
    changeLibrary: async () => library,
  } as unknown as Parameters<typeof CanvasDesignSystemPanel>[0]["client"];
  return (
    <div className="visual-check__pane visual-check__pane--padded">
      <CanvasDesignSystemPanel
        canvasId={CANVAS_ID}
        client={client}
        current={{ ...harbor, source: canvasContributedLookSource(HARBOR_ID) }}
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
  selection: "single" as const,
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

const CHOSEN_CALM = {
  blockId: "pick-look",
  questionId: "look",
  questionFingerprint: canvasChoiceQuestionFingerprint(
    (CHOICE_DOCUMENT.blocks[0] as CanvasChoiceBlock).questions[0] ?? LOOK_QUESTION,
  ),
  selectedOptionIds: ["calm"],
  selectedLabels: ["Calm"],
  author: decodeCanvasActor({
    kind: "local-user",
    actorId: "00000000-0000-4000-8000-000000000002",
  }),
  answeredAt: VISUAL_NOW,
} as unknown as CanvasChoiceAnswer;

function ChoiceKeepScene() {
  return (
    <div className="visual-check__pane visual-check__pane--padded">
      <CanvasDocument
        choiceRuntime={{
          kind: "read-only",
          reason: "Answer from a window on the host.",
          answers: {
            canvasId: CANVAS_ID,
            load: async () => ({
              kind: "ready",
              canvasId: CANVAS_ID,
              sequence: 1 as never,
              answers: [CHOSEN_CALM],
            }),
          },
          keep: async () => ({ status: "kept", message: "Calm is in your looks now." }),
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
];
