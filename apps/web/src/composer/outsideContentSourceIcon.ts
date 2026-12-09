import {
  FileText,
  Globe,
  GitPullRequest,
  MessagesSquare,
  Monitor,
  OutsideContent,
  Plug,
  Terminal,
  Ticket,
  type IconComponent,
} from "../ui/icons";

/**
 * A source's own mark in the review and in an approval's note. Every source
 * once wore the globe, so terminal output and a GitHub issue read as web
 * pages; the globe now means the web alone, and a source with no closer
 * meaning wears the outside-content mark itself.
 */
const SOURCE_ICONS: ReadonlyArray<readonly [IconComponent<16>, ReadonlyArray<string>]> = [
  [
    Globe,
    [
      "web-fetch",
      "web-search",
      "runtime-web-fetch",
      "runtime-web-search",
      "browser-observation",
      "browser-page",
      "octant_browser",
      "octant_web_research",
    ],
  ],
  [Terminal, ["bash", "octant_terminal", "diagnostics"]],
  [
    Ticket,
    [
      "github-issue",
      "github-issues",
      "github-search",
      "github-projects",
      "linear-issue",
      "linear-issues",
      "linear-search",
      "octant_github",
      "octant_linear",
    ],
  ],
  [
    GitPullRequest,
    ["github-pull-request", "github-pull-requests", "pull-request-review", "octant_pull_request"],
  ],
  [
    FileText,
    [
      "read",
      "grep",
      "glob",
      "edit",
      "write",
      "octant_side_chat_list_files",
      "octant_side_chat_read_file",
      "octant_side_chat_search_files",
    ],
  ],
  [Plug, ["mcp-tool"]],
  [
    MessagesSquare,
    [
      "agent-message",
      "octant_agent_message",
      "octant_agents",
      "octant_ask_thread",
      "octant_thread_message",
      "sibling-thread",
      "thread-mention",
      "subagent-result",
      "side-chat",
      "side-task-report",
      "delegate",
    ],
  ],
  [Monitor, ["octant_computer", "simulator-screen", "octant_android", "octant_apple"]],
];

export function outsideContentSourceIcon(sourceLabel: string): IconComponent<16> {
  return SOURCE_ICONS.find(([, labels]) => labels.includes(sourceLabel))?.[0] ?? OutsideContent;
}
