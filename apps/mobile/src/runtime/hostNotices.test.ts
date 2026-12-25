import { describe, expect, it, vi } from "vitest";
import { askFollow, HostNoticeBoard } from "./hostNotices";

const studio = "studio";

describe("what an open thread's cards hear of a computer's stream", () => {
  it("says everything may have moved when a stream opens without resuming, and nothing when it resumed", () => {
    const board = new HostNoticeBoard();
    const asks = askFollow(board, studio);
    const heard = vi.fn();
    asks.subscribe(heard);

    board.opened(studio, true);
    expect(asks.isOpen()).toBe(true);
    expect(heard).not.toHaveBeenCalled();

    board.dropped(studio);
    expect(asks.isOpen()).toBe(false);
    board.opened(studio, false);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("hears an ask of its own computer, and a moved thread only of the mode it reads", () => {
    const board = new HostNoticeBoard();
    const card = vi.fn();
    const code = vi.fn();
    askFollow(board, studio).subscribe(card);
    const stop = askFollow(board, studio, { mode: "code" }).subscribe(code);

    board.told("laptop", { asks: true, modes: "all" });
    board.told(studio, { asks: false, modes: new Set(["chat"]) });
    expect(card).not.toHaveBeenCalled();
    expect(code).not.toHaveBeenCalled();

    board.told(studio, { asks: false, modes: new Set(["code"]) });
    expect(card).not.toHaveBeenCalled();
    expect(code).toHaveBeenCalledTimes(1);

    board.told(studio, { asks: true, modes: "all" });
    expect(card).toHaveBeenCalledTimes(1);
    expect(code).toHaveBeenCalledTimes(2);

    stop();
    board.told(studio, { asks: true, modes: "all" });
    expect(code).toHaveBeenCalledTimes(2);
  });
});
