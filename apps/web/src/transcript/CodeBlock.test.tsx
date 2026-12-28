import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeBlock } from "./CodeBlock";

const colorizeCode = vi.hoisted(() =>
  vi.fn((_code: string, _tag: string) => Promise.resolve<string | undefined>(undefined)),
);
// The editor's engine does not run in jsdom; the block reads its HTML.
vi.mock("../checkout/monacoRuntime", () => ({ colorizeCode }));

// jsdom ships no clipboard; each case defines exactly the one it wants and
// puts the original back so the next case starts from the host's own state.
const originalClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");

function setClipboard(value: unknown): void {
  Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value });
}

describe("CodeBlock", () => {
  afterEach(() => {
    if (originalClipboard === undefined) {
      Reflect.deleteProperty(globalThis.navigator, "clipboard");
    } else {
      Object.defineProperty(globalThis.navigator, "clipboard", originalClipboard);
    }
  });

  it("names the language in its header and copies the code on request", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    setClipboard({ writeText });
    render(<CodeBlock code={"const ready = true;\n"} language="ts" />);

    expect(screen.getByText("ts")).toBeVisible();
    expect(screen.getByText("const ready = true;")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));

    expect(writeText).toHaveBeenCalledWith("const ready = true;\n");
    expect(await screen.findByText("Copied")).toBeVisible();
  });

  it("says the code was not copied on a host with no clipboard", async () => {
    setClipboard(undefined);
    render(<CodeBlock code="echo hi" />);

    // No language tag: the header still carries the copy control alone.
    expect(screen.queryByText("Code")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));

    expect(await screen.findByText("Not copied")).toBeVisible();
  });

  it("draws a known language in the editor's colours, reading the engine's output as text", async () => {
    colorizeCode.mockResolvedValueOnce(
      '<div><span class="mtk8">const</span><span class="mtk1">&nbsp;a&nbsp;=&nbsp;</span>' +
        '<span class="mtk5">"&lt;img src=x onerror=alert(1)&gt;"</span><br/>' +
        '<span class="mtk1">a;</span><br/></div>',
    );
    const { container } = render(
      <CodeBlock code={'const a = "<img src=x onerror=alert(1)>"\na;'} language="tsx" />,
    );

    const keyword = await screen.findByText("const");
    expect(keyword).toHaveClass("mtk8");
    expect(colorizeCode).toHaveBeenCalledWith(
      'const a = "<img src=x onerror=alert(1)>"\na;',
      "tsx",
      expect.anything(),
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("code")?.textContent).toBe(
      'const a = "<img src=x onerror=alert(1)>"\na;',
    );
  });

  it("re-colorizes a streaming code block periodically instead of starving while chunks keep arriving", async () => {
    vi.useFakeTimers();
    try {
      colorizeCode.mockReset();
      colorizeCode.mockImplementation(
        async (code: string) => `<div><span class="mtk8">${code}</span><br/></div>`,
      );
      const { rerender } = render(<CodeBlock code="const a = 1;" language="ts" />);
      await vi.advanceTimersByTimeAsync(0);
      expect(colorizeCode).toHaveBeenCalledTimes(1);

      // Rapid 50 ms streaming chunks must not reset and starve the 150 ms colorize cadence.
      rerender(<CodeBlock code={"const a = 1;\nconst b = 2;"} language="ts" />);
      await vi.advanceTimersByTimeAsync(50);
      rerender(<CodeBlock code={"const a = 1;\nconst b = 2;\nconst c = 3;"} language="ts" />);
      await vi.advanceTimersByTimeAsync(50);
      rerender(
        <CodeBlock code={"const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;"} language="ts" />,
      );
      await vi.advanceTimersByTimeAsync(60);
      expect(colorizeCode).toHaveBeenCalledTimes(2);
      expect(colorizeCode).toHaveBeenLastCalledWith(
        "const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;",
        "ts",
        expect.anything(),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
