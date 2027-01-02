import "../styles/code-line-attribution.css";
import { useContext, useEffect, useMemo, useState } from "react";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import { decodeCodeRelativePath, type CodeCheckoutId } from "@octant/contracts/checkout-threads";
import {
  MAX_CODE_LINE_ATTRIBUTION_LINES,
  type CodeLineAttributionQuery,
  type CodeLineAttributionResult,
  type CodeLineOrigin,
} from "@octant/contracts/code-operations";
import { OctantButton } from "../ui/base/OctantButton";
import { useHostProviderAccounts } from "../providers/hostProviderAccounts";
import { handoffEndpointLabel } from "../transcript/TranscriptHandoff";
import { attributionTime, lineOriginLabel } from "./lineAttributionAction";
import { CheckoutTurnAttributionRevealContext } from "./checkoutTurnAttributionReveal";
import { diffModelRowSources, type ParsedDiffFile } from "./unifiedDiff";

export interface CodeReviewLineMark {
  readonly className: string;
  readonly label: string;
}

type Answer = {
  readonly request: Request;
  readonly result: ReadonlyArray<CodeLineAttributionResult>;
};

interface ReviewAttributionDisplay {
  readonly message?: string;
  readonly legend?: ReadonlyArray<CodeReviewLineMark>;
  readonly marks?: ReadonlyMap<number, CodeReviewLineMark>;
}

interface Request {
  readonly view: string;
  readonly file: ParsedDiffFile;
  readonly ranges: ReadonlyArray<CodeLineAttributionQuery>;
}

export function useCodeReviewLineAttribution(input: {
  readonly view: string;
  readonly text: string | undefined;
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly read: CheckoutThreadClient["readLineAttribution"];
  readonly capture: CodeLineAttributionQuery["capture"];
  readonly workingTree: boolean;
}) {
  const presentation = useContext(CheckoutTurnAttributionRevealContext);
  const accounts = useHostProviderAccounts();
  const [requested, setRequested] = useState<Request>();
  const [answer, setAnswer] = useState<Answer>();
  const read = input.read;
  const request =
    requested?.view === input.view && (input.workingTree || input.capture !== undefined)
      ? requested
      : undefined;
  useEffect(() => {
    if (request === undefined || read === undefined) return;
    const abort = new AbortController();
    void (async () => {
      const result: CodeLineAttributionResult[] = [];
      for (const query of request.ranges) {
        if (abort.signal.aborted) return;
        try {
          const next = await read(query, abort.signal);
          result.push(next);
          if (next.status === "unavailable") break;
        } catch {
          result.push({ status: "unavailable", message: "Line attribution could not be read." });
          break;
        }
      }
      if (!abort.signal.aborted) setAnswer({ request, result });
    })();
    return () => abort.abort();
  }, [read, request]);

  const result = request !== undefined && answer?.request === request ? answer.result : undefined;
  const display = useMemo<ReviewAttributionDisplay | undefined>(() => {
    if (result === undefined || request === undefined) return undefined;
    const failure = result.find((item) => item.status === "unavailable");
    if (failure?.status === "unavailable") return { message: failure.message };
    const attributed = result.filter((item) => item.status === "attributed");
    const turns = new Map(
      attributed.flatMap((item) => item.turns.map((turn) => [turn.operationId, turn] as const)),
    );
    const rangeAt = attributed.flatMap((item) => item.ranges);
    const marks = new Map<number, CodeReviewLineMark>();
    const legend = new Map<string, CodeReviewLineMark>();
    let turnMark = 0;
    let rangeIndex = 0;
    for (const source of diffModelRowSources(request.file, "modified")) {
      if (source === undefined) continue;
      const line = source.line;
      while ((rangeAt[rangeIndex]?.endLine ?? Infinity) < line) rangeIndex += 1;
      const range = rangeAt[rangeIndex];
      if (range === undefined || line < range.startLine) continue;
      const origin: CodeLineOrigin = range.origin;
      const key = origin.kind === "turn" ? String(origin.operationId) : origin.kind;
      let mark = legend.get(key);
      if (mark === undefined) {
        const turn = origin.kind === "turn" ? turns.get(origin.operationId) : undefined;
        const slot = origin.kind === "turn" ? String(turnMark++ % 6) : origin.kind;
        mark = {
          className: `code-line-origin-${slot}`,
          label:
            turn === undefined
              ? lineOriginLabel(origin)
              : `${attributionTime(turn.at)} · ${handoffEndpointLabel(presentation?.providers ?? [], accounts, turn)}`,
        };
        legend.set(key, mark);
      }
      marks.set(line, mark);
    }
    const unavailable = attributed.find(
      (item) => item.unavailableBefore !== undefined,
    )?.unavailableBefore;
    return {
      legend: [...legend.values()],
      marks,
      ...(unavailable === undefined
        ? {}
        : {
            message: `History unavailable before ${attributionTime(unavailable.at)}.`,
          }),
    };
  }, [accounts, presentation, request, result]);

  /** Starts or stops reading the file's line origins; absent where none can be read. */
  function toggle(file: ParsedDiffFile): (() => void) | undefined {
    if (read === undefined || file.binary || file.change === "deleted" || file.nonUtf8Path === true)
      return undefined;
    const expectedBlob =
      input.workingTree && file.source !== undefined
        ? /^index [0-9a-f]+\.\.([0-9a-f]{7,64})(?:\s|$)/m.exec(
            input.text?.slice(file.source.start, file.source.headerEnd) ?? "",
          )?.[1]
        : undefined;
    if (input.capture === undefined && expectedBlob === undefined) return undefined;
    let path: CodeLineAttributionQuery["path"];
    try {
      path = decodeCodeRelativePath(file.path);
    } catch {
      return undefined;
    }
    return () => {
      if (request?.file.id === file.id) {
        setRequested(undefined);
        return;
      }
      const ranges: Array<{ startLine: number; endLine: number }> = [];
      for (const source of diffModelRowSources(file, "modified")) {
        if (source === undefined) continue;
        const last = ranges.at(-1);
        if (last !== undefined && source.line - last.startLine < MAX_CODE_LINE_ATTRIBUTION_LINES)
          last.endLine = source.line;
        else ranges.push({ startLine: source.line, endLine: source.line });
      }
      setRequested({
        view: input.view,
        file,
        ranges: ranges.map((range) => ({
          threadId: input.threadId,
          checkoutId: input.checkoutId,
          path,
          ...range,
          ...(input.capture === undefined ? { expectedBlob } : { capture: input.capture }),
        })),
      });
    };
  }

  function control(file: ParsedDiffFile) {
    const onToggle = toggle(file);
    if (onToggle === undefined) return undefined;
    return (
      <OctantButton
        aria-pressed={request?.file.id === file.id}
        type="button"
        size="default"
        variant="ghost"
        onClick={onToggle}
      >
        Attribute lines
      </OctantButton>
    );
  }

  function legend(file: ParsedDiffFile) {
    if (request?.file.id !== file.id) return undefined;
    return (
      <div className="code-line-attribution-legend" aria-label="Line attribution legend">
        {display === undefined ? <span role="status">Reading recorded line changes…</span> : null}
        {display?.message === undefined ? null : <span role="status">{display.message}</span>}
        {display?.legend?.length === 0 ? <span>No recorded text on these lines.</span> : null}
        {display?.legend?.map((mark, index) => (
          <span className={mark.className} key={index}>
            {mark.label}
          </span>
        ))}
      </div>
    );
  }

  return { control, toggle, legend, marks: display?.marks, fileId: request?.file.id };
}
