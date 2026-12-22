import {
  Activity,
  Layers,
  Bug,
  Bot,
  CircleDashed,
  CircleHelp,
  BotSparkle,
  FileText,
  Files,
  FlaskConical,
  ReviewDiff,
  GitPullRequest,
  Globe,
  ListChecks,
  ListTodo,
  MessageCircle,
  Monitor,
  Smartphone,
  Tablet,
  EnvironmentCard,
  Terminal,
  Truck,
  type IconComponent,
} from "../ui/icons";
import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";

const ICONS: Readonly<Record<RightUtilityDockSurfaceId, IconComponent>> = {
  environment: EnvironmentCard,
  browser: Globe,
  review: ReviewDiff,
  "pull-requests": GitPullRequest,
  "pull-request": GitPullRequest,
  delivery: Truck,
  agents: Bot,
  files: Files,
  document: FileText,
  "ios-simulator": Smartphone,
  "android-emulator": Tablet,
  desktop: Monitor,
  debug: Bug,
  plan: ListChecks,
  "side-chat": MessageCircle,
  navigator: BotSparkle,
  terminal: Terminal,
  tests: FlaskConical,
  vitals: Activity,
  artifacts: Layers,
  tasks: ListTodo,
  decisions: CircleHelp,
};

export function dockToolIcon(surface: RightUtilityDockSurfaceId): IconComponent {
  return ICONS[surface] ?? CircleDashed;
}

export function DockToolIcon(props: { readonly surface: RightUtilityDockSurfaceId }) {
  const Icon = dockToolIcon(props.surface);
  return <Icon aria-hidden="true" size={16} />;
}
