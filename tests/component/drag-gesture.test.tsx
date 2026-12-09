import { fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DragHandlers, useDragGesture } from "@/components/calendar/use-drag-gesture";

let calls: unknown[][] = [];
let refuseStart = false;
const handlers: DragHandlers = {
  onStart: (at, type) => {
    calls.push(["start", at.clientX, at.clientY, type]);
    return refuseStart ? false : undefined;
  },
  onMove: (at) => calls.push(["move", at.clientX, at.clientY]),
  onDrop: (at) => calls.push(["drop", at.clientX, at.clientY]),
  onCancel: () => calls.push(["cancel"]),
  onHoldRelease: (at) => calls.push(["hold", at.clientX, at.clientY]),
};

/** A scroller with one target that begins a gesture on pointerdown and records its clicks. */
function Harness() {
  const scroller = useRef<HTMLDivElement>(null);
  const gesture = useDragGesture(scroller);
  return (
    <div ref={scroller} data-testid="scroller">
      <div
        data-testid="target"
        onPointerDown={(e) => gesture.begin(e, handlers)}
        onClick={() => calls.push(["click", gesture.lastPointerType()])}
      />
    </div>
  );
}

const target = () => screen.getByTestId("target");
const down = (pointerType: string, x = 100, y = 200, pointerId = 1, button = 0) =>
  fireEvent.pointerDown(target(), { pointerId, pointerType, button, clientX: x, clientY: y });
const move = (x: number, y: number, pointerId = 1) =>
  fireEvent.pointerMove(window, { pointerId, buttons: 1, clientX: x, clientY: y });
const up = (x: number, y: number, pointerId = 1) =>
  fireEvent.pointerUp(window, { pointerId, clientX: x, clientY: y });
/** Dispatches a cancelable touchmove on document and says whether something prevented it. */
const prevented = (type: string, on: EventTarget = document, bubbles = true) => {
  const e = new Event(type, { cancelable: true, bubbles });
  on.dispatchEvent(e);
  return e.defaultPrevented;
};
const touchmovePrevented = (on: EventTarget = document) => prevented("touchmove", on);

beforeEach(() => {
  calls = [];
  refuseStart = false;
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
  render(<Harness />);
  // The scroller spans y 0 to 400; points at y 200 are far from both edges.
  vi.spyOn(screen.getByTestId("scroller"), "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: 300, height: 400 }),
  );
});
afterEach(() => vi.useRealTimers());

describe("mouse", () => {
  it("treats less than 5 px as a click", () => {
    down("mouse");
    move(104, 200);
    up(104, 200);
    fireEvent.click(target());
    expect(calls).toEqual([["click", "mouse"]]);
  });

  it("a move with the button up (a ctrl-click's menu ate the pointerup) cancels, and the next press works", () => {
    down("mouse");
    move(103, 204);
    fireEvent.pointerMove(window, { pointerId: 1, buttons: 0, clientX: 120, clientY: 250 });
    up(120, 250); // a later click's release: nothing to drop
    expect(calls).toEqual([["start", 103, 204, "mouse"], ["cancel"]]);
    calls = [];
    down("mouse");
    move(103, 204);
    expect(calls).toEqual([["start", 103, 204, "mouse"]]);
  });

  it("a press whose pointerup was lost before 5 px ends quietly, and the next press works", () => {
    down("mouse");
    fireEvent.pointerMove(window, { pointerId: 1, buttons: 0, clientX: 120, clientY: 250 });
    expect(calls).toEqual([]);
    down("mouse");
    move(103, 204);
    expect(calls).toEqual([["start", 103, 204, "mouse"]]);
  });

  it("an onStart that returns false abandons the gesture: no move, no drop, the click goes through", () => {
    refuseStart = true;
    down("mouse");
    move(103, 204);
    move(150, 260);
    up(150, 260);
    fireEvent.click(target());
    expect(calls).toEqual([
      ["start", 103, 204, "mouse"],
      ["click", "mouse"],
    ]);
    expect(document.body).not.toHaveClass("caldrag");
    refuseStart = false;
    down("mouse"); // the next press works
    move(103, 204);
    expect(calls.at(-1)).toEqual(["start", 103, 204, "mouse"]);
  });

  it("starts at 5 px, moves, drops, and swallows the click that follows", () => {
    down("mouse");
    move(103, 204);
    expect(calls).toEqual([["start", 103, 204, "mouse"]]);
    move(110, 230);
    up(110, 240);
    fireEvent.click(target());
    expect(calls).toEqual([
      ["start", 103, 204, "mouse"],
      ["move", 110, 230],
      ["drop", 110, 240],
    ]);
  });

  it("lets a later click through when no click followed the drop", () => {
    down("mouse");
    move(100, 210);
    up(100, 210);
    vi.advanceTimersByTime(0);
    fireEvent.click(target());
    expect(calls.at(-1)).toEqual(["click", "mouse"]);
  });

  it("keeps the click swallow for one task only", () => {
    down("mouse");
    move(100, 210);
    up(100, 210);
    vi.advanceTimersByTime(1);
    fireEvent.click(target());
    expect(calls.at(-1)).toEqual(["click", "mouse"]);
  });

  it("ignores a button other than the primary one", () => {
    down("mouse", 100, 200, 1, 2);
    move(100, 250);
    up(100, 250);
    expect(calls).toEqual([]);
  });
});

