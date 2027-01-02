/**
 * The scenes the visual check draws. Kept apart from the components that draw
 * them so the check, which runs in Node, can read the list without importing
 * a stylesheet.
 */
import { octantSettingsNavigation } from "../settings/octantSettingsNavigation";
import { CANVAS_CHART_SCENES } from "./canvasChartSceneList";
import { CANVAS_DECK_SCENES } from "./canvasDeckSceneList";
import { CANVAS_LOOK_SCENES } from "./canvasLookSceneList";
import { CANVAS_MAKING_SCENES } from "./canvasMakingSceneList";
import { CANVAS_WHITEBOARD_SCENES } from "./canvasWhiteboardSceneList";
import { CLOUD_DOCUMENT_SCENES } from "./cloudDocumentSceneList";
import { DESIGN_STUDIO_SCENES } from "./designStudioSceneList";
import { EMPTY_PAGE_SCENES } from "./emptyPageSceneList";
import { FINISHED_THREAD_SCENES } from "./finishedThreadSceneList";
import { FIRST_RUN_SCENES } from "./firstRunSceneList";
import { DAY_PAGE_SCENES } from "./dayPageSceneList";
import { THREAD_TOOL_SCENES } from "./threadToolSceneList";
import { SMALL_DESKS, ZEN_SCENES } from "./zenSceneList";
import { MENU_SCENES } from "./menuSceneList";
import { REVIEW_SCENES } from "./reviewSceneList";
import { WORKFLOW_PAGE_SCENES } from "./workflowPageSceneList";
import { WORKFLOW_QUESTION_SCENES } from "./workflowQuestionSceneList";
import { WORKFLOW_RUN_SCENES } from "./workflowRunSceneList";
import { WORKFLOW_SHEET_SCENES } from "./workflowSheetSceneList";

export interface SceneMeta {
  readonly id: string;
  /** A selector for the control to click once the scene has drawn, for a popup. */
  readonly open?: string;
  /** A selector for the part of a long scene the picture should show, scrolled into view. */
  readonly scrollTo?: string;
  /**
   * A selector the scene waits for before its picture, after any `open`
   * click: a part that loads on its own, after the first frames. The rail's
   * usage rings load that way, and the rail's picture was taken with and
   * without them on alternate runs; a file opened from the Files tree loads
   * its editor that way too.
   */
  readonly waitFor?: string;
  /**
   * A selector for the control the pointer rests on once the scene has drawn,
   * held past the tooltip's delay, so the picture shows the tooltip it opens.
   */
  readonly hover?: string;
  /** The scene is also drawn at 760 wide, where its table or panel reflows. */
  readonly narrow?: boolean;
  /**
   * The scene is drawn at 1600 wide instead of 1280: the whole window with the
   * sidebar, a thread, Environment and a tool all open. At 1280 the tool's
   * column is 280px, narrower than the controls at the window's corner, and
   * its bar is drawn squeezed under them (measured 2026-12-03).
   */
  readonly full?: boolean;
  /**
   * How far a colour channel may move before a pixel counts as changed, when
   * the scene needs a finer eye than the check's default. The ground scenes
   * do: a ground sits under a half-opacity backdrop, so clearing it moves a
   * pixel by less than the default.
   */
  readonly tolerance?: number;
  /**
   * The scene is drawn as a person without reduced motion sees it: what it
   * shows draws another way when motion is reduced, as every other scene is.
   */
  readonly motion?: boolean;
  /**
   * Window sizes the scene is also measured at for layout faults, with no
   * picture taken: the sizes a fault was seen at that the pictures' own two
   * widths do not reach.
   */
  readonly measureAt?: ReadonlyArray<WindowSize>;
}

export interface WindowSize {
  readonly width: number;
  readonly height: number;
}

/** A pixel clearly differs when any colour channel is off by more than this. */
export const CHANNEL_TOLERANCE = 24;

/**
 * The ground scenes' tolerance. Two runs of the same ground differ by at most
 * 1 per channel, so 6 leaves room for that and still sees a faint field go.
 */
export const GROUND_TOLERANCE = 6;

/**
 * The source tabs read their assignments after mounting. Wait for the fixture's
 * unseen marker so the picture includes the loaded state.
 */
const READER_READY =
  ".shell-frame:has(.rail-usage-ring):has(.inbox-page [role='tab'][data-unseen='true'])";

/**
 * The last of Environment's Open in buttons, drawn once the desktop app has
 * answered which applications it found.
 */
export const OPEN_IN_MENU = "[aria-label='Choose the application to open in']";

// Continue follows the optional button that switches to the public service.
export const CONNECT_CONTINUE =
  '[data-setting-id="connect-address"] .setadd__line > button:last-child';

export const CONNECT_DELETE = '[data-setting-id="connect-delete-account"] button';

