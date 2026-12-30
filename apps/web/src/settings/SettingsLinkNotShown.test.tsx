import { act, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_ROW_WAIT_MS, SettingsLinkNotShown } from "./SettingsLinkNotShown";

afterEach(() => vi.useRealTimers());

describe("SettingsLinkNotShown", () => {
  it("says a linked row is missing only when the page has not drawn it", () => {
    vi.useFakeTimers();
    const page = createRef<HTMLDivElement>();
    const view = (drawn: boolean) => (
      <>
        <div ref={page}>{drawn ? <div data-setting-id="data-folder" /> : null}</div>
        <SettingsLinkNotShown inBrowser label="Data folder" page={page} settingId="data-folder" />
      </>
    );
    const rendered = render(view(false));
    expect(screen.queryByRole("status")).toBeNull();

    act(() => vi.advanceTimersByTime(SETTINGS_ROW_WAIT_MS));
    expect(screen.getByRole("status")).toHaveTextContent("“Data folder” is not on this page");

    rendered.unmount();
    render(view(true));
    act(() => vi.advanceTimersByTime(SETTINGS_ROW_WAIT_MS));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
