import {
  cloneElement,
  use,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type LayoutRectangle,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { HeaderHeightContext, useFrameSize } from "@react-navigation/elements";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { space, useTheme } from "../../design-system";
import { lightIn, sheetBelow, sheetGround, toneAt } from "../../design-system/landscape";
import { HIDDEN, LandscapePicture, LetsGo } from "../appearance/LandscapePicture";
import {
  coveredFoot,
  footRoom,
  PageEdgeContext,
  PageFootContext,
  type PageEdge,
  type PageFoot,
} from "./pageFoot";
import { PageScene, useStageScene, type Scene } from "./scene";
import { CLEARS, sceneryPlan, startPicture, type StartWords } from "./sceneryPlan";

/** How long a bar stands still before that is how tall it is with its page at the top. */
const RESTS_MS = 700;

/**
 * What the screen's bar covers of a page that begins behind it. Once the bar
 * has stood still it covers no less than that: it folds as the page scrolls,
 * and the rows are back under all of it when the person lets go. It grows while
 * the page is pulled down, and the rows go down with it.
 */
function usePageEdge(behindBar: boolean): PageEdge {
  const bar = use(HeaderHeightContext) ?? 0;
  const page = useFrameSize((frame) => frame.height, true);
  const [rest, setRest] = useState<{ readonly bar: number; readonly page: number }>();
  const rests = rest?.page === page;
  useEffect(() => {
    if (!behindBar || rests) return undefined;
    const still = setTimeout(() => setRest({ bar, page }), RESTS_MS);
    return () => clearTimeout(still);
  }, [bar, behindBar, page, rests]);
  const covered = behindBar ? Math.max(bar, rests ? rest.bar : 0) : 0;
  const guess = behindBar && !rests;
  return useMemo(() => ({ covered, guess }), [covered, guess]);
}

/** For a screen: the landscape shows where its page has nothing written. */
export function PageSceneryProvider(props: {
  readonly tabs: boolean;
  /** Whether the page begins behind the screen's bar, and not right below it. */
  readonly behindBar: boolean;
  readonly children: ReactNode;
}) {
  const { behindBar, tabs } = props;
  const { landscape } = useTheme();
  const edge = usePageEdge(behindBar);
  const covered = coveredFoot(useSafeAreaInsets().bottom, tabs);
  const shows = landscape !== undefined;
  const foot = useMemo(() => (shows ? { tabs, covered } : undefined), [covered, shows, tabs]);
  return (
    <PageFootContext value={foot}>
      <PageEdgeContext value={edge}>{props.children}</PageEdgeContext>
    </PageFootContext>
  );
}

export interface ListScenery {
  /** For what the list holds. */
  readonly foot: PageFoot;
  /** For the list, which says where it stands on its page. */
  readonly list: Pick<ScrollViewProps, "contentContainerStyle" | "onLayout" | "refreshControl">;
  /** To stand after the last of what the list holds. */
  readonly mark: ReactElement;
  /** To stand after the list itself, which the system looks for as the page's first view. */
  readonly scenery: ReactElement;
}

/** For the list that fills a page: the landscape under its last line, where one shows. */
export function useListScenery(
  props: Pick<ScrollViewProps, "contentContainerStyle" | "refreshControl">,
): ListScenery | undefined {
  const { contentContainerStyle: content, refreshControl } = props;
  const page = use(PageFootContext);
  const foot = useMemo(() => page && ({ ...page, list: true } as const), [page]);
  const edge = use(PageEdgeContext).covered;
  const [top, setTop] = useState(0);
  const [words, setWords] = useState<number>();
  if (foot === undefined) return undefined;
  const leaves = StyleSheet.flatten(content)?.paddingBottom;
  const missing = footRoom(foot) - (typeof leaves === "number" ? leaves : 0);
  // A browser tells of a view's layout only when its size changes, not when it
  // moves. There the mark takes what the words leave, and so changes with them.
  const web = Platform.OS === "web";
  const place = { onLayout: (event: LayoutChangeEvent) => setTop(event.nativeEvent.layout.y) };
  return {
    foot,
    list: {
      contentContainerStyle: [content, web && { flexGrow: 1 }],
      // Everywhere but on iOS a list stands inside its refresh control, so
      // only that can say where on the page.
      ...(refreshControl === undefined || Platform.OS === "ios"
        ? place
        : { refreshControl: cloneElement(refreshControl, place) }),
    },
    mark: (
      <View
        onLayout={(event) => setWords(event.nativeEvent.layout.y)}
        // All of it: a row that scrolls sideways would grow too.
        style={[{ minHeight: Math.max(0, missing) }, web && { flexGrow: 1000 }]}
      />
    ),
    scenery: <PageScenery end={words === undefined ? undefined : top + edge + words} foot={foot} />,
  };
}

/**
 * The landscape a page has where nothing is written: from the last line to the
 * foot of the screen, or behind the tabs where the page is full. It lies over
 * the end of the list, whose rows go out of sight before they reach it, so no
 * text stands on its dots. The page's own tone lets go of it at the top.
 */
export function PageScenery(props: {
  /** Where the page's words end, from its top. */
  readonly end: number | undefined;
  readonly foot: PageFoot;
}) {
  const { landscape, sheet } = useTheme();
  const { guess } = use(PageEdgeContext);
  const [page, setPage] = useState({ width: 0, height: 0 });
  if (landscape === undefined) return null;
  const plan = sceneryPlan({ ...page, ...props.foot, end: props.end, kind: landscape.kind });
  return (
    <View
      {...HIDDEN}
      onLayout={({ nativeEvent: { layout } }) =>
        setPage({ width: layout.width, height: layout.height })
      }
      style={styles.page}
      testID="mobile-page-scenery"
    >
      {plan === undefined ? null : (
        <PageScene
          scene={{
            ...plan,
            tone: toneAt(sheet, 1 - (plan.height - CLEARS) / page.height),
            clears: true,
            waits: guess,
          }}
          width={page.width}
        />
      )}
    </View>
  );
}

/** The height and width of a thread's foot: its message box and the cards over it. */
export type FootSize = Pick<LayoutRectangle, "width" | "height">;

/** The page's tones behind a foot this tall, from where it begins to the bottom of the screen. */
export function useFootSheet(foot: FootSize): ReadonlyArray<string> {
  const { sheet } = useTheme();
  const covered = useSafeAreaInsets().bottom;
  const page = useWindowDimensions().height - (use(HeaderHeightContext) ?? 0);
  const { height } = foot;
  return useMemo(
    () => sheetBelow(sheet, 1 - (height + covered) / Math.max(1, page)),
    [covered, height, page, sheet],
  );
}

/** How far the low picture reaches up behind a message box, and the least foot it is for. */
const FOOT_PICTURE = { most: 120, least: 48 } as const;
/** How far down a keyboard's rounded corners show what is under them. */
const KEYBOARD_CORNER = 40;

/**
 * What a thread's foot stands on, since the transcript passes behind it while
 * the keyboard is up: the page's own tones there, and the low picture. The
 * picture goes no higher than the message box, whose glass carries its words: a
 * line or a queued message over it stands on the page. None over a photo or a
 * pattern, which shows through.
 */
export function FootGround(props: {
  readonly foot: FootSize;
  /** How tall the message box is, with its pills. */
  readonly box: number;
}) {
  const { backgroundActive, landscape } = useTheme();
  const tones = useFootSheet(props.foot);
  const covered = useSafeAreaInsets().bottom;
  if (backgroundActive) return null;
  const { height, width } = props.foot;
  const below = Math.max(covered, KEYBOARD_CORNER);
  const low = covered + Math.min(height, props.box, FOOT_PICTURE.most);
  const [tone = "transparent"] = tones;
  return (
    <View
      {...HIDDEN}
      style={[styles.footGround, { bottom: -below, backgroundColor: tones.at(-1) }]}
      testID="mobile-thread-foot-ground"
    >
      <View style={[styles.page, { bottom: below - covered }, sheetGround(tones)]}>
        {/* While an answer is written the message box is gone, and so is the picture's room. */}
        {landscape === undefined || height < FOOT_PICTURE.least ? null : (
          <PageScene
            scene={{
              height: low,
              picture: { pose: "low", height: low, composed: low },
              tone,
              clears: false,
            }}
            width={width}
          />
        )}
      </View>
    </View>
  );
}

/** A page that only starts something, and where its words are, in points. */
export interface StartPage {
  /** The page's size, without what a keyboard covers of it. */
  readonly width: number;
  readonly height: number;
  /** What the system covers under the page's own foot. */
  readonly covered: number;
  /** How far up the keyboard holds it. */
  readonly lift: number;
  readonly words: StartWords;
}

/** The picture behind a whole start page, quiet where its words are. */
function startScene(page: StartPage, tone: string): Scene {
  const height = page.height + page.covered;
  return {
    height,
    lift: page.lift,
    picture: startPicture({ ...page, height }),
    tone,
    clears: false,
  };
}

/**
 * The landscape behind a whole page that only starts something, from its bar to
 * the foot of the screen. The message box stands over its land. It rides on the
 * keyboard with the page, and is then composed for what the keyboard leaves.
 */
export function StartScenery(props: { readonly page: StartPage | undefined }) {
  const { landscape, topTone } = useTheme();
  const { page } = props;
  if (landscape === undefined || page === undefined) return null;
  return (
    <StartPicture
      covered={page.covered}
      kind={landscape.kind}
      scene={startScene(page, topTone)}
      width={page.width}
    />
  );
}

/** Its ground is the page's, so what it lacks as the keyboard goes is open sky. */
function StartPicture(props: {
  readonly scene: Scene;
  readonly width: number;
  readonly covered: number;
  readonly kind: Parameters<typeof lightIn>[0];
}) {
  const { colors } = useTheme();
  const { scene } = props;
  const { across, told } = useStageScene(props);
  return (
    <View
      {...HIDDEN}
      style={[styles.page, { bottom: -props.covered, backgroundColor: colors.canvas }]}
      testID="mobile-start-scenery"
    >
      <LandscapePicture
        frame={{ ...scene.picture, ...lightIn(props.kind, across), width: across }}
      />
      <LetsGo height={scene.height} tone={scene.tone} />
      {told}
    </View>
  );
}

/**
 * A stage with nothing open in it, which runs to the foot of the screen: a few
 * words in the middle, over the landscape.
 */
export function EmptyStage(props: {
  readonly children: ReactNode;
  /** How its words stand together. */
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string | undefined;
}) {
  const [room, setRoom] = useState<LayoutRectangle>();
  const [words, setWords] = useState<LayoutRectangle>();
  return (
    <View
      onLayout={(event) => setRoom(event.nativeEvent.layout)}
      style={styles.emptyStage}
      testID={props.testID}
    >
      {room === undefined || words === undefined ? null : (
        <StartScenery
          page={{
            width: room.width,
            height: room.height,
            covered: 0,
            lift: 0,
            words: { middle: room.height / 2, width: words.width, height: words.height },
          }}
        />
      )}
      <View onLayout={(event) => setWords(event.nativeEvent.layout)} style={props.style}>
        {props.children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  emptyStage: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.xl,
  },
  page: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, overflow: "hidden" },
  footGround: { position: "absolute", top: 0, left: 0, right: 0 },
});
