import { describe, expect, it } from "vitest";
import { overlapsPeriod, periodBounds, statusBucket } from "./subscriberFilters";

const today = "2026-11-30";

describe("statusBucket", () => {
  it("puts unpaid rows under awaiting payment, even when their dates passed", () => {
    expect(statusBucket({ status: "pending", paymentStatus: "pending", end: "2026-11-01" }, today)).toBe("awaiting");
    expect(statusBucket({ status: "active", paymentStatus: "pending_payment", end: "2026-12-04" }, today)).toBe("awaiting");
  });
  it("keeps cancelled ahead of unpaid", () => {
    expect(statusBucket({ status: "cancelled", paymentStatus: "pending", end: null }, today)).toBe("cancelled");
  });
  it("treats an active row past its end as expired", () => {
    expect(statusBucket({ status: "active", paymentStatus: "paid", end: "2026-11-29" }, today)).toBe("expired");
    expect(statusBucket({ status: "active", paymentStatus: "paid", end: "2026-11-30" }, today)).toBe("active");
    expect(statusBucket({ status: "expired", paymentStatus: "paid", end: null }, today)).toBe("expired");
  });
});

describe("periodBounds", () => {
  it("gives calendar months", () => {
    expect(periodBounds("month", today, "", "")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(periodBounds("last_month", today, "", "")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(periodBounds("all", today, "", "")).toBeNull();
    expect(periodBounds("custom", today, "", "")).toBeNull();
    expect(periodBounds("custom", today, "2026-11-10", "")).toEqual({ from: "2026-11-10", to: "2026-11-10" });
  });
});

describe("overlapsPeriod", () => {
  const nov = { from: "2026-11-01", to: "2026-11-30" };
  it("keeps a period that touches the range", () => {
    expect(overlapsPeriod({ start: "2026-11-27", end: "2026-12-25" }, nov)).toBe(true);
    expect(overlapsPeriod({ start: "2026-10-28", end: "2026-11-04" }, nov)).toBe(true);
    expect(overlapsPeriod({ start: "2026-10-01", end: "2026-10-31" }, nov)).toBe(false);
    expect(overlapsPeriod({ start: null, end: null }, nov)).toBe(false);
    expect(overlapsPeriod({ start: null, end: null }, null)).toBe(true);
  });
});
