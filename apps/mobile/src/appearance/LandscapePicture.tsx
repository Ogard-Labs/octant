import { useEffect, useRef, useState } from "react";
import { LinearGradient } from "expo-linear-gradient";
import { Animated, PixelRatio, StyleSheet } from "react-native";
import { useTheme, withAlpha } from "../../design-system";
import {
  keptLandscape,
  landscapeImage,
  landscapeKey,
  type LandscapeFrame,
  type LandscapeImage,
  type LandscapeLook,
} from "../../design-system/landscape";
import { useReduceMotion } from "../ui/useReduceMotion";

/** As long as a picture takes to come, and the one before it to go. */
const FADE_MS = 320;
/** The longest a picture waits for the app to have nothing else to do. */
const PATIENCE_MS = 500;

/** Printing takes up to a few frames, so it waits for what the person is doing. */
function whenIdle(work: () => void): () => void {
  if (typeof requestIdleCallback !== "function") {
    const timer = setTimeout(work, 0);
    return () => clearTimeout(timer);
  }
  const waiting = requestIdleCallback(work, { timeout: PATIENCE_MS });
  return () => cancelIdleCallback(waiting);
}

interface Print {
  readonly key: string;
  readonly image: LandscapeImage;
}

/**
 * The landscape a person chose, composed for a frame: points of light with
 * nothing between them, so what it stands on is the page it is in. It is
 * printed once for a frame and a look and then stands still, and it lies along
 * the foot of the view it is in. Another frame's print takes its place when it
 * is ready, so the picture is never gone in between.
 */
export function LandscapePicture(props: {
  readonly frame: LandscapeFrame;
  /** How far its left edge is out of the view to the left, in points. */
  readonly from?: number;
  /** Another theme's, for a preview of it. */
  readonly look?: LandscapeLook;
}) {
  const theme = useTheme();
  const landscape = props.look ?? theme.landscape;
  const input = landscape && { look: landscape, frame: props.frame, ratio: PixelRatio.get() };
  const key = input && landscapeKey(input);
  const latest = useRef(input);
  latest.current = input;
  const [prints, setPrints] = useState<ReadonlyArray<Print>>(() => {
    const image = key === undefined ? undefined : keptLandscape(key);
    return key === undefined || image === undefined ? [] : [{ key, image }];
  });
  // The newest print that the system has read. The ones under it go as it comes.
  const [shown, setShown] = useState(prints[0]?.key);
  useEffect(() => {
    if (key === undefined) {
      setPrints([]);
      return;
    }
    const print = () => {
      if (latest.current === undefined) return;
      const image = landscapeImage(latest.current);
      setPrints((held) => [...held.filter((one) => one.key !== key).slice(-1), { key, image }]);
    };
    if (keptLandscape(key) === undefined) return whenIdle(print);
    print();
    return undefined;
  }, [key]);
  return prints.map((print) => (
    <PrintedPicture
      from={props.from ?? 0}
      image={print.image}
      key={print.key}
      onGone={() => setPrints((held) => held.filter((one) => one.key !== print.key))}
      onRead={() => setShown(print.key)}
      shown={print.key === shown}
    />
  ));
}

function PrintedPicture(props: {
  readonly image: LandscapeImage;
  readonly from: number;
  readonly shown: boolean;
  readonly onRead: () => void;
  readonly onGone: () => void;
}) {
  const { image, shown } = props;
  const still = useReduceMotion();
  const [opacity] = useState(() => new Animated.Value(shown ? 1 : 0));
  // Only a picture that has been seen can go; one still to come is read first.
  const seen = useRef(shown);
  const gone = useRef(props.onGone);
  gone.current = props.onGone;
  useEffect(() => {
    if (shown) seen.current = true;
    else if (!seen.current) return;
    const fade = Animated.timing(opacity, {
      toValue: shown ? 1 : 0,
      duration: still ? 0 : FADE_MS,
      useNativeDriver: true,
    });
    fade.start(({ finished }) => {
      if (finished && !shown) gone.current();
    });
    return () => fade.stop();
  }, [opacity, shown, still]);
  return (
    <Animated.Image
      accessible={false}
      // Android fades a picture in by itself, which would do it twice.
      fadeDuration={0}
      onLoad={props.onRead}
      resizeMode="stretch"
      source={{ uri: image.uri }}
      style={[
        styles.picture,
        { width: image.width, height: image.height, left: -props.from, opacity },
      ]}
      testID="mobile-landscape"
    />
  );
}

/** Nothing of it is for touch or for a screen reader. */
export const HIDDEN = {
  accessibilityElementsHidden: true,
  "aria-hidden": true,
  importantForAccessibility: "no-hide-descendants",
  pointerEvents: "none",
} as const;

/** How the page's tone goes over into the picture, as on the desktop: most of it in the middle. */
const GOING = [1, 0.84, 0.5, 0.16, 0.03, 0] as const;
const GOES_OVER = 0.4;
const LONGEST = 200;

/** The page's tone at the top of an open picture this tall, letting go of it. */
export function LetsGo(props: { readonly tone: string; readonly height: number }) {
  const [first, second, ...rest] = GOING.map((share) => withAlpha(props.tone, share));
  return (
    <LinearGradient
      colors={[first ?? props.tone, second ?? props.tone, ...rest]}
      style={[styles.letsGo, { height: Math.min(LONGEST, props.height * GOES_OVER) }]}
    />
  );
}

const styles = StyleSheet.create({
  picture: { position: "absolute", bottom: 0 },
  letsGo: { position: "absolute", top: 0, left: 0, right: 0 },
});
