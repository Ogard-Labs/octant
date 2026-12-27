import type { ReactNode } from "react";
import { vi } from "vitest";
import { ThreadMovePromptScope } from "./ThreadMovePromptScope";

export function movePromptFixture(threadId: string) {
  const run = vi.fn(async () => undefined);
  const open = vi.fn();
  const computer = { name: "Office Mac", memberId: "88888888-8888-4888-8888-888888888888" };
  const computers = [computer];
  function Scope({ children }: { readonly children: ReactNode }) {
    return (
      <ThreadMovePromptScope
        active
        threadId={threadId}
        environment={{
          hostName: "Laptop",
          isThisComputer: true,
          onReviewMove: open,
          transfer: {
            computers,
            busy: false,
            uncertain: false,
            notice: undefined,
            readAttachment: vi.fn(),
            run,
            result: { status: "available", computers },
          },
        }}
      >
        {children}
      </ThreadMovePromptScope>
    );
  }
  return { Scope, run, open, computer };
}
