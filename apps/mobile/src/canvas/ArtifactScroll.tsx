import { createContext, use, type ComponentProps } from "react";
import { ScrollView } from "react-native";
import { PageFootContext } from "../navigation/pageFoot";
import { PageScroll } from "../navigation/pageScroll";
import { NEW_BUTTON_CLEARANCE } from "../navigation/places";
import { OnWorkbenchStage } from "../navigation/stageBar";

export const OnArtifactPage = createContext(false);

/** The same readers open in a sheet, on the wide stage and below phone tabs.
 * Only the last needs room for the floating bar at the end of its content.
 * The landscape stands under the library alone: an artifact has its own ground. */
export function ArtifactScroll({
  library = false,
  ...props
}: ComponentProps<typeof ScrollView> & { readonly library?: boolean }) {
  const page = use(OnArtifactPage);
  const stage = use(OnWorkbenchStage);
  const foot = use(PageFootContext);
  if (!page) return <ScrollView {...props} />;
  return (
    <PageFootContext value={library ? foot : undefined}>
      <PageScroll
        contentInsetAdjustmentBehavior="never"
        {...props}
        contentContainerStyle={[
          props.contentContainerStyle,
          !stage && { paddingBottom: NEW_BUTTON_CLEARANCE },
        ]}
      />
    </PageFootContext>
  );
}
