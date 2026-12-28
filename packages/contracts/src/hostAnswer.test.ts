import { Schema, SchemaAST } from "effect";
import { describe, expect, it } from "vitest";
import * as contracts from "./index";
import { CheckoutRuntimeWork, decodeCodeRuntimeWork } from "./checkoutThreads";
import { CodeOperationStreamFrame } from "./codeOperationEvents";
import {
  RoutineAgentRequest,
  RoutineChangeRequest,
  RoutineFinishWaitProposal,
  RoutineProposal,
  RoutineProposalList,
} from "./automation";
import { ProjectMemoryProposal, ProjectMemoryProposalList } from "./projects";
import { SideTaskOffer } from "./sideTasks";
import { decodeHostAnswer } from "./hostAnswer";

interface Folder {
  readonly name: string;
  readonly children: ReadonlyArray<Folder>;
}
const Folder: Schema.Codec<Folder> = Schema.Struct({
  name: Schema.String,
  children: Schema.Array(Schema.suspend((): Schema.Codec<Folder> => Folder)),
});

describe("decodeHostAnswer", () => {
  it("ignores unknown fields at every depth while the shared decoder keeps refusing them", () => {
    const answer = {
      name: "root",
      added: 1,
      children: [{ name: "leaf", children: [], addedLater: true }],
    };
    expect(() => Schema.decodeUnknownSync(Folder, { onExcessProperty: "error" })(answer)).toThrow(
      /Expected no excess property/,
    );
    expect(decodeHostAnswer(Folder)(answer)).toEqual({
      name: "root",
      children: [{ name: "leaf", children: [] }],
    });
  });

  it("still refuses a known field with the wrong type", () => {
    expect(() =>
      decodeHostAnswer(Folder)({ name: "root", children: [{ name: 3, children: [] }] }),
    ).toThrow(/Expected string/);
  });

  it("reuses one compiled decoder per schema instead of recompiling on every decode", () => {
    expect(decodeHostAnswer(Folder)).toBe(decodeHostAnswer(Folder));
    expect(decodeHostAnswer(CheckoutRuntimeWork)).toBe(decodeHostAnswer(CheckoutRuntimeWork));
    expect(decodeHostAnswer(Folder)).not.toBe(decodeHostAnswer(CheckoutRuntimeWork));
  });

  it("keeps the evidence reference of Code runtime work", () => {
    const work = {
      id: "88000000-0000-4000-8000-000000000001",
      threadId: "84000000-0000-4000-8000-000000000001",
      kind: "delivery",
      state: "completed",
      updatedAt: "2026-10-14T10:00:00.000Z",
      evidenceContentId: "87000000-0000-4000-8000-000000000001",
      digest: "a".repeat(64),
      byteLength: 12,
    };
    expect(decodeCodeRuntimeWork(work)).toMatchObject({ byteLength: 12 });
    expect(decodeHostAnswer(CheckoutRuntimeWork)(work)).toMatchObject({ byteLength: 12 });
  });

  const frame = (event: Record<string, unknown>, extras: Record<string, unknown> = {}) => ({
    threadId: "84000000-0000-4000-8000-000000000001",
    operationId: "86000000-0000-4000-8000-000000000001",
    cursor: 3,
    occurredAt: "2026-10-14T10:00:00.000Z",
    event,
    ...extras,
  });
  const approvalAsk = {
    kind: "approval-requested",
    approvalId: "89000000-0000-4000-8000-000000000001",
    action: "provider-tool",
    summary: "Open example.com",
  };

  it("still refuses an ask a person decides on that carries a field this build does not know", () => {
    const answer = frame({ ...approvalAsk, browserOrigin: "https://example.com" });
    expect(() => decodeHostAnswer(CodeOperationStreamFrame)(answer)).toThrow(
      /Expected no excess property/,
    );
  });

  it("reads a Code approval that offers Remember for this Project", () => {
    // A build that predates the offer reads it as the test above reads
    // `browserOrigin` and refuses the answer, so the offer's minimum client is
    // recorded in its specification.
    const offer = frame({ ...approvalAsk, canRememberForProject: true });
    expect(decodeHostAnswer(CodeOperationStreamFrame)(offer)).toEqual(offer);
  });

  it("reads the answer around an ask leniently when the ask itself is whole", () => {
    const answer = frame(approvalAsk, { replayHint: "newer hosts add this" });
    expect(decodeHostAnswer(CodeOperationStreamFrame)(answer)).toEqual(frame(approvalAsk));
  });

  it("reads an answer leniently where no ask is present", () => {
    const answer = frame(
      { kind: "operation-state", state: "running", stage: "tools" },
      { hint: 1 },
    );
    expect(decodeHostAnswer(CodeOperationStreamFrame)(answer)).toEqual(
      frame({ kind: "operation-state", state: "running" }),
    );
  });

  it("has no contract union whose earlier member would swallow a later member's fields", () => {
    expect(unionsThatDropFieldsWhenLenient()).toEqual([]);
  });

  it("refuses unknown fields on routine, memory, and side-task proposals a person decides on", () => {
    const id = "89000000-0000-4000-8000-000000000001";
    const now = "2026-10-14T10:00:00.000Z";
    const routineProposal = {
      proposalId: id,
      threadId: id,
      mode: "work",
      projectId: id,
      displayName: "Daily check",
      taskPrompt: "Summarize updates",
      trigger: { kind: "interval", anchorAt: now, intervalMinutes: 60 },
      missedRunPolicy: "skip",
      firstRunAt: now,
      requestedAt: now,
    };
    const routineChange = {
      kind: "routine-change-request",
      proposalId: id,
      threadId: id,
      mode: "work",
      projectId: id,
      automationId: id,
      change: "pause",
      displayName: "Daily check",
      expectedVersion: 1,
      requestedAt: now,
    };
    const routineFinishWait = {
      kind: "routine-finish-wait-proposal",
      proposalId: id,
      threadId: id,
      mode: "work",
      projectId: id,
      action: "same-thread",
      displayName: "Follow up",
      taskPrompt: "Check result",
      targetThreadId: id,
      targetMode: "work",
      targetProjectId: id,
      condition: "completed",
      expiresAt: now,
      requestedAt: now,
    };
    const memoryProposal = {
      proposalId: id,
      projectId: id,
      mode: "code",
      threadId: id,
      change: { kind: "add", text: "Use bun run test." },
      expectedVersion: 1,
      requestedAt: now,
    };
    const sideTaskOffer = {
      id,
      threadId: id,
      mode: "code",
      suggestedBy: "agent",
      title: "Fix lint warning",
      reason: "Unrelated file has a lint warning.",
      prompt: "Fix the lint warning in foo.ts.",
      target: { mode: "code", projectId: id },
      offeredAt: now,
    };

    expect(decodeHostAnswer(RoutineProposal)(routineProposal)).toEqual(routineProposal);
    expect(() =>
      decodeHostAnswer(RoutineProposal)({ ...routineProposal, unknownGuard: true }),
    ).toThrow(/Expected no excess property/);
    expect(() =>
      decodeHostAnswer(RoutineChangeRequest)({ ...routineChange, unknownGuard: true }),
    ).toThrow(/Expected no excess property/);
    expect(() =>
      decodeHostAnswer(RoutineFinishWaitProposal)({ ...routineFinishWait, unknownGuard: true }),
    ).toThrow(/Expected no excess property/);
    expect(() =>
      decodeHostAnswer(RoutineAgentRequest)({ ...routineProposal, unknownGuard: true }),
    ).toThrow(/Expected no excess property/);
    expect(() =>
      decodeHostAnswer(RoutineProposalList)({
        kind: "routine-proposal-list",
        proposals: [{ ...routineChange, unknownGuard: true }],
      }),
    ).toThrow(/Expected no excess property/);
    expect(() =>
      decodeHostAnswer(ProjectMemoryProposal)({ ...memoryProposal, unknownGuard: true }),
    ).toThrow(/Expected no excess property/);
    expect(() =>
      decodeHostAnswer(ProjectMemoryProposalList)({
        kind: "project-memory-proposal-list",
        proposals: [{ ...memoryProposal, unknownGuard: true }],
      }),
    ).toThrow(/Expected no excess property/);
    expect(() => decodeHostAnswer(SideTaskOffer)({ ...sideTaskOffer, unknownGuard: true })).toThrow(
      /Expected no excess property/,
    );
  });
});

