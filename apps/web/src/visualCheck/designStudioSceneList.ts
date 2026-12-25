import type { SceneMeta } from "./sceneList";

/** Studio with the agent's menu open: ask, critique, directions, and a picture to start from. */
export const DESIGN_STUDIO_AGENT_MENU_SCENE = "design-studio-agent-menu";
/** The Ask bar over the artboard, with a picked layer, a region, and a mark. */
export const DESIGN_STUDIO_ASK_SCENE = "design-studio-ask";
/** The open frame beside its phone and tablet widths. */
export const DESIGN_STUDIO_RESPONSIVE_SCENE = "design-studio-responsive";
/** The expanded studio: the design named beside its pages and frames, a dark page on the board. */
export const DESIGN_STUDIO_EXPANDED_SCENE = "design-studio-expanded";
/** Assets: page sections, icons, and a generated image. */
export const DESIGN_STUDIO_ASSETS_SCENE = "design-studio-assets";
/** Assets with the design's components, and the selected layer an instance of one. */
export const DESIGN_STUDIO_COMPONENTS_SCENE = "design-studio-components";
/** A running design switched to Run, its page running in its frame. */
export const DESIGN_STUDIO_RUN_SCENE = "design-studio-run";
/** Explore: directions, each with its own brief and model. */
export const DESIGN_STUDIO_EXPLORE_SCENE = "design-studio-explore";
/** The code the phone app reads to open the design's thread. */
export const DESIGN_STUDIO_PHONE_SCENE = "design-studio-phone";
/** An animation running on the desktop app's surface, offering to record it to a video. */
export const DESIGN_RECORDING_SCENE = "design-recording";
/** Studio with Hand off open: build, phone, copy as PNG, export, and print. */
export const DESIGN_STUDIO_HANDOFF_MENU_SCENE = "design-studio-handoff-menu";
/** Export opened from Studio on two chosen frames, offered as PNGs or one PDF. */
export const DESIGN_STUDIO_EXPORT_FRAMES_SCENE = "design-studio-export-frames";
/** Continue on phone from Studio: the phones paired with this computer, for one design. */
export const DESIGN_STUDIO_SEND_TO_PHONE_SCENE = "design-studio-send-to-phone";
/** Prototype: a link drawn from the selected button's handle to the frame under the pointer. */
export const DESIGN_STUDIO_CONNECT_SCENE = "design-studio-connect";
/** Prototype: a button linked to a frame that pushes in, named on the frame and in the panel. */
export const DESIGN_STUDIO_TRANSITION_SCENE = "design-studio-transition";
/** A flow board choosing where a screen's link goes: Link here on every other screen. */
export const FLOW_BOARD_LINKING_SCENE = "flow-board-linking";
/** A flow board's chosen link, with the motion Play moves along it in with. */
export const FLOW_BOARD_LINK_MOTION_SCENE = "flow-board-link-motion";
/** Play in a browser that can record just the player: Record beside Restart. */
export const FLOW_PLAY_RECORD_SCENE = "flow-play-record";
/** Play in a browser that cannot crop to the player: no Record, and why under the bar. */
export const FLOW_PLAY_RECORD_OFF_SCENE = "flow-play-record-off";

/**
 * Design Studio's ways to work with the agent and hand a design on, kept apart
 * from the components that draw them so the check, which runs in Node, can
 * read the list without importing a stylesheet.
 */
export const DESIGN_STUDIO_SCENES: ReadonlyArray<SceneMeta> = [
  {
    id: DESIGN_STUDIO_AGENT_MENU_SCENE,
    open: '.design-studio__topbar button[aria-label="Agent"]',
    waitFor: '[role="menu"]',
  },
  { id: DESIGN_STUDIO_ASK_SCENE, narrow: true },
  {
    id: DESIGN_STUDIO_RESPONSIVE_SCENE,
    open: '[data-testid="design-studio-responsive"]',
    // Both widths, each once its page has loaded and been measured.
    waitFor:
      'body:has([data-studio-responsive-width="390"] [data-measured="true"]):has([data-studio-responsive-width="820"] [data-measured="true"])',
  },
  { id: DESIGN_STUDIO_EXPANDED_SCENE, narrow: true },
  {
    id: DESIGN_STUDIO_ASSETS_SCENE,
    open: '[data-testid="design-studio-tab-assets"]',
    waitFor: '[data-testid="design-studio-assets"]',
  },
  { id: DESIGN_STUDIO_COMPONENTS_SCENE, waitFor: '[data-testid="design-studio-instance-note"]' },
  {
    id: DESIGN_STUDIO_RUN_SCENE,
    open: '[data-testid="design-studio-stage-run"]',
    waitFor: '[data-testid="design-studio-run"] [data-loaded="true"]',
  },
  { id: DESIGN_STUDIO_EXPLORE_SCENE, waitFor: '[role="dialog"]', narrow: true },
  { id: DESIGN_STUDIO_PHONE_SCENE, waitFor: '[data-testid="design-studio-phone-qr"]' },
  { id: DESIGN_RECORDING_SCENE, waitFor: '[data-testid="design-record"]', narrow: true },
  {
    id: DESIGN_STUDIO_HANDOFF_MENU_SCENE,
    open: '.design-studio__topbar button[aria-label="Hand off"]',
    waitFor: '[role="menu"]',
  },
  { id: DESIGN_STUDIO_EXPORT_FRAMES_SCENE, waitFor: '[data-testid="canvas-export-frames"]' },
  { id: DESIGN_STUDIO_SEND_TO_PHONE_SCENE, waitFor: ".continuation-dialog__input-choice" },
  {
    id: DESIGN_STUDIO_CONNECT_SCENE,
    open: '[data-testid="design-studio-connect-handle"]',
    waitFor: '[data-connect="candidate"]',
    // The pointer over the pricing frame, so the line runs to it and it takes the accent.
    hover: '[data-testid="design-studio-overlay-pricing"]',
  },
  { id: DESIGN_STUDIO_TRANSITION_SCENE, waitFor: '[data-testid="design-studio-link-motion"]' },
  {
    id: FLOW_BOARD_LINKING_SCENE,
    open: '[aria-label="Link Search to a screen"]',
    waitFor: "[data-link-to]",
  },
  {
    id: FLOW_BOARD_LINK_MOTION_SCENE,
    // The link's caption: a click on it chooses the link, as one on its line does.
    open: '[data-edge-id="open"] text',
    waitFor: '[data-testid="canvas-flow-link-panel"]',
  },
  {
    id: FLOW_PLAY_RECORD_SCENE,
    open: 'button[title="Play the flow from its first screen"]',
    waitFor: '[data-testid="tab-record"]:not([disabled])',
    // Play's bar holds its title and five controls; at 760 they must still leave the title one line.
    narrow: true,
  },
  {
    id: FLOW_PLAY_RECORD_OFF_SCENE,
    open: 'button[title="Play the flow from its first screen"]',
    waitFor: '[data-testid="tab-record-note"]',
  },
];
