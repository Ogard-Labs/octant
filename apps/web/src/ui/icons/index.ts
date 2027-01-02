// The one icon module: every interface icon in the app is imported from here.
// Each export is a meaning, drawn from GitHub's Octicons (MIT) through the path
// data in ./octicons, or from ./ownDrawings where that family has no drawing.
// An export registers the sizes some surface draws it at; to draw it at another
// size, add that size's drawing to its record. See DESIGN.md Icons.
import { makeIcon } from "./makeIcon";
import {
  alert16,
  alertFill12,
  apps16,
  archive16,
  archive24,
  arrowDown16,
  arrowDownRight16,
  arrowLeft16,
  arrowRight16,
  arrowSwitch16,
  arrowUp16,
  arrowUpRight16,
  beaker16,
  bell16,
  bellFill16,
  book16,
  bookmark16,
  bookmark24,
  briefcase16,
  broadcast16,
  browser16,
  bug16,
  calendar16,
  chat16,
  chatAdd16,
  check16,
  checkCircle16,
  checkCircleFill12,
  checkbox16,
  checklist16,
  chevronDown12,
  chevronDown16,
  chevronLeft16,
  chevronRight12,
  chevronRight16,
  chevronUp16,
  circle16,
  circleSlash16,
  clock16,
  clockFill16,
  cloud16,
  cloudOffline16,
  code16,
  codeSquare16,
  codescan16,
  comment16,
  commentDiscussion16,
  compose16,
  copy16,
  cpu16,
  crosshairs16,
  cursor16,
  dash16,
  dashboard16,
  database16,
  deviceCameraVideo16,
  deviceDesktop16,
  deviceDesktop24,
  deviceMobile16,
  devices16,
  diamond16,
  download16,
  eye16,
  eyeClosed16,
  file16,
  fileCheck16,
  fileCode16,
  fileDiff16,
  fileDirectory16,
  fileDirectory24,
  fileDirectoryFill16,
  fileDirectoryOpenFill16,
  fileDirectorySymlink16,
  filter16,
  flag16,
  flowchart16,
  flowchart24,
  fold16,
  foldUp16,
  gear16,
  gitBranch16,
  gitMerge16,
  gitMergeQueue16,
  gitPullRequest16,
  gitPullRequest24,
  gitPullRequestClosed16,
  gitPullRequestDraft16,
  globe16,
  goal16,
  grabber16,
  graph16,
  hash16,
  history16,
  home16,
  home24,
  hourglass16,
  idBadge16,
  image16,
  inbox16,
  inbox24,
  info16,
  issueDraft16,
  issueOpened16,
  issueOpened24,
  issueTracks16,
  issueTracks24,
  iterations16,
  kebabHorizontal16,
  key16,
  lightBulb16,
  link16,
  linkExternal16,
  listUnordered16,
  lock16,
  log16,
  mail16,
  maximize16,
  meter16,
  milestone16,
  minimize16,
  mirror16,
  mortarBoard16,
  noEntry16,
  note16,
  package16,
  paintbrush16,
  paperclip16,
  paste16,
  pause16,
  pencil16,
  people16,
  person16,
  person24,
  personCursor16,
  pin16,
  pinSlash16,
  play16,
  plug16,
  plus16,
  project16,
  project24,
  projectTemplate16,
  pulse16,
  question16,
  quote16,
  read16,
  redo16,
  reply16,
  repo16,
  repoForked16,
  rocket16,
  rows16,
  screenFull16,
  screenNormal16,
  search16,
  shareAndroid16,
  shield16,
  shieldCheck16,
  shieldX16,
  signOut16,
  sliders16,
  sortDesc16,
  sparkle16,
  squareFill16,
  stack16,
  stack24,
  star16,
  starFill16,
  stop16,
  stopwatch16,
  sync16,
  table16,
  tasklist16,
  tasklist24,
  terminal16,
  threeBars16,
  tools16,
  trash16,
  typography16,
  undo16,
  unlink16,
  unmute16,
  upload16,
  versions16,
  viewFiles16,
  webhook16,
  workflow16,
  x12,
  x16,
  xCircle16,
  xCircleFill12,
  zap16,
} from "./octicons";
import {
  bot16,
  bot24,
  braces16,
  camera16,
  chevronsUpDown16,
  circlePause12,
  circlePause16,
  columnsTwo16,
  compass16,
  fileText16,
  folderOpen16,
  folderPlus16,
  folderPlus24,
  forward16,
  frame16,
  images16,
  images24,
  keyboard16,
  listTree16,
  mic16,
  move16,
  navigatorBot16,
  panelBottom16,
  panelLeft16,
  panelLeftOpen16,
  panelRight16,
  pictureInPicture16,
  power16,
  rotateCcw16,
  rotateCw16,
  save16,
  slash16,
  squareDashed16,
  stateFailed16,
  stateFinished16,
  stateIdle16,
  stateLater16,
  stateLimited16,
  stateNeedsYou16,
  statePaused16,
  stateWaiting16,
  stateWorking16,
  tablet16,
  truck16,
  volumeLow16,
} from "./ownDrawings";