// A union takes its first member that decodes. Once unknown fields are
// ignored, a member listed before a strict superset of itself would accept the
// superset's value and drop the extra fields, so the more specific member must
// come first. This walks every exported contract schema for that order.
function unionsThatDropFieldsWhenLenient(): ReadonlyArray<string> {
  const found = new Set<string>();
  const seen = new Set<SchemaAST.AST>();
  const visit = (ast: SchemaAST.AST, owner: string, suspended: number): void => {
    // Recursive schemas reached through a type-side copy unfold without end,
    // so one level through a suspension is enough to see every union.
    if (seen.has(ast) || suspended > 1) return;
    seen.add(ast);
    if (ast.encoding !== undefined) {
      for (const link of ast.encoding) visit(link.to, owner, suspended);
    }
    switch (ast._tag) {
      case "Objects":
        ast.propertySignatures.forEach((property) => visit(property.type, owner, suspended));
        ast.indexSignatures.forEach((index) => visit(index.type, owner, suspended));
        return;
      case "Arrays":
        ast.elements.forEach((element) => visit(element, owner, suspended));
        ast.rest.forEach((member) => visit(member, owner, suspended));
        return;
      case "Union":
        checkUnion(ast, owner, found);
        ast.types.forEach((member) => visit(member, owner, suspended));
        return;
      case "Declaration":
        ast.typeParameters.forEach((parameter) => visit(parameter, owner, suspended));
        return;
      case "Suspend":
        visit(ast.thunk(), owner, suspended + 1);
        return;
      default:
        return;
    }
  };
  for (const [name, value] of Object.entries(contracts)) {
    if (Schema.isSchema(value)) visit(value.ast, name, 0);
  }
  return [...found];
}

