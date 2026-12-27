import { NavigatorAvatar } from "../bots/BotAvatar";
import {
  Activity,
  Layers,
  Bug,
  Bot,
  CircleDashed,
  FileText,
  Folder,
  FlaskConical,
  ReviewDiff,
  GitPullRequest,
  ListChecks,
  ListTodo,
  MessageCircle,
  Monitor,
  Smartphone,
  Tablet,
  Info,
  Terminal,
  Truck,
  type IconComponent,
  AppWindow,
  Signpost,
} from "../ui/icons";
import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";

const ICONS: Readonly<Record<RightUtilityDockSurfaceId, IconComponent>> = {
  environment: Info,
  browser: AppWindow,
  review: ReviewDiff,
  "pull-requests": GitPullRequest,
  "pull-request": GitPullRequest,
  delivery: Truck,
  agents: Bot,
  files: Folder,
  document: FileText,
  "ios-simulator": Smartphone,
  "android-emulator": Tablet,
  desktop: Monitor,
  debug: Bug,
  plan: ListChecks,
  "side-chat": MessageCircle,
  navigator: NavigatorAvatar,
  terminal: Terminal,
  tests: FlaskConical,
  vitals: Activity,
  artifacts: Layers,
  tasks: ListTodo,
  decisions: Signpost,
};

export function dockToolIcon(surface: RightUtilityDockSurfaceId): IconComponent {
  return ICONS[surface] ?? CircleDashed;
}

export function DockToolIcon(props: { readonly surface: RightUtilityDockSurfaceId }) {
  const Icon = dockToolIcon(props.surface);
  return <Icon aria-hidden="true" size={16} />;
}
