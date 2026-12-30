import { decodeWindowId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { turnMaySetUpEventSource } from "./eventSourceTurn";

const person = decodeWindowId("ba000000-0000-4000-8000-000000000001");
const narrowDevice = decodeWindowId("ba000000-0000-4000-8000-000000000002");
const facts = (fed: ReadonlyArray<string> = []) => ({
  actsAsHostPerson: (scopeId: typeof person) => scopeId === person,
  answeredByAnother: (threadId: string) => fed.includes(threadId),
});

describe("an agent's turn that sets up an event source", () => {
  it("is allowed for the person's own turn", () => {
    expect(turnMaySetUpEventSource({ windowId: person, threadId: "one" }, facts(["two"]))).toBe(
      true,
    );
  });

  it("is refused for a turn from any other scope", () => {
    expect(turnMaySetUpEventSource({ windowId: narrowDevice, threadId: "one" }, facts())).toBe(
      false,
    );
  });

  it("is refused once anyone but the person answered in the turn", () => {
    expect(turnMaySetUpEventSource({ windowId: person, threadId: "one" }, facts(["one"]))).toBe(
      false,
    );
  });
});
