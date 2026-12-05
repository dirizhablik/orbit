import { render, screen } from "@testing-library/react";
import { Inbox } from "lucide-react";
import { describe, expect, it } from "vitest";
import { EmptyState } from "@/components/empty-state";

describe("EmptyState", () => {
  it("states what will appear and when, with a decorative icon", () => {
    const { container } = render(
      <EmptyState icon={Inbox} title="No tasks yet" milestone="M2">
        Add tasks to see them here.
      </EmptyState>,
    );
    expect(screen.getByText("No tasks yet")).toBeInTheDocument();
    expect(screen.getByText("Planned · M2")).toBeInTheDocument();
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
});
