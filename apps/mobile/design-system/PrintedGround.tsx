import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Image,
  Platform,
  StyleSheet,
  View,
  type ImageSourcePropType,
  type LayoutChangeEvent,
} from "react-native";
import { Asset } from "expo-asset";
import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { LinearGradient } from "expo-linear-gradient";
import { ASCII_GROUND_SHADE, ASCII_RAMP } from "@octant/domain/ascii-print";
import {
  averageTint,
  groundLuminance,
  hexToRgb,
  pictureOpacity,
  type GroundRegions,
} from "./groundLegibility";
import {
  asciiGlyphRows,
  clampEffect,
  sourceKey,
  type GroundEffect,
  type GroundPattern,
  type Size,
} from "./groundPrint";
import { discardSnapshot } from "./printedSnapshot";
import { withAlpha } from "./tone";

export interface PrintedGroundPalette {
  readonly accent: string;
  /** The page and sidebar paints, and how bright the ground may get under them. */
  readonly regions: GroundRegions;
}

export interface PrintedGroundProps {
  readonly source?: ImageSourcePropType | undefined;
  /** How strongly the source is drawn where the shader does not calm it. */
  readonly sourceOpacity?: number;
  readonly pattern?: GroundPattern | undefined;
  readonly palette: PrintedGroundPalette;
  readonly effect: GroundEffect;
  readonly testID?: string;
}

const VERTEX_SHADER = `
attribute vec2 aPosition;
void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }
`;

const PATTERN_CODE: Readonly<Record<GroundPattern, number>> = {
  "pattern-mesh": 1,
  "pattern-topo": 2,
  "pattern-waves": 3,
  "pattern-grid": 4,
  "pattern-dots": 5,
  "pattern-weave": 6,
  "pattern-horizon": 7,
};

const EFFECT_CODE: Readonly<Record<GroundEffect["kind"], number>> = {
  none: 0,
  pixelate: 1,
  dither: 2,
  ascii: 3,
  halftone: 4,
  scanlines: 5,
};

/**
 * Draws a sampled picture (`uPattern == 0`) or one of the patterns in the
 * theme's colours, prints it with the chosen effect, and calms the result so
 * text reads on it.
 *
 * `bayer` mirrors `bayerThreshold` in groundPrint.ts: GLSL ES 1.0 has no
 * bitwise operators, so each bit is read with mod/floor and xor is
 * (a + b) mod 2. `settle` mirrors `settleGround` in groundLegibility.ts.
 */
