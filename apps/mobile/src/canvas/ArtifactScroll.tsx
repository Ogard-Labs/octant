import { createContext, use, type ComponentProps } from "react";
import { ScrollView } from "react-native";
import { PageScroll } from "../navigation/pageScroll";
import { NEW_BUTTON_CLEARANCE } from "../navigation/places";
import { OnWorkbenchStage } from "../navigation/stageBar";

export const OnArtifactPage = createContext(false);

/** The same readers open in a sheet, on the wide stage and below phone tabs.
 * Only the last needs room for the floating bar at the end of its content. */
export function ArtifactScroll(props: ComponentProps<typeof ScrollView>) {
  const page = use(OnArtifactPage);
  const stage = use(OnWorkbenchStage);
  if (!page) return <ScrollView {...props} />;
  return (
    <PageScroll
      {...props}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={[
        props.contentContainerStyle,
        !stage && { paddingBottom: NEW_BUTTON_CLEARANCE },
      ]}
    />
  );
}
