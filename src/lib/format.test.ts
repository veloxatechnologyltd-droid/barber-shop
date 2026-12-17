import { describe, expect, it } from "vitest";
import { cedi, displayPhone, normalizePhone, periodRange, toPesewas } from "./format";

describe("money", () => {
  it("formats pesewas", () => {
    expect(cedi(3000)).toBe("GH₵ 30");
    expect(cedi(4550)).toBe("GH₵ 45.50");
    expect(cedi(120000)).toBe("GH₵ 1,200");
  });
  it("parses input", () => {
    expect(toPesewas("45")).toBe(4500);
    expect(toPesewas("45.5")).toBe(4550);
    expect(toPesewas("1,200")).toBe(120000);
    expect(toPesewas("0.1")).toBe(10);
    expect(toPesewas("-5")).toBeNull();
    expect(toPesewas("abc")).toBeNull();
    expect(toPesewas("")).toBeNull();
  });
});

describe("phones", () => {
  it("normalises Ghana numbers", () => {
    expect(normalizePhone("024 111 1111")).toBe("+233241111111");
    expect(normalizePhone("0241111111")).toBe("+233241111111");
    expect(normalizePhone("233241111111")).toBe("+233241111111");
    expect(normalizePhone("+233 24 111 1111")).toBe("+233241111111");
    expect(normalizePhone("241111111")).toBe("+233241111111");
    expect(normalizePhone("+44 7700 900123")).toBe("+447700900123");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("")).toBeNull();
  });
  it("displays local format", () => {
    expect(displayPhone("+233241111111")).toBe("024 111 1111");
  });
});

describe("periods", () => {
  const wed = new Date(2026, 11, 16, 15, 30); // Wed 16 Dec 2026
  it("week starts Monday", () => {
    const r = periodRange("week", wed);
    expect(r.from).toEqual(new Date(2026, 11, 14));
    expect(r.to).toEqual(new Date(2026, 11, 21));
  });
  it("month and last month", () => {
    expect(periodRange("month", wed).from).toEqual(new Date(2026, 11, 1));
    expect(periodRange("last-month", wed).from).toEqual(new Date(2026, 10, 1));
    expect(periodRange("last-month", new Date(2026, 0, 5)).from).toEqual(new Date(2025, 11, 1));
  });
  it("today is a one-day window", () => {
    const r = periodRange("today", wed);
    expect(r.to.getTime() - r.from.getTime()).toBe(86_400_000);
  });
});
