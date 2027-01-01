import { decodeFolderlessArchivedThreads } from "@octant/contracts/folderless-threads";
import { decodeCodeBoardView } from "@octant/contracts/code-operations";
import { decodeCodeProjectPullRequestView } from "@octant/contracts/code-project-pull-requests";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { decodeWorkBoardView } from "@octant/contracts/work-board";
import { AgentsCenter } from "../agents/AgentsCenter";
import { CheckoutBoard } from "../checkout/CheckoutBoard";
import { CodeProjectPullRequests } from "../checkout/CodeProjectPullRequests";
import { ArchiveView } from "../shell/ArchiveView";
import { agentRunClient, SCENE_PROJECTS, VISUAL_NOW } from "./fixtures";
import { TodosPageScene } from "./noteScenes";
import { drawn } from "./surfaceScenes";

const noop = (): void => undefined;
const storage = { getItem: () => null, setItem: noop };

function EmptyBoardScene() {
  return (
    <div className="visual-check__pane">
      <CheckoutBoard
        loadBoard={async (query) =>
          decodeCodeBoardView({ version: 1, query, cards: [], generatedAt: VISUAL_NOW })
        }
        onOpenThread={noop}
        onSelectPullRequest={noop}
        projects={SCENE_PROJECTS}
        providerKinds={new Map()}
        providerLabels={new Map()}
        storage={storage}
        folder={{
          loadBoard: async (query) =>
            decodeWorkBoardView({ version: 1, query, cards: [], generatedAt: VISUAL_NOW }),
          onOpenThread: noop,
        }}
      />
    </div>
  );
}

function EmptyAgentsScene() {
  return (
    <div className="visual-check__pane">
      <AgentsCenter
        activeWork={{
          hosts: [
            {
              hostId: String(LOCAL_HOST_ID),
              name: "studio",
              reach: "ready",
              revision: 0,
              client: {
                read: async () => ({ status: "answered", work: { rows: [], truncated: false } }),
              },
            },
          ],
          canOpen: () => true,
          onOpen: noop,
          onStartThread: noop,
        }}
        client={agentRunClient()}
      />
    </div>
  );
}

function EmptyArchiveScene() {
  return (
    <div className="visual-check__pane">
      <ArchiveView
        folderlessThreadClient={{
          archivedThreads: async () => decodeFolderlessArchivedThreads({ threads: [] }),
        }}
        onOpenThread={noop}
        projects={[]}
      />
    </div>
  );
}

const NO_PULL_REQUESTS = decodeCodeProjectPullRequestView({
  version: 1,
  query: { version: 1, forges: [] },
  projects: [],
  rows: [],
  repositoriesTruncated: false,
  pullRequestsTruncated: false,
  freshness: { status: "fresh", lastSuccessfulRefreshAt: VISUAL_NOW },
  projectFreshness: [],
  generatedAt: VISUAL_NOW,
});

function NoPullRequestsScene() {
  return (
    <div className="visual-check__pane">
      <CodeProjectPullRequests
        load={async () => NO_PULL_REQUESTS}
        onAddProject={noop}
        refresh={async () => NO_PULL_REQUESTS}
        storage={storage}
      />
    </div>
  );
}

function NoNotesScene() {
  return (
    <TodosPageScene
      notes={[]}
      projects={[]}
      todos={{
        list: { read: { status: "loading" }, change: () => new Promise(noop) },
        projects: [],
      }}
      view="note"
    />
  );
}

const settled = drawn(".surface-empty");

export const EMPTY_PAGE_RENDERERS = [
  { id: "board-empty", render: () => <EmptyBoardScene />, settled },
  { id: "agents-empty", render: () => <EmptyAgentsScene />, settled },
  { id: "archive-empty", render: () => <EmptyArchiveScene />, settled },
  { id: "pull-requests-empty", render: () => <NoPullRequestsScene />, settled },
  { id: "notes-empty", render: () => <NoNotesScene />, settled },
];
