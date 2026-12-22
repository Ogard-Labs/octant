// The one icon module: every interface icon in the app is imported from here.
// Each export is a meaning, drawn from Fluent System Icons (MIT) through the
// package's headless per-glyph modules, which carry no styling runtime and no
// stylesheet. An export registers the sizes some surface draws it at; to draw
// it at another size the family draws, add that size's drawing to its record.
// The sizes the family lacks are in ./fittedDrawings. See DESIGN.md Icons.
import { makeIcon } from "./makeIcon";
import {
  Issue16Fitted,
  Issue24Fitted,
  Issue24FittedFilled,
  Key12Fitted,
  PanelBottom16Fitted,
  Power16Fitted,
  PullRequest24Fitted,
  PullRequest24FittedFilled,
  Terminal16Fitted,
} from "./fittedDrawings";
import { Add12Regular, Add16Regular } from "@fluentui/react-icons/headless/svg/add";
import { AddSubtractCircle16Regular } from "@fluentui/react-icons/headless/svg/add-subtract-circle";
import { Alert16Regular } from "@fluentui/react-icons/headless/svg/alert";
import { AlertOn16Regular } from "@fluentui/react-icons/headless/svg/alert-on";
import { Archive16Regular, Archive20Regular } from "@fluentui/react-icons/headless/svg/archive";
import {
  ArrowClockwise12Regular,
  ArrowClockwise16Regular,
} from "@fluentui/react-icons/headless/svg/arrow-clockwise";
import {
  ArrowCounterclockwise12Regular,
  ArrowCounterclockwise16Regular,
} from "@fluentui/react-icons/headless/svg/arrow-counterclockwise";
import {
  ArrowDown12Regular,
  ArrowDown16Regular,
} from "@fluentui/react-icons/headless/svg/arrow-down";
import { ArrowDownRight16Regular } from "@fluentui/react-icons/headless/svg/arrow-down-right";
import { ArrowDownload16Regular } from "@fluentui/react-icons/headless/svg/arrow-download";
import { ArrowExit16Regular } from "@fluentui/react-icons/headless/svg/arrow-exit";
import { ArrowForward16Regular } from "@fluentui/react-icons/headless/svg/arrow-forward";
import { ArrowImport16Regular } from "@fluentui/react-icons/headless/svg/arrow-import";
import {
  ArrowLeft12Regular,
  ArrowLeft16Regular,
} from "@fluentui/react-icons/headless/svg/arrow-left";
import { ArrowMaximize16Regular } from "@fluentui/react-icons/headless/svg/arrow-maximize";
import { ArrowMinimize16Regular } from "@fluentui/react-icons/headless/svg/arrow-minimize";
import { ArrowRedo16Regular } from "@fluentui/react-icons/headless/svg/arrow-redo";
import { ArrowReply16Regular } from "@fluentui/react-icons/headless/svg/arrow-reply";
import {
  ArrowRight12Regular,
  ArrowRight16Regular,
} from "@fluentui/react-icons/headless/svg/arrow-right";
import { ArrowSort16Regular } from "@fluentui/react-icons/headless/svg/arrow-sort";
import { ArrowSwap16Regular } from "@fluentui/react-icons/headless/svg/arrow-swap";
import { ArrowSync16Regular } from "@fluentui/react-icons/headless/svg/arrow-sync";
import { ArrowUndo16Regular } from "@fluentui/react-icons/headless/svg/arrow-undo";
import { ArrowUp12Regular, ArrowUp16Regular } from "@fluentui/react-icons/headless/svg/arrow-up";
import {
  ArrowUpRight12Regular,
  ArrowUpRight16Regular,
} from "@fluentui/react-icons/headless/svg/arrow-up-right";
import { ArrowUpload16Regular } from "@fluentui/react-icons/headless/svg/arrow-upload";
import { Attach12Regular, Attach16Regular } from "@fluentui/react-icons/headless/svg/attach";
import { Beaker16Regular } from "@fluentui/react-icons/headless/svg/beaker";
import {
  Board16Regular,
  Board20Filled,
  Board20Regular,
  Board24Regular,
  Board24Filled,
} from "@fluentui/react-icons/headless/svg/board";
import { BookOpen16Regular, BookOpen20Regular } from "@fluentui/react-icons/headless/svg/book-open";
import {
  Bot12Regular,
  Bot16Regular,
  Bot20Filled,
  Bot20Regular,
  Bot24Regular,
  Bot24Filled,
} from "@fluentui/react-icons/headless/svg/bot";
import {
  BotSparkle16Regular,
  BotSparkle20Regular,
  BotSparkle24Regular,
  BotSparkle24Filled,
} from "@fluentui/react-icons/headless/svg/bot-sparkle";
import { Box16Regular } from "@fluentui/react-icons/headless/svg/box";
import { Braces16Regular } from "@fluentui/react-icons/headless/svg/braces";
import { Brain16Regular } from "@fluentui/react-icons/headless/svg/brain";
import { Branch16Regular } from "@fluentui/react-icons/headless/svg/branch";
import { BranchFork16Regular } from "@fluentui/react-icons/headless/svg/branch-fork";
import {
  BranchRequest16Regular,
  BranchRequest20Filled,
  BranchRequest20Regular,
} from "@fluentui/react-icons/headless/svg/branch-request";
import { BranchRequestClosed16Regular } from "@fluentui/react-icons/headless/svg/branch-request-closed";
import { BranchRequestDraft16Regular } from "@fluentui/react-icons/headless/svg/branch-request-draft";
import { Briefcase16Regular } from "@fluentui/react-icons/headless/svg/briefcase";
import { Bug16Regular } from "@fluentui/react-icons/headless/svg/bug";
import { Calendar16Regular } from "@fluentui/react-icons/headless/svg/calendar";
import {
  CalendarClock16Regular,
  CalendarClock20Filled,
  CalendarClock20Regular,
  CalendarClock24Regular,
  CalendarClock24Filled,
} from "@fluentui/react-icons/headless/svg/calendar-clock";
import { Camera16Regular } from "@fluentui/react-icons/headless/svg/camera";
import {
  Chat12Regular,
  Chat16Regular,
  Chat24Regular,
  Chat24Filled,
} from "@fluentui/react-icons/headless/svg/chat";
import { ChatAdd16Regular } from "@fluentui/react-icons/headless/svg/chat-add";
import { ChatMultiple16Regular } from "@fluentui/react-icons/headless/svg/chat-multiple";
import {
  CheckboxChecked16Regular,
  CheckboxChecked20Filled,
  CheckboxChecked20Regular,
  CheckboxChecked24Regular,
  CheckboxChecked24Filled,
} from "@fluentui/react-icons/headless/svg/checkbox-checked";
import {
  Checkmark12Filled,
  Checkmark12Regular,
  Checkmark16Filled,
  Checkmark16Regular,
} from "@fluentui/react-icons/headless/svg/checkmark";
import {
  CheckmarkCircle12Regular,
  CheckmarkCircle16Regular,
  CheckmarkCircle20Regular,
} from "@fluentui/react-icons/headless/svg/checkmark-circle";
import {
  ChevronDown12Regular,
  ChevronDown16Regular,
} from "@fluentui/react-icons/headless/svg/chevron-down";
import { ChevronDownUp16Regular } from "@fluentui/react-icons/headless/svg/chevron-down-up";
import { ChevronLeft16Regular } from "@fluentui/react-icons/headless/svg/chevron-left";
import {
  ChevronRight12Regular,
  ChevronRight16Regular,
} from "@fluentui/react-icons/headless/svg/chevron-right";
import { ChevronUp16Regular } from "@fluentui/react-icons/headless/svg/chevron-up";
import { ChevronUpDown16Regular } from "@fluentui/react-icons/headless/svg/chevron-up-down";
import { Circle12Regular, Circle16Regular } from "@fluentui/react-icons/headless/svg/circle";
import { CircleHint16Regular } from "@fluentui/react-icons/headless/svg/circle-hint";
import { CircleOff16Regular } from "@fluentui/react-icons/headless/svg/circle-off";
import { ClipboardCheckmark16Regular } from "@fluentui/react-icons/headless/svg/clipboard-checkmark";
import { ClipboardTask16Regular } from "@fluentui/react-icons/headless/svg/clipboard-task";
import { Clock12Regular, Clock16Regular } from "@fluentui/react-icons/headless/svg/clock";
import { ClockAlarm16Regular } from "@fluentui/react-icons/headless/svg/clock-alarm";
import { ClockPause16Regular } from "@fluentui/react-icons/headless/svg/clock-pause";
import { Cloud16Regular } from "@fluentui/react-icons/headless/svg/cloud";
import { CloudOff16Regular } from "@fluentui/react-icons/headless/svg/cloud-off";
import {
  Code16Regular,
  Code24Regular,
  Code24Filled,
} from "@fluentui/react-icons/headless/svg/code";
import { CodeBlock16Regular } from "@fluentui/react-icons/headless/svg/code-block";
import { CodeJs16Regular } from "@fluentui/react-icons/headless/svg/code-js";
import { CodeTs16Regular } from "@fluentui/react-icons/headless/svg/code-ts";
import { Color16Regular } from "@fluentui/react-icons/headless/svg/color";
import { Comment16Regular } from "@fluentui/react-icons/headless/svg/comment";
import {
  CompassNorthwest16Regular,
  CompassNorthwest20Regular,
  CompassNorthwest20Filled,
} from "@fluentui/react-icons/headless/svg/compass-northwest";
import {
  Compose16Regular,
  Compose20Filled,
  Compose20Regular,
  Compose24Regular,
  Compose24Filled,
} from "@fluentui/react-icons/headless/svg/compose";
import { Connector16Regular } from "@fluentui/react-icons/headless/svg/connector";
import { Copy16Regular } from "@fluentui/react-icons/headless/svg/copy";
import { Cursor16Regular } from "@fluentui/react-icons/headless/svg/cursor";
import { CursorHover16Regular } from "@fluentui/react-icons/headless/svg/cursor-hover";
import {
  DataBarVertical16Regular,
  DataBarVertical20Regular,
  DataBarVertical24Regular,
} from "@fluentui/react-icons/headless/svg/data-bar-vertical";
import { DataBarVerticalAscending16Regular } from "@fluentui/react-icons/headless/svg/data-bar-vertical-ascending";
import { DataLine16Regular } from "@fluentui/react-icons/headless/svg/data-line";
import { Database16Regular } from "@fluentui/react-icons/headless/svg/database";
import { Delete12Regular, Delete16Regular } from "@fluentui/react-icons/headless/svg/delete";
import { Desktop16Regular } from "@fluentui/react-icons/headless/svg/desktop";
import {
  DesktopCursor16Regular,
  DesktopCursor20Regular,
} from "@fluentui/react-icons/headless/svg/desktop-cursor";
import { DeveloperBoard16Regular } from "@fluentui/react-icons/headless/svg/developer-board";
import { Dismiss12Regular, Dismiss16Regular } from "@fluentui/react-icons/headless/svg/dismiss";
import {
  DismissCircle12Regular,
  DismissCircle16Regular,
} from "@fluentui/react-icons/headless/svg/dismiss-circle";
import { Document16Regular } from "@fluentui/react-icons/headless/svg/document";
import { DocumentArrowDown16Regular } from "@fluentui/react-icons/headless/svg/document-arrow-down";
import { DocumentCopy16Regular } from "@fluentui/react-icons/headless/svg/document-copy";
import { DocumentCss16Regular } from "@fluentui/react-icons/headless/svg/document-css";
import { DocumentMultiple16Regular } from "@fluentui/react-icons/headless/svg/document-multiple";
import { DocumentSearch16Regular } from "@fluentui/react-icons/headless/svg/document-search";
import { DocumentTable16Regular } from "@fluentui/react-icons/headless/svg/document-table";
import { DocumentText16Regular } from "@fluentui/react-icons/headless/svg/document-text";
import { Drafts16Regular } from "@fluentui/react-icons/headless/svg/drafts";
import { Edit16Regular } from "@fluentui/react-icons/headless/svg/edit";
import { ErrorCircle16Regular } from "@fluentui/react-icons/headless/svg/error-circle";
import { Eye12Regular, Eye16Regular } from "@fluentui/react-icons/headless/svg/eye";
import { EyeOff16Regular } from "@fluentui/react-icons/headless/svg/eye-off";
import { Filter16Regular } from "@fluentui/react-icons/headless/svg/filter";
import { Flag16Regular } from "@fluentui/react-icons/headless/svg/flag";
import { Flash16Regular } from "@fluentui/react-icons/headless/svg/flash";
import { Flow16Regular } from "@fluentui/react-icons/headless/svg/flow";
import { Folder16Regular, Folder20Regular } from "@fluentui/react-icons/headless/svg/folder";
import {
  FolderAdd16Regular,
  FolderAdd20Regular,
} from "@fluentui/react-icons/headless/svg/folder-add";
import { FolderArrowRight16Regular } from "@fluentui/react-icons/headless/svg/folder-arrow-right";
import { FolderLink16Regular } from "@fluentui/react-icons/headless/svg/folder-link";
import { FolderList16Regular } from "@fluentui/react-icons/headless/svg/folder-list";
import {
  FolderMultiple16Regular,
  FolderMultiple20Filled,
  FolderMultiple20Regular,
  FolderMultiple24Regular,
  FolderMultiple24Filled,
} from "@fluentui/react-icons/headless/svg/folder-multiple";
import { FolderOpen16Regular } from "@fluentui/react-icons/headless/svg/folder-open";
import { FolderSync16Regular } from "@fluentui/react-icons/headless/svg/folder-sync";
import { FullScreenMaximize16Regular } from "@fluentui/react-icons/headless/svg/full-screen-maximize";
import { FullScreenMinimize16Regular } from "@fluentui/react-icons/headless/svg/full-screen-minimize";
import { Gauge16Regular } from "@fluentui/react-icons/headless/svg/gauge";
import { Globe12Regular, Globe16Regular } from "@fluentui/react-icons/headless/svg/globe";
import { Grid16Regular } from "@fluentui/react-icons/headless/svg/grid";
import { HandLeft16Regular } from "@fluentui/react-icons/headless/svg/hand-left";
import { Handshake16Regular } from "@fluentui/react-icons/headless/svg/handshake";
import { HatGraduation16Regular } from "@fluentui/react-icons/headless/svg/hat-graduation";
import { Hexagon16Regular } from "@fluentui/react-icons/headless/svg/hexagon";
import { History16Regular } from "@fluentui/react-icons/headless/svg/history";
import {
  Home12Regular,
  Home16Regular,
  Home20Filled,
  Home20Regular,
  Home24Regular,
  Home24Filled,
} from "@fluentui/react-icons/headless/svg/home";
import { Image16Regular } from "@fluentui/react-icons/headless/svg/image";
import { ImageAdd20Regular } from "@fluentui/react-icons/headless/svg/image-add";
import {
  ImageMultiple16Regular,
  ImageMultiple20Filled,
  ImageMultiple20Regular,
  ImageMultiple24Regular,
  ImageMultiple24Filled,
} from "@fluentui/react-icons/headless/svg/image-multiple";
import { Info16Regular } from "@fluentui/react-icons/headless/svg/info";
import { Key16Regular } from "@fluentui/react-icons/headless/svg/key";
import { Keyboard16Regular } from "@fluentui/react-icons/headless/svg/keyboard";
import { LayoutColumnTwo16Regular } from "@fluentui/react-icons/headless/svg/layout-column-two";
import { LayoutRowTwo16Regular } from "@fluentui/react-icons/headless/svg/layout-row-two";
import { Link12Regular, Link16Regular } from "@fluentui/react-icons/headless/svg/link";
import { Live16Regular } from "@fluentui/react-icons/headless/svg/live";
import {
  LockClosed12Regular,
  LockClosed16Regular,
} from "@fluentui/react-icons/headless/svg/lock-closed";
import { Mail16Regular } from "@fluentui/react-icons/headless/svg/mail";
import {
  MailInbox16Regular,
  MailInbox20Filled,
  MailInbox20Regular,
  MailInbox24Regular,
  MailInbox24Filled,
} from "@fluentui/react-icons/headless/svg/mail-inbox";
import { MailRead16Regular } from "@fluentui/react-icons/headless/svg/mail-read";
import { Merge16Regular } from "@fluentui/react-icons/headless/svg/merge";
import { Mic16Regular } from "@fluentui/react-icons/headless/svg/mic";
import {
  MoreHorizontal16Regular,
  MoreHorizontal20Filled,
  MoreHorizontal20Regular,
  MoreHorizontal24Regular,
  MoreHorizontal24Filled,
} from "@fluentui/react-icons/headless/svg/more-horizontal";
import { Navigation16Regular } from "@fluentui/react-icons/headless/svg/navigation";
import { Next16Regular } from "@fluentui/react-icons/headless/svg/next";
import { Notepad12Regular, Notepad16Regular } from "@fluentui/react-icons/headless/svg/notepad";
import { NumberSymbol16Regular } from "@fluentui/react-icons/headless/svg/number-symbol";
import { Open12Regular, Open16Regular } from "@fluentui/react-icons/headless/svg/open";
import { Options16Regular } from "@fluentui/react-icons/headless/svg/options";
import {
  Organization12Regular,
  Organization16Regular,
  Organization20Regular,
} from "@fluentui/react-icons/headless/svg/organization";
import { PanelLeft16Regular } from "@fluentui/react-icons/headless/svg/panel-left";
import { PanelLeftContract16Regular } from "@fluentui/react-icons/headless/svg/panel-left-contract";
import { PanelLeftExpand16Regular } from "@fluentui/react-icons/headless/svg/panel-left-expand";
import { PanelRight16Regular } from "@fluentui/react-icons/headless/svg/panel-right";
import { Pause16Regular } from "@fluentui/react-icons/headless/svg/pause";
import {
  PauseCircle12Regular,
  PauseCircle16Regular,
} from "@fluentui/react-icons/headless/svg/pause-circle";
import { Pen16Regular } from "@fluentui/react-icons/headless/svg/pen";
import { People16Regular } from "@fluentui/react-icons/headless/svg/people";
import { Person16Regular, Person20Regular } from "@fluentui/react-icons/headless/svg/person";
import { PersonSettings16Regular } from "@fluentui/react-icons/headless/svg/person-settings";
import { Phone16Regular } from "@fluentui/react-icons/headless/svg/phone";
import { PictureInPicture16Regular } from "@fluentui/react-icons/headless/svg/picture-in-picture";
import { Pin12Regular, Pin16Regular } from "@fluentui/react-icons/headless/svg/pin";
import { PinOff16Regular } from "@fluentui/react-icons/headless/svg/pin-off";
import { Play12Regular, Play16Regular } from "@fluentui/react-icons/headless/svg/play";
import { PlayCircle16Regular } from "@fluentui/react-icons/headless/svg/play-circle";
import { PlugConnected16Regular } from "@fluentui/react-icons/headless/svg/plug-connected";
import {
  PlugDisconnected16Regular,
  PlugDisconnected20Regular,
  PlugDisconnected20Filled,
} from "@fluentui/react-icons/headless/svg/plug-disconnected";
import { Prohibited16Regular } from "@fluentui/react-icons/headless/svg/prohibited";
import {
  PuzzlePiece16Regular,
  PuzzlePiece20Filled,
  PuzzlePiece20Regular,
  PuzzlePiece24Regular,
  PuzzlePiece24Filled,
} from "@fluentui/react-icons/headless/svg/puzzle-piece";
import {
  QuestionCircle12Regular,
  QuestionCircle16Regular,
  QuestionCircle20Regular,
  QuestionCircle20Filled,
  QuestionCircle24Regular,
  QuestionCircle24Filled,
} from "@fluentui/react-icons/headless/svg/question-circle";
import { ReOrderDotsVertical16Regular } from "@fluentui/react-icons/headless/svg/re-order-dots-vertical";
import {
  Record12Regular,
  Record16Regular,
  Record20Filled,
  Record20Regular,
} from "@fluentui/react-icons/headless/svg/record";
import { Rename16Regular } from "@fluentui/react-icons/headless/svg/rename";
import { Rocket16Regular } from "@fluentui/react-icons/headless/svg/rocket";
import { Save16Regular } from "@fluentui/react-icons/headless/svg/save";
import { Search16Regular, Search20Regular } from "@fluentui/react-icons/headless/svg/search";
import {
  Server12Regular,
  Server16Regular,
  Server20Regular,
} from "@fluentui/react-icons/headless/svg/server";
import {
  Settings16Regular,
  Settings20Filled,
  Settings20Regular,
  Settings24Regular,
  Settings24Filled,
} from "@fluentui/react-icons/headless/svg/settings";
import { Share16Regular } from "@fluentui/react-icons/headless/svg/share";
import { Shield12Regular, Shield16Regular } from "@fluentui/react-icons/headless/svg/shield";
import { ShieldDismiss16Regular } from "@fluentui/react-icons/headless/svg/shield-dismiss";
import { ShieldError16Regular } from "@fluentui/react-icons/headless/svg/shield-error";
import { ShieldQuestion16Regular } from "@fluentui/react-icons/headless/svg/shield-question";
import {
  ShieldTask16Regular,
  ShieldTask20Regular,
} from "@fluentui/react-icons/headless/svg/shield-task";
import {
  SlashForward12Regular,
  SlashForward16Regular,
} from "@fluentui/react-icons/headless/svg/slash-forward";
import { Sparkle12Regular, Sparkle16Regular } from "@fluentui/react-icons/headless/svg/sparkle";
import { Speaker116Regular, Speaker216Regular } from "@fluentui/react-icons/headless/svg/speaker";
import { SpinnerIos16Regular } from "@fluentui/react-icons/headless/svg/spinner-ios";
import { Square12Regular, Square16Regular } from "@fluentui/react-icons/headless/svg/square";
import { SquareHint16Regular } from "@fluentui/react-icons/headless/svg/square-hint";
import {
  Stack16Regular,
  Stack20Filled,
  Stack20Regular,
  Stack24Regular,
  Stack24Filled,
} from "@fluentui/react-icons/headless/svg/stack";
import { Star16Filled, Star16Regular } from "@fluentui/react-icons/headless/svg/star";
import { Stop16Filled, Stop16Regular } from "@fluentui/react-icons/headless/svg/stop";
import { Subtract12Regular, Subtract16Regular } from "@fluentui/react-icons/headless/svg/subtract";
import { Tablet16Regular } from "@fluentui/react-icons/headless/svg/tablet";
import { Target16Regular } from "@fluentui/react-icons/headless/svg/target";
import { TaskListSquareLtr16Regular } from "@fluentui/react-icons/headless/svg/task-list-square-ltr";
import { TextBulletList16Regular } from "@fluentui/react-icons/headless/svg/text-bullet-list";
import { TextBulletListSquare16Regular } from "@fluentui/react-icons/headless/svg/text-bullet-list-square";
import {
  TextBulletListTree16Filled,
  TextBulletListTree16Regular,
} from "@fluentui/react-icons/headless/svg/text-bullet-list-tree";
import { TextCollapse16Regular } from "@fluentui/react-icons/headless/svg/text-collapse";
import { TextQuote16Regular } from "@fluentui/react-icons/headless/svg/text-quote";
import { TextT16Regular } from "@fluentui/react-icons/headless/svg/text-t";
import {
  TicketDiagonal16Regular,
  TicketDiagonal20Filled,
  TicketDiagonal20Regular,
  TicketDiagonal24Regular,
  TicketDiagonal24Filled,
} from "@fluentui/react-icons/headless/svg/ticket-diagonal";
import { Timer16Regular } from "@fluentui/react-icons/headless/svg/timer";
import { VehicleTruckProfile16Regular } from "@fluentui/react-icons/headless/svg/vehicle-truck-profile";
import { Video16Regular } from "@fluentui/react-icons/headless/svg/video";
import { Warning12Regular, Warning16Regular } from "@fluentui/react-icons/headless/svg/warning";
import { Window16Regular, Window20Regular } from "@fluentui/react-icons/headless/svg/window";
import { WindowApps16Regular } from "@fluentui/react-icons/headless/svg/window-apps";
import { WindowConsole20Regular } from "@fluentui/react-icons/headless/svg/window-console";
import { Wrench16Regular } from "@fluentui/react-icons/headless/svg/wrench";

