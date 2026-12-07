import {
  Activity,
  Layers,
  Bug,
  Bot,
  CircleDashed,
  Compass,
  FileText,
  Files,
  FlaskConical,
  GitCompareArrows,
  GitPullRequest,
  Globe2,
  ListChecks,
  ListTodo,
  MessageCircle,
  Monitor,
  Smartphone,
  Tablet,
  HostTower,
  SquareTerminal,
  Truck,
  type IconComponent,
} from "../ui/icons";
import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";

const ICONS: Readonly<Record<RightUtilityDockSurfaceId, IconComponent>> = {
  environment: HostTower,
  browser: Globe2,
  review: GitCompareArrows,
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
  navigator: Compass,
  terminal: SquareTerminal,
  tests: FlaskConical,
  vitals: Activity,
  artifacts: Layers,
  tasks: ListTodo,
};

export function dockToolIcon(surface: RightUtilityDockSurfaceId): IconComponent {
  return ICONS[surface] ?? CircleDashed;
}

export function DockToolIcon(props: { readonly surface: RightUtilityDockSurfaceId }) {
  const Icon = dockToolIcon(props.surface);
  return <Icon aria-hidden="true" size={14} />;
}
