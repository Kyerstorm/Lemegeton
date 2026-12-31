import { beforeEach, describe, expect, it } from "vitest";
import { useDashboardToastStore } from "@/hooks/dashboard/useDashboardToastStore";

describe("dashboard toast store", () => {
  beforeEach(() => {
    useDashboardToastStore.setState({ toasts: [] });
  });

  it("supports direct and functional toast updates", () => {
    const { setToasts } = useDashboardToastStore.getState();
    setToasts([{ id: 1, message: "Saved.", error: false }]);

    setToasts(current => [...current, { id: 2, message: "Working.", error: false, pending: true }]);

    expect(useDashboardToastStore.getState().toasts).toEqual([
      { id: 1, message: "Saved.", error: false },
      { id: 2, message: "Working.", error: false, pending: true },
    ]);
  });
});
