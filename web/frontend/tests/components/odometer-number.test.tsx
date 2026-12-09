import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AnimatedNumber } from "../../src/Components/UI/AnimatedNumber";
import { OdometerNumber, SlidingNumber } from "../../src/Components/UI/SlidingNumber";

describe("OdometerNumber", () => {
  it("renders an accessible value using one rolling wheel per digit", () => {
    const { container } = render(<OdometerNumber value={1234567} />);

    expect(screen.getByLabelText("1,234,567")).toBeTruthy();
    expect(container.querySelectorAll(".odometer-digit")).toHaveLength(7);
    expect(container.querySelectorAll(".odometer-wheel")).toHaveLength(7);
  });

  it("rounds fractional inputs and never renders decimal places", () => {
    const { container, rerender } = render(
      <OdometerNumber value={2687.1} maximumFractionDigits={1} />,
    );

    expect(screen.getByLabelText("2,687")).toBeTruthy();
    expect(container.querySelectorAll(".odometer-digit")).toHaveLength(4);
    expect(container.textContent).not.toContain(".");

    rerender(<OdometerNumber value={2687.6} minimumFractionDigits={1} />);
    expect(screen.getByLabelText("2,688")).toBeTruthy();
    expect(container.querySelectorAll(".odometer-digit")).toHaveLength(4);
  });

  it("shows unavailable values without creating a digit animation", () => {
    const { container } = render(<OdometerNumber value={Number.NaN} />);

    expect(screen.getByLabelText("Unavailable").textContent).toBe("—");
    expect(container.querySelectorAll(".odometer-digit")).toHaveLength(0);
  });
  it("routes legacy number components through the shared odometer", () => {
    const { container, rerender } = render(<AnimatedNumber value={123} />);

    expect(container.querySelectorAll(".odometer-wheel")).toHaveLength(3);

    rerender(<SlidingNumber value={456} />);
    expect(container.querySelectorAll(".odometer-wheel")).toHaveLength(3);
    expect(screen.getByLabelText("456")).toBeTruthy();
  });

});