const GLYPH_ROW_COUNT = ASCII_RAMP.length * 5;
const FRAGMENT_SHADER = `
precision highp float;
uniform sampler2D uPicture;
uniform vec2 uViewport;
uniform vec2 uPictureSize;
uniform float uCell;
uniform float uSteps;
uniform float uEffectMode;
uniform float uPattern;
uniform float uRatio;
uniform vec3 uBaseColor;
uniform vec3 uAccentColor;
uniform vec3 uSecondaryColor;
uniform float uDark;
uniform vec2 uVeil;
uniform vec2 uLit;
uniform float uGround;
uniform float uGlyphs[${String(GLYPH_ROW_COUNT)}];

float bit(float v, float b) { return mod(floor(v / b), 2.0); }
float bayer(vec2 p) {
  float x = mod(p.x, 8.0);
  float y = mod(p.y, 8.0);
  float v = mod(bit(x, 1.0) + bit(y, 1.0), 2.0) * 32.0 + bit(y, 1.0) * 16.0
          + mod(bit(x, 2.0) + bit(y, 2.0), 2.0) * 8.0 + bit(y, 2.0) * 4.0
          + mod(bit(x, 4.0) + bit(y, 4.0), 2.0) * 2.0 + bit(y, 4.0);
  return (v + 0.5) / 64.0;
}

float luminance(vec3 c) {
  vec3 low = c / 12.92;
  vec3 high = pow((c + 0.055) / 1.055, vec3(2.4));
  return dot(mix(low, high, step(0.04045, c)), vec3(0.2126, 0.7152, 0.0722));
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// What the stage (x) and the sidebar (y) show over this colour.
vec2 veiled(vec3 c) {
  return vec2(luminance(mix(c, uBaseColor, uVeil.x)), luminance(mix(c, uSecondaryColor, uVeil.y)));
}

vec3 settle(vec3 c) {
  vec2 rest = vec2(luminance(uBaseColor), luminance(uSecondaryColor));
  vec2 room = uLit - rest;
  vec2 limit = rest + room * (1.0 - exp(-1.5 * max((veiled(c) - rest) / room, 0.0)));
  vec3 page = uDark > 0.5 ? vec3(0.0) : uBaseColor;
  float side = uDark > 0.5 ? 1.0 : -1.0;
  vec2 slack = (limit - veiled(c)) * side + 0.00001;
  if (min(slack.x, slack.y) >= 0.0) return c;
  float low = 0.0;
  float high = 1.0;
  for (int i = 0; i < 12; i++) {
    float middle = (low + high) * 0.5;
    slack = (limit - veiled(mix(page, c, middle))) * side + 0.00001;
    if (min(slack.x, slack.y) >= 0.0) low = middle;
    else high = middle;
  }
  return mix(page, c, low);
}

vec3 hueComplement(vec3 col) {
  return clamp(vec3(col.b * 0.78 + col.r * 0.22, col.r * 0.55 + col.g * 0.45, col.g * 0.72 + col.b * 0.28), 0.0, 1.0);
}

// The brightest ink a pattern draws with, and the top of the ASCII ramp.
vec3 glowColor() {
  return uDark > 0.5 ? mix(uAccentColor, vec3(0.95), 0.28) : mix(uAccentColor, vec3(0.14), 0.34);
}

// A ball lit from one side, for a point on its disc in units of its radius.
float sphere(vec2 p, vec3 light) {
  vec3 normal = vec3(p, sqrt(max(0.0, 1.0 - dot(p, p))));
  float lit = max(0.0, dot(normal, light));
  return 0.05 + 0.95 * pow(lit, 1.35);
}

// A thin ellipse around the planet, hidden where it passes behind the body.
float orbit(vec2 q, vec2 axes, float body, float planetR, float thick) {
  vec2 e = q / axes;
  float reach = length(e);
  float away = abs(reach - 1.0) * reach / max(0.001, length(e / axes)) * planetR;
  float line = 1.0 - smoothstep(thick * 0.5, thick * 0.5 + 0.8, away);
  return line * (q.y > 0.0 ? 1.0 : 1.0 - body);
}

vec3 samplePattern(vec2 pt, vec2 uv) {
  vec3 base = uBaseColor;
  vec3 acc = uAccentColor;
  vec3 comp = hueComplement(acc);
  vec3 ink = uDark > 0.5 ? mix(base, vec3(1.0), 0.26) : mix(base, vec3(0.0), 0.22);

  // 1: Aurora mesh — rich multi-pole luminous glow tuned to active palette.
  if (uPattern < 1.5) {
    float g1 = exp(-dot(uv - vec2(0.18, 0.22), uv - vec2(0.18, 0.22)) * 3.2);
    float g2 = exp(-dot(uv - vec2(0.84, 0.74), uv - vec2(0.84, 0.74)) * 2.6);
    float g3 = exp(-dot(uv - vec2(0.68, 0.16), uv - vec2(0.68, 0.16)) * 3.8);
    float strength = uDark > 0.5 ? 0.84 : 0.62;
    vec3 col = mix(base, acc, clamp(g1 * strength + g3 * strength * 0.56, 0.0, 0.9));
    col = mix(col, comp, clamp(g2 * strength * 0.76, 0.0, 0.78));
    return col;
  }

  // 2: Topo contours — organic elevation map rings tinted with accent glow.
  if (uPattern < 2.5) {
    vec2 p = uv * vec2(3.4, 3.4 * (uViewport.y / max(1.0, uViewport.x)));
    float f = sin(p.x * 2.1 + cos(p.y * 1.7)) * 0.45
            + cos(p.y * 2.4 - sin(p.x * 1.5)) * 0.35
            + sin((p.x + p.y) * 1.3) * 0.2;
    float bands = fract(f * 5.2);
    float line = 1.0 - smoothstep(0.04, 0.13, abs(bands - 0.5));
    float major = 1.0 - smoothstep(0.03, 0.11, abs(fract(f * 1.3) - 0.5));
    float wash = clamp((f + 1.0) * 0.5, 0.0, 1.0);
    vec3 col = mix(base, mix(base, acc, uDark > 0.5 ? 0.34 : 0.28), wash);
    col = mix(col, ink, line * (uDark > 0.5 ? 0.48 : 0.44));
    col = mix(col, acc, major * (uDark > 0.5 ? 0.78 : 0.66));
    return col;
  }

  // 3: Silk waves — flowing diagonal interference ribbons.
  if (uPattern < 3.5) {
    float diag = uv.x * 1.15 + uv.y * 0.85;
    float w1 = sin(diag * 14.0 + sin(uv.y * 5.0) * 1.8) * 0.5 + 0.5;
    float w2 = cos((uv.x * 0.7 - uv.y * 1.1) * 10.0 + cos(uv.x * 4.0) * 1.5) * 0.5 + 0.5;
    float ribbon = smoothstep(0.42, 0.9, w1 * 0.65 + w2 * 0.35);
    float crest = smoothstep(0.76, 0.96, w1 * 0.7 + w2 * 0.3);
    vec3 col = mix(base, mix(base, comp, uDark > 0.5 ? 0.54 : 0.44), ribbon);
    col = mix(col, acc, crest * (uDark > 0.5 ? 0.82 : 0.68));
    return col;
  }

  // 4: Blueprint grid — major/minor architectural grid with accent crosshairs.
  if (uPattern < 4.5) {
    float majorStep = 36.0;
    float minorStep = 12.0;
    vec2 mj = abs(fract(pt / majorStep + 0.5) - 0.5) * majorStep;
    vec2 mn = abs(fract(pt / minorStep + 0.5) - 0.5) * minorStep;
    float majorLine = 1.0 - smoothstep(0.5, 1.45, min(mj.x, mj.y));
    float minorLine = 1.0 - smoothstep(0.35, 1.05, min(mn.x, mn.y));
    float crossDot = 1.0 - smoothstep(1.3, 2.6, length(mj));
    float glow = exp(-dot(uv - vec2(0.76, 0.24), uv - vec2(0.76, 0.24)) * 2.5);
    vec3 col = mix(base, acc, glow * (uDark > 0.5 ? 0.38 : 0.28));
    col = mix(col, ink, minorLine * (uDark > 0.5 ? 0.24 : 0.22));
    col = mix(col, mix(ink, acc, 0.6), majorLine * (uDark > 0.5 ? 0.58 : 0.52));
    col = mix(col, acc, crossDot * (uDark > 0.5 ? 0.9 : 0.78));
    return col;
  }

  // 5: Polka dots — staggered geometric dot matrix over soft accent gradient.
  if (uPattern < 5.5) {
    float stepPt = 20.0;
    vec2 q = pt / stepPt;
    float row = floor(q.y);
    vec2 cellUv = fract(vec2(q.x + mod(row, 2.0) * 0.5, q.y)) - 0.5;
    float d = length(cellUv) * stepPt;
    float grad = clamp(1.0 - length(uv - vec2(0.25, 0.25)) * 0.9, 0.0, 1.0);
    float radius = mix(2.0, 4.0, grad);
    float dotMask = 1.0 - smoothstep(radius - 0.6, radius + 0.6, d);
    vec3 col = mix(base, acc, grad * (uDark > 0.5 ? 0.34 : 0.24));
    col = mix(col, mix(ink, acc, 0.7), dotMask * (uDark > 0.5 ? 0.8 : 0.66));
    return col;
  }

  // 6: Woven — fine diagonal textile twill with luminous theme wash.
  if (uPattern < 6.5) {
    float period = 8.0;
    float diagA = mod(pt.x + pt.y, period) / period;
    float diagB = mod(pt.x - pt.y + 4096.0, period) / period;
    float strandA = smoothstep(0.18, 0.38, diagA) * (1.0 - smoothstep(0.62, 0.82, diagA));
    float strandB = smoothstep(0.18, 0.38, diagB) * (1.0 - smoothstep(0.62, 0.82, diagB));
    float weave = max(strandA * 0.72, strandB * 0.48);
    float wash = clamp(uv.x * 0.55 + (1.0 - uv.y) * 0.45, 0.0, 1.0);
    vec3 col = mix(base, mix(base, acc, uDark > 0.5 ? 0.48 : 0.34), wash);
    col = mix(col, mix(ink, acc, 0.5), weave * (uDark > 0.5 ? 0.42 : 0.36));
    return col;
  }

  // 7: Horizon — a lit planet low on the page, two tilted orbits around it,
  // a moon on the outer one and a few stars.
  vec2 size = uViewport / max(1.0, uRatio);
  float planetR = min(size.x * 0.4, size.y * 0.34);
  vec2 p = (pt - vec2(size.x * 0.42, size.y * 0.85)) / planetR;
  vec3 light = normalize(vec3(-0.62, -0.6, 0.5));
  float d = length(p);
  float body = 1.0 - smoothstep(1.0 - 1.5 / planetR, 1.0 + 1.5 / planetR, d);
  float field = body * sphere(p, light);
  float facing = dot(p / max(d, 0.001), normalize(light.xy)) * 0.5 + 0.5;
  field += (1.0 - body) * exp(-max(d - 1.0, 0.0) * 8.0) * facing * facing * 0.5;

  float printed = uEffectMode > 2.5 && uEffectMode < 4.5 ? uCell / max(1.0, uRatio) : 0.0;
  float thick = max(1.1, printed * 0.62);
  float c0 = cos(0.38);
  float s0 = sin(0.38);
  vec2 q = vec2(p.x * c0 - p.y * s0, p.x * s0 + p.y * c0);
  field = max(field, orbit(q, vec2(1.5, 0.4), body, planetR, thick) * 0.8);
  field = max(field, orbit(q, vec2(2.15, 0.66), body, planetR, thick) * 0.55);

  vec2 moonQ = vec2(2.15 * 0.58, -0.66 * 0.8146);
  vec2 moon = vec2(moonQ.x * c0 + moonQ.y * s0, -moonQ.x * s0 + moonQ.y * c0);
  float moonR = max(0.12, printed * 1.8 / planetR);
  vec2 m = (p - moon) / moonR;
  float onMoon = 1.0 - smoothstep(0.94, 1.06, length(m));
  field = mix(field, 0.25 + 0.75 * sphere(m, light), onMoon);

  float sky = (1.0 - body) * (1.0 - onMoon);
  float starStep = printed > 0.0 ? printed : 11.0;
  vec2 starCell = floor(pt / starStep);
  float star = fract(sin(dot(starCell, vec2(127.1, 311.7))) * 43758.5453);
  float glint = step(0.982, star) * (0.16 + 0.5 * fract(star * 977.0));
  if (printed == 0.0) glint *= 1.0 - smoothstep(0.08, 0.16, length(fract(pt / starStep) - 0.5));
  field = clamp(max(field, sky * glint), 0.0, 1.0);

  vec3 space = uDark > 0.5 ? base * 0.78 : mix(base, vec3(1.0), 0.12);
  vec3 glow = glowColor();
  // Characters and halftone dots are drawn from the smooth scene.
  if (printed > 0.0) return mix(space, glow, field);

  float matrixStep = 6.0;
  float radius = mix(0.0, 0.46, sqrt(field));
  float dotted = 1.0 - smoothstep(radius - 0.1, radius + 0.1, length(fract(pt / matrixStep) - 0.5));
  vec3 col = mix(space, glow, field * 0.24);
  return mix(col, glow, dotted * step(0.02, field) * (uDark > 0.5 ? 0.86 : 0.7));
}

vec3 sampleGround(vec2 px) {
  if (uPattern > 0.5) {
    vec2 pt = px / max(1.0, uRatio);
    vec2 uv = px / max(vec2(1.0), uViewport);
    return samplePattern(pt, uv);
  }
  float scale = max(uViewport.x / uPictureSize.x, uViewport.y / uPictureSize.y);
  vec2 pic = (px - uViewport * 0.5) / scale + uPictureSize * 0.5;
  return texture2D(uPicture, pic / uPictureSize).rgb;
}

// A cell of a picture is its average, as the desktop prints it. One point of a
// picture as fine as Signal says little about the rest of its cell.
vec3 sampleCell(vec2 centre, float side) {
  if (uPattern > 0.5) return sampleGround(centre);
  vec3 sum = vec3(0.0);
  for (int y = 0; y < 5; y++) {
    for (int x = 0; x < 5; x++) {
      sum += sampleGround(centre + (vec2(float(x), float(y)) - 2.0) * side * 0.2);
    }
  }
  return sum / 25.0;
}

void main() {
  vec2 top = vec2(gl_FragCoord.x, uViewport.y - gl_FragCoord.y);
  bool quantized = uEffectMode > 0.5 && uEffectMode < 4.5;
  vec2 cell = floor(top / uCell);
  vec3 c = quantized ? sampleCell((cell + 0.5) * uCell, uCell) : sampleGround(top);

  // 2: Ordered Bayer dither
  if (uEffectMode > 1.5 && uEffectMode < 2.5 && uSteps > 0.0) {
    float shift = (bayer(cell) - 0.5) / uSteps;
    c = floor(clamp(c + shift, 0.0, 1.0) * uSteps + 0.5) / uSteps;
  }

  // 3: ASCII glyph print
  if (uEffectMode > 2.5 && uEffectMode < 3.5) {
    float tone = clamp(luma(c), 0.0, 1.0);
    if (uPattern > 0.5) {
      // A pattern moves between the page and its glow, so that range spans the
      // ramp: read as plain luminance it used only the first few characters.
      float rest = luma(uBaseColor);
      tone = clamp((luma(c) - rest) / (luma(glowColor()) - rest), 0.0, 1.0);
    }
    float level = min(${String(ASCII_RAMP.length - 1)}.0, floor(tone * ${String(ASCII_RAMP.length)}.0));
    vec2 g = min(floor((top - cell * uCell) / uCell * 5.0), vec2(4.0));
    float index = level * 5.0 + g.y;
    float row = 0.0;
    for (int i = 0; i < ${String(GLYPH_ROW_COUNT)}; i++) {
      if (float(i) == index) row = uGlyphs[i];
    }
    float lit = bit(row, exp2(4.0 - g.x));
    if (uPattern > 0.5) {
      vec3 paper = uDark > 0.5 ? uBaseColor * 0.64 : mix(uBaseColor, vec3(1.0), 0.26);
      c = mix(paper, mix(c, glowColor(), 0.35), lit);
    } else {
      c *= mix(uGround, 1.0, lit);
    }
  }

  // 4: Halftone circular screen
  if (uEffectMode > 3.5 && uEffectMode < 4.5) {
    float hCell = max(6.0, uCell * 1.6);
    vec2 hIndex = floor(top / hCell);
    vec3 hc = sampleCell((hIndex + 0.5) * hCell, hCell);
    vec2 local = fract(top / hCell) - 0.5;
    float lum = dot(hc, vec3(0.2126, 0.7152, 0.0722));
    float tone = uDark > 0.5 ? clamp(lum * 1.45, 0.06, 1.0) : clamp((1.0 - lum) * 1.35 + 0.12, 0.08, 1.0);
    float radius = clamp(sqrt(tone) * 0.54, 0.12, 0.49);
    float mask = 1.0 - smoothstep(radius - 0.08, radius + 0.08, length(local));
    vec3 paper = uDark > 0.5 ? uBaseColor * 0.42 : mix(uBaseColor, vec3(1.0), 0.42);
    vec3 dotColor = uDark > 0.5 ? mix(hc, uAccentColor, 0.42) : mix(hc, uAccentColor, 0.38);
    c = mix(paper, dotColor, mask);
  }

  // 5: Scanlines
  if (uEffectMode > 4.5) {
    float period = max(3.0, uCell * 1.25);
    float band = sin((top.y / period) * 6.2831853) * 0.5 + 0.5;
    float line = mix(0.56, 1.18, smoothstep(0.2, 0.8, band));
    float sub = 0.92 + 0.08 * sin((top.x / max(2.0, period * 0.75)) * 6.2831853);
    c = clamp(c * line * sub, 0.0, 1.0);
  }

  gl_FragColor = vec4(settle(c), 1.0);
}
`;

