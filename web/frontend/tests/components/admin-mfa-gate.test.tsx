import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminMfaGate } from "@/components/features/admin/AdminMfaGate";

const { mockApi } = vi.hoisted(() => ({ mockApi: vi.fn() }));

vi.mock("@/lib/api", () => ({
  api: mockApi,
  errorMessage: (failure: unknown) =>
    failure instanceof Error ? failure.message : "The request failed.",
}));

vi.mock("input-otp", async () => {
  const React = await import("react");
  return {
    OTPInput: React.forwardRef<
      HTMLInputElement,
      { id?: string; value: string; onChange: (value: string) => void }
    >(({ id, value, onChange }, ref) => (
      <input
        ref={ref}
        id={id}
        aria-label="Authenticator code"
        value={value}
        onChange={event => onChange(event.target.value)}
      />
    )),
  };
});

vi.mock("@/components/ui/Particles", () => ({
  Particles: () => null,
}));

vi.mock("@/components/ui/Eye-Tracker", () => ({
  Watcher: () => null,
}));

vi.mock("@/components/ui/SlidingNumber", () => ({
  OdometerNumber: ({ value }: { value: number }) => <span>{value}</span>,
}));

afterEach(() => {
  mockApi.mockReset();
  vi.useRealTimers();
});

describe("administrator MFA verification", () => {
  it("does not show a verified tick when the server rejects a complete code", async () => {
    let finishRequest: ((result: { verified: boolean }) => void) | undefined;
    mockApi.mockImplementation(() => new Promise(resolve => {
      finishRequest = resolve;
    }));

    render(
      <AdminMfaGate
        csrf="csrf-token"
        status={{ enabled: true, verified: false, recovery_codes_remaining: 8 }}
        onStatusChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Authenticator code"), {
      target: { value: "123456" },
    });

    expect(await screen.findByText("Checking authenticator")).toBeTruthy();
    expect(screen.getByText("123456")).toBeTruthy();

    await waitFor(() => expect(mockApi).toHaveBeenCalledTimes(1));
    expect(mockApi).toHaveBeenCalledWith(
      "/api/admin/2fa/verify",
      "csrf-token",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ code: "123456" }),
      }),
    );

    await act(async () => {
      finishRequest?.({ verified: false });
    });

    expect(await screen.findByText("Not verified")).toBeTruthy();
    expect(screen.queryByText("Verified", { exact: true })).toBeNull();
  });

  it("shows the verified state only after the server confirms the code", async () => {
    const onStatusChange = vi.fn();
    mockApi.mockResolvedValue({ verified: true });
    render(
      <AdminMfaGate
        csrf="csrf-token"
        status={{ enabled: true, verified: false, recovery_codes_remaining: 8 }}
        onStatusChange={onStatusChange}
      />,
    );

    fireEvent.change(screen.getByLabelText("Authenticator code"), {
      target: { value: "654321" },
    });

    expect(await screen.findByText("Verified", { exact: true })).toBeTruthy();
    expect(mockApi).toHaveBeenCalledTimes(1);
    expect(onStatusChange).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(onStatusChange).toHaveBeenCalledWith({
        enabled: true,
        verified: true,
        recovery_codes_remaining: 8,
      });
    }, { timeout: 1500 });
  });
});
