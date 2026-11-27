import { describe, expect, it } from "vitest";
import { beginBusy, getBusy, subscribeBusy, withBusy } from "@/lib/busy";

describe("loading state", () => {
  it("is on while any wait is running, and off once all finish", async () => {
    expect(getBusy()).toBe(false);
    const endA = beginBusy();
    const endB = beginBusy();
    endA();
    expect(getBusy()).toBe(true); // B still running: one continuous bar
    endB();
    expect(getBusy()).toBe(false);
  });

  it("ending twice does not switch off someone else's wait", () => {
    const endA = beginBusy();
    const endB = beginBusy();
    endA();
    endA();
    expect(getBusy()).toBe(true);
    endB();
    expect(getBusy()).toBe(false);
  });

  it("withBusy covers the work and always ends, even when it fails", async () => {
    let during = false;
    await withBusy(async () => {
      during = getBusy();
    });
    expect(during).toBe(true);
    expect(getBusy()).toBe(false);
    await expect(withBusy(Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(getBusy()).toBe(false);
  });

  it("notifies subscribers on every change", () => {
    let calls = 0;
    const off = subscribeBusy(() => calls++);
    beginBusy()();
    off();
    beginBusy()();
    expect(calls).toBe(2);
  });
});