interface Renderer {
  readonly gl: ExpoWebGLRenderingContext;
  readonly program: WebGLProgram;
  readonly vertexShader: WebGLShader;
  readonly fragmentShader: WebGLShader;
  readonly buffer: WebGLBuffer;
  readonly texture: WebGLTexture;
}

function disposeRenderer(renderer: Renderer): void {
  const { gl, program, vertexShader, fragmentShader, buffer, texture } = renderer;
  try {
    gl.deleteTexture(texture);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
  } catch {
    // Context may already be lost during unmount.
  }
  void GLView.destroyContextAsync(gl).catch(() => undefined);
}

interface LoadedPicture {
  readonly size: Size;
}

function compile(gl: WebGLRenderingContext, type: number, code: string): WebGLShader {
  const shader = gl.createShader(type);
  if (shader === null) throw new Error("Could not create a shader.");
  gl.shaderSource(shader, code);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
    throw new Error(gl.getShaderInfoLog(shader) ?? "Shader did not compile.");
  }
  return shader;
}

function createRenderer(gl: ExpoWebGLRenderingContext): Renderer {
  const program = gl.createProgram();
  const texture = gl.createTexture();
  const buffer = gl.createBuffer();
  if (program === null || texture === null || buffer === null) {
    if (texture !== null) gl.deleteTexture(texture);
    if (buffer !== null) gl.deleteBuffer(buffer);
    if (program !== null) gl.deleteProgram(program);
    throw new Error("Could not allocate GL objects.");
  }
  let vertexShader: WebGLShader | undefined;
  let fragmentShader: WebGLShader | undefined;
  try {
    vertexShader = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    fragmentShader = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
      throw new Error(gl.getProgramInfoLog(program) ?? "Program did not link.");
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "aPosition");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    return { gl, program, vertexShader, fragmentShader, buffer, texture };
  } catch (error) {
    if (vertexShader !== undefined) gl.deleteShader(vertexShader);
    if (fragmentShader !== undefined) gl.deleteShader(fragmentShader);
    gl.deleteTexture(texture);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    throw error;
  }
}

