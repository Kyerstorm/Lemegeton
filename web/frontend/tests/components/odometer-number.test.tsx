import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { OdometerNumber, SlidingNumber } from "@/components/ui/SlidingNumber";

describe("OdometerNumber", () => {
  it("renders one accessible spring ticker with a tabular value", () => {
    const { container } = render(
      <OdometerNumber value={1234567} startValue={1234566} />,
    );

    expect(screen.getByLabelText("1,234,567")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="number-ticker"]')).toHaveLength(1);
    expect(container.querySelectorAll(".odometer-wheel")).toHaveLength(0);
  });

  it("rounds fractional inputs and keeps the default display integer-only", () => {
    const { container, rerender } = render(
      <OdometerNumber value={2687.1} maximumFractionDigits={1} />,
    );

    expect(screen.getByLabelText("2,687")).toBeTruthy();
    expect(container.textContent).toBe("0");

    rerender(<OdometerNumber value={2687.6} minimumFractionDigits={1} />);
    expect(screen.getByLabelText("2,688")).toBeTruthy();
  });

  it("shows unavailable values without creating a ticker", () => {
    const { container } = render(<OdometerNumber value={Number.NaN} />);

    expect(screen.getByLabelText("Unavailable").textContent).toBe("—");
    expect(container.querySelectorAll('[data-slot="number-ticker"]')).toHaveLength(0);
  });

  it("routes legacy number components through the shared ticker", () => {
    const { container, rerender } = render(<AnimatedNumber value={123} />);

    expect(screen.getByLabelText("123")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="number-ticker"]')).toHaveLength(1);

    rerender(<SlidingNumber value={456} />);
    expect(screen.getByLabelText("456")).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="number-ticker"]')).toHaveLength(1);
  });
});
