import { useCallback, useEffect, useRef, useState } from "react";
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
/** How long a frame stands still before it is printed. */
const STILL_MS = 150;

/** Printing takes up to a few frames, so it waits for what the person is doing. */
function whenIdle(work: () => void): () => void {
  if (typeof requestIdleCallback !== "function") {
    const timer = setTimeout(work, 0);
    return () => clearTimeout(timer);
  }
  const waiting = requestIdleCallback(work, { timeout: PATIENCE_MS });
  return () => cancelIdleCallback(waiting);
}

/**
 * A page that opens gets its size, its bar and its rows one after the other,
 * and beside a sidebar that slides it has another width in every frame.
 */
function onceStill(work: () => void): () => void {
  let stop: (() => void) | undefined;
  const timer = setTimeout(() => {
    stop = whenIdle(work);
  }, STILL_MS);
  return () => {
    clearTimeout(timer);
    stop?.();
  };
}

interface Print {
  readonly key: string;
  readonly image: LandscapeImage;
  /** Whether the system has read it, and so can show it. */
  readonly read: boolean;
}

/** What names the picture of a frame, and what it is printed from. */
function printOf(look: LandscapeLook | undefined, frame: LandscapeFrame | undefined) {
  const input = look && frame && { look, frame, ratio: PixelRatio.get() };
  return input && { input, key: landscapeKey(input) };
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
  /** Called as the first picture comes. */
  readonly onComes?: () => void;
  /** Whether the frame may yet change, so that one printed before waits too. */
  readonly waits?: boolean;
}) {
  const { onComes, waits = false } = props;
  const theme = useTheme();
  const wanted = printOf(props.look ?? theme.landscape, props.frame);
  const key = wanted?.key;
  const latest = useRef(wanted);
  latest.current = wanted;
  const [prints, setPrints] = useState<ReadonlyArray<Print>>(() => {
    const image = key === undefined || waits ? undefined : keptLandscape(key);
    return key === undefined || image === undefined ? [] : [{ key, image, read: true }];
  });
  // The newest print that the system has read. The ones under it go as it comes.
  const shown = prints.filter((print) => print.read).at(-1)?.key;
  const comes = shown !== undefined;
  useEffect(() => {
    if (comes) onComes?.();
  }, [comes, onComes]);
  useEffect(() => {
    if (key === undefined) {
      setPrints([]);
      return;
    }
    const print = () => {
      if (latest.current === undefined) return;
      const image = landscapeImage(latest.current.input);
      // The system reads a picture once. One that is on its way out when it is
      // wanted again has been read, and is the one to show as it is.
      setPrints((held) => [
        ...held.filter((one) => one.read && one.key !== key),
        held.find((one) => one.key === key) ?? { key, image, read: false },
      ]);
    };
    if (waits || keptLandscape(key) === undefined) return onceStill(print);
    print();
    return undefined;
  }, [key, waits]);
  return prints.map((print) => (
    <PrintedPicture
      from={props.from ?? 0}
      image={print.image}
      key={print.key}
      onGone={() => setPrints((held) => held.filter((one) => one.key !== print.key))}
      onRead={() =>
        setPrints((held) =>
          held.map((one) => (one.key === print.key ? { ...one, read: true } : one)),
        )
      }
      shown={print.key === shown}
    />
  ));
}

/**
 * For what lies over a page with a picture on it: nothing until the picture
 * comes, and then as one with it. Before that the page may still be moving.
 */
export function useComesWithPicture(
  frame: LandscapeFrame | undefined,
  waits: boolean,
): {
  readonly opacity: Animated.Value;
  readonly onComes: () => void;
} {
  const { landscape } = useTheme();
  const still = useReduceMotion();
  const [opacity] = useState(() => {
    const print = waits ? undefined : printOf(landscape, frame);
    return new Animated.Value(print !== undefined && keptLandscape(print.key) ? 1 : 0);
  });
  const onComes = useCallback(
    () =>
      Animated.timing(opacity, {
        toValue: 1,
        duration: still ? 0 : FADE_MS,
        useNativeDriver: true,
      }).start(),
    [opacity, still],
  );
  return { opacity, onComes };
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
      // Android halves a picture over 2048 pixels, which a tablet's is.
      resizeMethod="none"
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
