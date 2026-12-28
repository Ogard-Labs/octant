import type { ReactNode } from "react";
import type { Destination, MobilePlaceId } from "./places";

export interface PlaceTabsProps {
  readonly phone?: ReadonlyArray<Destination> | undefined;
  readonly onMore?: () => void;
  readonly active: MobilePlaceId;
  /** True on a page that ends in a reply field, which takes the bar's room. */
  readonly tabsHidden: boolean;
  readonly atRoot?: boolean;
  readonly rootScrolled?: boolean;
  /** True while a list's action bar has the corner a drawn New would cover. */
  readonly newHidden: boolean;
  /** How many threads wait for the person, worn by Inbox. */
  readonly inboxCount: number;
  readonly onSelect: (place: MobilePlaceId) => void;
  readonly onNew: () => void;
  /** Off while the computer new threads go to takes none from this phone. */
  readonly newDisabled: boolean;
  /** Each place's own stack, by place. A place not opened yet has none. */
  readonly screens: Readonly<Partial<Record<MobilePlaceId, ReactNode>>>;
}
