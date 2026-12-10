import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PowerState } from "./protocol.js";

/** A usage report the gateway accepted and has not yet seen on chain. */
export interface QueuedReport {
  wh: string;
  report_seq: string;
  /** 128 lowercase hex characters. */
  signature: string;
}

/** Everything the gateway keeps about one meter. Integers are decimal strings. */
export interface MeterState {
  /** The device's ed25519 public key, 64 hex characters, as registered on chain. */
  device_key: string;
  /** Highest `report_seq` accepted, by the gateway or on chain. */
  last_seq: string;
  /** Accepted reports in `report_seq` order, oldest first. */
  queue: QueuedReport[];
  command: {
    state: PowerState;
    seq: string;
    /** Unix milliseconds when an off command becomes due; null when none is pending. */
    off_at: number | null;
  };
}

/**
 * One JSON file per meter under `<dir>/meters`, plus `<dir>/cursor.json`.
 * Writes go to a temporary file first and are renamed into place, so a crash
 * never leaves a half-written file. Single process only.
 */
export class Store {
  private readonly meters = new Map<string, MeterState>();
  private readonly metersDir: string;
  private readonly cursorFile: string;

  constructor(dir: string) {
    this.metersDir = join(dir, "meters");
    this.cursorFile = join(dir, "cursor.json");
    mkdirSync(this.metersDir, { recursive: true });
    for (const name of readdirSync(this.metersDir)) {
      if (/^[0-9a-f]{64}\.json$/.test(name)) {
        const state = JSON.parse(readFileSync(join(this.metersDir, name), "utf8")) as MeterState;
        this.meters.set(name.slice(0, 64), state);
      }
    }
  }

  get(meterId: string): MeterState | undefined {
    return this.meters.get(meterId);
  }

  all(): [string, MeterState][] {
    return [...this.meters.entries()];
  }

  save(meterId: string, state: MeterState): void {
    writeAtomic(join(this.metersDir, `${meterId}.json`), state);
    this.meters.set(meterId, state);
  }

  /** The event cursor: where the next contract event read starts. */
  cursor(): string | null {
    try {
      return (JSON.parse(readFileSync(this.cursorFile, "utf8")) as { cursor: string }).cursor;
    } catch {
      return null;
    }
  }

  saveCursor(cursor: string): void {
    writeAtomic(this.cursorFile, { cursor });
  }
}

function writeAtomic(path: string, value: unknown): void {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2));
  renameSync(temporary, path);
}
