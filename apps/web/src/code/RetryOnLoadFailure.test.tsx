import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RetryOnLoadFailure, retryableLazy, type RetryableLazy } from "./RetryOnLoadFailure";

function Slot(props: { readonly part: RetryableLazy<object> }) {
  const Part = props.part.current();
  return <Part />;
}

function Mounted(props: { readonly part: RetryableLazy<object> }) {
  return (
    <RetryOnLoadFailure onRetry={props.part.retry} what="Workers">
      <Suspense fallback={null}>
        <Slot part={props.part} />
      </Suspense>
    </RetryOnLoadFailure>
  );
}

describe("a part whose load fails", () => {
  afterEach(() => vi.restoreAllMocks());

  it("loads again on Retry, and a reopened slot keeps the load that worked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const user = userEvent.setup();
    const load = vi
      .fn<() => Promise<{ readonly default: () => ReactElement }>>()
      .mockRejectedValueOnce(new Error("chunk unavailable"))
      .mockResolvedValue({ default: () => <p>Workers loaded</p> });
    const part = retryableLazy<object>(load);

    const first = render(<Mounted part={part} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Workers could not load.");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Workers loaded")).toBeInTheDocument();
    first.unmount();

    // Closed and opened again: the slot starts fresh, the load does not.
    render(<Mounted part={part} />);
    expect(await screen.findByText("Workers loaded")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
