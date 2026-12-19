import type { Money, Order, OrderLine, Product } from "../types";

/** A single pen keeps the lower price if it's reordered within this many days. */
export const PRICE_LOCK_DAYS = 25;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When the customer's most recent single-pen order was dispatched, or null if
 * they have never had one dispatched.
 */
export function lastSinglePenDispatch(
  orders: Order[],
  products: Product[],
): Date | null {
  const singlePenIds = new Set(
    products.filter((p) => p.singlePen).map((p) => p.id),
  );

  // BUG FIX: the old code used .find(), which returns the FIRST match in the
  // array (the OLDEST order), not the most recent one.
  // - We now check every dispatched single-pen order.
  // - We keep the one with the LATEST dispatch date.
  let latest: Date | null = null;
  for (const o of orders) {
    if (o.dispatchedAt === null) continue; // not dispatched yet, skip it
    if (!o.lines.some((l) => singlePenIds.has(l.productId))) continue; // no pen in it
    if (latest === null || o.dispatchedAt.getTime() > latest.getTime()) {
      latest = o.dispatchedAt;
    }
  }
  return latest;
}

/**
 * Price-lock rule: the lock lasts exactly 25 days (25 x 24 hours) from the
 * moment the last single pen was dispatched. Ordering at any point before
 * that moment gets the lock price; at or after it, the standard price.
 */
export function isPriceLockActive(
  lastDispatch: Date | null,
  now: Date,
): boolean {
  if (!lastDispatch) return false;

  // BUG FIX: the old code rounded DOWN to whole days and used "<= 25".
  // - That meant 25 days and 23 hours still counted as "25 days" -> lock on.
  // - The rule says the lock ends AT exactly 25 x 24 hours.
  // - So we compare exact milliseconds, and use "<" (before), not "<=".
  const lockEndsAt = lastDispatch.getTime() + PRICE_LOCK_DAYS * DAY_MS;
  return now.getTime() < lockEndsAt;
}

/** The price a customer pays for one unit of `product` right now. */
export function unitPriceFor(product: Product, lockActive: boolean): Money {
  if (product.singlePen && lockActive && product.lockPrice) {
    return product.lockPrice;
  }
  return product.standardPrice;
}

export type Totals = {
  subtotal: Money;
  vat: Money;
  delivery: Money;
  total: Money;
};

/**
 * Money helpers.
 * - Prices come in as strings like "12.00".
 * - We turn them into whole pence (1200) before doing any maths.
 * - Whole numbers don't suffer from floating-point errors
 *   (in JavaScript, 0.1 + 0.2 = 0.30000000000000004).
 */
function toPence(money: Money): number {
  return Math.round(Number(money) * 100);
}
function fromPence(pence: number): Money {
  return (pence / 100).toFixed(2);
}

/**
 * Order totals. All prices INCLUDE VAT (UK retail), so `vat` is the VAT
 * contained in the subtotal, for the invoice - it is not added on top.
 * total = subtotal + delivery. Every value is a string with 2 decimals.
 */
export function computeTotals(
  lines: OrderLine[],
  products: Product[],
  delivery: Money,
): Totals {
  let subtotalPence = 0;
  let vatPence = 0;

  for (const line of lines) {
    const product = products.find((p) => p.id === line.productId);
    if (!product) throw new Error(`Unknown product ${line.productId}`);

    const linePence = toPence(line.unitPrice) * line.quantity;
    subtotalPence += linePence;

    // BUG FIX: VAT is already INSIDE the price, so we take it out, not add it on.
    // - Old maths: price x 20 / 100   -> £12.00 gives £2.40 (wrong, that's "on top")
    // - New maths: price x 20 / 120   -> £12.00 gives £2.00 (VAT inside the price)
    // - Math.round keeps it in whole pence.
    vatPence += Math.round(
      (linePence * product.vatRate) / (100 + product.vatRate),
    );
  }

  // BUG FIX: `delivery` is a string ("4.99").
  // - Old code did: number + string -> JavaScript JOINS them as text,
  //   so 109 + "4.99" became "1094.99" instead of 113.99.
  // - It also used String(total), which doesn't force 2 decimals.
  // - Now everything is in pence (numbers), and we format with 2 decimals.
  const deliveryPence = toPence(delivery);
  const totalPence = subtotalPence + deliveryPence;

  return {
    subtotal: fromPence(subtotalPence),
    vat: fromPence(vatPence),
    delivery: fromPence(deliveryPence),
    total: fromPence(totalPence),
  };
}
