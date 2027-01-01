import {
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Animated, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useIsFocused } from "@react-navigation/native";
import { useTheme, withAlpha } from "../../design-system";
import { lightIn, type LandscapeFrame } from "../../design-system/landscape";
import {
  HIDDEN,
  LandscapePicture,
  LetsGo,
  useComesWithPicture,
} from "../appearance/LandscapePicture";
import { CLEARS } from "./sceneryPlan";

/** What a page shows of the landscape, along its foot. */
export interface Scene {
  /** From where it begins down to the bottom of the screen, in points. */
  readonly height: number;
  /** How far up a keyboard holds the page, and the picture with it. */
  readonly lift?: number;
  readonly picture: Pick<LandscapeFrame, "pose" | "height" | "composed" | "sky" | "quiet">;
  /** The page's own tone where the picture begins. */
  readonly tone: string;
  /** Whether lines of text go out of sight over its first points. */
  readonly clears: boolean;
  /** Whether the page may yet turn out to be another, so that the picture waits to see. */
  readonly waits?: boolean;
}

/** One part of a picture this wide: from its left edge, or from further in. */
function SceneView(props: {
  readonly scene: Scene;
  readonly width: number;
  readonly from?: number;
}) {
  const { colors, landscape } = useTheme();
  const { clears, height, lift = 0, picture, tone, waits = false } = props.scene;
  const { width } = props;
  const frame = landscape && { ...picture, ...lightIn(landscape.kind, width), width };
  const { onComes, opacity } = useComesWithPicture(frame, waits);
  if (frame === undefined) return null;
  const open = picture.pose === "whole";
  return (
    <Animated.View style={[styles.scene, { height, bottom: lift, opacity }]}>
      {clears ? <LinearGradient colors={[withAlpha(tone, 0), tone]} style={styles.clears} /> : null}
      <View
        style={[
          styles.ground,
          open ? { backgroundColor: colors.canvas } : clears ? { backgroundColor: tone } : null,
        ]}
      >
        <LandscapePicture frame={frame} from={props.from ?? 0} onComes={onComes} waits={waits} />
        {open ? <LetsGo height={clears ? height - CLEARS : height} tone={tone} /> : null}
      </View>
    </Animated.View>
  );
}

/** A scene on a page this wide. */
interface Shown {
  readonly scene: Scene;
  readonly width: number;
}

interface Stage {
  /** What the controls beside the stage take, which its picture goes on behind. */
  readonly beside: number;
  /** Shows the page's scene there too, until the returned function is called. */
  readonly show: (shown: Shown) => () => void;
}

const StageContext = createContext<Stage | undefined>(undefined);
const ShownContext = createContext<Shown | undefined>(undefined);

/** For the workbench: the stage's page and the controls beside it have one picture. */
export function StageSceneryProvider(props: {
  readonly beside: number;
  readonly children: ReactNode;
}) {
  const { beside } = props;
  const [shown, setShown] = useState<Shown>();
  const stage = useMemo<Stage>(
    () => ({
      beside,
      show: (next) => {
        setShown(next);
        return () => setShown((now) => (now === next ? undefined : now));
      },
    }),
    [beside],
  );
  return (
    <StageContext value={stage}>
      <ShownContext value={shown}>{props.children}</ShownContext>
    </StageContext>
  );
}

/** A page that does not reach the controls has a picture of its own. */
export function ApartFromControls(props: {
  readonly apart: boolean;
  readonly children: ReactNode;
}) {
  const stage = use(StageContext);
  return <StageContext value={props.apart ? undefined : stage}>{props.children}</StageContext>;
}

/** Behind the controls: the rest of the picture that the page on the stage has. */
export function SceneryBeside() {
  const beside = use(StageContext)?.beside ?? 0;
  const shown = use(ShownContext);
  if (beside === 0 || shown === undefined) return null;
  return (
    <View {...HIDDEN} style={styles.page} testID="mobile-scenery-beside">
      <SceneView from={shown.width} scene={shown.scene} width={shown.width + beside} />
    </View>
  );
}

/** How wide the picture of a page this wide is, and what tells the controls of it. */
export function useStageScene({ scene, width }: Shown): {
  readonly across: number;
  readonly told: ReactElement | null;
} {
  const stage = use(StageContext);
  return {
    across: width + (stage?.beside ?? 0),
    told: stage === undefined ? null : <Told scene={scene} show={stage.show} width={width} />,
  };
}

function Told({ scene, show, width }: Shown & { readonly show: Stage["show"] }) {
  const focused = useIsFocused();
  const shown = { scene, width };
  const latest = useRef(shown);
  latest.current = shown;
  const key = JSON.stringify(shown);
  useEffect(() => (focused ? show(latest.current) : undefined), [focused, key, show]);
  return null;
}

/** A page's scene. */
export function PageScene(props: Shown) {
  const { across, told } = useStageScene(props);
  return (
    <>
      <SceneView scene={props.scene} width={across} />
      {told}
    </>
  );
}

const styles = StyleSheet.create({
  page: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, overflow: "hidden" },
  scene: { position: "absolute", left: 0, right: 0, overflow: "hidden" },
  clears: { height: CLEARS },
  ground: { flex: 1, overflow: "hidden" },
});
