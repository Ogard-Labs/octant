import { Effect, Schema, SchemaAST } from "effect";

/** The longest a screen recording runs; one that long still fits the artifact store. */
export const DEVICE_RECORDING_LIMIT_SECONDS = 60;

/** The longest address Open URL sends to a device. */
export const DEVICE_OPEN_URL_MAX_LENGTH = 2_048;

/**
 * An address a person asked a Simulator or emulator to open.
 *
 * Only credential-free `http` and `https` addresses, in the form the URL
 * parser writes them back. Every other scheme, including `javascript:`,
 * `file:`, `data:`, and app deep links, is refused: the confirmation must
 * show exactly what the device receives, and a parsed-and-rewritten form is
 * the only one where the shown text and the sent text cannot differ.
 */
export const DeviceOpenUrl = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(DEVICE_OPEN_URL_MAX_LENGTH),
  Schema.makeFilter(
    (value) => {
      let parsed: URL;
      try {
        parsed = new URL(value);
      } catch {
        return false;
      }
      return (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        parsed.hostname !== "" &&
        parsed.username === "" &&
        parsed.password === "" &&
        parsed.href === value
      );
    },
    { message: "Open URL takes a credential-free http or https address." },
  ),
);
export type DeviceOpenUrl = typeof DeviceOpenUrl.Type;

export const isDeviceOpenUrl = Schema.is(DeviceOpenUrl);
export const decodeDeviceOpenUrl = Schema.decodeUnknownSync(DeviceOpenUrl);

/**
 * The orientation Rotate sets. The pane names the one it is not showing, so
 * the same request means the same thing on a Simulator and an emulator.
 */
export const DeviceOrientation = Schema.Literals(["portrait", "landscape"]);
export type DeviceOrientation = typeof DeviceOrientation.Type;

/** The hinge angle a fold sets: 0 is closed, 180 is flat. */
export const DeviceFoldDegrees = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 180 }));
export type DeviceFoldDegrees = typeof DeviceFoldDegrees.Type;

/** Below this angle a foldable shows its outer screen; from it, the inner one. */
export const DEVICE_FOLD_INNER_SCREEN_DEGREES = 90;

/** How long a finger is held down: long enough to be a hold, short enough to end. */
export const DEVICE_HOLD_MIN_MS = 300;
export const DEVICE_HOLD_MAX_MS = 10_000;

/** How far one pinch zooms: below 1 the fingers come together, above 1 they spread. */
export const DeviceZoomScale = Schema.Number.check(
  Schema.isFinite(),
  Schema.isBetween({ minimum: 0.1, maximum: 10 }),
);
export type DeviceZoomScale = typeof DeviceZoomScale.Type;

/**
 * Device actions this host performs beyond the original set, so a pane offers
 * one only once its host says so and never shows it disabled. A host that
 * predates a flag omits it. Flags this renderer does not know are ignored
 * rather than refused, so a newer host can add the next one without breaking
 * an older pane.
 */
const DeviceHostCapabilitiesStruct = Schema.Struct({
  openUrl: Schema.optional(Schema.Boolean),
  recordScreen: Schema.optional(Schema.Boolean),
  /** Volume up and down, sent as the `volume-up` and `volume-down` hardware keys. */
  volume: Schema.optional(Schema.Boolean),
  rotate: Schema.optional(Schema.Boolean),
  /** A held press, sent as `long-press` with how long the finger stays down. */
  longPress: Schema.optional(Schema.Boolean),
  /** Two fingers coming together or apart, sent as `pinch`. */
  pinch: Schema.optional(Schema.Boolean),
  /** The devices with a hinge, by their identifier; only these take `fold`. */
  foldable: Schema.optional(Schema.Array(Schema.String).check(Schema.isMaxLength(256))),
  /**
   * What the reader does in its own pane on this thread runs with no Allow
   * input and no confirmation. The host decides it for who is asking, and
   * decides every request again; a pane that reads it only stops asking.
   */
  actsWithoutAsking: Schema.optional(Schema.Boolean),
});

const parseDeviceHostCapabilities = Schema.decodeUnknownEffect(DeviceHostCapabilitiesStruct);

export const DeviceHostCapabilities = Schema.make<
  Schema.Codec<
    typeof DeviceHostCapabilitiesStruct.Type,
    typeof DeviceHostCapabilitiesStruct.Encoded
  >
>(
  new SchemaAST.Declaration(
    [],
    () => (input, _self, options) =>
      parseDeviceHostCapabilities(input, { ...options, onExcessProperty: "ignore" }).pipe(
        Effect.mapError((error) => error.issue),
      ),
    DeviceHostCapabilitiesStruct.ast.annotations,
  ),
);
export type DeviceHostCapabilities = typeof DeviceHostCapabilities.Type;