function sourceAsset(source: ImageSourcePropType): Asset | undefined {
  if (typeof source === "number") return Asset.fromModule(source);
  if (!Array.isArray(source) && "uri" in source && typeof source.uri === "string") {
    return Asset.fromURI(source.uri);
  }
  return undefined;
}

function nativeImageSize(uri: string): Promise<Size> {
  return new Promise((resolve, reject) => {
    Image.getSize(uri, (width, height) => resolve({ width, height }), reject);
  });
}

function loadWebImage(uri: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The picture could not be decoded."));
    image.src = uri;
  });
}

/**
 * Uploads the picture into the renderer's texture and reports its pixel size,
 * or `undefined` when `isCurrent` turned false while it loaded. Every await
 * finishes before the shared texture is touched, so a request that was
 * replaced mid-download never writes its picture over the newer one.
 */
async function uploadPicture(
  renderer: Renderer,
  source: ImageSourcePropType,
  filter: number,
  isCurrent: () => boolean,
): Promise<LoadedPicture | undefined> {
  const asset = sourceAsset(source);
  if (asset === undefined) throw new Error("Unsupported picture source.");
  await asset.downloadAsync();
  const { gl, texture } = renderer;
  const uri = asset.localUri ?? asset.uri;
  const webImage = Platform.OS === "web" ? await loadWebImage(uri) : undefined;
  const size =
    webImage !== undefined
      ? { width: webImage.naturalWidth, height: webImage.naturalHeight }
      : asset.width !== null && asset.height !== null
        ? { width: asset.width, height: asset.height }
        : await nativeImageSize(uri);
  if (!isCurrent()) return undefined;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  // Non-power-of-two pictures need clamped edges and no mipmaps in GLES 2.
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  if (webImage !== undefined) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, webImage);
    return { size };
  }
  // The native bridge reads a file-backed source that the DOM typings do not
  // describe, so the call goes through Reflect rather than a typed overload.
  Reflect.apply(gl.texImage2D, gl, [
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    { localUri: uri, ...size },
  ]);
  return { size };
}