export const SCENE_LIST: ReadonlyArray<SceneMeta> = [
  {
    id: "qa-remote-access",
    narrow: true,
    scrollTo: '[aria-label="Pause remote access"]',
  },
  {
    id: "qa-remote-access-paused",
    narrow: true,
    scrollTo: '[aria-label="Resume remote access"]',
  },
  { id: "qa-paired-devices", narrow: true },
  {
    id: "qa-paired-devices-confirm",
    narrow: true,
    open: '[aria-label="Every device"] .device-row:nth-child(2) .device-row__controls > button',
  },
  { id: "qa-device-self-read-only", narrow: true },
  { id: "qa-device-self-full", narrow: true },
  // New thread, from its own component; Home is a page of its own.
  { id: "new-thread", narrow: true },
  // The same page with Coordinator on: a line under the question, Projects &
  // folders and Limits beside the pressed option, and the composer where it was.
  { id: "new-thread-coordinator", narrow: true },
  // Where a new coordinator's workers may start, over the draft it belongs to.
  {
    id: "new-thread-coordinator-places",
    open: ".composer-option[title^='Workers may start in']",
    waitFor: ".coordinator-places-dialog",
  },
  // "/" waits in the box; a press in it opens the command menu.
  { id: "new-thread-commands", open: ".composer-input" },
  // The same menu with Octant's artifact commands, narrowed to two of them.
  { id: "new-thread-artifact-commands", open: ".composer-input" },
  // The same menu with the person's saved prompts last.
  { id: "new-thread-prompts", open: ".composer-input" },
  { id: "new-thread-draft-menu" },
  { id: "new-thread-model-picker", open: ".composer-model-picker__trigger" },
  // A thread's composer holding a Markdown prompt, drawn as it will read once
  // the fenced block's colours have landed.
  { id: "thread-composer-markdown", waitFor: "[data-composer-token]" },
  // A running thread's row with everything it can hold: the server it runs on,
  // a computer that was chosen, the model, its level and Full access.
  { id: "thread-composer-strip", narrow: true, measureAt: [{ width: 390, height: 844 }] },
  // Messages the person did not write, received and sent, with the first open.
  {
    id: "thread-message-senders",
    open: ".sender-line__pill",
    narrow: true,
    measureAt: [{ width: 390, height: 844 }],
  },
  // The picker on a thread's composer with three models and with seven, in one
  // frame size; the seven open with the last one, the chosen one, in view. Each
  // scene opens its picker itself, so neither names a control to click.
  { id: "thread-model-picker-three" },
  { id: "thread-model-picker-seven" },
  // The picker over three Claude accounts' plan readings and Codex, which
  // reports none: what is left beside the names that are running out, the open
  // account's window under its models, and the tooltip of the one near its limit.
  {
    id: "thread-model-picker-usage",
    waitFor: ".composer-model-picker__rail-low",
    hover: ".composer-model-picker__rail-item[aria-label^='Claude Team']",
  },
  // The picker of a thread a person started with Choose agent models per
  // thread on: the Agents row under the model's own settings, its menu open.
  {
    id: "thread-model-picker-agents",
    narrow: true,
    open: '.composer-model-picker__setting-row[aria-label^="Agents"]',
    waitFor: '[role="menuitemradio"]',
  },
  // The comparison's setup: two models chosen, the same model chosen twice, and
  // a Project with one ready model, which has nothing to compare yet.
  { id: "code-comparison", narrow: true },
  { id: "code-comparison-twice", narrow: true },
  { id: "code-comparison-too-few" },
  // New thread's list of Projects over the window, and a draft with its one
  // tool, Environment, open.
  { id: "new-thread-projects" },
  { id: "new-thread-no-project", narrow: true },
  {
    id: "new-thread-tools-off",
    narrow: true,
    waitFor: 'button[aria-label="Tools off, turn tools on"]',
  },
  {
    id: "new-thread-environment",
    open: '.workspace-pane__header-tools [data-dock-tool="environment"]',
  },
  { id: "code-side-panel", narrow: true },
  { id: "code-link-pull-request", narrow: true, waitFor: ".linked-prs__found" },
  // A Word paragraph edited beside its thread, refused because the file changed.
  { id: "office-preview", waitFor: '.preview-document [data-selected="true"]' },
  { id: "office-edit-conflict", narrow: true, waitFor: ".octant-form-dialog .callout" },
  // A coordinator's pane header (Workers and the Coordinator menu) over its Workers
  // panel, and the Playbooks dialog with one run waiting at its second step.
  { id: "coordinator-header-workers" },
  { id: "coordinator-playbooks", narrow: true },
  {
    // A coordinator at rest while its workers run: the three one turn started,
    // their line opened, and the wake that names the worker it is about.
    id: "coordinator-thread",
    narrow: true,
    open: ".coordinator-worker-card[aria-expanded]",
  },
  {
    // The same thread with the pill over its composer open: the workers in
    // hand, one that needs the person first, each with its progress or state.
    id: "coordinator-thread-pill",
    narrow: true,
    open: ".composer-pills > .thread-pill > .work-pill__open",
    waitFor: ".work-list .agent-list-row",
  },
  // Its end: the Auto-fix offers two of its workers still have open.
  { id: "coordinator-thread-offers", narrow: true, scrollTo: ".worker-offers" },
  // The Workers panel beside it, with how far a worker is under its title.
  { id: "coordinator-thread-panel" },
  // Work it proposed for another Project: the card above the composer, its review,
  // one on hold, and one a stopped coordinator left.
  { id: "coordinator-away-proposal", narrow: true },
  {
    id: "coordinator-away-proposal-review",
    narrow: true,
    open: "[aria-label^='Proposed worker'] [data-ask-answer='proceed']",
    waitFor: ".code-project-planner__review",
  },
  { id: "coordinator-away-proposal-held", narrow: true },
  // The plan of two proposed workers, where the one on hold keeps its reason.
  { id: "coordinator-away-plan-held", narrow: true },
  { id: "coordinator-left-proposal", narrow: true },
  // The same proposals in the Project overview, and workers named by their Project.
  {
    id: "coordinator-overview-proposals",
    narrow: true,
    open: ".project-overview__waiting button",
    scrollTo: ".code-project-planner__proposals",
  },
  { id: "coordinator-away-workers", narrow: true },
  // And on a paired browser: one to approve, one on hold, one only to decline.
  { id: "coordinator-paired-proposals", narrow: true },
  // Putting threads a person started under a coordinator: the review with three to
  // direct and one that stays, its two other answers, and where the thread then says so.
  { id: "coordinator-direct-review", narrow: true },
  { id: "coordinator-direct-review-no-wake" },
  { id: "coordinator-direct-review-refused", narrow: true },
  { id: "coordinator-direct-panel", narrow: true },
  { id: "coordinator-direct-sidebar" },
  { id: "coordinator-direct-search", narrow: true },
  { id: "coordinator-direct-board", narrow: true },
  // A coordinator's Model routing dialog scrolled to its end: a role on the
  // Project's list, a role on the coordinator's own, and its two flows choices.
  { id: "coordinator-model-routing", narrow: true, waitFor: ".coordinator-model-routing__row" },
  // The same dialog as the Project conversation's own, which keeps no choices.
  { id: "coordinator-model-routing-read-only", waitFor: ".coordinator-model-routing__row" },
  // Projects & folders of a running coordinator: three Projects and a folder, and
  // the home Project alone.
  { id: "coordinator-places", narrow: true },
  { id: "coordinator-places-home" },
  // The same after the host refused a save, with the longest reason it gives.
  { id: "coordinator-places-refused" },
  { id: "settings-appearance", narrow: true },
  {
    id: "settings-disabled-switches",
    narrow: true,
    waitFor: '[data-setting-id="next-message-suggestions-folder"]',
  },
  { id: "settings-background-picture" },
  {
    id: "settings-background-custom",
    scrollTo: '[data-setting-id="app-background-effect"]',
  },
  { id: "settings-workflows", narrow: true },
  { id: "settings-workflow-limits", narrow: true },
  // Data & storage on the computer itself: the backup's name field and its button.
  { id: "settings-data", narrow: true, waitFor: '[data-setting-id="host-backup"]' },
  // This computer's limits with one number typed and not saved yet.
  { id: "settings-computer-limits", narrow: true },
  // Language servers of which some are on this computer, and debug adapters of
  // which none is.
  { id: "settings-code-tools", narrow: true },
  // Orchestration scrolled to its review flows: the four example flows as
  // strips, with the last flow's last stage pressed open under its strip.
  {
    id: "settings-review-flows",
    narrow: true,
    open: '[data-stage="flow-3-2-0"]',
    waitFor: ".review-flow__stage",
  },
  // Its first card on a computer with no model roles, where Automatic worker
  // review asks for a Builder first.
  { id: "settings-coordinators", narrow: true },
  // The same roles and flows as a paired browser's page draws them.
  { id: "remote-review-flows", narrow: true, waitFor: "[data-stage='flow-0-0-0']" },
  // Octant Harness's own page: its switch, endpoints, models and Advisor, then
  // what it is told, what it may use and how long it waits.
  { id: "settings-harness", narrow: true },
  { id: "settings-harness-tools", scrollTo: '[data-setting-id="harness-instructions"]' },
  // Its one row among the providers.
  { id: "settings-harness-provider" },
  // A Project's own Models opened: the roles it can choose for itself, then
  // whether its threads follow the review flows.
  { id: "project-page-models", narrow: true },
  // What its agents remember, on the page's second tab.
  { id: "project-page-memory" },
  // A folder Project's page, and further down it the row for its coordinator.
  { id: "project-page-folder" },
  {
    id: "project-page-folder-coordinator",
    scrollTo: ".folder-overview .project-overview-inspector",
    open: 'button[aria-label="Manage Coordinator and workers"]',
    waitFor: ".code-project-planner__controls",
  },
  // How its workers start and are reviewed, where no Builder is chosen.
  { id: "project-page-workers", narrow: true },
  // The reviewer of a Project on GitLab, where it does not run, and one that was left on there.
  { id: "project-page-reviewer-gitlab" },
  { id: "project-page-reviewer-gitlab-on" },
  // Which way each computer is reached, and then what one card opens to say.
  { id: "settings-connections-map", narrow: true, waitFor: "path[data-line][d]" },
  {
    id: "settings-connections-map-details",
    open: '[aria-label="Show details of Office Mac"]',
    waitFor: ".connections-map__details",
  },
  // Phone notifications sent through someone's own Connect server, then with their own keys.
  {
    id: "settings-phone-notifications",
    narrow: true,
    waitFor: '[data-setting-id="host-push-route"]',
  },
  {
    id: "settings-phone-notifications-own-keys",
    waitFor: '[data-setting-id="host-push-apple"]',
  },
  // Computer use on a Linux computer, on and then off: the switch still decides
  // whether disposable desktops may run there.
  {
    id: "settings-computer-use-linux",
    narrow: true,
    waitFor: '[data-setting-id="desktop-spend-cap"] input',
  },
  {
    id: "settings-computer-use-linux-off",
    waitFor: '[data-setting-id="desktop-spend-cap"] input',
  },
  // Signed in to Octant Connect: a tablet asks to be accepted, then the person's computers.
  {
    id: "settings-octant-connect",
    narrow: true,
    waitFor: '[data-setting-id^="connect-entry-"]',
  },
  {
    id: "settings-octant-connect-list",
    scrollTo: '[data-setting-id^="connect-entry-00000003"]',
  },
  { id: "octant-connect-question", waitFor: ".toast" },
  // The question's first answer: the code is typed, since this computer is never told it.
  {
    id: "octant-connect-accept",
    open: ".toast__actions button",
    waitFor: ".octant-dialog__popup",
  },
  // A computer that signed in and shows its own code, with nothing of the account yet.
  {
    id: "settings-octant-connect-waiting",
    narrow: true,
    waitFor: '[data-setting-id="connect-accept"] code',
  },
  { id: "octant-connect-started-over", waitFor: ".toast" },
  // Signing in again: the address is known, so Continue asks what the service offers.
  {
    id: "settings-octant-connect-sign-in",
    open: CONNECT_CONTINUE,
    waitFor: '[data-setting-id="connect-provider"]',
  },
  // Nobody signed in: choose Octant Cloud or your own Connect.
  {
    id: "settings-octant-connect-signed-out",
    narrow: true,
    scrollTo: '[data-setting-id="connect-address"]',
  },
  // New terms, and an account that goes in some days: in Settings, in a window
  // on any page, and what is said before one is deleted.
  {
    id: "settings-octant-connect-terms",
    narrow: true,
    scrollTo: '[data-setting-id="connect-terms"]',
  },
  { id: "octant-connect-terms", narrow: true, waitFor: ".toast + .toast" },
  {
    id: "settings-octant-connect-delete",
    narrow: true,
    open: CONNECT_DELETE,
    waitFor: ".octant-dialog__popup input",
  },
  // A sign-in another computer asked for, checked before it is finished: the
  // answer is a plain notice, neither done nor failed.
  {
    id: "settings-sign-in-check",
    scrollTo: '[aria-label="Incoming sign-in requests"]',
    open: '[aria-label="Incoming sign-in requests"] button:last-child',
    waitFor: ".settings-section .callout--row",
  },
  // Artifacts kept in step through Octant Connect, then what is asked before a
  // code is made and before anything is sent.
  {
    id: "settings-sync-connect",
    narrow: true,
    waitFor: '[data-setting-id^="sync-connect-computer-"]',
  },
  {
    id: "settings-sync-connect-code",
    open: '[data-setting-id="sync-connect-code"] button',
    waitFor: ".octant-dialog__popup",
  },
  {
    id: "settings-sync-connect-turn-on",
    open: '[data-setting-id="sync-connect"] [role="switch"]',
    waitFor: ".octant-dialog__popup",
  },
  // Little room left there: what takes it, the question before one artifact is
  // deleted, and the notice that leads to the list.
  {
    id: "settings-sync-connect-room",
    narrow: true,
    open: '[data-setting-id="sync-connect-space"] button',
    waitFor: ".connect-room__list button",
  },
  {
    id: "settings-sync-connect-room-delete",
    open: ".connect-room__list button",
    waitFor: ".octant-confirmation",
  },
  { id: "octant-connect-room", waitFor: ".toast" },
  { id: "settings-usage" },
  { id: "settings-usage-history", narrow: true },
  { id: "dock-artifacts" },
  { id: "dock-artifacts-tiled" },
  // Documents a cloud service keeps, in the side panel and in Settings.
  ...CLOUD_DOCUMENT_SCENES,
  { id: "agents-table", narrow: true },
  { id: "artifacts-table", narrow: true },
  { id: "automations-table", narrow: true },
  { id: "automations-playbooks", narrow: true },
  ...WORKFLOW_RUN_SCENES,
  ...WORKFLOW_SHEET_SCENES,
  // The everyday menus and small dialogs, each open.
  ...MENU_SCENES,
  ...DAY_PAGE_SCENES,
  ...THREAD_TOOL_SCENES,
  ...ZEN_SCENES,
  // Each look a Canvas can wear, its light and dark schemes side by side.
  ...CANVAS_LOOK_SCENES,
  // A deck's slides in its layouts, and Present open on one.
  ...CANVAS_DECK_SCENES,
  // Getting a look or a template made, and keeping it.
  ...CANVAS_MAKING_SCENES,
  // Design Studio's agent, responsive widths, assets, Run, and hand-off.
  ...DESIGN_STUDIO_SCENES,
  // A whiteboard being worked on: a note's words, and a section to turn.
  ...CANVAS_WHITEBOARD_SCENES,
  // The chart types that show change: a waterfall, a bullet, and a slope.
  ...CANVAS_CHART_SCENES,
  ...WORKFLOW_QUESTION_SCENES,
  // The Board, the Inbox and Active work, each with finished threads to settle.
  ...FINISHED_THREAD_SCENES,
  ...EMPTY_PAGE_SCENES,
  ...FIRST_RUN_SCENES,
  ...REVIEW_SCENES,
  ...WORKFLOW_PAGE_SCENES,
  { id: "routine-webhook-conditions", narrow: true },
  { id: "routine-webhook-condition-problems" },
  { id: "routine-webhook-detail" },
  { id: "routine-file-form", narrow: true },
  { id: "routine-file-detail" },
  {
    id: "routine-webhook-delivery",
    open: 'button[aria-label^="Open delivery"]',
    waitFor: '[role="dialog"]',
  },
  { id: "projects-table", narrow: true },
  { id: "where-menu", open: "button[aria-label^='Where this thread works']" },
  { id: "project-picker", open: "button[aria-label^='Project:']" },
  { id: "mode-picker", open: "button[aria-haspopup='menu']" },
  { id: "rail", waitFor: ".rail-usage-ring" },
  { id: "rail-beside", open: "button[aria-label^='Account menu']" },
  { id: "rail-usage", waitFor: ".rail-usage-ring" },
  { id: "subagent-progress", narrow: true },
  { id: "thread-agent-messages", narrow: true },
  // The application ground under the sidebar and a workspace column; see
  // groundScenes.tsx for what each one covers.
  { id: "ground-builtin", tolerance: GROUND_TOLERANCE },
  { id: "ground-builtin-everywhere-strong", tolerance: GROUND_TOLERANCE },
  { id: "ground-builtin-pixelate", tolerance: GROUND_TOLERANCE },
  { id: "ground-builtin-dither-subtle", tolerance: GROUND_TOLERANCE },
  { id: "ground-photo", tolerance: GROUND_TOLERANCE },
  { id: "ground-photo-everywhere-subtle-tint", tolerance: GROUND_TOLERANCE },
  { id: "ground-photo-pixelate", tolerance: GROUND_TOLERANCE },
  { id: "ground-photo-dither-strong", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-start", narrow: true, tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-aurora", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-dunes", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-fjord", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-lighthouse", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-lighthouse-waits", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-undersea", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-undersea-waits", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-pines", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-snowfall", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-skyline", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-clouds", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-orbit", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-signal", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-signal-everywhere", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-dunes-everywhere", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-fjord-everywhere", narrow: true, tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-burst-strong", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-picture-subtle", tolerance: GROUND_TOLERANCE },
  { id: "ground-flowing", tolerance: GROUND_TOLERANCE },
  { id: "ground-flowing-everywhere-subtle", tolerance: GROUND_TOLERANCE },
  { id: "thread-ground-everywhere", tolerance: GROUND_TOLERANCE },
  { id: "thread-ground-everywhere-subtle", tolerance: GROUND_TOLERANCE },
  { id: "ground-none", tolerance: GROUND_TOLERANCE },
  { id: "ground-none-strong", tolerance: GROUND_TOLERANCE },
  { id: "ground-none-subtle-tint-floor", tolerance: GROUND_TOLERANCE },
  {
    id: "float-ground-none-glass-model-picker",
    open: ".composer-model-picker__trigger",
    tolerance: GROUND_TOLERANCE,
  },
  {
    id: "float-ground-none-glass-menu",
    open: "button[aria-label^='Access:']",
    tolerance: GROUND_TOLERANCE,
  },
  {
    id: "float-ground-pixels-glass-model-picker",
    open: ".composer-model-picker__trigger",
    tolerance: GROUND_TOLERANCE,
  },
  // A quiet Home, which is open to the ground as a start screen is.
  { id: "ground-pixels-quiet-home", tolerance: GROUND_TOLERANCE },
  { id: "ground-photo-quiet-home", tolerance: GROUND_TOLERANCE },
  { id: "ground-photo-quiet-home-everywhere-strong", tolerance: GROUND_TOLERANCE },
  { id: "ground-pixels-empty-home", tolerance: GROUND_TOLERANCE },
  // A busy Home over a ground: its rows and hairlines flat on the page's veil.
  { id: "cards-ground-pixels-strong", tolerance: GROUND_TOLERANCE },
  { id: "cards-ground-photo-subtle-tint-floor", tolerance: GROUND_TOLERANCE },
  { id: "cards-ground-none-subtle", tolerance: GROUND_TOLERANCE },
  // Zen's desk over a scenery of its own.
  {
    id: "zen-ground-scenery",
    waitFor: '.app-backdrop[data-placement="zen"] canvas[data-ready="true"]',
    full: true,
    tolerance: GROUND_TOLERANCE,
  },
  { id: "ground-reduced-transparency", tolerance: GROUND_TOLERANCE },
  { id: "ground-increased-contrast", tolerance: GROUND_TOLERANCE },
  // The composer's Outside content mark at rest in the plain window, under
  // Glass and in Mono, its review, and the attachment strip in a composer and
  // on the message it sent; see composerScenes.tsx.
  { id: "composer-outside-mark", narrow: true },
  { id: "composer-outside-mark-glass" },
  { id: "composer-outside-mark-mono" },
  // The suggested next message must not read as words already written.
  { id: "composer-suggestion" },
  // The provider the next message goes to, as a row of the drawer over the box.
  { id: "composer-handoff", narrow: true },
  { id: "outside-content-dialog" },
  { id: "composer-attachments", narrow: true },
  // A PDF attachment open in its dialog: its pages drawn by the PDF renderer,
  // and a file cut short, which the dialog calls damaged.
  { id: "attachment-pdf" },
  { id: "attachment-pdf-damaged" },
  { id: "questionnaire-card", narrow: true },
  { id: "questionnaire-card-paged", narrow: true },
  // The cards that ask, in the stack above a thread's composer; see askScenes.tsx.
  // The first and last requests reached through the card navigation.
  { id: "ask-stack", narrow: true },
  {
    id: "ask-stack-end",
    narrow: true,
    waitFor: ".thread-pending-requests [data-ask-kind='proposal']:not([hidden])",
  },
  // The same stack folded to one line over the composer: the kind, the
  // question, that it waits, and where it stands among the others.
  {
    id: "ask-stack-folded",
    narrow: true,
    waitFor: ".thread-pending-requests > .ask-fold",
    measureAt: [{ width: 390, height: 844 }],
  },
  // Deny, its reason field open on the first of two approvals.
  { id: "decline-reason-card", narrow: true, open: ".provider-approval__decline" },
  // A plan as a document, its end, the field for changes to it, and a plan whose steps a
  // document would number otherwise, shown as it was written.
  { id: "ask-plan", narrow: true },
  { id: "ask-plan-end" },
  { id: "ask-plan-changes", open: ".provider-approval__decline" },
  {
    id: "ask-plan-as-written",
    open: '.ask-card:not([hidden]) [aria-label="Next request"]',
    waitFor: '.ask-card:not([hidden]) [aria-label="Previous request"]:enabled',
  },
  // Visit the second request, where session access is the only grant.
  {
    id: "session-answer-card",
    narrow: true,
    open: '.ask-card:not([hidden]) [aria-label="Next request"]',
    waitFor: '.ask-card:not([hidden]) [aria-label="Previous request"]:enabled',
  },
  { id: "sign-in-card", narrow: true },
  { id: "sign-in-card-fields", narrow: true },
  { id: "token-card", narrow: true },
  { id: "thread-wait-card", narrow: true },
  { id: "harness-approval", narrow: true },
  // The same card above a transcript many windows long. In the running app
  // the card was squeezed to its heading at these sizes (98px of 178 at
  // 1440 wide, and to one word in a 600px tall window), under pictures that
  // all passed.
  {
    id: "harness-approval-long-thread",
    narrow: true,
    measureAt: [
      { width: 1440, height: 900 },
      { width: 1000, height: 900 },
      { width: 1440, height: 600 },
    ],
  },
  // A helper opened as its own thread, waiting on its question: the card above
  // its composer, then the same thread once the question was answered.
  {
    id: "helper-question-thread",
    narrow: true,
    waitFor: ".subagent-thread .child-requests .ask-card",
  },
  {
    id: "helper-question-thread-answered",
    narrow: true,
    waitFor: ".subagent-thread [aria-label='Your answer']",
  },
  // A helper that asks before it runs a command: in its own thread, then above
  // its parent's composer, and there where its agent has no one-call allow.
  {
    id: "helper-approval-thread",
    narrow: true,
    waitFor: ".subagent-thread .child-requests .ask-card",
  },
  {
    id: "helper-approval",
    narrow: true,
    waitFor: ".thread-pending-requests .child-requests .ask-card",
  },
  {
    id: "helper-approval-session-only",
    narrow: true,
    waitFor: ".thread-pending-requests .child-requests .ask-card",
  },
  // The surfaces a checkout thread works in; see surfaceScenes.tsx.
  {
    id: "code-transcript",
    narrow: true,
    // The settled turn's steps, opened from their one summary line.
    open: ".turn-activity__disclosure--toolchain > summary",
    // The reply's code takes the editor's colours once its engine loads.
    waitFor: ".code-block__pre .mtk1",
  },
  {
    // The same transcript at its end: the finished receipt and the turn still running.
    id: "code-transcript-end",
    narrow: true,
    scrollTo: ".checkout-workspace__transcript > article:last-of-type",
    waitFor: ".code-block__pre .mtk1",
  },
  {
    // A stopped turn over a held queue: its messages as waiting bubbles with
    // their controls, and the line that says why the queue is held.
    id: "message-queue",
    narrow: true,
  },
  {
    // A thread at work: its agents, its task list and its queue as pills, the
    // task list open.
    id: "composer-pills",
    narrow: true,
    open: ".composer-pills > .thread-pill:nth-of-type(2) > .work-pill__open",
  },
  {
    // The same thread with its agents open: those at work, the latest that
    // finished, and the foot that opens the Agents tool or stops them all.
    id: "composer-pills-agents",
    narrow: true,
    open: ".composer-pills > .thread-pill:first-of-type > .work-pill__open",
  },
  // Three threads side by side: the whole message box and the controls stand in
  // the one the person is in, and the others say what they do and rest as a line.
  { id: "threads-side-by-side", full: true },
  // What a reply offered next, as cards over the composer and narrower than it.
  { id: "composer-follow-ups", narrow: true },
  // Links and references in a thread, each kind in one recipe.
  { id: "reading-references" },
  // The shared control recipes together, with the pointer on the button whose
  // tooltip wraps.
  { id: "control-recipes", hover: "button[data-recipe='wrapped-tooltip']" },
  // Home's sections from the gallery: CI failures, Computers and Open issues.
  { id: "home-cards", narrow: true },
  // More of the gallery's widgets: Your repositories, Branches with work to
  // push, Routines due today and Pinned threads, all answered.
  { id: "home-more-widgets", narrow: true },
  // Home with work on it: the composer, what needs the person, what works and
  // what finished, with the plan's limits and the week's numbers beside them.
  { id: "home-page", narrow: true },
  // Home while its page's code loads: the composer's box, and a place held
  // only for what the window counts.
  { id: "home-board-outline", narrow: true },
  // Home with nothing on it: its title and what it will show.
  { id: "home-empty", narrow: true },
  // Home while the person arranges it: the same page, with a grip and Hide on
  // each section and the empty ones saying what they would hold.
  { id: "home-customize", narrow: true, open: "button[aria-label='Customize Home']" },
  // Home with sections beside each other: halves and quarters on a wide page.
  { id: "home-widths", full: true },
  // The same Home while it is arranged, each section's width on its bar. The
  // narrow one draws quarters as halves.
  {
    id: "home-widths-customize",
    narrow: true,
    open: "button[aria-label='Customize Home']",
  },
  // The widget gallery: what Home does not show first, a line for each, search.
  { id: "home-widget-gallery" },
  // The Inbox when a paired computer's requests cannot be read: the computer
  // and Try again, then the threads there that still wait and what for.
  { id: "inbox-other-computers", narrow: true },
  { id: "terminal-pane", narrow: true },
  {
    id: "files-pane",
    narrow: true,
    // Monaco renders plain text while its tokenizer loads, and the changed
    // lines are marked once the host has answered.
    waitFor: ".code-files-viewer:has(.code-changed-line) .view-line span[class^='mtk']:not(.mtk1)",
  },
  { id: "review-pane", narrow: true },
  { id: "thread-auto-fix-offer", narrow: true },
  { id: "thread-parallel-review", narrow: true },
  { id: "pull-request-side-panel", narrow: true },
  {
    id: "pull-request-redraft",
    narrow: true,
    open: ".pr-redraft__actions button",
    waitFor: ".pr-redraft__comparison textarea",
    scrollTo: ".pr-redraft",
  },
  { id: "pull-request-menu", open: 'button[aria-label="More pull request actions"]' },
  // A pull request that newly skips tests: its page and the merge that names
  // them.
  { id: "pull-request-test-skips", narrow: true },
  {
    id: "pull-request-test-skips-merge",
    narrow: true,
    open: 'button[aria-label^="Merge "]',
    waitFor: '[role="dialog"] .new-test-skips',
  },
  // A pull request on the Project's Enterprise host, with the menu that opens
  // it in a browser and copies its link.
  {
    id: "pull-request-enterprise",
    open: 'button[aria-label="More pull request actions"]',
    waitFor: '[role="menuitem"]',
  },
  // A Project on a recognised GitHub host with no gh sign-in, signed out.
  { id: "pull-requests-signed-out-host" },
  // GitLab included: a merge request as !12 beside a GitHub pull request, an
  // address with no glab sign-in, a merge request's page with its merge
  // controls, and one waiting in its project's merge train.
  { id: "pull-requests-gitlab", narrow: true },
  { id: "pull-request-gitlab-detail", narrow: true },
  { id: "pull-request-gitlab-merge-train" },
  // A connector call's app running under its step, and filling the window.
  { id: "connector-app", narrow: true },
  {
    id: "connector-app-full-screen",
    open: ".connector-app__bar button",
    waitFor: ".connector-app--full-screen",
  },
  { id: "browser-pane", narrow: true },
  { id: "browser-find", narrow: true },
  // One started page in the side panel: no page row, so New page stands in the toolbar.
  { id: "browser-new-page" },
  // A recording's poster, an older recording's play mark alone, a screenshot.
  { id: "browser-captures" },
  { id: "tooltip-rail", hover: "button[aria-label='Home']", waitFor: ".rail-usage-ring" },
  // The whole window, once in each state its frame takes; see shellScenes.tsx.
  { id: "shell-open", full: true, waitFor: ".rail-usage-ring" },
  // At 760 with the sidebar collapsed the header is at its narrowest: its
  // Environment mark was cut to a sliver there.
  { id: "shell-collapsed", narrow: true, waitFor: ".rail-usage-ring" },
  // The floating Environment over the thread at 1280 and 760: the thread's
  // column keeps clear of the card at both.
  { id: "shell-collapsed-plain", narrow: true, waitFor: ".rail-usage-ring" },
  { id: "shell-hidden-no-rail", waitFor: ".project-action-buttons" },
  { id: "shell-open-no-rail", waitFor: OPEN_IN_MENU },
  // The Inbox reads its sources after it mounts: wait for the unseen source tab.
  { id: "shell-reader", waitFor: READER_READY },
  { id: "shell-settings", narrow: true, waitFor: ".rail-usage-ring" },
  { id: "shell-navigator", full: true, waitFor: ".rail-usage-ring" },
  { id: "shell-navigator-start", waitFor: ".rail-usage-ring" },
  {
    id: "shell-search",
    hover: ".sidebar-search-results__list > .sidebar-search-result:nth-child(2)",
    waitFor: ".rail-usage-ring",
  },
  {
    id: "shell-reader-scrolled",
    scrollTo: ".inbox-layer .page-section:last-of-type .inbox-row:last-child",
    waitFor: READER_READY,
  },
  { id: "shell-panel-tabs", waitFor: ".rail-usage-ring" },
  { id: "shell-panel-menu", open: ".side-panel-bar__add", waitFor: ".rail-usage-ring" },
  { id: "shell-panel-split", full: true, waitFor: ".rail-usage-ring" },
  { id: "shell-panel-hidden", waitFor: ".rail-usage-ring" },
  // The side panel hidden over a Browser of three pages: a card for each over
  // the thread, and the same cards at the foot of a pinned Environment column.
  { id: "shell-browser-cards", waitFor: ".rail-usage-ring" },
  { id: "shell-browser-cards-docked", waitFor: ".rail-usage-ring" },
  { id: "shell-panel-asked", waitFor: ".rail-usage-ring" },
  // The side panel with no tool open, and the same with its other tools unfolded.
  { id: "shell-panel-empty", waitFor: ".rail-usage-ring" },
  {
    id: "shell-panel-empty-more",
    open: ".side-panel-empty__more",
    waitFor: ".side-panel-empty__rest:not([hidden])",
  },
  // Environment pinned to the thread: the flush column on the pane's line,
  // beside `shell-open-no-rail`, which draws the same window's unpinned card.
  { id: "shell-environment-pinned", waitFor: OPEN_IN_MENU },
  // Environment with everything it can hold, as the card and as the column.
  { id: "shell-environment-full", narrow: true, waitFor: ".environment-subagents__time" },
  { id: "shell-environment-full-pinned", waitFor: ".environment-subagents__time" },
  { id: "shell-environment-browser", full: true, waitFor: ".rail-usage-ring" },
  { id: "shell-environment-browser-cards", waitFor: ".rail-usage-ring" },
  { id: "shell-project-page", waitFor: ".rail-usage-ring" },
  // The sidebar's default rows, flat and with headings on, at both
  // widths. The usage ring loads after the rows at both, so it is what to
  // wait for: a capture taken on the rows alone drew the face without it.
  { id: "shell-sidebar-rows", narrow: true, waitFor: ".rail-usage-ring" },
  { id: "shell-sidebar-headings", waitFor: ".rail-usage-ring" },
  { id: "shell-sidebar-full", waitFor: ".thread-folder__rows button[data-thread-id]" },
  { id: "shell-project-tree", waitFor: ".rail-usage-ring" },
  { id: "shell-sidebar-groups", waitFor: ".thread-folder__naming input" },
  {
    id: "shell-sidebar-archived",
    open: 'button[aria-label^="List options"]',
    waitFor: '[data-group="archived-threads"] button[data-thread-id]',
  },
  {
    id: "shell-sidebar-resting",
    waitFor: '[data-group="archived-threads"] button[data-thread-id]',
  },
  // The window's notice stack with two notices, and the centred ⌘Q hint, over
  // the thread with Environment's card open.
  { id: "shell-notices-stack", narrow: true, waitFor: ".rail-usage-ring" },
  // The guided tour's three cards, each beside the control it speaks of.
  { id: "shell-tour-start", waitFor: '.guided-tour__card[data-step="compose"]' },
  { id: "shell-tour-threads", waitFor: '.guided-tour__card[data-step="threads"]' },
  { id: "shell-tour-tools", waitFor: '.guided-tour__card[data-step="tools"]' },
  { id: "shell-notices-quit", narrow: true, waitFor: ".rail-usage-ring" },
  // What a thread says about itself, in the pill at its composer: one message,
  // three with the most serious shown and the rest counted, and all three in
  // full in the popover the count opens.
  { id: "thread-notice-composer" },
  {
    id: "thread-notice-count",
    narrow: true,
    measureAt: [{ width: 390, height: 844 }],
  },
  {
    id: "thread-notice-popover",
    narrow: true,
    open: ".composer-notice__more",
    waitFor: ".composer-notice-popup .composer-notice-list__item",
  },
  // A dictation in the pill's place, over the messages that wait: its bars at a
  // fixed level, and the longest it reads, near the end of a silent recording.
  {
    id: "thread-dictation",
    motion: true,
    narrow: true,
    waitFor: ".dictation-pill",
    measureAt: [{ width: 390, height: 844 }],
  },
  {
    id: "thread-dictation-silent",
    narrow: true,
    waitFor: ".dictation-pill__words",
    measureAt: [{ width: 390, height: 844 }],
  },
  // On a start screen the pill stands under the box.
  { id: "new-thread-notice", narrow: true, measureAt: [{ width: 390, height: 844 }] },
  // Linear and Issues on the one list, each with its first issue open beside
  // it (in the list's place at 760): rows whose long titles wrap, the named
  // filters, and a description, a table and comments in the reading column.
  { id: "linear-issues", narrow: true, open: ".work-list__row", waitFor: ".pr-detail__title" },
  {
    id: "issues-page",
    narrow: true,
    open: ".work-list__row",
    // The description's code takes the editor's colours once its engine
    // loads, after the title it is drawn with.
    waitFor: ".pr-detail__prose .code-block__pre .mtk1",
  },
  // The Git pane holding one file in each state it names, with the commit
  // message field and its two buttons.
  { id: "git-pane", narrow: true },
];

/** The id a Settings page's measured scene starts with, before the page's own id. */
export const SETTINGS_PAGE_SCENE = "settings-page-";

/** Every Settings page, in the order Settings lists them. */
export const SETTINGS_PAGES = Object.values(octantSettingsNavigation).map((page) => page.id);

/** The window sizes a scene is drawn at: wide, and narrow or full where it asks. */
export const WIDE = { width: 1280, height: 800 } as const;
export const NARROW = { width: 760, height: 900 } as const;
export const FULL = { width: 1600, height: 1000 } as const;

/**
 * Scenes that are measured for layout faults and never pictured. Every
 * Settings page is opened with no host behind it, loaded once and measured wide
 * and then narrow. Pictures of them all would add four a page for looks the
 * Settings scenes above already hold. What no picture held was a page wider
 * than its window: Permissions scrolled about 2,000px sideways (2026-12-17).
 */
export const MEASURED_SCENES: ReadonlyArray<SceneMeta> = [
  ...SETTINGS_PAGES.map((page) => ({
    id: `${SETTINGS_PAGE_SCENE}${page}`,
    measureAt: [NARROW],
  })),
  // Environment floating over a thread of a few words, beside a tool and in
  // the margin: the thread keeps its whole pane (2026-12-27).
  { id: "shell-environment-browser-brief", waitFor: ".rail-usage-ring", measureAt: [FULL] },
  { id: "shell-environment-margin", waitFor: ".rail-usage-ring", measureAt: [FULL] },
  { id: "shell-environment-server", waitFor: ".rail-usage-ring", measureAt: [FULL] },
  // An edit, a question and a sign-in that wait on Zen's desk at once, and a
  // thread that waits in a paused card, in windows with room for some of them.
  { id: "zen-requests", waitFor: ".zen-el .ask-card", measureAt: SMALL_DESKS },
  // Usage on a plan: requests were counted and none has a price.
  { id: "settings-usage-unpriced", measureAt: [NARROW] },
  // Turn health with a week of turns: its tables are the widest on the page.
  { id: "settings-usage-health", measureAt: [NARROW] },
  // Threads with the rows a computer's own thread settings draw, Access first.
  { id: "settings-threads-access", measureAt: [NARROW] },
  // The search services a person added, with the row that adds one more.
  {
    id: "settings-web-search",
    waitFor: '[data-setting-id="web-search-add"]',
    scrollTo: '[data-setting-id="web-search-policy"]',
    measureAt: [NARROW],
  },
  // Password manager on a computer with nowhere safe to keep a link.
  {
    id: "settings-secret-stores-unavailable",
    waitFor: ".setpage-empty",
    measureAt: [NARROW],
  },
  // Instructions as a new person meets them, with the example each empty field shows.
  {
    id: "settings-instructions-empty",
    waitFor: ".octant-instructions-field textarea",
    measureAt: [NARROW],
  },
  // Octant Harness turned off, on with no endpoint yet, and where a person turns it on.
  { id: "settings-harness-off", measureAt: [NARROW] },
  { id: "settings-harness-empty", measureAt: [NARROW] },
  { id: "settings-harness-provider-off", measureAt: [NARROW] },
  { id: "settings-harness-experimental", measureAt: [NARROW] },
  // Add provider's first step: the harness beside the accounts found on the computer.
  {
    id: "settings-harness-add-provider",
    open: '.provider-settings button[aria-haspopup="dialog"]',
    waitFor: '[aria-describedby="wizard-card-octant-harness-detail"]',
    measureAt: [NARROW],
  },
  // The form that puts a Project on a server, offering the harness its threads run on.
  // The link this scene follows opens it, and a folded form would measure nothing.
  {
    id: "settings-harness-server-project",
    waitFor: ".server-projects__bind[open] .harness-offer",
    scrollTo: ".server-projects__bind",
    measureAt: [NARROW],
  },
  // What the harness's models look like where they are used: in a thread's picker
  // while it is on, and in Chat and Model roles while it is off.
  {
    id: "thread-model-picker-harness",
    open: ".composer-model-picker__trigger",
    measureAt: [NARROW],
  },
  { id: "thread-harness-off", measureAt: [NARROW] },
  { id: "settings-harness-roles-off", measureAt: [NARROW] },
  // The same page in a browser the computer's own person paired.
  { id: "remote-harness", measureAt: [NARROW] },
  // The connectors a person can add, which the Settings page's own scene has none of.
  { id: "connector-library", measureAt: [NARROW] },
];

/** One drawing the check makes: a scene, in one theme, at one window size. */
export interface VisualShot {
  readonly name: string;
  readonly scene: string;
  readonly scheme: "light" | "dark";
  readonly size: WindowSize;
  /** How far a colour channel may move before a pixel clearly differs. */
  readonly tolerance: number;
  /** Whether the drawing is compared with the base's, or only measured. */
  readonly picture: boolean;
  /** Whether it is drawn with motion as a person has it, not reduced. */
  readonly motion: boolean;
  /** More window sizes this drawing is measured at once it is taken. */
  readonly measureAt: ReadonlyArray<WindowSize>;
}

/** One of the equal parts a run's drawings are split into, counted from 1. */
export interface VisualShard {
  readonly index: number;
  readonly count: number;
}

/**
 * Which part of the drawings this run makes, from `OCTANT_VISUAL_SHARD`
 * ("1/2"). Anything else makes them all: a typo must never leave pictures
 * unchecked by quietly drawing none.
 */
export function visualShard(value: string | undefined): VisualShard {
  const match = /^(\d+)\/(\d+)$/.exec(value ?? "");
  const index = Number(match?.[1]);
  const count = Number(match?.[2]);
  return count >= 1 && index >= 1 && index <= count ? { index, count } : { index: 1, count: 1 };
}

/** Every count-th item from the shard's own on, so the shards together take each exactly once. */
export function inShard<T>(items: ReadonlyArray<T>, shard: VisualShard): ReadonlyArray<T> {
  return items.filter((_, position) => position % shard.count === shard.index - 1);
}

/** Every picture these scenes can be drawn as: in both themes, at each width a scene takes. */
export function picturesOf(scenes: ReadonlyArray<SceneMeta>): ReadonlyArray<VisualShot> {
  const sizesOf = (scene: SceneMeta) =>
    scene.full === true ? [FULL] : [WIDE, ...(scene.narrow === true ? [NARROW] : [])];
  return scenes.flatMap((scene) =>
    (["light", "dark"] as const).flatMap((scheme) =>
      sizesOf(scene).map((size, position) => ({
        name: `${scene.id}-${scheme}-${String(size.width)}`,
        scene: scene.id,
        scheme,
        size,
        tolerance: scene.tolerance ?? CHANNEL_TOLERANCE,
        picture: true,
        motion: scene.motion === true,
        // Once a scene, not once a picture of it.
        measureAt: scheme === "light" && position === 0 ? (scene.measureAt ?? []) : [],
      })),
    ),
  );
}

/**
 * The drawings the check makes: every scene's pictures, or only those `chosen`
 * names, and in both cases the measured scenes, last and in one theme: a page
 * is as wide in light as in dark.
 */
export function visualShots(chosen?: ReadonlyArray<string>): ReadonlyArray<VisualShot> {
  const pictures = picturesOf(SCENE_LIST);
  const measured = MEASURED_SCENES.map((scene) => ({
    name: `${scene.id}-dark-${String(WIDE.width)}`,
    scene: scene.id,
    scheme: "dark" as const,
    size: WIDE,
    tolerance: CHANNEL_TOLERANCE,
    picture: false,
    motion: false,
    measureAt: scene.measureAt ?? [],
  }));
  return [
    ...(chosen === undefined ? pictures : pictures.filter((shot) => chosen.includes(shot.name))),
    ...measured,
  ];
}