export const Activity = /* @__PURE__ */ makeIcon("activity", {
  16: DataLine16Regular,
});
export const AlarmClock = /* @__PURE__ */ makeIcon("alarm-clock", {
  16: ClockAlarm16Regular,
});
export const AppWindow = /* @__PURE__ */ makeIcon("app-window", {
  16: Window16Regular,
  20: Window20Regular,
});
export const Archive = /* @__PURE__ */ makeIcon("archive", {
  16: Archive16Regular,
  20: Archive20Regular,
});
export const ArrowDown = /* @__PURE__ */ makeIcon("arrow-down", {
  12: ArrowDown12Regular,
  16: ArrowDown16Regular,
});
export const ArrowDownRight = /* @__PURE__ */ makeIcon("arrow-down-right", {
  16: ArrowDownRight16Regular,
});
export const ArrowLeft = /* @__PURE__ */ makeIcon("arrow-left", {
  12: ArrowLeft12Regular,
  16: ArrowLeft16Regular,
});
export const ArrowLeftRight = /* @__PURE__ */ makeIcon("arrow-left-right", {
  16: ArrowSwap16Regular,
});
export const ArrowRight = /* @__PURE__ */ makeIcon("arrow-right", {
  12: ArrowRight12Regular,
  16: ArrowRight16Regular,
});
export const ArrowUp = /* @__PURE__ */ makeIcon("arrow-up", {
  12: ArrowUp12Regular,
  16: ArrowUp16Regular,
});
export const ArrowUpDown = /* @__PURE__ */ makeIcon("arrow-up-down", {
  16: ArrowSort16Regular,
});
export const ArrowUpRight = /* @__PURE__ */ makeIcon("arrow-up-right", {
  12: ArrowUpRight12Regular,
  16: ArrowUpRight16Regular,
});
export const Ban = /* @__PURE__ */ makeIcon("ban", {
  16: Prohibited16Regular,
});
export const Bell = /* @__PURE__ */ makeIcon("bell", { 16: Alert16Regular });
export const BellRing = /* @__PURE__ */ makeIcon("bell-ring", {
  16: AlertOn16Regular,
});
export const BookOpen = /* @__PURE__ */ makeIcon("book-open", {
  16: BookOpen16Regular,
  20: BookOpen20Regular,
});
export const Bot = /* @__PURE__ */ makeIcon(
  "bot",
  { 12: Bot12Regular, 16: Bot16Regular, 20: Bot20Regular, 24: Bot24Regular },
  { 20: Bot20Filled, 24: Bot24Filled },
);
export const BotSparkle = /* @__PURE__ */ makeIcon(
  "bot-sparkle",
  { 16: BotSparkle16Regular, 20: BotSparkle20Regular, 24: BotSparkle24Regular },
  { 24: BotSparkle24Filled },
);
export const Box = /* @__PURE__ */ makeIcon("box", { 16: Box16Regular });
export const Braces = /* @__PURE__ */ makeIcon("braces", { 16: Braces16Regular });
export const Brain = /* @__PURE__ */ makeIcon("brain", { 16: Brain16Regular });
export const Briefcase = /* @__PURE__ */ makeIcon("briefcase", {
  16: Briefcase16Regular,
});
export const Bug = /* @__PURE__ */ makeIcon("bug", { 16: Bug16Regular });
export const Calendar = /* @__PURE__ */ makeIcon("calendar", {
  16: Calendar16Regular,
});
export const CalendarClock = /* @__PURE__ */ makeIcon(
  "calendar-clock",
  { 16: CalendarClock16Regular, 20: CalendarClock20Regular, 24: CalendarClock24Regular },
  { 20: CalendarClock20Filled, 24: CalendarClock24Filled },
);
export const Camera = /* @__PURE__ */ makeIcon("camera", {
  16: Camera16Regular,
});
export const ChartNoAxesColumn = /* @__PURE__ */ makeIcon("chart-no-axes-column", {
  16: DataBarVertical16Regular,
  20: DataBarVertical20Regular,
  24: DataBarVertical24Regular,
});
export const ChartNoAxesColumnIncreasing = /* @__PURE__ */ makeIcon(
  "chart-no-axes-column-increasing",
  { 16: DataBarVerticalAscending16Regular },
);
export const Check = /* @__PURE__ */ makeIcon(
  "check",
  { 12: Checkmark12Regular, 16: Checkmark16Regular },
  { 12: Checkmark12Filled, 16: Checkmark16Filled },
);
export const ChevronDown = /* @__PURE__ */ makeIcon("chevron-down", {
  12: ChevronDown12Regular,
  16: ChevronDown16Regular,
});
export const ChevronLeft = /* @__PURE__ */ makeIcon("chevron-left", {
  16: ChevronLeft16Regular,
});
export const ChevronRight = /* @__PURE__ */ makeIcon("chevron-right", {
  12: ChevronRight12Regular,
  16: ChevronRight16Regular,
});
export const ChevronUp = /* @__PURE__ */ makeIcon("chevron-up", {
  16: ChevronUp16Regular,
});
export const ChevronsDownUp = /* @__PURE__ */ makeIcon("chevrons-down-up", {
  16: ChevronDownUp16Regular,
});
export const ChevronsUpDown = /* @__PURE__ */ makeIcon("chevrons-up-down", {
  16: ChevronUpDown16Regular,
});
export const Circle = /* @__PURE__ */ makeIcon("circle", {
  12: Circle12Regular,
  16: Circle16Regular,
});
export const CircleAlert = /* @__PURE__ */ makeIcon("circle-alert", {
  16: ErrorCircle16Regular,
});
export const CircleCheck = /* @__PURE__ */ makeIcon("circle-check", {
  12: CheckmarkCircle12Regular,
  16: CheckmarkCircle16Regular,
  20: CheckmarkCircle20Regular,
});
export const CircleDashed = /* @__PURE__ */ makeIcon("circle-dashed", {
  16: CircleHint16Regular,
});
export const CircleDot = /* @__PURE__ */ makeIcon("circle-dot", {
  12: Record12Regular,
  16: Record16Regular,
});
export const CircleHelp = /* @__PURE__ */ makeIcon(
  "circle-help",
  {
    12: QuestionCircle12Regular,
    16: QuestionCircle16Regular,
    20: QuestionCircle20Regular,
    24: QuestionCircle24Regular,
  },
  { 20: QuestionCircle20Filled, 24: QuestionCircle24Filled },
);
export const CirclePause = /* @__PURE__ */ makeIcon("circle-pause", {
  12: PauseCircle12Regular,
  16: PauseCircle16Regular,
});
export const CirclePlay = /* @__PURE__ */ makeIcon("circle-play", { 16: PlayCircle16Regular });
export const CircleSlash = /* @__PURE__ */ makeIcon("circle-slash", {
  16: CircleOff16Regular,
});
export const CircleX = /* @__PURE__ */ makeIcon("circle-x", {
  12: DismissCircle12Regular,
  16: DismissCircle16Regular,
});
export const ClipboardCheck = /* @__PURE__ */ makeIcon("clipboard-check", {
  16: ClipboardCheckmark16Regular,
});
export const Clock = /* @__PURE__ */ makeIcon("clock", {
  12: Clock12Regular,
  16: Clock16Regular,
});
export const ClockFading = /* @__PURE__ */ makeIcon("clock-fading", {
  16: ClockPause16Regular,
});
export const Cloud = /* @__PURE__ */ makeIcon("cloud", { 16: Cloud16Regular });
export const CloudOff = /* @__PURE__ */ makeIcon("cloud-off", {
  16: CloudOff16Regular,
});
export const Code = /* @__PURE__ */ makeIcon(
  "code",
  { 16: Code16Regular, 24: Code24Regular },
  { 24: Code24Filled },
);
export const CodeJs = /* @__PURE__ */ makeIcon("code-js", { 16: CodeJs16Regular });
export const CodeTs = /* @__PURE__ */ makeIcon("code-ts", { 16: CodeTs16Regular });
export const Compass = /* @__PURE__ */ makeIcon(
  "compass",
  { 16: CompassNorthwest16Regular, 20: CompassNorthwest20Regular },
  { 20: CompassNorthwest20Filled },
);
export const Copy = /* @__PURE__ */ makeIcon("copy", { 16: Copy16Regular });
export const CornerUpLeft = /* @__PURE__ */ makeIcon("corner-up-left", {
  16: ArrowReply16Regular,
});
export const Cpu = /* @__PURE__ */ makeIcon("cpu", {
  16: DeveloperBoard16Regular,
});
export const Database = /* @__PURE__ */ makeIcon("database", {
  16: Database16Regular,
});
export const Download = /* @__PURE__ */ makeIcon("download", {
  16: ArrowDownload16Regular,
});
// The Environment button in a thread's header and the side panel's Environment
// tab: the list in a square, what the panel is, a card of short rows
// (maintainer decision, 2026-12-20). The tower (HostTower) stays the computer
// (maintainer decision, 2026-12-10). The toolbox drawn here first held a
// handle, a latch and a belt in twelve pixels and read as a smudge beside the
// two panel toggles.
export const EnvironmentCard = /* @__PURE__ */ makeIcon("environment-card", {
  16: TextBulletListSquare16Regular,
});
export const Ellipsis = /* @__PURE__ */ makeIcon(
  "ellipsis",
  { 16: MoreHorizontal16Regular, 20: MoreHorizontal20Regular, 24: MoreHorizontal24Regular },
  { 20: MoreHorizontal20Filled, 24: MoreHorizontal24Filled },
);
export const ExternalLink = /* @__PURE__ */ makeIcon("external-link", {
  12: Open12Regular,
  16: Open16Regular,
});
export const Eye = /* @__PURE__ */ makeIcon("eye", { 12: Eye12Regular, 16: Eye16Regular });
export const EyeOff = /* @__PURE__ */ makeIcon("eye-off", {
  16: EyeOff16Regular,
});
export const File = /* @__PURE__ */ makeIcon("file", {
  16: Document16Regular,
});
export const FileCss = /* @__PURE__ */ makeIcon("file-css", {
  16: DocumentCss16Regular,
});
export const FileDown = /* @__PURE__ */ makeIcon("file-down", {
  16: DocumentArrowDown16Regular,
});
export const FileSearch = /* @__PURE__ */ makeIcon("file-search", {
  16: DocumentSearch16Regular,
});
export const FileSpreadsheet = /* @__PURE__ */ makeIcon("file-spreadsheet", {
  16: DocumentTable16Regular,
});
export const FileStack = /* @__PURE__ */ makeIcon("file-stack", {
  16: DocumentMultiple16Regular,
});
export const FileText = /* @__PURE__ */ makeIcon("file-text", {
  16: DocumentText16Regular,
});
export const Files = /* @__PURE__ */ makeIcon("files", {
  16: DocumentCopy16Regular,
});
export const Filter = /* @__PURE__ */ makeIcon("filter", {
  16: Filter16Regular,
});
export const Flag = /* @__PURE__ */ makeIcon("flag", { 16: Flag16Regular });
export const FlaskConical = /* @__PURE__ */ makeIcon("flask-conical", {
  16: Beaker16Regular,
});
export const Folder = /* @__PURE__ */ makeIcon("folder", {
  16: Folder16Regular,
  20: Folder20Regular,
});
export const FolderInput = /* @__PURE__ */ makeIcon("folder-input", {
  16: FolderArrowRight16Regular,
});
export const FolderOpen = /* @__PURE__ */ makeIcon("folder-open", { 16: FolderOpen16Regular });
export const FolderPlus = /* @__PURE__ */ makeIcon("folder-plus", {
  16: FolderAdd16Regular,
  20: FolderAdd20Regular,
});
export const FolderSync = /* @__PURE__ */ makeIcon("folder-sync", {
  16: FolderSync16Regular,
});
export const FolderTree = /* @__PURE__ */ makeIcon("folder-tree", {
  16: FolderList16Regular,
});
export const Folders = /* @__PURE__ */ makeIcon(
  "folders",
  { 16: FolderMultiple16Regular, 20: FolderMultiple20Regular, 24: FolderMultiple24Regular },
  { 20: FolderMultiple20Filled, 24: FolderMultiple24Filled },
);
export const Forward = /* @__PURE__ */ makeIcon("forward", {
  16: ArrowForward16Regular,
});
export const Gauge = /* @__PURE__ */ makeIcon("gauge", { 16: Gauge16Regular });
export const GitBranch = /* @__PURE__ */ makeIcon("git-branch", {
  16: Branch16Regular,
});
export const GitFork = /* @__PURE__ */ makeIcon("git-fork", {
  16: BranchFork16Regular,
});
export const GitMerge = /* @__PURE__ */ makeIcon("git-merge", {
  16: Merge16Regular,
});
export const GitPullRequest = /* @__PURE__ */ makeIcon(
  "git-pull-request",
  { 16: BranchRequest16Regular, 20: BranchRequest20Regular, 24: PullRequest24Fitted },
  { 20: BranchRequest20Filled, 24: PullRequest24FittedFilled },
);
export const GitPullRequestClosed = /* @__PURE__ */ makeIcon("git-pull-request-closed", {
  16: BranchRequestClosed16Regular,
});
export const GitPullRequestDraft = /* @__PURE__ */ makeIcon("git-pull-request-draft", {
  16: BranchRequestDraft16Regular,
});
export const Globe = /* @__PURE__ */ makeIcon("globe", {
  12: Globe12Regular,
  16: Globe16Regular,
});
export const GraduationCap = /* @__PURE__ */ makeIcon("graduation-cap", {
  16: HatGraduation16Regular,
});
export const GripVertical = /* @__PURE__ */ makeIcon("grip-vertical", {
  16: ReOrderDotsVertical16Regular,
});
export const Hand = /* @__PURE__ */ makeIcon("hand", {
  16: HandLeft16Regular,
});
export const Handshake = /* @__PURE__ */ makeIcon("handshake", {
  16: Handshake16Regular,
});
export const Hash = /* @__PURE__ */ makeIcon("hash", {
  16: NumberSymbol16Regular,
});
export const Hexagon = /* @__PURE__ */ makeIcon("hexagon", {
  16: Hexagon16Regular,
});
export const History = /* @__PURE__ */ makeIcon("history", {
  16: History16Regular,
});
export const HostTower = /* @__PURE__ */ makeIcon("host-tower", {
  12: Server12Regular,
  16: Server16Regular,
  20: Server20Regular,
});
export const House = /* @__PURE__ */ makeIcon(
  "house",
  { 12: Home12Regular, 16: Home16Regular, 20: Home20Regular, 24: Home24Regular },
  { 20: Home20Filled, 24: Home24Filled },
);
export const Image = /* @__PURE__ */ makeIcon("image", { 16: Image16Regular });
export const ImagePlus = /* @__PURE__ */ makeIcon("image-plus", { 20: ImageAdd20Regular });
export const Images = /* @__PURE__ */ makeIcon(
  "images",
  { 16: ImageMultiple16Regular, 20: ImageMultiple20Regular, 24: ImageMultiple24Regular },
  { 20: ImageMultiple20Filled, 24: ImageMultiple24Filled },
);
export const Inbox = /* @__PURE__ */ makeIcon(
  "inbox",
  { 16: MailInbox16Regular, 20: MailInbox20Regular, 24: MailInbox24Regular },
  { 20: MailInbox20Filled, 24: MailInbox24Filled },
);
export const Info = /* @__PURE__ */ makeIcon("info", { 16: Info16Regular });
export const KeyRound = /* @__PURE__ */ makeIcon("key-round", {
  12: Key12Fitted,
  16: Key16Regular,
});
export const Keyboard = /* @__PURE__ */ makeIcon("keyboard", {
  16: Keyboard16Regular,
});
export const Layers = /* @__PURE__ */ makeIcon(
  "layers",
  { 16: Stack16Regular, 20: Stack20Regular, 24: Stack24Regular },
  { 20: Stack20Filled, 24: Stack24Filled },
);
export const LayoutGrid = /* @__PURE__ */ makeIcon("layout-grid", {
  16: Grid16Regular,
});
export const LayoutTemplate = /* @__PURE__ */ makeIcon("layout-template", {
  16: LayoutColumnTwo16Regular,
});
export const Lightning = /* @__PURE__ */ makeIcon("lightning", {
  16: Flash16Regular,
});
export const Link = /* @__PURE__ */ makeIcon("link", {
  12: Link12Regular,
  16: Link16Regular,
});
export const List = /* @__PURE__ */ makeIcon("list", {
  16: TextBulletList16Regular,
});
export const ListChecks = /* @__PURE__ */ makeIcon("list-checks", {
  16: TaskListSquareLtr16Regular,
});
export const ListCollapse = /* @__PURE__ */ makeIcon("list-collapse", {
  16: TextCollapse16Regular,
});
export const ListTodo = /* @__PURE__ */ makeIcon("list-todo", {
  16: ClipboardTask16Regular,
});
export const ListTree = /* @__PURE__ */ makeIcon(
  "list-tree",
  { 16: TextBulletListTree16Regular },
  { 16: TextBulletListTree16Filled },
);
export const LoaderCircle = /* @__PURE__ */ makeIcon("loader-circle", {
  16: SpinnerIos16Regular,
});
export const Lock = /* @__PURE__ */ makeIcon("lock", {
  12: LockClosed12Regular,
  16: LockClosed16Regular,
});
export const LogOut = /* @__PURE__ */ makeIcon("log-out", {
  16: ArrowExit16Regular,
});
export const Mail = /* @__PURE__ */ makeIcon("mail", { 16: Mail16Regular });
export const MailOpen = /* @__PURE__ */ makeIcon("mail-open", {
  16: MailRead16Regular,
});
export const Maximize = /* @__PURE__ */ makeIcon("maximize", {
  16: FullScreenMaximize16Regular,
});
export const Maximize2 = /* @__PURE__ */ makeIcon("maximize2", {
  16: ArrowMaximize16Regular,
});
export const Menu = /* @__PURE__ */ makeIcon("menu", {
  16: Navigation16Regular,
});
export const MessageCircle = /* @__PURE__ */ makeIcon("message-circle", {
  16: Comment16Regular,
});
export const MessageSquare = /* @__PURE__ */ makeIcon(
  "message-square",
  { 12: Chat12Regular, 16: Chat16Regular, 24: Chat24Regular },
  { 24: Chat24Filled },
);
export const MessageSquarePlus = /* @__PURE__ */ makeIcon("message-square-plus", {
  16: ChatAdd16Regular,
});
export const MessagesSquare = /* @__PURE__ */ makeIcon("messages-square", {
  16: ChatMultiple16Regular,
});
export const Mic = /* @__PURE__ */ makeIcon("mic", { 16: Mic16Regular });
export const Minimize = /* @__PURE__ */ makeIcon("minimize", {
  16: FullScreenMinimize16Regular,
});
export const Minimize2 = /* @__PURE__ */ makeIcon("minimize2", {
  16: ArrowMinimize16Regular,
});
export const Minus = /* @__PURE__ */ makeIcon("minus", {
  12: Subtract12Regular,
  16: Subtract16Regular,
});
export const Monitor = /* @__PURE__ */ makeIcon("monitor", {
  16: Desktop16Regular,
});
export const MonitorUp = /* @__PURE__ */ makeIcon("monitor-up", {
  16: DesktopCursor16Regular,
  20: DesktopCursor20Regular,
});
export const MousePointer2 = /* @__PURE__ */ makeIcon("mouse-pointer2", {
  16: Cursor16Regular,
});
export const MousePointerClick = /* @__PURE__ */ makeIcon("mouse-pointer-click", {
  16: CursorHover16Regular,
});
export const Network = /* @__PURE__ */ makeIcon("network", {
  12: Organization12Regular,
  16: Organization16Regular,
  20: Organization20Regular,
});
export const NotebookPen = /* @__PURE__ */ makeIcon("notebook-pen", {
  12: Notepad12Regular,
  16: Notepad16Regular,
});
// Content Octant did not write that a thread read: an arrow into a box. The
// globe means the web, and the mark also covers command output, issues and
// tool results.
export const OutsideContent = /* @__PURE__ */ makeIcon("outside-content", {
  16: ArrowImport16Regular,
});
export const Palette = /* @__PURE__ */ makeIcon("palette", {
  16: Color16Regular,
});
// The bottom-panel toggle, paired with PanelRight at 16: the family draws it
// at 20 only, so the drawing is fitted to the box.
export const PanelBottom = /* @__PURE__ */ makeIcon("panel-bottom", {
  16: PanelBottom16Fitted,
});
export const PanelLeft = /* @__PURE__ */ makeIcon("panel-left", {
  16: PanelLeft16Regular,
});
export const PanelLeftClose = /* @__PURE__ */ makeIcon("panel-left-close", {
  16: PanelLeftContract16Regular,
});
export const PanelLeftOpen = /* @__PURE__ */ makeIcon("panel-left-open", {
  16: PanelLeftExpand16Regular,
});
export const PanelRight = /* @__PURE__ */ makeIcon("panel-right", {
  16: PanelRight16Regular,
});
export const PanelsTopLeft = /* @__PURE__ */ makeIcon("panels-top-left", {
  16: WindowApps16Regular,
});
export const Paperclip = /* @__PURE__ */ makeIcon("paperclip", {
  12: Attach12Regular,
  16: Attach16Regular,
});
export const Pause = /* @__PURE__ */ makeIcon("pause", { 16: Pause16Regular });
export const PenLine = /* @__PURE__ */ makeIcon("pen-line", { 16: Pen16Regular });
export const Pencil = /* @__PURE__ */ makeIcon("pencil", { 16: Edit16Regular });
export const PencilLine = /* @__PURE__ */ makeIcon("pencil-line", {
  16: Drafts16Regular,
});
export const PictureInPicture2 = /* @__PURE__ */ makeIcon("picture-in-picture2", {
  16: PictureInPicture16Regular,
});
export const Pin = /* @__PURE__ */ makeIcon("pin", {
  12: Pin12Regular,
  16: Pin16Regular,
});
export const PinOff = /* @__PURE__ */ makeIcon("pin-off", {
  16: PinOff16Regular,
});
export const Play = /* @__PURE__ */ makeIcon("play", {
  12: Play12Regular,
  16: Play16Regular,
});
export const Plug = /* @__PURE__ */ makeIcon("plug", {
  16: PlugConnected16Regular,
});
export const Plus = /* @__PURE__ */ makeIcon("plus", {
  12: Add12Regular,
  16: Add16Regular,
});
export const Power = /* @__PURE__ */ makeIcon("power", { 16: Power16Fitted });
export const Puzzle = /* @__PURE__ */ makeIcon(
  "puzzle",
  { 16: PuzzlePiece16Regular, 20: PuzzlePiece20Regular, 24: PuzzlePiece24Regular },
  { 20: PuzzlePiece20Filled, 24: PuzzlePiece24Filled },
);
export const Quote = /* @__PURE__ */ makeIcon("quote", {
  16: TextQuote16Regular,
});
export const Radio = /* @__PURE__ */ makeIcon("radio", { 16: Live16Regular });
export const Redo2 = /* @__PURE__ */ makeIcon("redo2", {
  16: ArrowRedo16Regular,
});
export const RefreshCw = /* @__PURE__ */ makeIcon("refresh-cw", {
  16: ArrowSync16Regular,
});
export const Rename = /* @__PURE__ */ makeIcon("rename", {
  16: Rename16Regular,
});
export const ReviewDiff = /* @__PURE__ */ makeIcon("review-diff", {
  16: AddSubtractCircle16Regular,
});
export const Rocket = /* @__PURE__ */ makeIcon("rocket", {
  16: Rocket16Regular,
});
export const RotateCcw = /* @__PURE__ */ makeIcon("rotate-ccw", {
  12: ArrowCounterclockwise12Regular,
  16: ArrowCounterclockwise16Regular,
});
export const RotateCw = /* @__PURE__ */ makeIcon("rotate-cw", {
  12: ArrowClockwise12Regular,
  16: ArrowClockwise16Regular,
});
export const Route = /* @__PURE__ */ makeIcon("route", { 16: Flow16Regular });
export const Rows2 = /* @__PURE__ */ makeIcon("rows-2", {
  16: LayoutRowTwo16Regular,
});
export const Save = /* @__PURE__ */ makeIcon("save", { 16: Save16Regular });
export const Search = /* @__PURE__ */ makeIcon("search", {
  16: Search16Regular,
  20: Search20Regular,
});
export const Settings = /* @__PURE__ */ makeIcon(
  "settings",
  { 16: Settings16Regular, 20: Settings20Regular, 24: Settings24Regular },
  { 20: Settings20Filled, 24: Settings24Filled },
);
export const Share2 = /* @__PURE__ */ makeIcon("share2", {
  16: Share16Regular,
});
export const Shield = /* @__PURE__ */ makeIcon("shield", {
  12: Shield12Regular,
  16: Shield16Regular,
});
export const ShieldAlert = /* @__PURE__ */ makeIcon("shield-alert", {
  16: ShieldError16Regular,
});
export const ShieldCheck = /* @__PURE__ */ makeIcon("shield-check", {
  16: ShieldTask16Regular,
  20: ShieldTask20Regular,
});
export const ShieldQuestionMark = /* @__PURE__ */ makeIcon("shield-question-mark", {
  16: ShieldQuestion16Regular,
});
export const ShieldX = /* @__PURE__ */ makeIcon("shield-x", {
  16: ShieldDismiss16Regular,
});
export const SkipForward = /* @__PURE__ */ makeIcon("skip-forward", {
  16: Next16Regular,
});
export const Slash = /* @__PURE__ */ makeIcon("slash", {
  12: SlashForward12Regular,
  16: SlashForward16Regular,
});
export const SlidersHorizontal = /* @__PURE__ */ makeIcon("sliders-horizontal", {
  16: Options16Regular,
});
export const Smartphone = /* @__PURE__ */ makeIcon("smartphone", {
  16: Phone16Regular,
});
export const Sparkles = /* @__PURE__ */ makeIcon("sparkles", {
  12: Sparkle12Regular,
  16: Sparkle16Regular,
});
export const Square = /* @__PURE__ */ makeIcon("square", {
  12: Square12Regular,
  16: Square16Regular,
});
export const SquareCheck = /* @__PURE__ */ makeIcon(
  "square-check",
  { 16: CheckboxChecked16Regular, 20: CheckboxChecked20Regular, 24: CheckboxChecked24Regular },
  { 20: CheckboxChecked20Filled, 24: CheckboxChecked24Filled },
);
export const SquareCode = /* @__PURE__ */ makeIcon("square-code", {
  16: CodeBlock16Regular,
});
export const SquareDashed = /* @__PURE__ */ makeIcon("square-dashed", {
  16: SquareHint16Regular,
});
export const SquareKanban = /* @__PURE__ */ makeIcon(
  "square-kanban",
  { 16: Board16Regular, 20: Board20Regular, 24: Board24Regular },
  { 20: Board20Filled, 24: Board24Filled },
);
export const SquarePen = /* @__PURE__ */ makeIcon(
  "square-pen",
  { 16: Compose16Regular, 20: Compose20Regular, 24: Compose24Regular },
  { 20: Compose20Filled, 24: Compose24Filled },
);
export const Star = /* @__PURE__ */ makeIcon("star", { 16: Star16Regular }, { 16: Star16Filled });
export const Stop = /* @__PURE__ */ makeIcon("stop", { 16: Stop16Regular }, { 16: Stop16Filled });
export const Tablet = /* @__PURE__ */ makeIcon("tablet", {
  16: Tablet16Regular,
});
export const Target = /* @__PURE__ */ makeIcon("target", {
  16: Target16Regular,
});
export const Terminal = /* @__PURE__ */ makeIcon("terminal", {
  16: Terminal16Fitted,
  20: WindowConsole20Regular,
});
/**
 * The issue mark, a ring around a dot: the open issue's glyph, which the
 * Issues list draws at 16 as CircleDot. On the rail it is a thin ring with a
 * small dot (./fittedDrawings): the empty radio ring read as a status dot, and
 * the family's record mark as a record button among outline glyphs.
 */