function draw(
  renderer: Renderer,
  picture: LoadedPicture | undefined,
  pattern: GroundPattern | undefined,
  palette: PrintedGroundPalette,
  effect: GroundEffect,
  layoutWidth: number,
): void {
  const { gl, program } = renderer;
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  // A cell is `cell` points, so it grows with the buffer's pixel ratio.
  const ratio = layoutWidth > 0 ? width / layoutWidth : 1;
  const printed = effect.kind !== "none";
  const { dark, stage, sidebar } = palette.regions;
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const colour = (name: string, hex: string) => {
    const [red, green, blue] = hexToRgb(hex);
    gl.uniform3f(uniform(name), red, green, blue);
  };
  gl.viewport(0, 0, width, height);
  gl.useProgram(program);
  gl.uniform1i(uniform("uPicture"), 0);
  gl.uniform2f(uniform("uViewport"), width, height);
  gl.uniform2f(
    uniform("uPictureSize"),
    picture?.size.width ?? Math.max(1, width),
    picture?.size.height ?? Math.max(1, height),
  );
  gl.uniform1f(uniform("uCell"), printed ? effect.cell * ratio : 1);
  gl.uniform1f(uniform("uSteps"), effect.kind === "dither" ? effect.levels - 1 : 0);
  gl.uniform1f(uniform("uEffectMode"), EFFECT_CODE[effect.kind]);
  gl.uniform1f(uniform("uPattern"), pattern === undefined ? 0 : PATTERN_CODE[pattern]);
  gl.uniform1f(uniform("uRatio"), ratio);
  colour("uBaseColor", stage.paint);
  colour("uSecondaryColor", sidebar.paint);
  colour("uAccentColor", palette.accent);
  gl.uniform2f(uniform("uVeil"), stage.veil, sidebar.veil);
  gl.uniform2f(
    uniform("uLit"),
    groundLuminance(hexToRgb(stage.lit)),
    groundLuminance(hexToRgb(sidebar.lit)),
  );
  gl.uniform1f(uniform("uDark"), dark ? 1 : 0);
  gl.uniform1f(uniform("uGround"), ASCII_GROUND_SHADE);
  gl.uniform1fv(uniform("uGlyphs"), asciiGlyphRows());
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

/**
 * Saves the print as a picture, drawn once more into a buffer of its own. The
 * view's buffer goes to the screen with each frame and a phone hands back an
 * empty one, so a picture taken from it came out plain white. A simulator
 * keeps the old one, which hid that.
 */
async function savePrint(renderer: Renderer, print: () => void): Promise<string | undefined> {
  const { gl } = renderer;
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  const page = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  try {
    if (page === null || framebuffer === null) return undefined;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, page);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    // The shader reads the picture while it draws into the page.
    gl.bindTexture(gl.TEXTURE_2D, renderer.texture);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, page, 0);
    print();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.flushEXP();
    const shot = await GLView.takeSnapshotAsync(gl, {
      framebuffer,
      rect: { x: 0, y: 0, width, height },
      format: "jpeg",
      compress: 0.85,
    });
    const uri = typeof shot.uri === "string" ? shot.uri : shot.localUri;
    return typeof uri === "string" && uri.length > 0 ? uri : undefined;
  } finally {
    if (framebuffer !== null) gl.deleteFramebuffer(framebuffer);
    if (page !== null) gl.deleteTexture(page);
  }
}

