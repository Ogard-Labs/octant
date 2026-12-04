import { useMemo } from "react";
import { useContinueCards } from "../code/useContinueCards";
import { HomePage, type HomePageProps } from "../home/HomePage";
import { sharePullRequestRead } from "../home/pullRequests";
import { boardFactsByThread, threadProvider, type WorkingNowBoardFacts } from "../home/workingNow";
import type { HomeStartModel } from "../shell/HomeStart";
import type { ThreadProviderIdentity } from "../shell/navigationModel";
import { useHomeStart, type HomeSources, type HomeStartInput } from "./homeStart";

export interface HomePageContainerProps extends Omit<HomePageProps, "model"> {
  readonly sources: HomeSources;
  /** Each worker's coordinator by title, as the window's thread list names it. */
  readonly coordinatorTitles: ReadonlyMap<string, string>;
}

const CODE_MODES: HomeStartInput["workingNowModes"] = ["code"];
const CHAT_AND_WORK_MODES: HomeStartInput["workingNowModes"] = ["chat", "work"];
const NO_BOARD_FACTS: ReadonlyMap<string, WorkingNowBoardFacts> = new Map();

/** Home with no cards to show, for a window whose card model has not been built. */
const EMPTY_HOME: HomeStartModel = {
  cards: [],
  cardCustomization: { order: [], visibility: [] },
  onCardCustomizationChange: () => {},
};

/**
 * Home's page and its cards, built from what the window hands it. The cards'
 * code loads with this page rather than with the window, and Code's board is
 * read while Home is open: the window read it on every Code navigation change
 * for a list that only Home shows.
 */
export function HomePageContainer({ sources, coordinatorTitles, ...page }: HomePageContainerProps) {
  const { codeNavigationRevision, loadCodeBoard, ...cardSources } = sources;
  const code = cardSources.activeMode === "code";
  const continueCards = useContinueCards(code ? loadCodeBoard : undefined, codeNavigationRevision);
  const { codeClient, workingNowProviders, workingNowThreads } = cardSources;
  // Pull requests and CI failures mount together and read the same snapshot;
  // sharing the read in flight makes that one host query, not two.
  const loadHomePullRequests = useMemo(
    () => sharePullRequestRead((query) => codeClient.queryProjectPullRequests(query)),
    [codeClient],
  );
  const workingNowBoardFacts = useMemo(
    () =>
      continueCards.kind === "ready" ? boardFactsByThread(continueCards.running) : NO_BOARD_FACTS,
    [continueCards],
  );
  // The provider of every thread Home could name, by thread id, for the Needs
  // you card: a waiting request carries a thread, not a provider.
  const needsYouThreadProviders = useMemo(() => {
    const byThread = new Map<string, ThreadProviderIdentity>();
    for (const { thread } of workingNowThreads) {
      const provider = threadProvider(thread, workingNowProviders);
      if (provider !== undefined) byThread.set(thread.threadId, provider);
    }
    return byThread;
  }, [workingNowProviders, workingNowThreads]);
  const model = useHomeStart({
    ...cardSources,
    loadHomePullRequests,
    needsYouCoordinatorTitles: coordinatorTitles,
    needsYouThreadProviders,
    workingNowBoardFacts,
    workingNowModes: code ? CODE_MODES : CHAT_AND_WORK_MODES,
  });
  const { rows } = page;
  const homeRows = useMemo(
    () => (code ? { ...rows, continueCards } : rows),
    [code, continueCards, rows],
  );
  return <HomePage {...page} model={model ?? EMPTY_HOME} rows={homeRows} />;
}
