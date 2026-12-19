import { beforeEach, describe, expect, it } from "vitest";
import { app, WEBHOOK_SECRET } from "../src/app";
import { db, resetDb } from "../src/db";

beforeEach(() => resetDb());

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

describe("API", () => {
  it("lists products", async () => {
    const res = await app.request("/products");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: unknown[] };
    expect(json.data.length).toBe(4);
  });

  it("refuses to place an order without a user", async () => {
    const res = await post("/orders", { lines: [{ productId: 1, quantity: 1 }] });
    expect(res.status).toBe(401);
  });

  it("places an order at the standard price for a first-time customer", async () => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_alice" },
    );
    expect(res.status).toBe(201);
    const json = (await res.json()) as { data: { total: string; status: string } };
    expect(json.data.status).toBe("pending");
    expect(json.data.total).toBe("153.99");
  });

  it("rejects an unknown product", async () => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 999, quantity: 1 }] },
      { "x-user-id": "u_alice" },
    );
    expect(res.status).toBe(400);
  });

  // ---- Tests added for the bugs found in Part 1 ----

  it("rejects a zero, negative or fractional quantity", async () => {
    for (const quantity of [0, -1, 1.5]) {
      const res = await post(
        "/orders",
        { lines: [{ productId: 1, quantity }] },
        { "x-user-id": "u_alice" },
      );
      expect(res.status).toBe(400);
    }
  });

  it("does not let one customer read another customer's order", async () => {
    // Alice places an order
    const created = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_alice" },
    );
    const { data } = (await created.json()) as { data: { id: number } };

    // Bob tries to read it -> must look like it doesn't exist
    const asBob = await app.request(`/orders/${data.id}`, { headers: { "x-user-id": "u_bob" } });
    expect(asBob.status).toBe(404);

    // Alice can still read her own order
    const asAlice = await app.request(`/orders/${data.id}`, { headers: { "x-user-id": "u_alice" } });
    expect(asAlice.status).toBe(200);
  });
});

describe("Payment webhook", () => {
  // Helper: Bob (referred by Alice) places an order and gets its id.
  const bobOrders = async () => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 3, quantity: 1 }] },
      { "x-user-id": "u_bob" },
    );
    return ((await res.json()) as { data: { id: number } }).data.id;
  };
  // Helper: send a "paid" webhook for an order.
  const paid = (orderId: number, paymentId: string) =>
    post(
      "/webhooks/payment",
      { orderId, paymentId, status: "paid" },
      { "x-webhook-secret": WEBHOOK_SECRET },
    );
  const aliceCredit = () => db.users.find((u) => u.id === "u_alice")?.credit;

  it("pays the referral reward only once when the same webhook arrives twice", async () => {
    const id = await bobOrders();
    await paid(id, "pay_1");
    await paid(id, "pay_1"); // the provider retried
    expect(aliceCredit()).toBe("5.00");
  });

  it("pays the referral reward only for the referred customer's FIRST paid order", async () => {
    await paid(await bobOrders(), "pay_1");
    await paid(await bobOrders(), "pay_2");
    expect(aliceCredit()).toBe("5.00");
  });

  it("does not move a dispatched order back to paid on a late retry", async () => {
    const id = await bobOrders();
    await paid(id, "pay_1");
    const order = db.orders.find((o) => o.id === id)!;
    order.status = "dispatched"; // the pharmacy sends it out
    await paid(id, "pay_1"); // late duplicate webhook
    expect(order.status).toBe("dispatched");
  });
});