/** A quiet wash in the theme's accent, until the shader draws or if it cannot. */
/** Stands for a pattern where the device cannot draw one. */
function PatternFallback(props: {
  readonly palette: PrintedGroundPalette;
  readonly testID?: string;
}) {
  const { accent, regions } = props.palette;
  const most = pictureOpacity(accent, regions);
  return (
    <LinearGradient
      colors={[
        withAlpha(accent, Math.min(most, regions.dark ? 0.32 : 0.16)),
        regions.stage.paint,
        withAlpha(accent, Math.min(most, regions.dark ? 0.2 : 0.1)),
      ]}
      end={{ x: 0.9, y: 0.95 }}
      start={{ x: 0.1, y: 0.05 }}
      style={StyleSheet.absoluteFill}
      {...(props.testID === undefined ? {} : { testID: props.testID })}
    />
  );
}

/**
 * The ground printed once through a fragment shader: either a sampled picture
 * or a theme-adaptive procedural pattern, optionally filtered through pixelate,
 * ordered Bayer dither, halftone, scanlines, or ASCII characters. It redraws
 * only when inputs or viewport size change, never on an animation loop.
 */
export function PrintedGround(props: PrintedGroundProps) {
  const effect = clampEffect(props.effect);
  const pattern = props.pattern;
  const isProcedural = pattern !== undefined;
  const needsShader = isProcedural || effect.kind !== "none";
  const [renderer, setRenderer] = useState<Renderer | undefined>();
  const [glKey, setGlKey] = useState(0);
  const rendererRef = useRef<Renderer | undefined>(undefined);
  const [layout, setLayout] = useState<Size>({ width: 0, height: 0 });
  const [contextFailed, setContextFailed] = useState(false);
  const [pictureFailed, setPictureFailed] = useState(false);
  const [picture, setPicture] = useState<LoadedPicture | undefined>();
  const [snapshotUri, setSnapshotUri] = useState<string | undefined>();
  const filter = effect.kind === "none" ? "linear" : "nearest";

  const failContext = useCallback((cause: unknown) => {
    if (__DEV__) console.warn("Printed ground fell back to the plain picture.", cause);
    setContextFailed(true);
  }, []);

  const releaseRenderer = useCallback(() => {
    const active = rendererRef.current;
    if (active === undefined) return;
    rendererRef.current = undefined;
    disposeRenderer(active);
  }, []);

  // Native iOS GLView destroys its EXGLContext if UIKit ever detaches the view
  // (e.g. during Fabric tree changes or background transitions). Detect a lost
  // context (`gl.getError() === undefined`) and remount a fresh GLView cleanly.
  const recoverLostContext = useCallback(() => {
    rendererRef.current = undefined;
    setRenderer(undefined);
    setPicture(undefined);
    setSnapshotUri(undefined);
    setGlKey((current) => current + 1);
  }, []);

  useEffect(() => releaseRenderer, [releaseRenderer]);

  // A snapshot is a file; the one it replaces, and the last one, go with it.
  useEffect(() => {
    if (snapshotUri === undefined) return;
    return () => discardSnapshot(snapshotUri);
  }, [snapshotUri]);

  useEffect(() => {
    if (needsShader) return;
    releaseRenderer();
    setRenderer(undefined);
    setPicture(undefined);
    setSnapshotUri(undefined);
  }, [needsShader, releaseRenderer]);

  const onContextCreate = useCallback(
    (gl: ExpoWebGLRenderingContext) => {
      releaseRenderer();
      try {
        const created = createRenderer(gl);
        rendererRef.current = created;
        setRenderer(created);
      } catch (cause) {
        void GLView.destroyContextAsync(gl).catch(() => undefined);
        failContext(cause);
      }
    },
    [failContext, releaseRenderer],
  );

  const { source } = props;
  const pictureKey = source === undefined ? "none" : sourceKey(source);
  useEffect(() => {
    if (renderer === undefined || isProcedural || source === undefined) return;
    let current = true;
    const { gl } = renderer;
    setPictureFailed(false);
    setSnapshotUri(undefined);
    void uploadPicture(
      renderer,
      source,
      filter === "linear" ? gl.LINEAR : gl.NEAREST,
      () => current,
    ).then(
      (loaded) => {
        if (current && loaded !== undefined) setPicture(loaded);
      },
      (cause: unknown) => {
        if (!current) return;
        if (__DEV__) console.warn("Printed ground could not load its picture.", cause);
        setPictureFailed(true);
      },
    );
    return () => {
      current = false;
    };
    // `source` is read through `pictureKey`, which changes whenever it does.
  }, [renderer, pictureKey, filter, isProcedural]);

  const { kind, cell, levels } = effect;
  // Redraw when a colour changes, not when a caller rebuilds the same palette.
  const paletteKey = JSON.stringify(props.palette);
  const palette = useMemo(() => props.palette, [paletteKey]);
  useEffect(() => {
    if (renderer === undefined) return;
    if (!isProcedural && picture === undefined) return;
    if (Platform.OS !== "web" && (layout.width <= 0 || layout.height <= 0)) return;
    if (
      Platform.OS !== "web" &&
      typeof renderer.gl.getError === "function" &&
      (renderer.gl.getError() as number | undefined) === undefined
    ) {
      recoverLostContext();
      return;
    }
    let current = true;
    // Reveal the freshly drawn GL surface immediately so switching themes,
    // patterns, or effects never lingers on a stale cached snapshot, then
    // debounce the snapshot capture so rapid taps do not backlog the GL queue.
    setSnapshotUri(undefined);
    const print = () =>
      draw(
        renderer,
        isProcedural ? undefined : picture,
        pattern,
        palette,
        { kind, cell, levels },
        layout.width,
      );
    try {
      print();
      renderer.gl.endFrameEXP();
    } catch (cause) {
      failContext(cause);
      return;
    }
    let snapshotTimer: ReturnType<typeof setTimeout> | undefined;
    if (Platform.OS !== "web" && typeof GLView.takeSnapshotAsync === "function") {
      snapshotTimer = setTimeout(() => {
        if (!current) return;
        void savePrint(renderer, print)
          .then((uri) => {
            if (uri === undefined) return;
            if (current) setSnapshotUri(uri);
            else discardSnapshot(uri);
          })
          .catch(() => {
            if (!current) return;
            if (
              typeof renderer.gl.getError === "function" &&
              (renderer.gl.getError() as number | undefined) === undefined
            ) {
              recoverLostContext();
            }
          });
      }, 240);
    }
    return () => {
      current = false;
      if (snapshotTimer !== undefined) clearTimeout(snapshotTimer);
    };
  }, [
    renderer,
    picture,
    isProcedural,
    pattern,
    palette,
    kind,
    cell,
    levels,
    layout.width,
    layout.height,
    failContext,
    recoverLostContext,
  ]);

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setLayout((previous) =>
      previous.width === width && previous.height === height ? previous : { width, height },
    );
  };

  const named = (suffix: string) =>
    props.testID === undefined ? {} : { testID: `${props.testID}${suffix}` };
  const drawnPicture = (input: ImageSourcePropType, suffix?: string) => (
    <Image
      accessibilityIgnoresInvertColors
      resizeMode="cover"
      source={input}
      style={[StyleSheet.absoluteFill, styles.picture, { opacity: props.sourceOpacity ?? 1 }]}
      {...(suffix === undefined ? {} : named(suffix))}
    />
  );

  if (!needsShader && source !== undefined) return drawnPicture(source, "");
  if (contextFailed) {
    return source !== undefined ? (
      drawnPicture(source, "-fallback")
    ) : (
      <PatternFallback palette={props.palette} {...named("-fallback")} />
    );
  }
  return (
    <View
      collapsable={false}
      onLayout={onLayout}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      {...named("")}
    >
      {/* Until a pattern is drawn the page has its average tone, so it does not flash. */}
      <View
        collapsable={false}
        style={[
          StyleSheet.absoluteFill,
          pattern === undefined
            ? null
            : {
                backgroundColor: withAlpha(
                  palette.accent,
                  averageTint(pattern, palette.accent, palette.regions),
                ),
              },
        ]}
      >
        {source === undefined ? null : drawnPicture(source)}
      </View>
      <View collapsable={false} style={StyleSheet.absoluteFill}>
        <GLView
          key={glKey}
          msaaSamples={0}
          onContextCreate={onContextCreate}
          style={StyleSheet.absoluteFill}
        />
      </View>
      <View collapsable={false} style={StyleSheet.absoluteFill}>
        {snapshotUri !== undefined && !pictureFailed ? (
          <Image
            accessibilityIgnoresInvertColors
            resizeMode="cover"
            source={{ uri: snapshotUri }}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
      </View>
      {pictureFailed && source !== undefined ? (
        <View
          style={[StyleSheet.absoluteFill, { backgroundColor: props.palette.regions.stage.paint }]}
        >
          {drawnPicture(source, "-fallback")}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // A bundled picture brings its file's size in pixels, which beats the edges
  // it is pinned to: the window then showed one corner of it.
  picture: { width: "100%", height: "100%" },
});
