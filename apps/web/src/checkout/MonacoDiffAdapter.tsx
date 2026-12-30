import type { CodeReviewLineMark } from "./CodeReviewLineAttribution";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { EditorTypographyProjection } from "@octant/theme/typography";
import { useEditorColorProjection } from "../theme/ThemeSettingsProvider";
import { useTypographyProjection } from "../theme/TypographyProvider";
import type {
  MonacoDiffLineNumbers,
  MonacoDiffRuntime,
  MonacoDiffSession,
} from "./MonacoEditorAdapter";
import { OctantAlert } from "../ui/base/OctantAlert";

export interface MonacoDiffAdapterProps {
  readonly ariaLabel: string;
  readonly language: string;
  readonly loadRuntime?: () => Promise<MonacoDiffRuntime>;
  readonly modelUriBase: string;
  readonly modified: string;
  readonly original: string;
  readonly renderSideBySide: boolean;
  readonly ignoreTrimWhitespace?: boolean;
  readonly onReadyChange?: (ready: boolean) => void;
  readonly onSelectLine?: (selection: {
    readonly side: "original" | "modified";
    readonly line: number;
  }) => void;
  readonly lineNumbers?: MonacoDiffLineNumbers;
  readonly typography?: EditorTypographyProjection;
  readonly lineAttribution?: ReadonlyArray<CodeReviewLineMark & { readonly line: number }>;
}

export function MonacoDiffAdapter(props: MonacoDiffAdapterProps) {
  const contextualTypography = useTypographyProjection("editor");
  const typography = props.typography ?? contextualTypography;
  const colors = useEditorColorProjection();
  const [runtimeUnavailable, setRuntimeUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const element = useRef<HTMLDivElement>(null);
  const latestProps = useRef(props);
  const latestTypography = useRef(typography);
  const latestColors = useRef(colors);
  const session = useRef<MonacoDiffSession | undefined>(undefined);
  const loader = props.loadRuntime ?? loadMonacoDiffRuntime;

  useLayoutEffect(() => {
    latestProps.current = props;
  }, [props]);

  useLayoutEffect(() => {
    latestTypography.current = typography;
  }, [typography]);

  useLayoutEffect(() => {
    latestColors.current = colors;
  }, [colors]);

  useEffect(() => {
    let disposed = false;
    setRuntimeUnavailable(false);
    void loader()
      .then((runtime) => {
        if (disposed || element.current === null) return;
        const mounted = runtime.mountDiff(element.current, {
          colors: latestColors.current,
          language: latestProps.current.language,
          modelUriBase: props.modelUriBase,
          original: latestProps.current.original,
          modified: latestProps.current.modified,
          renderSideBySide: latestProps.current.renderSideBySide,
          ...(latestProps.current.ignoreTrimWhitespace === undefined
            ? {}
            : { ignoreTrimWhitespace: latestProps.current.ignoreTrimWhitespace }),
          ...(latestProps.current.onSelectLine === undefined
            ? {}
            : {
                onSelectLine: (selection: { side: "original" | "modified"; line: number }) =>
                  latestProps.current.onSelectLine?.(selection),
              }),
          typography: latestTypography.current,
        });
        if (disposed) mounted.dispose();
        else {
          session.current = mounted;
          if (latestProps.current.lineNumbers !== undefined)
            mounted.setLineNumbers?.(latestProps.current.lineNumbers);
          mounted.setLineAttribution?.(latestProps.current.lineAttribution ?? []);
          latestProps.current.onReadyChange?.(true);
        }
      })
      .catch(() => {
        if (!disposed) setRuntimeUnavailable(true);
      });
    return () => {
      disposed = true;
      latestProps.current.onReadyChange?.(false);
      session.current?.dispose();
      session.current = undefined;
    };
  }, [attempt, loader, props.modelUriBase]);

  useEffect(
    () => session.current?.setValues({ original: props.original, modified: props.modified }),
    [props.modified, props.original],
  );
  useEffect(() => {
    if (props.lineNumbers !== undefined) session.current?.setLineNumbers?.(props.lineNumbers);
  }, [props.lineNumbers]);
  useEffect(
    () => session.current?.setRenderSideBySide(props.renderSideBySide),
    [props.renderSideBySide],
  );
  useEffect(() => session.current?.setTypography?.(typography), [typography]);
  useEffect(() => session.current?.setColors?.(colors), [colors]);
  useEffect(() => {
    if (props.ignoreTrimWhitespace !== undefined)
      session.current?.setIgnoreTrimWhitespace?.(props.ignoreTrimWhitespace);
  }, [props.ignoreTrimWhitespace]);

  useEffect(
    () => session.current?.setLineAttribution?.(props.lineAttribution ?? []),
    [props.lineAttribution, props.modified],
  );

  return (
    <>
      <section aria-label={props.ariaLabel} className="code-diff-pane__editor" ref={element} />
      {runtimeUnavailable ? (
        <OctantAlert layout="row" onRetry={() => setAttempt((count) => count + 1)} tone="danger">
          Couldn't load the editor.
        </OctantAlert>
      ) : null}
    </>
  );
}

async function loadMonacoDiffRuntime(): Promise<MonacoDiffRuntime> {
  return import("./monacoRuntime");
}