export const Issue = /* @__PURE__ */ makeIcon(
  "issue",
  { 16: Issue16Fitted, 20: Record20Regular, 24: Issue24Fitted },
  { 20: Record20Filled, 24: Issue24FittedFilled },
);
export const Ticket = /* @__PURE__ */ makeIcon(
  "ticket",
  { 16: TicketDiagonal16Regular, 20: TicketDiagonal20Regular, 24: TicketDiagonal24Regular },
  { 20: TicketDiagonal20Filled, 24: TicketDiagonal24Filled },
);
export const Timer = /* @__PURE__ */ makeIcon("timer", { 16: Timer16Regular });
export const Trash2 = /* @__PURE__ */ makeIcon("trash2", {
  12: Delete12Regular,
  16: Delete16Regular,
});
export const TriangleAlert = /* @__PURE__ */ makeIcon("triangle-alert", {
  12: Warning12Regular,
  16: Warning16Regular,
});
export const Truck = /* @__PURE__ */ makeIcon("truck", {
  16: VehicleTruckProfile16Regular,
});
export const Type = /* @__PURE__ */ makeIcon("type", { 16: TextT16Regular });
export const Undo2 = /* @__PURE__ */ makeIcon("undo2", {
  16: ArrowUndo16Regular,
});
export const Unplug = /* @__PURE__ */ makeIcon(
  "unplug",
  { 16: PlugDisconnected16Regular, 20: PlugDisconnected20Regular },
  { 20: PlugDisconnected20Filled },
);
export const Upload = /* @__PURE__ */ makeIcon("upload", {
  16: ArrowUpload16Regular,
});
export const User = /* @__PURE__ */ makeIcon("user", { 16: Person16Regular, 20: Person20Regular });
export const UserRoundCog = /* @__PURE__ */ makeIcon("user-round-cog", {
  16: PersonSettings16Regular,
});
export const Users = /* @__PURE__ */ makeIcon("users", {
  16: People16Regular,
});
export const Video = /* @__PURE__ */ makeIcon("video", { 16: Video16Regular });
export const Volume1 = /* @__PURE__ */ makeIcon("volume1", {
  16: Speaker116Regular,
});
export const Volume2 = /* @__PURE__ */ makeIcon("volume2", {
  16: Speaker216Regular,
});
export const Webhook = /* @__PURE__ */ makeIcon("webhook", {
  16: Connector16Regular,
});
export const Worktree = /* @__PURE__ */ makeIcon("worktree", {
  16: FolderLink16Regular,
});
export const Wrench = /* @__PURE__ */ makeIcon("wrench", {
  16: Wrench16Regular,
});
export const X = /* @__PURE__ */ makeIcon("x", {
  12: Dismiss12Regular,
  16: Dismiss16Regular,
});

export type { IconComponent, IconDrawing, IconProps, IconSize, IconWeight } from "./makeIcon";
export { iconRegistration } from "./makeIcon";
