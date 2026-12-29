import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFlip, type FlipFrom } from "@/components/calendar/use-flip";

function Grid({
  tops,
  widths = {},
  from,
  originY = 0,
  scope,
}: {
  tops: Record<string, number>;
  widths?: Record<string, number>;
  from?: FlipFrom | null;
  originY?: number;
  scope?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useFlip(ref, from, tops, originY, scope); // `tops` stands for the view's days: a new object is new data
  return (
    <div ref={ref}>
      {Object.entries(tops).map(([key, top]) => (
        <div
          key={key}
          data-flip-key={key}
          data-testid={key}
          style={{ top: `${top}px`, height: "60px", width: `${widths[key] ?? 300}px` }}
        />
      ))}
    </div>
  );
}

const rectOf = (top: number, width = 300) => ({ left: 0, top, height: 60, width }) as DOMRect;
let animate: ReturnType<typeof vi.fn>;
/** Tops to report while a block's (mock) animation runs, as the transform would show them. */
let visual: Record<string, number> = {};
const cancelled = new Set<unknown>();
let reduced = false;

beforeEach(() => {
  reduced = false;
  visual = {};
  cancelled.clear();
  animate = vi.fn(() => {
    const el = animate.mock.contexts.at(-1);
    const animation = {
      playState: "running",
      currentTime: 100,
      cancel: vi.fn(() => cancelled.add(el)),
      finish: vi.fn(),
      play: vi.fn(() => cancelled.delete(el)),
    };
    return animation;
  });
  Element.prototype.animate = animate as never;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const style = (this as HTMLElement).style;
    const key = (this as HTMLElement).dataset.flipKey;
    const top =
      key && key in visual && !cancelled.has(this) ? visual[key]! : parseFloat(style.top || "0");
    return rectOf(top, parseFloat(style.width || "300"));
  });
  window.matchMedia = ((q: string) => ({ matches: reduced && q.includes("reduce") })) as never;
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (window as { ResizeObserver?: unknown }).ResizeObserver;
});

