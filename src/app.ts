import { Hono } from "hono";
import { z } from "zod";
import { DELIVERY_FEE, db } from "./db";
import {
  computeTotals,
  isPriceLockActive,
  lastSinglePenDispatch,
  unitPriceFor,
} from "./lib/pricing";
import type { Order, OrderLine } from "./types";

type Env = { Variables: { userId: string } };

export const app = new Hono<Env>();

/** Referrer reward: GBP 5 credit when the friend's FIRST order is paid. */
const REFERRAL_REWARD = 5;
/** Shared secret the payment provider sends with every webhook (mock). */
export const WEBHOOK_SECRET = "test-secret";

// Auth (mock): the logged-in user's id arrives in the x-user-id header
app.use("/orders/*", async (c, next) => {
  const userId = c.req.header("x-user-id");
  if (!userId || !db.users.some((u) => u.id === userId)) {
    return c.json({ error: "Unauthorised" }, 401);
  }
  c.set("userId", userId);
  await next();
});
app.use("/orders", async (c, next) => {
  const userId = c.req.header("x-user-id");
  if (!userId || !db.users.some((u) => u.id === userId)) {
    return c.json({ error: "Unauthorised" }, 401);
  }
  c.set("userId", userId);
  await next();
});

// Products
app.get("/products", (c) => c.json({ data: db.products }));

// Place an order
const createOrderSchema = z.object({
  lines: z
    .array(
      z.object({
        productId: z.number().int(),
        // BUG FIX: quantity used to accept ANY number.
        // - 0, -1 or 1.5 were all allowed -> negative or nonsense totals
        //   (a customer could pay less than nothing, or order half a pen).
        // - Now it must be a whole number of at least 1.
        quantity: z.number().int().min(1),
      }),
    )
    .min(1),
});

app.post("/orders", async (c) => {
  const userId = c.get("userId");
  const parsed = createOrderSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Invalid body" }, 400);

  const history = db.orders.filter((o) => o.userId === userId);
  const lockActive = isPriceLockActive(
    lastSinglePenDispatch(history, db.products),
    new Date(),
  );

  const lines: OrderLine[] = [];
  for (const l of parsed.data.lines) {
    const product = db.products.find((p) => p.id === l.productId);
    if (!product) return c.json({ error: `Unknown product ${l.productId}` }, 400);
    lines.push({
      productId: product.id,
      quantity: l.quantity,
      unitPrice: unitPriceFor(product, lockActive),
    });
  }

  const totals = computeTotals(lines, db.products, DELIVERY_FEE);
  const order: Order = {
    id: db.nextOrderId++,
    userId,
    status: "pending",
    lines,
    ...totals,
    createdAt: new Date(),
    dispatchedAt: null,
    paymentId: null,
  };
  db.orders.push(order);
  return c.json({ data: order }, 201);
});

// View one order
app.get("/orders/:id", (c) => {
  const id = Number(c.req.param("id"));
  const userId = c.get("userId");
  const order = db.orders.find((o) => o.id === id);

  // BUG FIX (privacy): any logged-in user could read ANY order by guessing ids.
  // - Orders contain patient health data (e.g. weight-loss medicine).
  // - Now you only get the order if it belongs to YOU.
  // - We return 404 (not 403) so we don't even reveal that the order exists.
  if (!order || order.userId !== userId) {
    return c.json({ error: "Not found" }, 404);
  }
  return c.json({ data: order });
});

// Payment provider webhook
// Providers retry webhooks (timeouts, network errors), so the same event can
// arrive more than once.
const webhookSchema = z.object({
  orderId: z.number(),
  paymentId: z.string().min(1),
  status: z.enum(["paid", "failed"]),
});

app.post("/webhooks/payment", async (c) => {
  if (c.req.header("x-webhook-secret") !== WEBHOOK_SECRET) {
    return c.json({ error: "Unauthorised" }, 401);
  }
  const parsed = webhookSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Invalid body" }, 400);

  const order = db.orders.find((o) => o.id === parsed.data.orderId);
  if (!order) return c.json({ error: "Not found" }, 404);

  // BUG FIX (duplicate webhooks): the provider can send the same event twice.
  // - Old code ran the whole "paid" logic again every time
  //   -> the referrer got another GBP 5 on every retry.
  // - It could also flip a "dispatched" order back to "paid".
  // - Now we only act on orders that are still "pending".
  // - Anything else has already been handled, so we just say "ok"
  //   (a 200 reply stops the provider from retrying).
  if (order.status !== "pending") {
    return c.json({ ok: true, duplicate: true });
  }

  if (parsed.data.status === "paid") {
    order.status = "paid";
    order.paymentId = parsed.data.paymentId;

    const customer = db.users.find((u) => u.id === order.userId);

    // BUG FIX (referral paid too often): the reward was given on EVERY paid
    // order, not just the customer's first one.
    // - `referralRewarded` remembers that this customer's referrer was paid.
    // - So the GBP 5 is given once only, on the first paid order.
    if (customer?.referredBy && !customer.referralRewarded) {
      const referrer = db.users.find((u) => u.id === customer.referredBy);
      if (referrer) {
        referrer.credit = (Number(referrer.credit) + REFERRAL_REWARD).toFixed(2);
        customer.referralRewarded = true;
      }
    }
  }
  return c.json({ ok: true });
});
