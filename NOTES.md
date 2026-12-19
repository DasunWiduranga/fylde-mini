# Fylde Mini - Submission Notes

## How to run

```bash
npm install
npm test            # all tests should pass
npm run check-types # TypeScript check
npm run dev         # API on http://localhost:3002
```

---

## Part 1 - Bugs found and fixed

| # | File | What was wrong | Why it matters | Test |
|---|------|----------------|----------------|------|
| 1 | `src/lib/pricing.ts` - `isPriceLockActive` | Rounded down to whole days and used `<= 25`, so the lock lasted up to 25 days 23 h 59 m (almost 26 days). | Rule says exactly 25 × 24 hours. Customers got £40 off a pen they weren't entitled to. | Existing test + new boundary tests (25 d 23 h, exactly 25 d, 1 ms before) |
| 2 | `src/lib/pricing.ts` - `computeTotals` (VAT) | VAT was calculated as if added **on top** (`price × 20 / 100`), but UK prices **include** VAT (`price × 20 / 120`). £12.00 showed £2.40 VAT instead of £2.00. | Wrong VAT on every invoice with a supplement or accessory, which means wrong VAT returns to HMRC. | Existing test + new mixed-basket test |
| 3 | `src/lib/pricing.ts` - `computeTotals` (total) | `subtotal + delivery` added a number to a **string**, so JavaScript joined them as text: `109 + "4.99"` = `"1094.99"`. It also used `String()`, which doesn't force 2 decimals. | Customer shown or charged a completely wrong total. Every order was affected. | Existing tests (`113.99`, `153.99`) + new floating-point test |
| 4 | `src/lib/pricing.ts` - `lastSinglePenDispatch` | Used `.find()`, which returns the **first (oldest)** dispatched pen, not the most recent. | Loyal customers who reordered on time were judged against an old dispatch, lost the lock price and were overcharged £40. | New tests |
| 5 | `src/app.ts` - `GET /orders/:id` | No check that the order belongs to the logged-in user. Any customer could read any order by changing the id. | Orders are patient health data (special category data under UK GDPR). This is a reportable data breach. | New test (Bob gets 404 for Alice's order; Alice still gets 200) |
| 6 | `src/app.ts` - payment webhook | Not idempotent. A retried "paid" webhook ran everything again, so the referral credit was paid again each time. It could also flip a `dispatched` order back to `paid`. | Money lost on every retry, and order status corrupted (risk of a second dispatch). | New tests (duplicate webhook, late retry after dispatch) |
| 7 | `src/app.ts` - referral reward | £5 was given on **every** paid order from a referred customer, not just the first. Added a `referralRewarded` flag on the user. | Rule says once only, so the business kept paying referrers. | New test (two paid orders → still £5.00) |
| 8 | `src/app.ts` - order validation | `quantity` accepted `0`, negative numbers and decimals. | Negative or £0 totals, "half a pen", and no basic sanity check on prescription medicine quantities. | New test (0, -1, 1.5 → 400) |

**Extra change:** all money maths in `computeTotals` now uses whole pence (integers) to avoid floating-point errors (`0.1 + 0.2 = 0.30000000000000004`).

**Assumptions / what I'd check with the team**
- "First order is paid" is read as the first time *any* of the customer's orders is paid.
- A "paid" webhook for an order that isn't `pending` (e.g. `cancelled`) is ignored with a 200. In real life it should raise an alert, because we may need to refund.
- The price lock still applies to every single pen in an order, and to several orders placed before dispatch. The rule says "their next single pen", so I'd confirm the intended behaviour with the product team.
- Auth is a mock (`x-user-id` header). The webhook secret comparison is not constant-time (see Part 3, question 2).

---

## Part 2 - `nextDispatchDate`

**Approach**
1. Use the built-in `Intl.DateTimeFormat` with `timeZone: "Europe/London"` to get the **UK date and hour** of the approval. This handles GMT/BST automatically, so no new dependency is needed.
2. Treat days as plain calendar dates (a `Date` at UTC midnight, using only UTC methods), so adding one day is always exactly one day, even when the clocks change.
3. If the UK approval day is Monday to Friday, not in `closures`, **and** the UK hour is before 12, return that day.
4. Otherwise, step forward day by day to the next weekday that isn't closed. There is a 366-day safety limit so bad data can't cause an endless loop.
5. Throw on an invalid date.

**Cases tested** (on top of the 5 given)
- Exactly 12:00:00 → next day; 11:59:59 → same day.
- Summer (BST): 11:00 UTC = 12:00 BST → next day; 10:59 UTC → same day.
- Late-night UTC that is already the next day in the UK (Sunday 23:30 UTC → Monday; Friday 23:30 UTC → Saturday → Monday).
- The Mondays after both clock changes (Mar and Nov 2027).
- A closed weekday, and a bank-holiday Monday after a weekend.
- Invalid date throws.