describe("touch", () => {
  it("does nothing when released before the hold completes", () => {
    down("touch");
    vi.advanceTimersByTime(499);
    up(100, 200);
    vi.advanceTimersByTime(1000);
    expect(calls).toEqual([]);
  });

  it("lets a swipe scroll: more than 10 px before the hold ends the gesture silently", () => {
    down("touch");
    vi.advanceTimersByTime(200);
    move(100, 211);
    expect(touchmovePrevented()).toBe(false);
    vi.advanceTimersByTime(500);
    expect(touchmovePrevented()).toBe(false);
    move(100, 260);
    up(100, 260);
    expect(calls).toEqual([]);
    expect(document.body).not.toHaveClass("caldrag");
  });

  it("starts at hold completion with no move, then moves and drops", () => {
    down("touch");
    vi.advanceTimersByTime(500);
    expect(calls).toEqual([["start", 100, 200, "touch"]]);
    move(100, 240);
    up(100, 250);
    expect(calls).toEqual([
      ["start", 100, 200, "touch"],
      ["move", 100, 240],
      ["drop", 100, 250],
    ]);
  });

  it("reports a completed hold released without moving, and swallows the click", () => {
    down("touch");
    vi.advanceTimersByTime(500);
    up(100, 200);
    fireEvent.click(target());
    expect(calls).toEqual([
      ["start", 100, 200, "touch"],
      ["hold", 100, 200],
    ]);
  });

  it("swallows a late click after a hold, up to 600 ms", () => {
    down("touch");
    vi.advanceTimersByTime(500);
    up(100, 200);
    vi.advanceTimersByTime(300);
    fireEvent.click(target());
    expect(calls.map((c) => c[0])).toEqual(["start", "hold"]);
    vi.advanceTimersByTime(300);
    fireEvent.click(target());
    expect(calls.at(-1)).toEqual(["click", "touch"]);
  });

  it("stops swallowing at the next pointerdown", () => {
    down("touch");
    vi.advanceTimersByTime(500);
    up(100, 200);
    down("mouse", 100, 200, 2);
    up(100, 200, 2);
    fireEvent.click(target());
    expect(calls.at(-1)).toEqual(["click", "mouse"]);
  });

  it("blocks the long-press menu during the hold, but not the scroll", () => {
    down("touch");
    vi.advanceTimersByTime(300);
    expect(prevented("contextmenu")).toBe(true);
    expect(touchmovePrevented()).toBe(false);
    expect(touchmovePrevented(screen.getByTestId("scroller"))).toBe(false);
    up(100, 200);
    expect(prevented("contextmenu")).toBe(false);
  });

  it("holds still within 10 px: no move, a hold release", () => {
    down("touch");
    vi.advanceTimersByTime(500);
    move(100, 206);
    up(100, 206);
    expect(calls).toEqual([
      ["start", 100, 200, "touch"],
      ["hold", 100, 206],
    ]);
  });

  it("moves once past 10 px, then every move counts and release drops", () => {
    down("touch");
    vi.advanceTimersByTime(500);
    move(100, 212);
    move(100, 210);
    up(100, 210);
    expect(calls).toEqual([
      ["start", 100, 200, "touch"],
      ["move", 100, 212],
      ["move", 100, 210],
      ["drop", 100, 210],
    ]);
  });

  it("ignores a second finger", () => {
    down("touch");
    move(100, 260, 2);
    vi.advanceTimersByTime(500);
    move(100, 300, 2);
    up(100, 300, 2);
    move(100, 230);
    expect(calls).toEqual([
      ["start", 100, 200, "touch"],
      ["move", 100, 230],
    ]);
  });
});