export type { IconComponent, IconDrawing, IconProps, IconSize, IconWeight } from "./makeIcon";
export { iconRegistration } from "./makeIcon";

export const Activity = /* @__PURE__ */ makeIcon("activity", { 16: pulse16 });
export const AlarmClock = /* @__PURE__ */ makeIcon("alarm-clock", { 16: clockFill16 });
export const AppWindow = /* @__PURE__ */ makeIcon("app-window", { 16: browser16 });
export const Archive = /* @__PURE__ */ makeIcon("archive", { 16: archive16, 24: archive24 });
export const ArrowDown = /* @__PURE__ */ makeIcon("arrow-down", {
  12: arrowDown16,
  16: arrowDown16,
});
export const ArrowDownRight = /* @__PURE__ */ makeIcon("arrow-down-right", {
  16: arrowDownRight16,
});
export const ArrowLeft = /* @__PURE__ */ makeIcon("arrow-left", {
  12: arrowLeft16,
  16: arrowLeft16,
});
export const ArrowLeftRight = /* @__PURE__ */ makeIcon("arrow-left-right", { 16: arrowSwitch16 });
export const ArrowRight = /* @__PURE__ */ makeIcon("arrow-right", {
  12: arrowRight16,
  16: arrowRight16,
});
export const ArrowUp = /* @__PURE__ */ makeIcon("arrow-up", { 12: arrowUp16, 16: arrowUp16 });
export const ArrowUpDown = /* @__PURE__ */ makeIcon("arrow-up-down", { 16: sortDesc16 });
export const ArrowUpRight = /* @__PURE__ */ makeIcon("arrow-up-right", {
  12: arrowUpRight16,
  16: arrowUpRight16,
});
export const Ban = /* @__PURE__ */ makeIcon("ban", { 16: noEntry16 });
export const Bell = /* @__PURE__ */ makeIcon("bell", { 16: bell16 });
export const BellRing = /* @__PURE__ */ makeIcon("bell-ring", { 16: bellFill16 });
export const BookOpen = /* @__PURE__ */ makeIcon("book-open", { 16: book16 });
export const Bookmark = /* @__PURE__ */ makeIcon("bookmark", { 16: bookmark16, 24: bookmark24 });
export const Bot = /* @__PURE__ */ makeIcon("bot", { 12: bot16, 16: bot16, 24: bot24 });
export const BotSparkle = /* @__PURE__ */ makeIcon("bot-sparkle", { 16: navigatorBot16 });
export const Box = /* @__PURE__ */ makeIcon("box", { 16: package16 });
export const Braces = /* @__PURE__ */ makeIcon("braces", { 16: braces16 });
export const Brain = /* @__PURE__ */ makeIcon("brain", { 16: lightBulb16 });
export const Briefcase = /* @__PURE__ */ makeIcon("briefcase", { 16: briefcase16 });
export const Bug = /* @__PURE__ */ makeIcon("bug", { 16: bug16 });
export const Calendar = /* @__PURE__ */ makeIcon("calendar", { 16: calendar16 });
export const CalendarClock = /* @__PURE__ */ makeIcon("calendar-clock", { 16: iterations16 });
export const Camera = /* @__PURE__ */ makeIcon("camera", { 16: camera16 });
export const ChartNoAxesColumn = /* @__PURE__ */ makeIcon("chart-no-axes-column", { 16: graph16 });
export const Check = /* @__PURE__ */ makeIcon("check", { 12: check16, 16: check16 });
export const ChevronDown = /* @__PURE__ */ makeIcon("chevron-down", {
  12: chevronDown12,
  16: chevronDown16,
});
export const ChevronLeft = /* @__PURE__ */ makeIcon("chevron-left", { 16: chevronLeft16 });
export const ChevronRight = /* @__PURE__ */ makeIcon("chevron-right", {
  12: chevronRight12,
  16: chevronRight16,
});
export const ChevronUp = /* @__PURE__ */ makeIcon("chevron-up", { 16: chevronUp16 });
export const ChevronsDownUp = /* @__PURE__ */ makeIcon("chevrons-down-up", { 16: fold16 });
export const ChevronsUpDown = /* @__PURE__ */ makeIcon("chevrons-up-down", {
  16: chevronsUpDown16,
});
export const Circle = /* @__PURE__ */ makeIcon("circle", { 12: circle16, 16: circle16 });
export const CircleAlert = /* @__PURE__ */ makeIcon("circle-alert", { 16: stop16 });
export const CircleCheck = /* @__PURE__ */ makeIcon("circle-check", {
  12: checkCircleFill12,
  16: checkCircle16,
});
export const CircleDashed = /* @__PURE__ */ makeIcon("circle-dashed", { 16: issueDraft16 });
export const CircleHelp = /* @__PURE__ */ makeIcon("circle-help", {
  12: question16,
  16: question16,
});
export const CirclePause = /* @__PURE__ */ makeIcon("circle-pause", {
  12: circlePause12,
  16: circlePause16,
});
export const CircleSlash = /* @__PURE__ */ makeIcon("circle-slash", { 16: circleSlash16 });
export const CircleX = /* @__PURE__ */ makeIcon("circle-x", { 12: xCircleFill12, 16: xCircle16 });
export const ClipboardCheck = /* @__PURE__ */ makeIcon("clipboard-check", { 16: fileCheck16 });
export const ClipboardPaste = /* @__PURE__ */ makeIcon("clipboard-paste", { 16: paste16 });
export const Clock = /* @__PURE__ */ makeIcon("clock", { 12: clock16, 16: clock16 });
export const ClockFading = /* @__PURE__ */ makeIcon("clock-fading", { 16: hourglass16 });
export const Cloud = /* @__PURE__ */ makeIcon("cloud", { 16: cloud16 });
export const CloudOff = /* @__PURE__ */ makeIcon("cloud-off", { 16: cloudOffline16 });
export const Code = /* @__PURE__ */ makeIcon("code", { 16: code16 });
export const CodeJs = /* @__PURE__ */ makeIcon("code-js", { 16: codeSquare16 });
export const CodeTs = /* @__PURE__ */ makeIcon("code-ts", { 16: fileCode16 });
export const ColumnsTwo = /* @__PURE__ */ makeIcon("columns-two", { 16: columnsTwo16 });
export const CompactLog = /* @__PURE__ */ makeIcon("compact-log", { 16: log16 });
export const Compass = /* @__PURE__ */ makeIcon("compass", { 16: compass16 });
export const Copy = /* @__PURE__ */ makeIcon("copy", { 16: copy16 });
export const CornerUpLeft = /* @__PURE__ */ makeIcon("corner-up-left", { 16: reply16 });
export const Cpu = /* @__PURE__ */ makeIcon("cpu", { 16: cpu16 });
export const Database = /* @__PURE__ */ makeIcon("database", { 16: database16 });
export const Devices = /* @__PURE__ */ makeIcon("devices", { 16: devices16 });
export const Diamond = /* @__PURE__ */ makeIcon("diamond", { 16: diamond16 });
export const Download = /* @__PURE__ */ makeIcon("download", { 16: download16 });
export const Ellipsis = /* @__PURE__ */ makeIcon("ellipsis", { 16: kebabHorizontal16 });
export const ExternalLink = /* @__PURE__ */ makeIcon("external-link", {
  12: linkExternal16,
  16: linkExternal16,
});
export const Eye = /* @__PURE__ */ makeIcon("eye", { 12: eye16, 16: eye16 });
export const EyeOff = /* @__PURE__ */ makeIcon("eye-off", { 16: eyeClosed16 });
export const File = /* @__PURE__ */ makeIcon("file", { 16: file16 });
export const FileSearch = /* @__PURE__ */ makeIcon("file-search", { 16: codescan16 });
export const FileSpreadsheet = /* @__PURE__ */ makeIcon("file-spreadsheet", { 16: table16 });
export const FileText = /* @__PURE__ */ makeIcon("file-text", { 16: fileText16 });
export const Filter = /* @__PURE__ */ makeIcon("filter", { 16: filter16 });
export const Flag = /* @__PURE__ */ makeIcon("flag", { 16: flag16 });
export const FlaskConical = /* @__PURE__ */ makeIcon("flask-conical", { 16: beaker16 });
export const FoldHalf = /* @__PURE__ */ makeIcon("fold-half", { 16: mirror16 });
export const Folder = /* @__PURE__ */ makeIcon(
  "folder",
  { 16: fileDirectory16, 24: fileDirectory24 },
  { 16: fileDirectoryFill16 },
);
export const FolderInput = /* @__PURE__ */ makeIcon("folder-input", { 16: fileDirectorySymlink16 });
export const FolderOpen = /* @__PURE__ */ makeIcon(
  "folder-open",
  { 16: folderOpen16 },
  { 16: fileDirectoryOpenFill16 },
);
export const FolderPlus = /* @__PURE__ */ makeIcon("folder-plus", {
  16: folderPlus16,
  24: folderPlus24,
});
export const Folders = /* @__PURE__ */ makeIcon("folders", { 16: repo16 });
export const Forward = /* @__PURE__ */ makeIcon("forward", { 16: forward16 });
export const Gauge = /* @__PURE__ */ makeIcon("gauge", { 16: meter16 });
export const GitBranch = /* @__PURE__ */ makeIcon("git-branch", { 16: gitBranch16 });
export const GitFork = /* @__PURE__ */ makeIcon("git-fork", { 16: repoForked16 });
export const GitMerge = /* @__PURE__ */ makeIcon("git-merge", { 16: gitMerge16 });
export const GitMergeQueue = /* @__PURE__ */ makeIcon("git-merge-queue", { 16: gitMergeQueue16 });
export const GitPullRequest = /* @__PURE__ */ makeIcon("git-pull-request", {
  16: gitPullRequest16,
  24: gitPullRequest24,
});
export const GitPullRequestClosed = /* @__PURE__ */ makeIcon("git-pull-request-closed", {
  16: gitPullRequestClosed16,
});
export const GitPullRequestDraft = /* @__PURE__ */ makeIcon("git-pull-request-draft", {
  16: gitPullRequestDraft16,
});
export const Globe = /* @__PURE__ */ makeIcon("globe", { 12: globe16, 16: globe16 });
export const GraduationCap = /* @__PURE__ */ makeIcon("graduation-cap", { 16: mortarBoard16 });
export const GripVertical = /* @__PURE__ */ makeIcon("grip-vertical", { 16: grabber16 });
export const Hash = /* @__PURE__ */ makeIcon("hash", { 16: hash16 });
export const History = /* @__PURE__ */ makeIcon("history", { 16: history16 });
export const House = /* @__PURE__ */ makeIcon("house", { 12: home16, 16: home16, 24: home24 });
export const Image = /* @__PURE__ */ makeIcon("image", { 16: image16 });
export const Images = /* @__PURE__ */ makeIcon("images", { 16: images16, 24: images24 });
export const Inbox = /* @__PURE__ */ makeIcon("inbox", { 16: inbox16, 24: inbox24 });
export const Info = /* @__PURE__ */ makeIcon("info", { 16: info16 });
export const Issue = /* @__PURE__ */ makeIcon("issue", {
  12: issueOpened16,
  16: issueOpened16,
  24: issueOpened24,
});
export const KeyRound = /* @__PURE__ */ makeIcon("key-round", { 12: key16, 16: key16 });
export const Keyboard = /* @__PURE__ */ makeIcon("keyboard", { 16: keyboard16 });
export const Layers = /* @__PURE__ */ makeIcon("layers", { 16: stack16, 24: stack24 });
export const LayoutGrid = /* @__PURE__ */ makeIcon("layout-grid", { 16: apps16 });
export const LayoutTemplate = /* @__PURE__ */ makeIcon("layout-template", {
  16: projectTemplate16,
});
export const Lightning = /* @__PURE__ */ makeIcon("lightning", { 16: zap16 });
// Linear's issues in the rail, where GitHub's stand beside them: the same ring
// with rows beside it. Everywhere else an issue is Issue.
export const LinearIssue = /* @__PURE__ */ makeIcon("linear-issue", {
  16: issueTracks16,
  24: issueTracks24,
});
export const Link = /* @__PURE__ */ makeIcon("link", { 12: link16, 16: link16 });
export const List = /* @__PURE__ */ makeIcon("list", { 16: listUnordered16 });
export const ListChecks = /* @__PURE__ */ makeIcon("list-checks", { 16: checklist16 });
export const ListCollapse = /* @__PURE__ */ makeIcon("list-collapse", { 16: foldUp16 });
export const ListTodo = /* @__PURE__ */ makeIcon("list-todo", { 16: checkbox16 });
export const ListTree = /* @__PURE__ */ makeIcon("list-tree", { 16: listTree16 });
export const Lock = /* @__PURE__ */ makeIcon("lock", { 12: lock16, 16: lock16 });
export const LogOut = /* @__PURE__ */ makeIcon("log-out", { 16: signOut16 });
export const Mail = /* @__PURE__ */ makeIcon("mail", { 16: mail16 });
export const MailOpen = /* @__PURE__ */ makeIcon("mail-open", { 16: read16 });
export const Maximize = /* @__PURE__ */ makeIcon("maximize", { 16: screenFull16 });
export const Maximize2 = /* @__PURE__ */ makeIcon("maximize-2", { 16: maximize16 });
export const Menu = /* @__PURE__ */ makeIcon("menu", { 16: threeBars16 });
export const MessageCircle = /* @__PURE__ */ makeIcon("message-circle", { 16: chat16 });
export const MessageSquare = /* @__PURE__ */ makeIcon("message-square", {
  12: comment16,
  16: comment16,
});
export const MessageSquarePlus = /* @__PURE__ */ makeIcon("message-square-plus", { 16: chatAdd16 });
export const MessagesSquare = /* @__PURE__ */ makeIcon("messages-square", {
  12: commentDiscussion16,
  16: commentDiscussion16,
});
export const Mic = /* @__PURE__ */ makeIcon("mic", { 16: mic16 });
export const Minimize = /* @__PURE__ */ makeIcon("minimize", { 16: screenNormal16 });
export const Minimize2 = /* @__PURE__ */ makeIcon("minimize-2", { 16: minimize16 });
export const Minus = /* @__PURE__ */ makeIcon("minus", { 12: dash16, 16: dash16 });
export const Monitor = /* @__PURE__ */ makeIcon("monitor", {
  12: deviceDesktop16,
  16: deviceDesktop16,
  24: deviceDesktop24,
});
export const MousePointer2 = /* @__PURE__ */ makeIcon("mouse-pointer-2", { 16: cursor16 });
export const MousePointerClick = /* @__PURE__ */ makeIcon("mouse-pointer-click", {
  16: crosshairs16,
});
export const Move = /* @__PURE__ */ makeIcon("move", { 16: move16 });
export const Network = /* @__PURE__ */ makeIcon("network", {
  12: flowchart16,
  16: flowchart16,
  24: flowchart24,
});
export const NotebookPen = /* @__PURE__ */ makeIcon("notebook-pen", { 12: note16, 16: note16 });
// Content Octant did not write that a thread read, a page or a command's
// output: the globe, as for the web, since it all came from outside.
export const OutsideContent = /* @__PURE__ */ makeIcon("outside-content", { 16: globe16 });
export const Palette = /* @__PURE__ */ makeIcon("palette", { 16: paintbrush16 });
export const PanelBottom = /* @__PURE__ */ makeIcon("panel-bottom", { 16: panelBottom16 });
// Three toggles that share a bar, so the three are drawn as one set.
export const PanelLeft = /* @__PURE__ */ makeIcon("panel-left", { 16: panelLeft16 });
export const PanelLeftOpen = /* @__PURE__ */ makeIcon("panel-left-open", { 16: panelLeftOpen16 });
export const PanelRight = /* @__PURE__ */ makeIcon("panel-right", { 16: panelRight16 });
export const PanelsTopLeft = /* @__PURE__ */ makeIcon("panels-top-left", { 16: dashboard16 });
export const Paperclip = /* @__PURE__ */ makeIcon("paperclip", {
  12: paperclip16,
  16: paperclip16,
});
export const Pause = /* @__PURE__ */ makeIcon("pause", { 16: pause16 });
export const Pencil = /* @__PURE__ */ makeIcon("pencil", { 16: pencil16 });
export const PictureInPicture2 = /* @__PURE__ */ makeIcon("picture-in-picture-2", {
  16: pictureInPicture16,
});
export const Pin = /* @__PURE__ */ makeIcon("pin", { 12: pin16, 16: pin16 });
export const PinOff = /* @__PURE__ */ makeIcon("pin-off", { 16: pinSlash16 });
export const Play = /* @__PURE__ */ makeIcon("play", { 12: play16, 16: play16 });
export const Plug = /* @__PURE__ */ makeIcon("plug", { 16: plug16 });
export const Plus = /* @__PURE__ */ makeIcon("plus", { 12: plus16, 16: plus16 });
export const Power = /* @__PURE__ */ makeIcon("power", { 16: power16 });
export const Quote = /* @__PURE__ */ makeIcon("quote", { 16: quote16 });
export const Radio = /* @__PURE__ */ makeIcon("radio", { 16: broadcast16 });
export const ReadingView = /* @__PURE__ */ makeIcon("reading-view", { 16: viewFiles16 });
export const Redo2 = /* @__PURE__ */ makeIcon("redo-2", { 16: redo16 });
export const RefreshCw = /* @__PURE__ */ makeIcon("refresh-cw", { 16: sync16 });
export const ReviewDiff = /* @__PURE__ */ makeIcon("review-diff", { 16: fileDiff16 });
export const Rocket = /* @__PURE__ */ makeIcon("rocket", { 16: rocket16 });
export const RotateCcw = /* @__PURE__ */ makeIcon("rotate-ccw", {
  12: rotateCcw16,
  16: rotateCcw16,
});
export const RotateCw = /* @__PURE__ */ makeIcon("rotate-cw", { 12: rotateCw16, 16: rotateCw16 });
export const Route = /* @__PURE__ */ makeIcon("route", { 16: workflow16 });
export const Rows2 = /* @__PURE__ */ makeIcon("rows-2", { 16: rows16 });
export const Save = /* @__PURE__ */ makeIcon("save", { 16: save16 });
export const Search = /* @__PURE__ */ makeIcon("search", { 16: search16 });
export const Settings = /* @__PURE__ */ makeIcon("settings", { 16: gear16 });
export const Share2 = /* @__PURE__ */ makeIcon("share-2", { 16: shareAndroid16 });
export const Shield = /* @__PURE__ */ makeIcon("shield", { 12: shield16, 16: shield16 });
export const ShieldCheck = /* @__PURE__ */ makeIcon("shield-check", { 16: shieldCheck16 });
export const ShieldX = /* @__PURE__ */ makeIcon("shield-x", { 16: shieldX16 });
export const Signpost = /* @__PURE__ */ makeIcon("signpost", { 16: milestone16 });
export const Slash = /* @__PURE__ */ makeIcon("slash", { 12: slash16, 16: slash16 });
export const SlidersHorizontal = /* @__PURE__ */ makeIcon("sliders-horizontal", { 16: sliders16 });
export const Smartphone = /* @__PURE__ */ makeIcon("smartphone", { 16: deviceMobile16 });
export const Sparkles = /* @__PURE__ */ makeIcon("sparkles", { 12: sparkle16, 16: sparkle16 });
export const Square = /* @__PURE__ */ makeIcon("square", { 12: frame16, 16: frame16 });
export const SquareCheck = /* @__PURE__ */ makeIcon("square-check", {
  16: tasklist16,
  24: tasklist24,
});
export const SquareDashed = /* @__PURE__ */ makeIcon("square-dashed", { 16: squareDashed16 });
export const SquareKanban = /* @__PURE__ */ makeIcon("square-kanban", {
  16: project16,
  24: project24,
});
export const SquarePen = /* @__PURE__ */ makeIcon("square-pen", { 16: compose16 });
export const Star = /* @__PURE__ */ makeIcon("star", { 16: star16 }, { 16: starFill16 });
export const StateFailed = /* @__PURE__ */ makeIcon("state-failed", { 16: stateFailed16 });
export const StateFinished = /* @__PURE__ */ makeIcon("state-finished", { 16: stateFinished16 });
export const StateIdle = /* @__PURE__ */ makeIcon("state-idle", { 16: stateIdle16 });
export const StateLater = /* @__PURE__ */ makeIcon("state-later", { 16: stateLater16 });
export const StateLimited = /* @__PURE__ */ makeIcon("state-limited", { 16: stateLimited16 });
export const StateNeedsYou = /* @__PURE__ */ makeIcon("state-needs-you", { 16: stateNeedsYou16 });
export const StatePaused = /* @__PURE__ */ makeIcon("state-paused", { 16: statePaused16 });
export const StateWaiting = /* @__PURE__ */ makeIcon("state-waiting", { 16: stateWaiting16 });
export const StateWorking = /* @__PURE__ */ makeIcon("state-working", { 16: stateWorking16 });
export const Stop = /* @__PURE__ */ makeIcon("stop", { 16: squareFill16 }, { 16: squareFill16 });
export const Tablet = /* @__PURE__ */ makeIcon("tablet", { 16: tablet16 });
// A person taking the page, the screen or the thread from an agent.
export const TakeOver = /* @__PURE__ */ makeIcon("take-over", { 16: personCursor16 });
export const Target = /* @__PURE__ */ makeIcon("target", { 16: goal16 });
export const Terminal = /* @__PURE__ */ makeIcon("terminal", { 16: terminal16 });
export const Timer = /* @__PURE__ */ makeIcon("timer", { 16: stopwatch16 });
export const Trash2 = /* @__PURE__ */ makeIcon("trash-2", { 12: trash16, 16: trash16 });
export const TriangleAlert = /* @__PURE__ */ makeIcon("triangle-alert", {
  12: alertFill12,
  16: alert16,
});
export const Truck = /* @__PURE__ */ makeIcon("truck", { 16: truck16 });
export const Type = /* @__PURE__ */ makeIcon("type", { 16: typography16 });
export const Undo2 = /* @__PURE__ */ makeIcon("undo-2", { 16: undo16 });
export const Unplug = /* @__PURE__ */ makeIcon("unplug", { 16: unlink16 });
export const Upload = /* @__PURE__ */ makeIcon("upload", { 16: upload16 });
export const User = /* @__PURE__ */ makeIcon("user", { 16: person16, 24: person24 });
export const UserRoundCog = /* @__PURE__ */ makeIcon("user-round-cog", { 16: idBadge16 });
export const Users = /* @__PURE__ */ makeIcon("users", { 16: people16 });
export const Video = /* @__PURE__ */ makeIcon("video", { 16: deviceCameraVideo16 });
export const Volume1 = /* @__PURE__ */ makeIcon("volume-1", { 16: volumeLow16 });
export const Volume2 = /* @__PURE__ */ makeIcon("volume-2", { 16: unmute16 });
export const Webhook = /* @__PURE__ */ makeIcon("webhook", { 16: webhook16 });
export const Worktree = /* @__PURE__ */ makeIcon("worktree", { 16: versions16 });
export const Wrench = /* @__PURE__ */ makeIcon("wrench", { 16: tools16 });
export const X = /* @__PURE__ */ makeIcon("x", { 12: x12, 16: x16 });
