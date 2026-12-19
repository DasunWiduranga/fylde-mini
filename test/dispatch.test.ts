import { describe, expect, it } from "vitest";
import { nextDispatchDate } from "../src/lib/dispatch";

const XMAS = [
  "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28",
  "2026-12-31", "2027-01-01", "2027-01-02",
];

describe("nextDispatchDate (Part 2)", () => {
  it("same day when approved on a weekday morning (winter, GMT)", () => {
    expect(nextDispatchDate(new Date("2027-01-11T09:00:00Z"))).toBe("2027-01-11");
  });
  it("next day when approved in the afternoon", () => {
    expect(nextDispatchDate(new Date("2027-01-11T12:30:00Z"))).toBe("2027-01-12");
  });
  it("Friday afternoon goes out on Monday", () => {
    expect(nextDispatchDate(new Date("2027-01-15T13:00:00Z"))).toBe("2027-01-18");
  });
  it("weekend approvals go out on Monday", () => {
    expect(nextDispatchDate(new Date("2027-01-16T09:00:00Z"))).toBe("2027-01-18");
  });
  it("skips closure dates", () => {
    expect(nextDispatchDate(new Date("2026-12-22T13:00:00Z"), XMAS)).toBe("2026-12-29");
  });
  // Add your own tests below (summer time, exactly 12:00, ...).

  // --- Cut-off exactly at midday ---
  it("exactly 12:00 UK time is too late (next day)", () => {
    expect(nextDispatchDate(new Date("2027-01-11T12:00:00Z"))).toBe("2027-01-12");
  });
  it("11:59:59 UK time still goes the same day", () => {
    expect(nextDispatchDate(new Date("2027-01-11T11:59:59Z"))).toBe("2027-01-11");
  });

  // --- Summer time (BST = UTC + 1 hour) ---
  it("summer: 11:00 UTC is 12:00 BST, so it goes the next day", () => {
    expect(nextDispatchDate(new Date("2027-06-14T11:00:00Z"))).toBe("2027-06-15");
  });
  it("summer: 10:59 UTC is 11:59 BST, so it goes the same day", () => {
    expect(nextDispatchDate(new Date("2027-06-14T10:59:00Z"))).toBe("2027-06-14");
  });
  it("summer: Sunday 23:30 UTC is already Monday 00:30 in the UK", () => {
    expect(nextDispatchDate(new Date("2027-06-13T23:30:00Z"))).toBe("2027-06-14");
  });
  it("summer: Friday 23:30 UTC is already Saturday in the UK -> Monday", () => {
    expect(nextDispatchDate(new Date("2027-06-18T23:30:00Z"))).toBe("2027-06-21");
  });

  // --- The days the clocks change ---
  it("Monday after clocks go forward (29 Mar 2027): 11:30 UTC = 12:30 BST -> next day", () => {
    expect(nextDispatchDate(new Date("2027-03-29T11:30:00Z"))).toBe("2027-03-30");
  });
  it("Monday after clocks go back (1 Nov 2027): 11:30 UTC = 11:30 GMT -> same day", () => {
    expect(nextDispatchDate(new Date("2027-11-01T11:30:00Z"))).toBe("2027-11-01");
  });

  // --- Closures ---
  it("a closed weekday morning is not a dispatch day", () => {
    expect(nextDispatchDate(new Date("2026-12-31T09:00:00Z"), XMAS)).toBe("2027-01-04");
  });
  it("a bank holiday Monday after a weekend pushes to Tuesday", () => {
    expect(nextDispatchDate(new Date("2027-05-29T09:00:00Z"), ["2027-05-31"])).toBe("2027-06-01");
  });

  // --- Bad input ---
  it("throws on an invalid date", () => {
    expect(() => nextDispatchDate(new Date("not a date"))).toThrow();
  });
});