describe("while dragging", () => {
  it("prevents touchmove (page scroll) only after start, until the end", () => {
    down("mouse");
    expect(touchmovePrevented()).toBe(false);
    move(100, 210);
    expect(touchmovePrevented()).toBe(true);
    up(100, 210);
    expect(touchmovePrevented()).toBe(false);
  });

  it("prevents touchmove on the scroller itself only after start (iOS decides at touchstart)", () => {
    // Not bubbling, so only a listener on the scroller can prevent it.
    const touchmovePrevented = (on: EventTarget) => prevented("touchmove", on, false);
    const scroller = screen.getByTestId("scroller");
    down("touch");
    vi.advanceTimersByTime(499);
    expect(touchmovePrevented(scroller)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(touchmovePrevented(scroller)).toBe(true);
    up(100, 200);
    expect(touchmovePrevented(scroller)).toBe(false);
  });

  it("cancels on Escape; the later release drops nothing and its click is swallowed", () => {
    down("mouse");
    move(100, 210);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.body).not.toHaveClass("caldrag");
    move(100, 230);
    up(100, 230);
    fireEvent.click(target());
    expect(calls).toEqual([["start", 100, 210, "mouse"], ["cancel"]]);
  });

  it("cancels on pointercancel", () => {
    down("touch");
    vi.advanceTimersByTime(500);
    fireEvent.pointerCancel(window, { pointerId: 1 });
    expect(calls).toEqual([["start", 100, 200, "touch"], ["cancel"]]);
    expect(document.body).not.toHaveClass("caldrag");
  });

  it("ignores a second pointer's moves", () => {
    down("mouse");
    move(100, 210);
    move(150, 300, 2);
    expect(calls).toEqual([["start", 100, 210, "mouse"]]);
  });

  it("sets body.caldrag from start until the drop", () => {
    down("mouse");
    expect(document.body).not.toHaveClass("caldrag");
    move(100, 210);
    expect(document.body).toHaveClass("caldrag");
    up(100, 210);
    expect(document.body).not.toHaveClass("caldrag");
  });

  it("auto-scrolls near the bottom edge and moves again with the last point", () => {
    const scroller = screen.getByTestId("scroller");
    down("mouse", 100, 380);
    move(100, 390);
    const before = scroller.scrollTop;
    vi.advanceTimersToNextFrame();
    expect(scroller.scrollTop - before).toBe(9);
    expect(calls).toEqual([
      ["start", 100, 390, "mouse"],
      ["move", 100, 390],
    ]);
  });

  it("holds auto-scroll back while canAutoScroll says no, and scrolls once it says yes", () => {
    const scroller = screen.getByTestId("scroller");
    let over = false;
    handlers.canAutoScroll = () => over;
    try {
      down("mouse", 100, 380);
      move(100, 420); // below the scroller, as a list row is
      vi.advanceTimersToNextFrame();
      expect(scroller.scrollTop).toBe(0);
      over = true;
      vi.advanceTimersToNextFrame();
      expect(scroller.scrollTop).toBe(12);
    } finally {
      delete handlers.canAutoScroll;
    }
  });

  it("does not auto-scroll away from the edges", () => {
    const scroller = screen.getByTestId("scroller");
    down("mouse");
    move(100, 210);
    vi.advanceTimersToNextFrame();
    expect(scroller.scrollTop).toBe(0);
    expect(calls).toEqual([["start", 100, 210, "mouse"]]);
  });
});
