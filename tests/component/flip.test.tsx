import { render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFlip, type FlipFrom } from "@/components/calendar/use-flip";

function Grid({ tops, from }: { tops: Record<string, number>; from?: FlipFrom | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useFlip(ref, from);
  return (
    <div ref={ref}>
      {Object.entries(tops).map(([key, top]) => (
        <div
          key={key}
          data-flip-key={key}
          data-testid={key}
          style={{ top: `${top}px`, height: "60px" }}
        />
      ))}
    </div>
  );
}

const rectOf = (top: number) => ({ left: 0, top, height: 60 }) as DOMRect;
let animate: ReturnType<typeof vi.fn>;
let reduced = false;

beforeEach(() => {
  reduced = false;
  animate = vi.fn();
  Element.prototype.animate = animate as never;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const style = (this as HTMLElement).style;
    return rectOf(parseFloat(style.top || "0"));
  });
  window.matchMedia = ((q: string) => ({ matches: reduced && q.includes("reduce") })) as never;
});
afterEach(() => vi.restoreAllMocks());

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

  it("animates the dropped block from the given rect, once", () => {
    const { rerender } = render(<Grid tops={{ gym: 840 }} />);
    const from = { key: "gym", rect: rectOf(870) };
    rerender(<Grid tops={{ gym: 900 }} from={from} />);
    expect(animate.mock.calls[0]![0][0].transform).toBe("translate(0px, -30px)");
    rerender(<Grid tops={{ gym: 900 }} from={from} />);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("never animates with reduced motion", () => {
    reduced = true;
    const { rerender } = render(<Grid tops={{ gym: 840 }} />);
    rerender(<Grid tops={{ gym: 900 }} />);
    expect(animate).not.toHaveBeenCalled();
  });
});
