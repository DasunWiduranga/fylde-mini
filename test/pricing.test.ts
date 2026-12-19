import { describe, expect, it } from "vitest";
import { db, resetDb } from "../src/db";
import { computeTotals, isPriceLockActive, lastSinglePenDispatch } from "../src/lib/pricing";
import type { Order } from "../src/types";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2027-01-20T10:00:00Z");

describe("isPriceLockActive", () => {
  it("is off when there was no previous single pen", () => {
    expect(isPriceLockActive(null, now)).toBe(false);
  });
  it("is on 24 days after dispatch", () => {
    expect(isPriceLockActive(new Date(now.getTime() - 24 * DAY), now)).toBe(true);
  });
  it("is off 25 days and 1 hour after dispatch", () => {
    const dispatched = new Date(now.getTime() - 25 * DAY - 60 * 60 * 1000);
    expect(isPriceLockActive(dispatched, now)).toBe(false);
  });
});

describe("computeTotals", () => {
  resetDb();

  it("adds delivery to a zero-VAT order", () => {
    const t = computeTotals(
      [{ productId: 1, quantity: 1, unitPrice: "109.00" }],
      db.products,
      "4.99",
    );
    expect(t).toEqual({
      subtotal: "109.00",
      vat: "0.00",
      delivery: "4.99",
      total: "113.99",
    });
  });

  it("works out the VAT included in a 20% item", () => {
    const t = computeTotals(
      [{ productId: 3, quantity: 1, unitPrice: "12.00" }],
      db.products,
      "4.99",
    );
    expect(t.vat).toBe("2.00");
    expect(t.total).toBe("16.99");
  });
});

// ---- Tests added for the bugs found in Part 1 ----

describe("isPriceLockActive - exact 25 x 24 hour boundary", () => {
  // Old code rounded down to whole days, so this was wrongly "on".
  it("is off 25 days and 23 hours after dispatch", () => {
    const dispatched = new Date(now.getTime() - 25 * DAY - 23 * 60 * 60 * 1000);
    expect(isPriceLockActive(dispatched, now)).toBe(false);
  });
  it("is off at EXACTLY 25 x 24 hours", () => {
    expect(isPriceLockActive(new Date(now.getTime() - 25 * DAY), now)).toBe(false);
  });
  it("is still on 1 millisecond before the 25 days end", () => {
    expect(isPriceLockActive(new Date(now.getTime() - 25 * DAY + 1), now)).toBe(true);
  });
});

describe("lastSinglePenDispatch", () => {
  resetDb();
  // Builds a small fake order for the tests below.
  const order = (id: number, productId: number, dispatchedAt: Date | null): Order => ({
    id,
    userId: "u_alice",
    status: dispatchedAt ? "dispatched" : "pending",
    lines: [{ productId, quantity: 1, unitPrice: "149.00" }],
    subtotal: "149.00",
    vat: "0.00",
    delivery: "4.99",
    total: "153.99",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    dispatchedAt,
    paymentId: null,
  });

  it("returns the MOST RECENT dispatch, not the oldest", () => {
    const oldOne = new Date("2026-10-01T10:00:00Z");
    const newOne = new Date("2026-12-28T10:00:00Z");
    // Orders are stored oldest first, like in the real database array.
    const orders = [order(1, 1, oldOne), order(2, 2, newOne)];
    expect(lastSinglePenDispatch(orders, db.products)).toEqual(newOne);
  });

  it("ignores orders with no pen and orders not yet dispatched", () => {
    const pen = new Date("2026-10-01T10:00:00Z");
    const orders = [
      order(1, 1, pen),
      order(2, 3, new Date("2026-12-01T10:00:00Z")), // vitamin D, not a pen
      order(3, 1, null), // pen, but not dispatched yet
    ];
    expect(lastSinglePenDispatch(orders, db.products)).toEqual(pen);
  });

  it("returns null when no pen was ever dispatched", () => {
    expect(lastSinglePenDispatch([], db.products)).toBeNull();
  });
});

describe("computeTotals - money maths", () => {
  resetDb();
  it("VAT is only taken from the 20% items in a mixed order", () => {
    const t = computeTotals(
      [
        { productId: 1, quantity: 1, unitPrice: "149.00" }, // 0% VAT
        { productId: 4, quantity: 2, unitPrice: "3.50" }, // 20% VAT, 7.00 total
      ],
      db.products,
      "4.99",
    );
    expect(t).toEqual({ subtotal: "156.00", vat: "1.17", delivery: "4.99", total: "160.99" });
  });

  it("has no floating-point errors when adding pence", () => {
    // 0.10 + 0.20 in plain JavaScript gives 0.30000000000000004
    const t = computeTotals(
      [{ productId: 3, quantity: 3, unitPrice: "0.10" }],
      db.products,
      "0.20",
    );
    expect(t.total).toBe("0.50");
  });
});
