import type { WorkBoardCard } from "@octant/contracts";
import {
  groupThreadBoardCards,
  type GroupThreadBoardCardsOptions,
  type ThreadBoardColumn,
  type ThreadBoardGrouping,
  type ThreadBoardProjectRef,
} from "../threadBoard/threadBoardGrouping";

export type WorkBoardGrouping = ThreadBoardGrouping;
export type WorkBoardColumn = ThreadBoardColumn<WorkBoardCard>;
export type WorkBoardProjectRef = ThreadBoardProjectRef;
export type GroupWorkBoardCardsOptions = GroupThreadBoardCardsOptions;

export function groupWorkBoardCards(
  cards: readonly WorkBoardCard[],
  grouping: WorkBoardGrouping,
  options: GroupWorkBoardCardsOptions,
): readonly WorkBoardColumn[] {
  return groupThreadBoardCards(cards, grouping, options);
}
