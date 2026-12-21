import { describe, expect, it } from "vitest";
import {
  STUDIO_CRITIQUE_MAX_FINDINGS,
  STUDIO_CRITIQUE_RUBRIC,
  studioAskPrompt,
  studioBuildInCodePrompt,
  studioCritiquePrompt,
  studioExplorePrompt,
  studioGenerateImagePrompt,
  studioPickedLayers,
  studioStartFromPrompt,
  studioSystemComponentPrompt,
  type StudioPromptCanvas,
} from "./studioAgentPrompts";
import type { StudioMark, StudioPick } from "./studioTypes";

const canvas: StudioPromptCanvas = {
  canvasTitle: "Launch site",
  canvasId: "11111111-1111-4111-8111-111111111111",
  sequence: 7,
  block: {
    blockId: "home",
    title: "Home",
    frames: [
      { frameId: "desktop", title: "Desktop" },
      { frameId: "pricing", title: "Pricing" },
    ],
  },
};

const picks: ReadonlyArray<StudioPick> = [
  { kind: "layer", frameId: "desktop", layerId: "cta" },
  {
    kind: "region",
    frameId: "desktop",
    rect: { left: 10.4, top: 20.6, width: 300, height: 120 },
    layerIds: ["hero", "cta"],
  },
  { kind: "frame", frameId: "pricing" },
];

const marks: ReadonlyArray<StudioMark> = [
  {
    markId: "m1",
    frameId: "desktop",
    kind: "arrow",
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 40 },
    ],
    layerIds: ["cta"],
  },
  {
    markId: "m2",
    frameId: "pricing",
    kind: "note",
    points: [{ x: 50, y: 60 }],
    text: "Make this pop",
    layerIds: [],
  },
];

describe("Design Studio agent prompts", () => {
  it("asks for a change to what the person picked and marked, and nothing else", () => {
    const prompt = studioAskPrompt({ canvas, prompt: "  Make the CTA bolder  ", picks, marks });
    expect(prompt).toContain('design "Home" (blockId home)');
    expect(prompt).toContain("canvasId 11111111-1111-4111-8111-111111111111, version 7");
    expect(prompt).toContain("Request: Make the CTA bolder");
    expect(prompt).toContain('- layer #cta in frame "Desktop" (frameId desktop)');
    expect(prompt).toContain("x 10, y 21, 300 × 120 px, covering #hero, #cta");
    expect(prompt).toContain('- the whole frame "Pricing" (frameId pricing)');
    expect(prompt).toContain("from (0, 0) to (100, 40), pointing at #cta");
    expect(prompt).toContain('covering no layer: "Make this pop"');
    expect(prompt).toContain("they are not part of the design");
    expect(prompt).toContain("keep every other frame and layer as it is");
  });

  it("names every picked layer once, in the order it was picked", () => {
    expect(studioPickedLayers(picks, marks)).toEqual([
      { frameId: "desktop", layerId: "cta" },
      { frameId: "desktop", layerId: "hero" },
      { frameId: "pricing" },
    ]);
  });

  it("asks for a critique left as anchored comments against the rubric", () => {
    const prompt = studioCritiquePrompt({ canvas, frameIds: ["pricing"] });
    expect(prompt).toContain('frame "Pricing" (frameId pricing)');
    expect(prompt).not.toContain('frame "Desktop"');
    for (const point of STUDIO_CRITIQUE_RUBRIC) expect(prompt).toContain(point);
    expect(prompt).toContain("comment operation");
    expect(prompt).toContain(`at most ${String(STUDIO_CRITIQUE_MAX_FINDINGS)}`);
    expect(prompt).toContain('"kind": "frame", "blockId": "home"');
    const whole = studioCritiquePrompt({ canvas, frameIds: [] });
    expect(whole).toContain('frame "Desktop"');
    expect(whole).toContain('frame "Pricing"');
  });

  it("asks for one agent per direction, each on its own model and in one compare group", () => {
    const prompt = studioExplorePrompt({
      canvas,
      compareGroup: "dir-bold+dir-calm",
      directions: [
        {
          directionId: "dir-bold",
          blockId: "home-dir-bold",
          brief: {
            name: "Bold",
            brief: "Big type",
            providerInstanceId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as never,
            modelId: "model-a" as never,
          },
        },
        {
          directionId: "dir-calm",
          blockId: "home-dir-calm",
          brief: { name: "Calm", brief: "Air" },
        },
      ],
    });
    expect(prompt).toContain("Explore 2 directions");
    expect(prompt).toContain(
      '1. "Bold" (directionId dir-bold, blockId home-dir-bold), with providerInstanceId bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb, modelId model-a: Big type',
    );
    expect(prompt).toContain("your usual routing (omit providerInstanceId and modelId)");
    expect(prompt).toContain('compareGroup "dir-bold+dir-calm"');
    expect(prompt).toContain("delegate");
    expect(prompt).toContain("without choosing one");
  });

  it("starts from a picture as a declared asset and a recreated frame", () => {
    const fromFile = studioStartFromPrompt({
      canvas,
      source: { kind: "project-file", path: "design/home.png" },
      note: "Keep the nav",
    });
    expect(fromFile).toContain('{"kind": "project-file", "path": "design/home.png"}');
    expect(fromFile).toContain("Keep the nav");
    const fromCapture = studioStartFromPrompt({
      canvas,
      source: { kind: "browser-capture", captureId: "cap-1" },
      note: "",
    });
    expect(fromCapture).toContain('{"kind": "browser-capture", "captureId": "cap-1"}');
  });

  it("places a generated image in the layer it was asked for", () => {
    const prompt = studioGenerateImagePrompt({
      canvas,
      frameId: "desktop",
      layerId: "hero-image",
      prompt: "A calm harbour at dawn",
    });
    expect(prompt).toContain('layer #hero-image in frame "Desktop"');
    expect(prompt).toContain("Image: A calm harbour at dawn");
    expect(prompt).toContain("octant-asset:");
  });

  it("asks for a design system component as a component of the design, placed once", () => {
    const prompt = studioSystemComponentPrompt({
      canvas,
      systemName: "Acme",
      component: {
        id: "primary-button",
        name: "Primary button",
        description: "The main action on a screen",
        states: ["default", "hover"],
        props: ["label"],
      },
      frameId: "pricing",
      afterLayerId: "plans",
    });
    expect(prompt).toContain(
      'Add the Primary button component from the Project\'s design system "Acme"',
    );
    expect(prompt).toContain("Its props: label; make each that holds text a slot.");
    expect(prompt).toContain('with the id "primary-button"');
    expect(prompt).toContain("after layer #plans in");
    expect(
      studioSystemComponentPrompt({
        canvas,
        systemName: "Acme",
        component: { id: "card", name: "Card", states: [], props: [] },
        frameId: "pricing",
      }),
    ).not.toContain("Its props");
  });

  it("hands chosen frames to Code to build in the Project's own stack", () => {
    const prompt = studioBuildInCodePrompt({ canvas, frameIds: ["desktop"], lookName: "Harbour" });
    expect(prompt).toContain("in this Project's own stack");
    expect(prompt).toContain('Frames to build: frame "Desktop" (frameId desktop).');
    expect(prompt).toContain('the look "Harbour"');
    expect(studioBuildInCodePrompt({ canvas, frameIds: [], lookName: undefined })).toContain(
      "the design's own styles",
    );
  });
});
