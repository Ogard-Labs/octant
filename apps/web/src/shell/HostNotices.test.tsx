import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { OctantToast } from "../ui/base/OctantToast";
import {
  HOST_NOTICE_LIMIT,
  HostNotices,
  addHostNotice,
  removeHostNotice,
  type HostNotice,
} from "./HostNotices";

const entry = (id: number, title = `Notice ${String(id)}`): HostNotice => ({
  id,
  notice: { title, detail: "Detail", tone: "danger" },
});

describe("host notices", () => {
  it("keeps two notices that arrive back to back", () => {
    const both = addHostNotice(addHostNotice([], entry(1)), entry(2));
    expect(both.map((n) => n.id)).toEqual([1, 2]);
  });

  it("drops the oldest once past the limit", () => {
    let list: ReadonlyArray<HostNotice> = [];
    for (let id = 1; id <= HOST_NOTICE_LIMIT + 2; id += 1) list = addHostNotice(list, entry(id));
    expect(list.map((n) => n.id)).toEqual([3, 4, 5]);
  });

  it("removes only the notice with that request id", () => {
    const list = [entry(1), entry(2), entry(3)];
    expect(removeHostNotice(list, 2).map((n) => n.id)).toEqual([1, 3]);
    expect(removeHostNotice(list, 9)).toBe(list);
  });

  it("stays on screen beside the window's own notice until dismissed", async () => {
    function Stack() {
      const [hostNotices, setHostNotices] = useState<ReadonlyArray<HostNotice>>([
        entry(1, "Restart failed"),
        entry(2, "Open failed"),
      ]);
      // The window's own slot is a different state, replaced by the next notice.
      const [slot, setSlot] = useState("First");
      return (
        <>
          <button onClick={() => setSlot("Second")} type="button">
            replace slot
          </button>
          <OctantToast detail="D" onDismiss={() => undefined} title={slot} />
          <HostNotices
            notices={hostNotices}
            onDismiss={(id) => setHostNotices((current) => removeHostNotice(current, id))}
          />
        </>
      );
    }
    render(<Stack />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "replace slot" }));
    expect(screen.getByText("Second")).toBeTruthy();
    expect(screen.getByText("Restart failed")).toBeTruthy();
    expect(screen.getByText("Open failed")).toBeTruthy();
    await user.click(screen.getAllByRole("button", { name: /dismiss/i })[2] as HTMLElement);
    expect(screen.queryByText("Restart failed")).toBeTruthy();
    expect(screen.queryByText("Open failed")).toBeNull();
  });
});
