// The one icon module: every interface icon in the app is imported from here.
// Each export is a meaning, drawn from Fluent System Icons (MIT) through the
// package's headless per-glyph modules, which carry no styling runtime and no
// stylesheet. An export registers the sizes some surface draws it at; to draw
// it at another size the family draws, add that size's drawing to its record.
// The gaps the family leaves are in ./ownDrawings. See DESIGN.md Icons.
import { makeIcon } from "./makeIcon";
import {
  Commit16Own,
  Commit20Own,
  Key12Own,
  Power16Own,
  PullRequest24Own,
  PullRequest24OwnFilled,
  Terminal12Own,
  Terminal16Own,
} from "./ownDrawings";
import { Add12Regular, Add16Regular, Add20Regular } from "@fluentui/react-icons/headless/svg/add";
import {
  AddSubtractCircle16Regular,
  AddSubtractCircle20Regular,
} from "@fluentui/react-icons/headless/svg/add-subtract-circle";
import { Alert16Regular, Alert20Regular } from "@fluentui/react-icons/headless/svg/alert";
import { AlertOn16Regular, AlertOn20Regular } from "@fluentui/react-icons/headless/svg/alert-on";
import { Archive16Regular, Archive20Regular } from "@fluentui/react-icons/headless/svg/archive";
import {
  ArrowClockwise12Regular,
  ArrowClockwise16Regular,
  ArrowClockwise20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-clockwise";
import {
  ArrowCounterclockwise12Regular,
  ArrowCounterclockwise16Regular,
  ArrowCounterclockwise20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-counterclockwise";
import {
  ArrowDown12Regular,
  ArrowDown16Regular,
  ArrowDown20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-down";
import {
  ArrowDownRight16Regular,
  ArrowDownRight20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-down-right";
import {
  ArrowDownload16Regular,
  ArrowDownload20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-download";
import {
  ArrowExit16Regular,
  ArrowExit20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-exit";
import {
  ArrowForward16Regular,
  ArrowForward20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-forward";
import {
  ArrowLeft12Regular,
  ArrowLeft16Regular,
  ArrowLeft20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-left";
import {
  ArrowMaximize16Regular,
  ArrowMaximize20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-maximize";
import {
  ArrowMinimize16Regular,
  ArrowMinimize20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-minimize";
import {
  ArrowRedo16Regular,
  ArrowRedo20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-redo";
import {
  ArrowReply16Regular,
  ArrowReply20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-reply";
import {
  ArrowRight12Regular,
  ArrowRight16Regular,
  ArrowRight20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-right";
import {
  ArrowSort16Regular,
  ArrowSort20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-sort";
import {
  ArrowSwap16Regular,
  ArrowSwap20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-swap";
import {
  ArrowSync16Regular,
  ArrowSync20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-sync";
import {
  ArrowUndo16Regular,
  ArrowUndo20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-undo";
import {
  ArrowUp12Regular,
  ArrowUp16Regular,
  ArrowUp20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-up";
import {
  ArrowUpRight12Regular,
  ArrowUpRight16Regular,
  ArrowUpRight20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-up-right";
import {
  ArrowUpload16Regular,
  ArrowUpload20Regular,
} from "@fluentui/react-icons/headless/svg/arrow-upload";
import {
  Attach12Regular,
  Attach16Regular,
  Attach20Regular,
} from "@fluentui/react-icons/headless/svg/attach";
import { Beaker16Regular, Beaker20Regular } from "@fluentui/react-icons/headless/svg/beaker";
import {
  Board16Regular,
  Board20Regular,
  Board24Filled,
  Board24Regular,
} from "@fluentui/react-icons/headless/svg/board";
import { BookOpen16Regular, BookOpen20Regular } from "@fluentui/react-icons/headless/svg/book-open";
import {
  Bot12Regular,
  Bot16Regular,
  Bot20Regular,
  Bot24Filled,
  Bot24Regular,
} from "@fluentui/react-icons/headless/svg/bot";
import { Box16Regular, Box20Regular } from "@fluentui/react-icons/headless/svg/box";
import { Brain16Regular, Brain20Regular } from "@fluentui/react-icons/headless/svg/brain";
import { Branch16Regular, Branch20Regular } from "@fluentui/react-icons/headless/svg/branch";
import {
  BranchFork16Regular,
  BranchFork20Regular,
} from "@fluentui/react-icons/headless/svg/branch-fork";
import {
  BranchRequest16Regular,
  BranchRequest20Regular,
} from "@fluentui/react-icons/headless/svg/branch-request";
import {
  BranchRequestClosed16Regular,
  BranchRequestClosed20Regular,
} from "@fluentui/react-icons/headless/svg/branch-request-closed";
import {
  BranchRequestDraft16Regular,
  BranchRequestDraft20Regular,
} from "@fluentui/react-icons/headless/svg/branch-request-draft";
import {
  Briefcase16Regular,
  Briefcase20Regular,
} from "@fluentui/react-icons/headless/svg/briefcase";
import { Bug16Regular, Bug20Regular } from "@fluentui/react-icons/headless/svg/bug";
import { Calendar16Regular, Calendar20Regular } from "@fluentui/react-icons/headless/svg/calendar";
import {
  CalendarClock16Regular,
  CalendarClock20Regular,
  CalendarClock24Filled,
  CalendarClock24Regular,
} from "@fluentui/react-icons/headless/svg/calendar-clock";
import { Camera16Regular, Camera20Regular } from "@fluentui/react-icons/headless/svg/camera";
import {
  Chat12Regular,
  Chat16Regular,
  Chat20Regular,
  Chat24Filled,
  Chat24Regular,
} from "@fluentui/react-icons/headless/svg/chat";
import { ChatAdd16Regular, ChatAdd20Regular } from "@fluentui/react-icons/headless/svg/chat-add";
import {
  ChatMultiple16Regular,
  ChatMultiple20Regular,
} from "@fluentui/react-icons/headless/svg/chat-multiple";
import {
  CheckboxChecked16Regular,
  CheckboxChecked20Regular,
  CheckboxChecked24Filled,
  CheckboxChecked24Regular,
} from "@fluentui/react-icons/headless/svg/checkbox-checked";
import {
  Checkmark12Filled,
  Checkmark12Regular,
  Checkmark16Filled,
  Checkmark16Regular,
  Checkmark20Regular,
} from "@fluentui/react-icons/headless/svg/checkmark";
import {
  CheckmarkCircle12Regular,
  CheckmarkCircle16Regular,
  CheckmarkCircle20Regular,
  CheckmarkCircle24Filled,
  CheckmarkCircle24Regular,
} from "@fluentui/react-icons/headless/svg/checkmark-circle";
import {
  ChevronDown12Regular,
  ChevronDown16Regular,
  ChevronDown20Regular,
} from "@fluentui/react-icons/headless/svg/chevron-down";
import {
  ChevronDownUp16Regular,
  ChevronDownUp20Regular,
} from "@fluentui/react-icons/headless/svg/chevron-down-up";
import {
  ChevronLeft16Regular,
  ChevronLeft20Regular,
} from "@fluentui/react-icons/headless/svg/chevron-left";
import {
  ChevronRight12Regular,
  ChevronRight16Regular,
  ChevronRight20Regular,
} from "@fluentui/react-icons/headless/svg/chevron-right";
import {
  ChevronUp16Regular,
  ChevronUp20Regular,
} from "@fluentui/react-icons/headless/svg/chevron-up";
import {
  ChevronUpDown16Regular,
  ChevronUpDown20Regular,
} from "@fluentui/react-icons/headless/svg/chevron-up-down";
import {
  Circle12Regular,
  Circle16Regular,
  Circle20Regular,
} from "@fluentui/react-icons/headless/svg/circle";
import {
  CircleHint16Regular,
  CircleHint20Regular,
} from "@fluentui/react-icons/headless/svg/circle-hint";
import {
  CircleOff16Regular,
  CircleOff20Regular,
} from "@fluentui/react-icons/headless/svg/circle-off";
import {
  ClipboardCheckmark16Regular,
  ClipboardCheckmark20Regular,
} from "@fluentui/react-icons/headless/svg/clipboard-checkmark";
import {
  ClipboardTask16Regular,
  ClipboardTask20Regular,
} from "@fluentui/react-icons/headless/svg/clipboard-task";
import {
  Clock12Regular,
  Clock16Regular,
  Clock20Regular,
} from "@fluentui/react-icons/headless/svg/clock";
import {
  ClockAlarm16Regular,
  ClockAlarm20Regular,
} from "@fluentui/react-icons/headless/svg/clock-alarm";
import {
  ClockPause16Regular,
  ClockPause20Regular,
} from "@fluentui/react-icons/headless/svg/clock-pause";
import { Cloud16Regular, Cloud20Regular } from "@fluentui/react-icons/headless/svg/cloud";
import { CloudOff16Regular, CloudOff20Regular } from "@fluentui/react-icons/headless/svg/cloud-off";
import {
  Code16Regular,
  Code20Regular,
  Code24Filled,
  Code24Regular,
} from "@fluentui/react-icons/headless/svg/code";
import {
  CodeBlock16Regular,
  CodeBlock20Regular,
} from "@fluentui/react-icons/headless/svg/code-block";
import { Color16Regular, Color20Regular } from "@fluentui/react-icons/headless/svg/color";
import { Comment16Regular, Comment20Regular } from "@fluentui/react-icons/headless/svg/comment";
import {
  CompassNorthwest16Regular,
  CompassNorthwest20Regular,
  CompassNorthwest24Filled,
  CompassNorthwest24Regular,
} from "@fluentui/react-icons/headless/svg/compass-northwest";
import {
  Compose16Regular,
  Compose20Regular,
  Compose24Filled,
  Compose24Regular,
} from "@fluentui/react-icons/headless/svg/compose";
import {
  Connector16Regular,
  Connector20Regular,
} from "@fluentui/react-icons/headless/svg/connector";
import { Copy16Regular, Copy20Regular } from "@fluentui/react-icons/headless/svg/copy";
import { Cursor16Regular, Cursor20Regular } from "@fluentui/react-icons/headless/svg/cursor";
import {
  CursorHover16Regular,
  CursorHover20Regular,
} from "@fluentui/react-icons/headless/svg/cursor-hover";
import {
  DataBarVertical16Regular,
  DataBarVertical20Regular,
} from "@fluentui/react-icons/headless/svg/data-bar-vertical";
import {
  DataBarVerticalAscending16Regular,
  DataBarVerticalAscending20Regular,
} from "@fluentui/react-icons/headless/svg/data-bar-vertical-ascending";
import { DataLine16Regular, DataLine20Regular } from "@fluentui/react-icons/headless/svg/data-line";
import { Database16Regular, Database20Regular } from "@fluentui/react-icons/headless/svg/database";
import {
  Delete12Regular,
  Delete16Regular,
  Delete20Regular,
} from "@fluentui/react-icons/headless/svg/delete";
import { Desktop16Regular, Desktop20Regular } from "@fluentui/react-icons/headless/svg/desktop";
import {
  DesktopCursor16Regular,
  DesktopCursor20Regular,
} from "@fluentui/react-icons/headless/svg/desktop-cursor";
import {
  DeveloperBoard16Regular,
  DeveloperBoard20Regular,
} from "@fluentui/react-icons/headless/svg/developer-board";
import {
  Dismiss12Regular,
  Dismiss16Regular,
  Dismiss20Regular,
} from "@fluentui/react-icons/headless/svg/dismiss";
import {
  DismissCircle12Regular,
  DismissCircle16Regular,
  DismissCircle20Regular,
} from "@fluentui/react-icons/headless/svg/dismiss-circle";
import { Document16Regular, Document20Regular } from "@fluentui/react-icons/headless/svg/document";
import {
  DocumentArrowDown16Regular,
  DocumentArrowDown20Regular,
} from "@fluentui/react-icons/headless/svg/document-arrow-down";
import {
  DocumentCopy16Regular,
  DocumentCopy20Regular,
} from "@fluentui/react-icons/headless/svg/document-copy";
import {
  DocumentMultiple16Regular,
  DocumentMultiple20Regular,
} from "@fluentui/react-icons/headless/svg/document-multiple";
import {
  DocumentSearch16Regular,
  DocumentSearch20Regular,
} from "@fluentui/react-icons/headless/svg/document-search";
import {
  DocumentTable16Regular,
  DocumentTable20Regular,
} from "@fluentui/react-icons/headless/svg/document-table";
import {
  DocumentText16Regular,
  DocumentText20Regular,
} from "@fluentui/react-icons/headless/svg/document-text";
import { Drafts16Regular, Drafts20Regular } from "@fluentui/react-icons/headless/svg/drafts";
import { Edit16Regular, Edit20Regular } from "@fluentui/react-icons/headless/svg/edit";
import {
  ErrorCircle16Regular,
  ErrorCircle20Regular,
} from "@fluentui/react-icons/headless/svg/error-circle";
import {
  Eye12Regular,
  Eye16Regular,
  Eye20Regular,
  Eye24Filled,
  Eye24Regular,
} from "@fluentui/react-icons/headless/svg/eye";
import { EyeOff16Regular, EyeOff20Regular } from "@fluentui/react-icons/headless/svg/eye-off";
import { Filter16Regular, Filter20Regular } from "@fluentui/react-icons/headless/svg/filter";
import { Flag16Regular, Flag20Regular } from "@fluentui/react-icons/headless/svg/flag";
import { Flash16Regular, Flash20Regular } from "@fluentui/react-icons/headless/svg/flash";
import { Flow16Regular, Flow20Regular } from "@fluentui/react-icons/headless/svg/flow";
import { Folder16Regular, Folder20Regular } from "@fluentui/react-icons/headless/svg/folder";
import {
  FolderAdd16Regular,
  FolderAdd20Regular,
} from "@fluentui/react-icons/headless/svg/folder-add";
import {
  FolderArrowRight16Regular,
  FolderArrowRight20Regular,
} from "@fluentui/react-icons/headless/svg/folder-arrow-right";
import {
  FolderLink16Regular,
  FolderLink20Regular,
} from "@fluentui/react-icons/headless/svg/folder-link";
import {
  FolderList16Regular,
  FolderList20Regular,
} from "@fluentui/react-icons/headless/svg/folder-list";
import {
  FolderMultiple16Regular,
  FolderMultiple20Regular,
  FolderMultiple24Filled,
  FolderMultiple24Regular,
} from "@fluentui/react-icons/headless/svg/folder-multiple";
import {
  FolderOpen16Regular,
  FolderOpen20Regular,
  FolderOpen24Filled,
  FolderOpen24Regular,
} from "@fluentui/react-icons/headless/svg/folder-open";
import {
  FolderSync16Regular,
  FolderSync20Regular,
} from "@fluentui/react-icons/headless/svg/folder-sync";
import {
  FullScreenMaximize16Regular,
  FullScreenMaximize20Regular,
} from "@fluentui/react-icons/headless/svg/full-screen-maximize";
import {
  FullScreenMinimize16Regular,
  FullScreenMinimize20Regular,
} from "@fluentui/react-icons/headless/svg/full-screen-minimize";
import { Gauge16Regular, Gauge20Regular } from "@fluentui/react-icons/headless/svg/gauge";
import {
  Globe12Regular,
  Globe16Regular,
  Globe20Regular,
} from "@fluentui/react-icons/headless/svg/globe";
import { Grid16Regular, Grid20Regular } from "@fluentui/react-icons/headless/svg/grid";
import { HandLeft16Regular, HandLeft20Regular } from "@fluentui/react-icons/headless/svg/hand-left";
import {
  Handshake16Regular,
  Handshake20Regular,
} from "@fluentui/react-icons/headless/svg/handshake";
import {
  HatGraduation16Regular,
  HatGraduation20Regular,
} from "@fluentui/react-icons/headless/svg/hat-graduation";
import { Hexagon16Regular, Hexagon20Regular } from "@fluentui/react-icons/headless/svg/hexagon";
import { History16Regular, History20Regular } from "@fluentui/react-icons/headless/svg/history";
import {
  Home12Regular,
  Home16Regular,
  Home20Regular,
  Home24Filled,
  Home24Regular,
} from "@fluentui/react-icons/headless/svg/home";
import { Image16Regular, Image20Regular } from "@fluentui/react-icons/headless/svg/image";
import { ImageAdd20Regular } from "@fluentui/react-icons/headless/svg/image-add";
import {
  ImageMultiple16Regular,
  ImageMultiple20Regular,
  ImageMultiple24Filled,
  ImageMultiple24Regular,
} from "@fluentui/react-icons/headless/svg/image-multiple";
import { Info16Regular, Info20Regular } from "@fluentui/react-icons/headless/svg/info";
import { Key16Regular, Key20Regular } from "@fluentui/react-icons/headless/svg/key";
import { Keyboard16Regular, Keyboard20Regular } from "@fluentui/react-icons/headless/svg/keyboard";
import {
  LayoutColumnTwo16Regular,
  LayoutColumnTwo20Regular,
} from "@fluentui/react-icons/headless/svg/layout-column-two";
import {
  LayoutRowTwo16Regular,
  LayoutRowTwo20Regular,
} from "@fluentui/react-icons/headless/svg/layout-row-two";
import {
  Link12Regular,
  Link16Regular,
  Link20Regular,
} from "@fluentui/react-icons/headless/svg/link";
import { Live16Regular, Live20Regular } from "@fluentui/react-icons/headless/svg/live";
import {
  LockClosed12Regular,
  LockClosed16Regular,
  LockClosed20Regular,
} from "@fluentui/react-icons/headless/svg/lock-closed";
import { Mail16Regular, Mail20Regular } from "@fluentui/react-icons/headless/svg/mail";
import {
  MailInbox16Regular,
  MailInbox20Regular,
  MailInbox24Filled,
  MailInbox24Regular,
} from "@fluentui/react-icons/headless/svg/mail-inbox";
import { MailRead16Regular, MailRead20Regular } from "@fluentui/react-icons/headless/svg/mail-read";
import { Merge16Regular, Merge20Regular } from "@fluentui/react-icons/headless/svg/merge";
import { Mic16Regular, Mic20Regular } from "@fluentui/react-icons/headless/svg/mic";
import {
  MoreHorizontal16Regular,
  MoreHorizontal20Regular,
  MoreHorizontal24Filled,
  MoreHorizontal24Regular,
} from "@fluentui/react-icons/headless/svg/more-horizontal";
import {
  Navigation16Regular,
  Navigation20Regular,
} from "@fluentui/react-icons/headless/svg/navigation";
import { Next16Regular, Next20Regular } from "@fluentui/react-icons/headless/svg/next";
import {
  Notepad12Regular,
  Notepad16Regular,
  Notepad20Regular,
} from "@fluentui/react-icons/headless/svg/notepad";
import {
  NumberSymbol16Regular,
  NumberSymbol20Regular,
} from "@fluentui/react-icons/headless/svg/number-symbol";
import {
  Open12Regular,
  Open16Regular,
  Open20Regular,
} from "@fluentui/react-icons/headless/svg/open";
import { Options16Regular, Options20Regular } from "@fluentui/react-icons/headless/svg/options";
import {
  Organization12Regular,
  Organization16Regular,
  Organization20Regular,
} from "@fluentui/react-icons/headless/svg/organization";
import { PanelBottomContract20Regular } from "@fluentui/react-icons/headless/svg/panel-bottom-contract";
import { PanelBottomExpand20Regular } from "@fluentui/react-icons/headless/svg/panel-bottom-expand";
import {
  PanelLeft16Regular,
  PanelLeft20Regular,
} from "@fluentui/react-icons/headless/svg/panel-left";
import {
  PanelLeftContract16Regular,
  PanelLeftContract20Regular,
} from "@fluentui/react-icons/headless/svg/panel-left-contract";
import {
  PanelLeftExpand16Regular,
  PanelLeftExpand20Regular,
} from "@fluentui/react-icons/headless/svg/panel-left-expand";
import {
  PanelRight16Regular,
  PanelRight20Regular,
} from "@fluentui/react-icons/headless/svg/panel-right";
import {
  PanelRightContract16Regular,
  PanelRightContract20Regular,
} from "@fluentui/react-icons/headless/svg/panel-right-contract";
import { PanelRightExpand20Regular } from "@fluentui/react-icons/headless/svg/panel-right-expand";
import { Pause16Regular, Pause20Regular } from "@fluentui/react-icons/headless/svg/pause";
import {
  PauseCircle12Regular,
  PauseCircle16Regular,
  PauseCircle20Regular,
} from "@fluentui/react-icons/headless/svg/pause-circle";
import { Pen16Regular, Pen20Regular } from "@fluentui/react-icons/headless/svg/pen";
import { People16Regular, People20Regular } from "@fluentui/react-icons/headless/svg/people";
import { Person16Regular, Person20Regular } from "@fluentui/react-icons/headless/svg/person";
import {
  PersonSettings16Regular,
  PersonSettings20Regular,
} from "@fluentui/react-icons/headless/svg/person-settings";
import { Phone16Regular, Phone20Regular } from "@fluentui/react-icons/headless/svg/phone";
import {
  PictureInPicture16Regular,
  PictureInPicture20Regular,
} from "@fluentui/react-icons/headless/svg/picture-in-picture";
import { Pin12Regular, Pin16Regular, Pin20Regular } from "@fluentui/react-icons/headless/svg/pin";
import { PinOff16Regular, PinOff20Regular } from "@fluentui/react-icons/headless/svg/pin-off";
import {
  Play12Regular,
  Play16Regular,
  Play20Regular,
} from "@fluentui/react-icons/headless/svg/play";
import {
  PlayCircle16Regular,
  PlayCircle20Regular,
  PlayCircle24Filled,
  PlayCircle24Regular,
} from "@fluentui/react-icons/headless/svg/play-circle";
import {
  PlugConnected16Regular,
  PlugConnected20Regular,
} from "@fluentui/react-icons/headless/svg/plug-connected";
import {
  PlugDisconnected16Regular,
  PlugDisconnected20Regular,
  PlugDisconnected24Filled,
  PlugDisconnected24Regular,
} from "@fluentui/react-icons/headless/svg/plug-disconnected";
import { Power20Regular } from "@fluentui/react-icons/headless/svg/power";
import {
  Prohibited16Regular,
  Prohibited20Regular,
} from "@fluentui/react-icons/headless/svg/prohibited";
import {
  PuzzlePiece16Regular,
  PuzzlePiece20Regular,
  PuzzlePiece24Filled,
  PuzzlePiece24Regular,
} from "@fluentui/react-icons/headless/svg/puzzle-piece";
import {
  QuestionCircle12Regular,
  QuestionCircle16Regular,
  QuestionCircle20Regular,
} from "@fluentui/react-icons/headless/svg/question-circle";
import {
  ReOrderDotsVertical16Regular,
  ReOrderDotsVertical20Regular,
} from "@fluentui/react-icons/headless/svg/re-order-dots-vertical";
import {
  Record12Regular,
  Record16Regular,
  Record20Regular,
} from "@fluentui/react-icons/headless/svg/record";
import { Rename16Regular, Rename20Regular } from "@fluentui/react-icons/headless/svg/rename";
import { Rocket16Regular, Rocket20Regular } from "@fluentui/react-icons/headless/svg/rocket";
import { Save16Regular, Save20Regular } from "@fluentui/react-icons/headless/svg/save";
import { Search16Regular, Search20Regular } from "@fluentui/react-icons/headless/svg/search";
import {
  Server12Regular,
  Server16Regular,
  Server20Regular,
} from "@fluentui/react-icons/headless/svg/server";
import {
  Settings16Regular,
  Settings20Regular,
  Settings24Filled,
  Settings24Regular,
} from "@fluentui/react-icons/headless/svg/settings";
import { Share16Regular, Share20Regular } from "@fluentui/react-icons/headless/svg/share";
import {
  Shield12Regular,
  Shield16Regular,
  Shield20Regular,
} from "@fluentui/react-icons/headless/svg/shield";
import {
  ShieldDismiss16Regular,
  ShieldDismiss20Regular,
} from "@fluentui/react-icons/headless/svg/shield-dismiss";
import {
  ShieldError16Regular,
  ShieldError20Regular,
} from "@fluentui/react-icons/headless/svg/shield-error";
import {
  ShieldQuestion16Regular,
  ShieldQuestion20Regular,
} from "@fluentui/react-icons/headless/svg/shield-question";
import {
  ShieldTask16Regular,
  ShieldTask20Regular,
} from "@fluentui/react-icons/headless/svg/shield-task";
import {
  SlashForward12Regular,
  SlashForward16Regular,
  SlashForward20Regular,
} from "@fluentui/react-icons/headless/svg/slash-forward";
import {
  Sparkle12Regular,
  Sparkle16Regular,
  Sparkle20Regular,
} from "@fluentui/react-icons/headless/svg/sparkle";
import {
  Speaker116Regular,
  Speaker120Regular,
  Speaker216Regular,
  Speaker220Regular,
} from "@fluentui/react-icons/headless/svg/speaker";
import {
  SpinnerIos16Regular,
  SpinnerIos20Regular,
} from "@fluentui/react-icons/headless/svg/spinner-ios";
import {
  Square12Regular,
  Square16Regular,
  Square20Regular,
} from "@fluentui/react-icons/headless/svg/square";
import {
  SquareHint16Regular,
  SquareHint20Regular,
} from "@fluentui/react-icons/headless/svg/square-hint";
import {
  Stack16Regular,
  Stack20Regular,
  Stack24Filled,
  Stack24Regular,
} from "@fluentui/react-icons/headless/svg/stack";
import {
  Star16Filled,
  Star16Regular,
  Star20Filled,
  Star20Regular,
} from "@fluentui/react-icons/headless/svg/star";
import {
  Stop16Filled,
  Stop16Regular,
  Stop20Filled,
  Stop20Regular,
} from "@fluentui/react-icons/headless/svg/stop";
import {
  Subtract12Regular,
  Subtract16Regular,
  Subtract20Regular,
} from "@fluentui/react-icons/headless/svg/subtract";
import { Tablet16Regular, Tablet20Regular } from "@fluentui/react-icons/headless/svg/tablet";
import { Target16Regular, Target20Regular } from "@fluentui/react-icons/headless/svg/target";
import {
  TaskListSquareLtr16Regular,
  TaskListSquareLtr20Regular,
} from "@fluentui/react-icons/headless/svg/task-list-square-ltr";
import {
  TextBulletList16Regular,
  TextBulletList20Regular,
} from "@fluentui/react-icons/headless/svg/text-bullet-list";
import {
  TextBulletListTree16Filled,
  TextBulletListTree16Regular,
  TextBulletListTree20Filled,
  TextBulletListTree20Regular,
} from "@fluentui/react-icons/headless/svg/text-bullet-list-tree";
import {
  TextCollapse16Regular,
  TextCollapse20Regular,
} from "@fluentui/react-icons/headless/svg/text-collapse";
import {
  TextQuote16Regular,
  TextQuote20Regular,
} from "@fluentui/react-icons/headless/svg/text-quote";
import { TextT16Regular, TextT20Regular } from "@fluentui/react-icons/headless/svg/text-t";
import {
  TicketDiagonal16Regular,
  TicketDiagonal20Regular,
  TicketDiagonal24Filled,
  TicketDiagonal24Regular,
} from "@fluentui/react-icons/headless/svg/ticket-diagonal";
import { Timer16Regular, Timer20Regular } from "@fluentui/react-icons/headless/svg/timer";
import {
  VehicleTruckProfile16Regular,
  VehicleTruckProfile20Regular,
} from "@fluentui/react-icons/headless/svg/vehicle-truck-profile";
import { Video16Regular, Video20Regular } from "@fluentui/react-icons/headless/svg/video";
import {
  Warning12Regular,
  Warning16Regular,
  Warning20Regular,
} from "@fluentui/react-icons/headless/svg/warning";
import { Window16Regular, Window20Regular } from "@fluentui/react-icons/headless/svg/window";
import {
  WindowApps16Regular,
  WindowApps20Regular,
} from "@fluentui/react-icons/headless/svg/window-apps";
import { WindowConsole20Regular } from "@fluentui/react-icons/headless/svg/window-console";
import { Wrench16Regular, Wrench20Regular } from "@fluentui/react-icons/headless/svg/wrench";

export const Activity = /* @__PURE__ */ makeIcon("activity", {
  16: DataLine16Regular,
  20: DataLine20Regular,
});
export const AlarmClock = /* @__PURE__ */ makeIcon("alarm-clock", {
  16: ClockAlarm16Regular,
  20: ClockAlarm20Regular,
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
  20: ArrowDown20Regular,
});
export const ArrowDownRight = /* @__PURE__ */ makeIcon("arrow-down-right", {
  16: ArrowDownRight16Regular,
  20: ArrowDownRight20Regular,
});
export const ArrowLeft = /* @__PURE__ */ makeIcon("arrow-left", {
  12: ArrowLeft12Regular,
  16: ArrowLeft16Regular,
  20: ArrowLeft20Regular,
});
export const ArrowLeftRight = /* @__PURE__ */ makeIcon("arrow-left-right", {
  16: ArrowSwap16Regular,
  20: ArrowSwap20Regular,
});
export const ArrowRight = /* @__PURE__ */ makeIcon("arrow-right", {
  12: ArrowRight12Regular,
  16: ArrowRight16Regular,
  20: ArrowRight20Regular,
});
export const ArrowUp = /* @__PURE__ */ makeIcon("arrow-up", {
  12: ArrowUp12Regular,
  16: ArrowUp16Regular,
  20: ArrowUp20Regular,
});
export const ArrowUpDown = /* @__PURE__ */ makeIcon("arrow-up-down", {
  16: ArrowSort16Regular,
  20: ArrowSort20Regular,
});
export const ArrowUpRight = /* @__PURE__ */ makeIcon("arrow-up-right", {
  12: ArrowUpRight12Regular,
  16: ArrowUpRight16Regular,
  20: ArrowUpRight20Regular,
});
export const Ban = /* @__PURE__ */ makeIcon("ban", {
  16: Prohibited16Regular,
  20: Prohibited20Regular,
});
export const Bell = /* @__PURE__ */ makeIcon("bell", { 16: Alert16Regular, 20: Alert20Regular });
export const BellRing = /* @__PURE__ */ makeIcon("bell-ring", {
  16: AlertOn16Regular,
  20: AlertOn20Regular,
});
export const BookOpen = /* @__PURE__ */ makeIcon("book-open", {
  16: BookOpen16Regular,
  20: BookOpen20Regular,
});
export const Bot = /* @__PURE__ */ makeIcon(
  "bot",
  { 12: Bot12Regular, 16: Bot16Regular, 20: Bot20Regular, 24: Bot24Regular },
  { 24: Bot24Filled },
);
export const Box = /* @__PURE__ */ makeIcon("box", { 16: Box16Regular, 20: Box20Regular });
export const Brain = /* @__PURE__ */ makeIcon("brain", { 16: Brain16Regular, 20: Brain20Regular });
export const Briefcase = /* @__PURE__ */ makeIcon("briefcase", {
  16: Briefcase16Regular,
  20: Briefcase20Regular,
});
export const Bug = /* @__PURE__ */ makeIcon("bug", { 16: Bug16Regular, 20: Bug20Regular });
export const Calendar = /* @__PURE__ */ makeIcon("calendar", {
  16: Calendar16Regular,
  20: Calendar20Regular,
});
export const CalendarClock = /* @__PURE__ */ makeIcon(
  "calendar-clock",
  { 16: CalendarClock16Regular, 20: CalendarClock20Regular, 24: CalendarClock24Regular },
  { 24: CalendarClock24Filled },
);
export const Camera = /* @__PURE__ */ makeIcon("camera", {
  16: Camera16Regular,
  20: Camera20Regular,
});
export const ChartNoAxesColumn = /* @__PURE__ */ makeIcon("chart-no-axes-column", {
  16: DataBarVertical16Regular,
  20: DataBarVertical20Regular,
});
export const ChartNoAxesColumnIncreasing = /* @__PURE__ */ makeIcon(
  "chart-no-axes-column-increasing",
  { 16: DataBarVerticalAscending16Regular, 20: DataBarVerticalAscending20Regular },
);
export const Check = /* @__PURE__ */ makeIcon(
  "check",
  { 12: Checkmark12Regular, 16: Checkmark16Regular, 20: Checkmark20Regular },
  { 12: Checkmark12Filled, 16: Checkmark16Filled },
);
export const ChevronDown = /* @__PURE__ */ makeIcon("chevron-down", {
  12: ChevronDown12Regular,
  16: ChevronDown16Regular,
  20: ChevronDown20Regular,
});
export const ChevronLeft = /* @__PURE__ */ makeIcon("chevron-left", {
  16: ChevronLeft16Regular,
  20: ChevronLeft20Regular,
});
export const ChevronRight = /* @__PURE__ */ makeIcon("chevron-right", {
  12: ChevronRight12Regular,
  16: ChevronRight16Regular,
  20: ChevronRight20Regular,
});
export const ChevronUp = /* @__PURE__ */ makeIcon("chevron-up", {
  16: ChevronUp16Regular,
  20: ChevronUp20Regular,
});
export const ChevronsDownUp = /* @__PURE__ */ makeIcon("chevrons-down-up", {
  16: ChevronDownUp16Regular,
  20: ChevronDownUp20Regular,
});
export const ChevronsUpDown = /* @__PURE__ */ makeIcon("chevrons-up-down", {
  16: ChevronUpDown16Regular,
  20: ChevronUpDown20Regular,
});
export const Circle = /* @__PURE__ */ makeIcon("circle", {
  12: Circle12Regular,
  16: Circle16Regular,
  20: Circle20Regular,
});
export const CircleAlert = /* @__PURE__ */ makeIcon("circle-alert", {
  16: ErrorCircle16Regular,
  20: ErrorCircle20Regular,
});
export const CircleCheck = /* @__PURE__ */ makeIcon(
  "circle-check",
  {
    12: CheckmarkCircle12Regular,
    16: CheckmarkCircle16Regular,
    20: CheckmarkCircle20Regular,
    24: CheckmarkCircle24Regular,
  },
  { 24: CheckmarkCircle24Filled },
);
export const CircleDashed = /* @__PURE__ */ makeIcon("circle-dashed", {
  16: CircleHint16Regular,
  20: CircleHint20Regular,
});
export const CircleDot = /* @__PURE__ */ makeIcon("circle-dot", {
  12: Record12Regular,
  16: Record16Regular,
  20: Record20Regular,
});
export const CircleHelp = /* @__PURE__ */ makeIcon("circle-help", {
  12: QuestionCircle12Regular,
  16: QuestionCircle16Regular,
  20: QuestionCircle20Regular,
});
export const CirclePause = /* @__PURE__ */ makeIcon("circle-pause", {
  12: PauseCircle12Regular,
  16: PauseCircle16Regular,
  20: PauseCircle20Regular,
});
export const CirclePlay = /* @__PURE__ */ makeIcon(
  "circle-play",
  { 16: PlayCircle16Regular, 20: PlayCircle20Regular, 24: PlayCircle24Regular },
  { 24: PlayCircle24Filled },
);
export const CircleSlash = /* @__PURE__ */ makeIcon("circle-slash", {
  16: CircleOff16Regular,
  20: CircleOff20Regular,
});
export const CircleX = /* @__PURE__ */ makeIcon("circle-x", {
  12: DismissCircle12Regular,
  16: DismissCircle16Regular,
  20: DismissCircle20Regular,
});
export const ClipboardCheck = /* @__PURE__ */ makeIcon("clipboard-check", {
  16: ClipboardCheckmark16Regular,
  20: ClipboardCheckmark20Regular,
});
export const Clock = /* @__PURE__ */ makeIcon("clock", {
  12: Clock12Regular,
  16: Clock16Regular,
  20: Clock20Regular,
});
export const ClockFading = /* @__PURE__ */ makeIcon("clock-fading", {
  16: ClockPause16Regular,
  20: ClockPause20Regular,
});
export const Cloud = /* @__PURE__ */ makeIcon("cloud", { 16: Cloud16Regular, 20: Cloud20Regular });
export const CloudOff = /* @__PURE__ */ makeIcon("cloud-off", {
  16: CloudOff16Regular,
  20: CloudOff20Regular,
});
export const Code = /* @__PURE__ */ makeIcon(
  "code",
  { 16: Code16Regular, 20: Code20Regular, 24: Code24Regular },
  { 24: Code24Filled },
);
export const Compass = /* @__PURE__ */ makeIcon(
  "compass",
  { 16: CompassNorthwest16Regular, 20: CompassNorthwest20Regular, 24: CompassNorthwest24Regular },
  { 24: CompassNorthwest24Filled },
);
export const Copy = /* @__PURE__ */ makeIcon("copy", { 16: Copy16Regular, 20: Copy20Regular });
export const CornerUpLeft = /* @__PURE__ */ makeIcon("corner-up-left", {
  16: ArrowReply16Regular,
  20: ArrowReply20Regular,
});
export const Cpu = /* @__PURE__ */ makeIcon("cpu", {
  16: DeveloperBoard16Regular,
  20: DeveloperBoard20Regular,
});
export const Database = /* @__PURE__ */ makeIcon("database", {
  16: Database16Regular,
  20: Database20Regular,
});
export const Download = /* @__PURE__ */ makeIcon("download", {
  16: ArrowDownload16Regular,
  20: ArrowDownload20Regular,
});
export const Ellipsis = /* @__PURE__ */ makeIcon(
  "ellipsis",
  { 16: MoreHorizontal16Regular, 20: MoreHorizontal20Regular, 24: MoreHorizontal24Regular },
  { 24: MoreHorizontal24Filled },
);
export const ExternalLink = /* @__PURE__ */ makeIcon("external-link", {
  12: Open12Regular,
  16: Open16Regular,
  20: Open20Regular,
});
export const Eye = /* @__PURE__ */ makeIcon(
  "eye",
  { 12: Eye12Regular, 16: Eye16Regular, 20: Eye20Regular, 24: Eye24Regular },
  { 24: Eye24Filled },
);
export const EyeOff = /* @__PURE__ */ makeIcon("eye-off", {
  16: EyeOff16Regular,
  20: EyeOff20Regular,
});
export const File = /* @__PURE__ */ makeIcon("file", {
  16: Document16Regular,
  20: Document20Regular,
});
export const FileDown = /* @__PURE__ */ makeIcon("file-down", {
  16: DocumentArrowDown16Regular,
  20: DocumentArrowDown20Regular,
});
export const FileSearch = /* @__PURE__ */ makeIcon("file-search", {
  16: DocumentSearch16Regular,
  20: DocumentSearch20Regular,
});
export const FileSpreadsheet = /* @__PURE__ */ makeIcon("file-spreadsheet", {
  16: DocumentTable16Regular,
  20: DocumentTable20Regular,
});
export const FileStack = /* @__PURE__ */ makeIcon("file-stack", {
  16: DocumentMultiple16Regular,
  20: DocumentMultiple20Regular,
});
export const FileText = /* @__PURE__ */ makeIcon("file-text", {
  16: DocumentText16Regular,
  20: DocumentText20Regular,
});
export const Files = /* @__PURE__ */ makeIcon("files", {
  16: DocumentCopy16Regular,
  20: DocumentCopy20Regular,
});
export const Filter = /* @__PURE__ */ makeIcon("filter", {
  16: Filter16Regular,
  20: Filter20Regular,
});
export const Flag = /* @__PURE__ */ makeIcon("flag", { 16: Flag16Regular, 20: Flag20Regular });
export const FlaskConical = /* @__PURE__ */ makeIcon("flask-conical", {
  16: Beaker16Regular,
  20: Beaker20Regular,
});
export const Folder = /* @__PURE__ */ makeIcon("folder", {
  16: Folder16Regular,
  20: Folder20Regular,
});
export const FolderInput = /* @__PURE__ */ makeIcon("folder-input", {
  16: FolderArrowRight16Regular,
  20: FolderArrowRight20Regular,
});
export const FolderOpen = /* @__PURE__ */ makeIcon(
  "folder-open",
  { 16: FolderOpen16Regular, 20: FolderOpen20Regular, 24: FolderOpen24Regular },
  { 24: FolderOpen24Filled },
);
export const FolderPlus = /* @__PURE__ */ makeIcon("folder-plus", {
  16: FolderAdd16Regular,
  20: FolderAdd20Regular,
});
export const FolderSync = /* @__PURE__ */ makeIcon("folder-sync", {
  16: FolderSync16Regular,
  20: FolderSync20Regular,
});
export const FolderTree = /* @__PURE__ */ makeIcon("folder-tree", {
  16: FolderList16Regular,
  20: FolderList20Regular,
});
export const Folders = /* @__PURE__ */ makeIcon(
  "folders",
  { 16: FolderMultiple16Regular, 20: FolderMultiple20Regular, 24: FolderMultiple24Regular },
  { 24: FolderMultiple24Filled },
);
export const Forward = /* @__PURE__ */ makeIcon("forward", {
  16: ArrowForward16Regular,
  20: ArrowForward20Regular,
});
export const Gauge = /* @__PURE__ */ makeIcon("gauge", { 16: Gauge16Regular, 20: Gauge20Regular });
export const GitBranch = /* @__PURE__ */ makeIcon("git-branch", {
  16: Branch16Regular,
  20: Branch20Regular,
});
export const GitCommitHorizontal = /* @__PURE__ */ makeIcon("git-commit-horizontal", {
  16: Commit16Own,
  20: Commit20Own,
});
export const GitFork = /* @__PURE__ */ makeIcon("git-fork", {
  16: BranchFork16Regular,
  20: BranchFork20Regular,
});
export const GitMerge = /* @__PURE__ */ makeIcon("git-merge", {
  16: Merge16Regular,
  20: Merge20Regular,
});
export const GitPullRequest = /* @__PURE__ */ makeIcon(
  "git-pull-request",
  { 16: BranchRequest16Regular, 20: BranchRequest20Regular, 24: PullRequest24Own },
  { 24: PullRequest24OwnFilled },
);
export const GitPullRequestClosed = /* @__PURE__ */ makeIcon("git-pull-request-closed", {
  16: BranchRequestClosed16Regular,
  20: BranchRequestClosed20Regular,
});
export const GitPullRequestDraft = /* @__PURE__ */ makeIcon("git-pull-request-draft", {
  16: BranchRequestDraft16Regular,
  20: BranchRequestDraft20Regular,
});
export const Globe = /* @__PURE__ */ makeIcon("globe", {
  12: Globe12Regular,
  16: Globe16Regular,
  20: Globe20Regular,
});
export const GraduationCap = /* @__PURE__ */ makeIcon("graduation-cap", {
  16: HatGraduation16Regular,
  20: HatGraduation20Regular,
});
export const GripVertical = /* @__PURE__ */ makeIcon("grip-vertical", {
  16: ReOrderDotsVertical16Regular,
  20: ReOrderDotsVertical20Regular,
});
export const Hand = /* @__PURE__ */ makeIcon("hand", {
  16: HandLeft16Regular,
  20: HandLeft20Regular,
});
export const Handshake = /* @__PURE__ */ makeIcon("handshake", {
  16: Handshake16Regular,
  20: Handshake20Regular,
});
export const Hash = /* @__PURE__ */ makeIcon("hash", {
  16: NumberSymbol16Regular,
  20: NumberSymbol20Regular,
});
export const Hexagon = /* @__PURE__ */ makeIcon("hexagon", {
  16: Hexagon16Regular,
  20: Hexagon20Regular,
});
export const History = /* @__PURE__ */ makeIcon("history", {
  16: History16Regular,
  20: History20Regular,
});
export const HostTower = /* @__PURE__ */ makeIcon("host-tower", {
  12: Server12Regular,
  16: Server16Regular,
  20: Server20Regular,
});
export const House = /* @__PURE__ */ makeIcon(
  "house",
  { 12: Home12Regular, 16: Home16Regular, 20: Home20Regular, 24: Home24Regular },
  { 24: Home24Filled },
);
export const Image = /* @__PURE__ */ makeIcon("image", { 16: Image16Regular, 20: Image20Regular });
export const ImagePlus = /* @__PURE__ */ makeIcon("image-plus", { 20: ImageAdd20Regular });
export const Images = /* @__PURE__ */ makeIcon(
  "images",
  { 16: ImageMultiple16Regular, 20: ImageMultiple20Regular, 24: ImageMultiple24Regular },
  { 24: ImageMultiple24Filled },
);
export const Inbox = /* @__PURE__ */ makeIcon(
  "inbox",
  { 16: MailInbox16Regular, 20: MailInbox20Regular, 24: MailInbox24Regular },
  { 24: MailInbox24Filled },
);
export const Info = /* @__PURE__ */ makeIcon("info", { 16: Info16Regular, 20: Info20Regular });
export const KeyRound = /* @__PURE__ */ makeIcon("key-round", {
  12: Key12Own,
  16: Key16Regular,
  20: Key20Regular,
});
export const Keyboard = /* @__PURE__ */ makeIcon("keyboard", {
  16: Keyboard16Regular,
  20: Keyboard20Regular,
});
export const Layers = /* @__PURE__ */ makeIcon(
  "layers",
  { 16: Stack16Regular, 20: Stack20Regular, 24: Stack24Regular },
  { 24: Stack24Filled },
);
export const LayoutGrid = /* @__PURE__ */ makeIcon("layout-grid", {
  16: Grid16Regular,
  20: Grid20Regular,
});
export const LayoutTemplate = /* @__PURE__ */ makeIcon("layout-template", {
  16: LayoutColumnTwo16Regular,
  20: LayoutColumnTwo20Regular,
});
export const Lightning = /* @__PURE__ */ makeIcon("lightning", {
  16: Flash16Regular,
  20: Flash20Regular,
});
export const Link = /* @__PURE__ */ makeIcon("link", {
  12: Link12Regular,
  16: Link16Regular,
  20: Link20Regular,
});
export const List = /* @__PURE__ */ makeIcon("list", {
  16: TextBulletList16Regular,
  20: TextBulletList20Regular,
});
export const ListChecks = /* @__PURE__ */ makeIcon("list-checks", {
  16: TaskListSquareLtr16Regular,
  20: TaskListSquareLtr20Regular,
});
export const ListCollapse = /* @__PURE__ */ makeIcon("list-collapse", {
  16: TextCollapse16Regular,
  20: TextCollapse20Regular,
});
export const ListTodo = /* @__PURE__ */ makeIcon("list-todo", {
  16: ClipboardTask16Regular,
  20: ClipboardTask20Regular,
});
export const ListTree = /* @__PURE__ */ makeIcon(
  "list-tree",
  { 16: TextBulletListTree16Regular, 20: TextBulletListTree20Regular },
  { 16: TextBulletListTree16Filled, 20: TextBulletListTree20Filled },
);
export const LoaderCircle = /* @__PURE__ */ makeIcon("loader-circle", {
  16: SpinnerIos16Regular,
  20: SpinnerIos20Regular,
});
export const Lock = /* @__PURE__ */ makeIcon("lock", {
  12: LockClosed12Regular,
  16: LockClosed16Regular,
  20: LockClosed20Regular,
});
export const LogOut = /* @__PURE__ */ makeIcon("log-out", {
  16: ArrowExit16Regular,
  20: ArrowExit20Regular,
});
export const Mail = /* @__PURE__ */ makeIcon("mail", { 16: Mail16Regular, 20: Mail20Regular });
export const MailOpen = /* @__PURE__ */ makeIcon("mail-open", {
  16: MailRead16Regular,
  20: MailRead20Regular,
});
export const Maximize = /* @__PURE__ */ makeIcon("maximize", {
  16: FullScreenMaximize16Regular,
  20: FullScreenMaximize20Regular,
});
export const Maximize2 = /* @__PURE__ */ makeIcon("maximize2", {
  16: ArrowMaximize16Regular,
  20: ArrowMaximize20Regular,
});
export const Menu = /* @__PURE__ */ makeIcon("menu", {
  16: Navigation16Regular,
  20: Navigation20Regular,
});
export const MessageCircle = /* @__PURE__ */ makeIcon("message-circle", {
  16: Comment16Regular,
  20: Comment20Regular,
});
export const MessageSquare = /* @__PURE__ */ makeIcon(
  "message-square",
  { 12: Chat12Regular, 16: Chat16Regular, 20: Chat20Regular, 24: Chat24Regular },
  { 24: Chat24Filled },
);
export const MessageSquarePlus = /* @__PURE__ */ makeIcon("message-square-plus", {
  16: ChatAdd16Regular,
  20: ChatAdd20Regular,
});
export const MessagesSquare = /* @__PURE__ */ makeIcon("messages-square", {
  16: ChatMultiple16Regular,
  20: ChatMultiple20Regular,
});
export const Mic = /* @__PURE__ */ makeIcon("mic", { 16: Mic16Regular, 20: Mic20Regular });
export const Minimize = /* @__PURE__ */ makeIcon("minimize", {
  16: FullScreenMinimize16Regular,
  20: FullScreenMinimize20Regular,
});
export const Minimize2 = /* @__PURE__ */ makeIcon("minimize2", {
  16: ArrowMinimize16Regular,
  20: ArrowMinimize20Regular,
});
export const Minus = /* @__PURE__ */ makeIcon("minus", {
  12: Subtract12Regular,
  16: Subtract16Regular,
  20: Subtract20Regular,
});
export const Monitor = /* @__PURE__ */ makeIcon("monitor", {
  16: Desktop16Regular,
  20: Desktop20Regular,
});
export const MonitorUp = /* @__PURE__ */ makeIcon("monitor-up", {
  16: DesktopCursor16Regular,
  20: DesktopCursor20Regular,
});
export const MousePointer2 = /* @__PURE__ */ makeIcon("mouse-pointer2", {
  16: Cursor16Regular,
  20: Cursor20Regular,
});
export const MousePointerClick = /* @__PURE__ */ makeIcon("mouse-pointer-click", {
  16: CursorHover16Regular,
  20: CursorHover20Regular,
});
export const Network = /* @__PURE__ */ makeIcon("network", {
  12: Organization12Regular,
  16: Organization16Regular,
  20: Organization20Regular,
});
export const NotebookPen = /* @__PURE__ */ makeIcon("notebook-pen", {
  12: Notepad12Regular,
  16: Notepad16Regular,
  20: Notepad20Regular,
});
export const Palette = /* @__PURE__ */ makeIcon("palette", {
  16: Color16Regular,
  20: Color20Regular,
});
export const PanelBottomClose = /* @__PURE__ */ makeIcon("panel-bottom-close", {
  20: PanelBottomContract20Regular,
});
export const PanelBottomOpen = /* @__PURE__ */ makeIcon("panel-bottom-open", {
  20: PanelBottomExpand20Regular,
});
export const PanelLeft = /* @__PURE__ */ makeIcon("panel-left", {
  16: PanelLeft16Regular,
  20: PanelLeft20Regular,
});
export const PanelLeftClose = /* @__PURE__ */ makeIcon("panel-left-close", {
  16: PanelLeftContract16Regular,
  20: PanelLeftContract20Regular,
});
export const PanelLeftOpen = /* @__PURE__ */ makeIcon("panel-left-open", {
  16: PanelLeftExpand16Regular,
  20: PanelLeftExpand20Regular,
});
export const PanelRight = /* @__PURE__ */ makeIcon("panel-right", {
  16: PanelRight16Regular,
  20: PanelRight20Regular,
});
export const PanelRightClose = /* @__PURE__ */ makeIcon("panel-right-close", {
  16: PanelRightContract16Regular,
  20: PanelRightContract20Regular,
});
export const PanelRightOpen = /* @__PURE__ */ makeIcon("panel-right-open", {
  20: PanelRightExpand20Regular,
});
export const PanelsTopLeft = /* @__PURE__ */ makeIcon("panels-top-left", {
  16: WindowApps16Regular,
  20: WindowApps20Regular,
});
export const Paperclip = /* @__PURE__ */ makeIcon("paperclip", {
  12: Attach12Regular,
  16: Attach16Regular,
  20: Attach20Regular,
});
export const Pause = /* @__PURE__ */ makeIcon("pause", { 16: Pause16Regular, 20: Pause20Regular });
export const PenLine = /* @__PURE__ */ makeIcon("pen-line", { 16: Pen16Regular, 20: Pen20Regular });
export const Pencil = /* @__PURE__ */ makeIcon("pencil", { 16: Edit16Regular, 20: Edit20Regular });
export const PencilLine = /* @__PURE__ */ makeIcon("pencil-line", {
  16: Drafts16Regular,
  20: Drafts20Regular,
});
export const PictureInPicture2 = /* @__PURE__ */ makeIcon("picture-in-picture2", {
  16: PictureInPicture16Regular,
  20: PictureInPicture20Regular,
});
export const Pin = /* @__PURE__ */ makeIcon("pin", {
  12: Pin12Regular,
  16: Pin16Regular,
  20: Pin20Regular,
});
export const PinOff = /* @__PURE__ */ makeIcon("pin-off", {
  16: PinOff16Regular,
  20: PinOff20Regular,
});
export const Play = /* @__PURE__ */ makeIcon("play", {
  12: Play12Regular,
  16: Play16Regular,
  20: Play20Regular,
});
export const Plug = /* @__PURE__ */ makeIcon("plug", {
  16: PlugConnected16Regular,
  20: PlugConnected20Regular,
});
export const Plus = /* @__PURE__ */ makeIcon("plus", {
  12: Add12Regular,
  16: Add16Regular,
  20: Add20Regular,
});
export const Power = /* @__PURE__ */ makeIcon("power", { 16: Power16Own, 20: Power20Regular });
export const Puzzle = /* @__PURE__ */ makeIcon(
  "puzzle",
  { 16: PuzzlePiece16Regular, 20: PuzzlePiece20Regular, 24: PuzzlePiece24Regular },
  { 24: PuzzlePiece24Filled },
);
export const Quote = /* @__PURE__ */ makeIcon("quote", {
  16: TextQuote16Regular,
  20: TextQuote20Regular,
});
export const Radio = /* @__PURE__ */ makeIcon("radio", { 16: Live16Regular, 20: Live20Regular });
export const Redo2 = /* @__PURE__ */ makeIcon("redo2", {
  16: ArrowRedo16Regular,
  20: ArrowRedo20Regular,
});
export const RefreshCw = /* @__PURE__ */ makeIcon("refresh-cw", {
  16: ArrowSync16Regular,
  20: ArrowSync20Regular,
});
export const Rename = /* @__PURE__ */ makeIcon("rename", {
  16: Rename16Regular,
  20: Rename20Regular,
});
export const ReviewDiff = /* @__PURE__ */ makeIcon("review-diff", {
  16: AddSubtractCircle16Regular,
  20: AddSubtractCircle20Regular,
});
export const Rocket = /* @__PURE__ */ makeIcon("rocket", {
  16: Rocket16Regular,
  20: Rocket20Regular,
});
export const RotateCcw = /* @__PURE__ */ makeIcon("rotate-ccw", {
  12: ArrowCounterclockwise12Regular,
  16: ArrowCounterclockwise16Regular,
  20: ArrowCounterclockwise20Regular,
});
export const RotateCw = /* @__PURE__ */ makeIcon("rotate-cw", {
  12: ArrowClockwise12Regular,
  16: ArrowClockwise16Regular,
  20: ArrowClockwise20Regular,
});
export const Route = /* @__PURE__ */ makeIcon("route", { 16: Flow16Regular, 20: Flow20Regular });
export const Rows2 = /* @__PURE__ */ makeIcon("rows-2", {
  16: LayoutRowTwo16Regular,
  20: LayoutRowTwo20Regular,
});
export const Save = /* @__PURE__ */ makeIcon("save", { 16: Save16Regular, 20: Save20Regular });
export const Search = /* @__PURE__ */ makeIcon("search", {
  16: Search16Regular,
  20: Search20Regular,
});
export const Settings = /* @__PURE__ */ makeIcon(
  "settings",
  { 16: Settings16Regular, 20: Settings20Regular, 24: Settings24Regular },
  { 24: Settings24Filled },
);
export const Share2 = /* @__PURE__ */ makeIcon("share2", {
  16: Share16Regular,
  20: Share20Regular,
});
export const Shield = /* @__PURE__ */ makeIcon("shield", {
  12: Shield12Regular,
  16: Shield16Regular,
  20: Shield20Regular,
});
export const ShieldAlert = /* @__PURE__ */ makeIcon("shield-alert", {
  16: ShieldError16Regular,
  20: ShieldError20Regular,
});
export const ShieldCheck = /* @__PURE__ */ makeIcon("shield-check", {
  16: ShieldTask16Regular,
  20: ShieldTask20Regular,
});
export const ShieldQuestionMark = /* @__PURE__ */ makeIcon("shield-question-mark", {
  16: ShieldQuestion16Regular,
  20: ShieldQuestion20Regular,
});
export const ShieldX = /* @__PURE__ */ makeIcon("shield-x", {
  16: ShieldDismiss16Regular,
  20: ShieldDismiss20Regular,
});
export const SkipForward = /* @__PURE__ */ makeIcon("skip-forward", {
  16: Next16Regular,
  20: Next20Regular,
});
export const Slash = /* @__PURE__ */ makeIcon("slash", {
  12: SlashForward12Regular,
  16: SlashForward16Regular,
  20: SlashForward20Regular,
});
export const SlidersHorizontal = /* @__PURE__ */ makeIcon("sliders-horizontal", {
  16: Options16Regular,
  20: Options20Regular,
});
export const Smartphone = /* @__PURE__ */ makeIcon("smartphone", {
  16: Phone16Regular,
  20: Phone20Regular,
});
export const Sparkles = /* @__PURE__ */ makeIcon("sparkles", {
  12: Sparkle12Regular,
  16: Sparkle16Regular,
  20: Sparkle20Regular,
});
export const Square = /* @__PURE__ */ makeIcon("square", {
  12: Square12Regular,
  16: Square16Regular,
  20: Square20Regular,
});
export const SquareCheck = /* @__PURE__ */ makeIcon(
  "square-check",
  { 16: CheckboxChecked16Regular, 20: CheckboxChecked20Regular, 24: CheckboxChecked24Regular },
  { 24: CheckboxChecked24Filled },
);
export const SquareCode = /* @__PURE__ */ makeIcon("square-code", {
  16: CodeBlock16Regular,
  20: CodeBlock20Regular,
});
export const SquareDashed = /* @__PURE__ */ makeIcon("square-dashed", {
  16: SquareHint16Regular,
  20: SquareHint20Regular,
});
export const SquareKanban = /* @__PURE__ */ makeIcon(
  "square-kanban",
  { 16: Board16Regular, 20: Board20Regular, 24: Board24Regular },
  { 24: Board24Filled },
);
export const SquarePen = /* @__PURE__ */ makeIcon(
  "square-pen",
  { 16: Compose16Regular, 20: Compose20Regular, 24: Compose24Regular },
  { 24: Compose24Filled },
);
export const Star = /* @__PURE__ */ makeIcon(
  "star",
  { 16: Star16Regular, 20: Star20Regular },
  { 16: Star16Filled, 20: Star20Filled },
);
export const Stop = /* @__PURE__ */ makeIcon(
  "stop",
  { 16: Stop16Regular, 20: Stop20Regular },
  { 16: Stop16Filled, 20: Stop20Filled },
);
export const Tablet = /* @__PURE__ */ makeIcon("tablet", {
  16: Tablet16Regular,
  20: Tablet20Regular,
});
export const Target = /* @__PURE__ */ makeIcon("target", {
  16: Target16Regular,
  20: Target20Regular,
});
export const Terminal = /* @__PURE__ */ makeIcon("terminal", {
  12: Terminal12Own,
  16: Terminal16Own,
  20: WindowConsole20Regular,
});
export const Ticket = /* @__PURE__ */ makeIcon(
  "ticket",
  { 16: TicketDiagonal16Regular, 20: TicketDiagonal20Regular, 24: TicketDiagonal24Regular },
  { 24: TicketDiagonal24Filled },
);
export const Timer = /* @__PURE__ */ makeIcon("timer", { 16: Timer16Regular, 20: Timer20Regular });
export const Trash2 = /* @__PURE__ */ makeIcon("trash2", {
  12: Delete12Regular,
  16: Delete16Regular,
  20: Delete20Regular,
});
export const TriangleAlert = /* @__PURE__ */ makeIcon("triangle-alert", {
  12: Warning12Regular,
  16: Warning16Regular,
  20: Warning20Regular,
});
export const Truck = /* @__PURE__ */ makeIcon("truck", {
  16: VehicleTruckProfile16Regular,
  20: VehicleTruckProfile20Regular,
});
export const Type = /* @__PURE__ */ makeIcon("type", { 16: TextT16Regular, 20: TextT20Regular });
export const Undo2 = /* @__PURE__ */ makeIcon("undo2", {
  16: ArrowUndo16Regular,
  20: ArrowUndo20Regular,
});
export const Unplug = /* @__PURE__ */ makeIcon(
  "unplug",
  { 16: PlugDisconnected16Regular, 20: PlugDisconnected20Regular, 24: PlugDisconnected24Regular },
  { 24: PlugDisconnected24Filled },
);
export const Upload = /* @__PURE__ */ makeIcon("upload", {
  16: ArrowUpload16Regular,
  20: ArrowUpload20Regular,
});
export const User = /* @__PURE__ */ makeIcon("user", { 16: Person16Regular, 20: Person20Regular });
export const UserRoundCog = /* @__PURE__ */ makeIcon("user-round-cog", {
  16: PersonSettings16Regular,
  20: PersonSettings20Regular,
});
export const Users = /* @__PURE__ */ makeIcon("users", {
  16: People16Regular,
  20: People20Regular,
});
export const Video = /* @__PURE__ */ makeIcon("video", { 16: Video16Regular, 20: Video20Regular });
export const Volume1 = /* @__PURE__ */ makeIcon("volume1", {
  16: Speaker116Regular,
  20: Speaker120Regular,
});
export const Volume2 = /* @__PURE__ */ makeIcon("volume2", {
  16: Speaker216Regular,
  20: Speaker220Regular,
});
export const Webhook = /* @__PURE__ */ makeIcon("webhook", {
  16: Connector16Regular,
  20: Connector20Regular,
});
export const Worktree = /* @__PURE__ */ makeIcon("worktree", {
  16: FolderLink16Regular,
  20: FolderLink20Regular,
});
export const Wrench = /* @__PURE__ */ makeIcon("wrench", {
  16: Wrench16Regular,
  20: Wrench20Regular,
});
export const X = /* @__PURE__ */ makeIcon("x", {
  12: Dismiss12Regular,
  16: Dismiss16Regular,
  20: Dismiss20Regular,
});

export type { IconComponent, IconDrawing, IconProps, IconSize, IconWeight } from "./makeIcon";
export { iconRegistration } from "./makeIcon";
