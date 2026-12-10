import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Store, type MeterState } from "../src/store.js";

const id = "ab".repeat(32);
const state: MeterState = {
  device_key: "cd".repeat(32),
  last_seq: "3",
  queue: [{ wh: "10", report_seq: "3", signature: "ef".repeat(64) }],
  command: { state: "on", seq: "1", off_at: null },
};

describe("Store", () => {
  it("keeps meters and the cursor across restarts", () => {
    const dir = mkdtempSync(join(tmpdir(), "solaroll-store-"));
    const first = new Store(dir);
    expect(first.get(id)).toBeUndefined();
    expect(first.cursor()).toBeNull();
    first.save(id, state);
    first.saveCursor("0001-1");

    const second = new Store(dir);
    expect(second.get(id)).toEqual(state);
    expect(second.all()).toEqual([[id, state]]);
    expect(second.cursor()).toBe("0001-1");
  });
});
