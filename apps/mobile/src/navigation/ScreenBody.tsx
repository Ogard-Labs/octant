import { View, type ViewProps } from "react-native";

/**
 * A screen's outermost view, holding what the screen draws. The system finds
 * the list its bar fades over, and that the tab bar shrinks for, only as the
 * screen's first view. A plain view that carries a testID is drawn as an empty
 * view with its children beside it rather than inside it (the native renderer
 * keeps the view for its identifier but flattens what it holds), so that empty
 * view came first and the list went unfound: Threads, Inbox, Pull requests and
 * a thread kept a hard edge under the bar and a full tab bar (iOS 27.2).
 */
export function ScreenBody(props: ViewProps) {
  return <View {...props} collapsable={false} />;
}