describe("useFlip", () => {
  it("slides a moved block and leaves an unchanged one", () => {
    const { rerender, getByTestId } = render(<Grid tops={{ gym: 840, db: 900 }} />);
    expect(animate).not.toHaveBeenCalled();
    rerender(<Grid tops={{ gym: 900, db: 900 }} />);
    // gym 840 -> 900: moved down 60, so it starts 60 up
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.instances[0]).toBe(getByTestId("gym"));
    const [frames, options] = animate.mock.calls[0]!;
    expect(frames[0].transform).toBe("translate(0px, -60px)");
    expect(frames[1].transform).toBe("none");
    expect(options).toEqual({ duration: 480, easing: "cubic-bezier(.16, 1, .3, 1)" });
  });

  it("a new week or day (scope) slides nothing: a night shown on both sides doesn't fly across", () => {
    // Sunday night's sleep sits at the bottom of last week's Sunday, then at the top of this Monday.
    const { rerender } = render(<Grid tops={{ "2026-12-27:sleep": 1380 }} scope="2026-12-21" />);
    rerender(<Grid tops={{ "2026-12-27:sleep": 0 }} scope="2026-12-28" />);
    expect(animate).not.toHaveBeenCalled();
    // Within the new week, a moved block slides again.
    rerender(<Grid tops={{ "2026-12-27:sleep": 60 }} scope="2026-12-28" />);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("slides the width of a block that only narrows (a new neighbour beside it)", () => {
    const { rerender } = render(<Grid tops={{ gym: 840 }} widths={{ gym: 600 }} />);
    rerender(<Grid tops={{ gym: 840 }} widths={{ gym: 300 }} />);
    expect(animate).toHaveBeenCalledTimes(1);
    const [frames] = animate.mock.calls[0]!;
    expect(frames[0].width).toBe("600px");
    expect(frames[1].width).toBe("300px");
  });

  it("animates the dropped block from the given rect, once", () => {
    const { rerender } = render(<Grid tops={{ gym: 840 }} />);
    const from = { key: "gym", rect: rectOf(870) };
    rerender(<Grid tops={{ gym: 900 }} from={from} />);
    expect(animate.mock.calls[0]![0][0].transform).toBe("translate(0px, -30px)");
    rerender(<Grid tops={{ gym: 900 }} from={from} />);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("reads the dropped rect against the first hour it was drawn under, not the new one", () => {
    const { rerender } = render(<Grid tops={{ gym: 840 }} />);
    // Drawn at 900 under a timeline from 0; dropped there, and the timeline now starts 60 later.
    const from = { key: "gym", rect: rectOf(900) };
    rerender(<Grid tops={{ gym: 840 }} from={from} originY={60} />);
    expect(animate).not.toHaveBeenCalled();
  });

  it("a container resize from a new first hour doesn't stop a slide that just started", () => {
    let resized = () => {};
    window.ResizeObserver = class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    } as never;
    const { rerender } = render(<Grid tops={{ gym: 840 }} />);
    rerender(<Grid tops={{ gym: 840 }} from={{ key: "gym", rect: rectOf(780) }} originY={60} />);
    expect(animate).toHaveBeenCalledTimes(1);
    act(() => resized());
    expect(animate.mock.results[0]!.value.finish).not.toHaveBeenCalled();
  });

  it("retargets a block that moves again mid-slide, from where it looks to be", () => {
    const { rerender } = render(<Grid tops={{ gym: 840 }} />);
    rerender(<Grid tops={{ gym: 900 }} />);
    const first = animate.mock.results[0]!.value;
    visual = { gym: 870 }; // halfway down
    rerender(<Grid tops={{ gym: 840 }} />); // Undo
    expect(first.cancel).toHaveBeenCalled();
    expect(animate).toHaveBeenCalledTimes(2);
    expect(animate.mock.calls[1]![0][0].transform).toBe("translate(0px, 30px)");
  });

  it("keeps the slide going when the same box is committed again", () => {
    const { rerender } = render(<Grid tops={{ gym: 840 }} />);
    rerender(<Grid tops={{ gym: 900 }} />);
    const first = animate.mock.results[0]!.value;
    visual = { gym: 870 };
    rerender(<Grid tops={{ gym: 900 }} />); // the server's commit
    expect(animate).toHaveBeenCalledTimes(1);
    expect(first.play).toHaveBeenCalled();
    expect(first.currentTime).toBe(100);
  });

  it("a render with the same data measures nothing (a keystroke in the card)", () => {
    const tops = { gym: 840, db: 900 };
    const { rerender } = render(<Grid tops={tops} />);
    const reads = vi.mocked(Element.prototype.getBoundingClientRect).mock.calls.length;
    rerender(<Grid tops={tops} />);
    expect(vi.mocked(Element.prototype.getBoundingClientRect).mock.calls.length).toBe(reads);
  });

  it("after a resize, the next change slides only the block that moved", () => {
    let resized = () => {};
    window.ResizeObserver = class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    } as never;
    const tops = { gym: 840, db: 900 };
    const { rerender, getByTestId } = render(<Grid tops={tops} widths={{ gym: 600, db: 600 }} />);
    // The window narrowed: the boxes changed, the data didn't.
    rerender(<Grid tops={tops} widths={{ gym: 300, db: 300 }} />);
    act(() => resized());
    expect(animate).not.toHaveBeenCalled();
    rerender(<Grid tops={{ gym: 960, db: 900 }} widths={{ gym: 300, db: 300 }} />);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.instances[0]).toBe(getByTestId("gym"));
    expect(animate.mock.calls[0]![0][0].width).toBe("300px");
  });

  it("never animates with reduced motion", () => {
    reduced = true;
    const { rerender } = render(<Grid tops={{ gym: 840 }} />);
    rerender(<Grid tops={{ gym: 900 }} />);
    expect(animate).not.toHaveBeenCalled();
  });
});