function checkUnion(union: SchemaAST.Union, owner: string, found: Set<string>): void {
  const members = union.types.map(encodedStruct);
  members.forEach((earlier, i) => {
    members.slice(i + 1).forEach((later, offset) => {
      if (earlier === undefined || later === undefined) return;
      if (earlier.indexSignatures.length > 0 || later.indexSignatures.length > 0) return;
      const laterFields = new Map(later.propertySignatures.map((field) => [field.name, field]));
      const accepts = earlier.propertySignatures.every((field) => {
        const match = laterFields.get(field.name);
        if (match === undefined) return field.type.context?.isOptional === true;
        const mine = literalValues(field.type);
        const theirs = literalValues(match.type);
        return mine === undefined || theirs === undefined || mine.some((v) => theirs.includes(v));
      });
      const earlierNames = new Set(earlier.propertySignatures.map((field) => field.name));
      const dropped = [...laterFields.keys()].filter((name) => !earlierNames.has(name));
      if (accepts && dropped.length > 0) {
        found.add(
          `${owner}: member ${i} drops ${dropped.map(String).join(", ")} of member ${i + 1 + offset}`,
        );
      }
    });
  });
}

function encodedStruct(ast: SchemaAST.AST): SchemaAST.Objects | undefined {
  const encoded = SchemaAST.toEncoded(ast);
  return encoded._tag === "Objects" ? encoded : undefined;
}

function literalValues(ast: SchemaAST.AST): ReadonlyArray<SchemaAST.LiteralValue> | undefined {
  switch (ast._tag) {
    case "Literal":
      return [ast.literal];
    case "Union": {
      const values: Array<SchemaAST.LiteralValue> = [];
      for (const member of ast.types) {
        const inner = literalValues(member);
        if (inner === undefined) return undefined;
        values.push(...inner);
      }
      return values;
    }
    default:
      return undefined;
  }
}
