# Meter protocol

How a Solaroll meter talks to the gateway. Written for hardware makers: everything a meter must do is on this page. Change this file first, in its own commit, then the code, then the tests. Never change a message layout after a version is tagged; add a new version instead.

Version: **v1** (draft, M0). Transport: HTTPS with JSON bodies. MQTT is not part of v1 (`docs/DECISIONS.md`).

## What a meter needs

| Item | Provisioned | Purpose |
| --- | --- | --- |
| `meter_id` | at manufacture, 32 bytes | the meter's identity on chain; random, never derived from a serial number or the household |
| Device key | generated on the device, ed25519 | signs usage reports; the private key never leaves the meter |
| Gateway public key | at installation, ed25519 | checks on/off commands |
| Gateway URL | at installation | `https://<gateway>/v1` |

The operator registers `meter_id` and the device public key on chain with `meter.register_meter` (see `solaroll-contracts`, `SPEC.md`).

## Encodings

- Binary values in JSON are lowercase hex strings without a `0x` prefix: `meter_id` 64 characters, keys 64, signatures 128.
- Integers in JSON are decimal strings, so values above 2^53 survive every JSON parser: `"wh": "1500"`.
- Integers inside signed messages are unsigned 64-bit big-endian.

## Usage report (meter to gateway)

The meter reports the energy used since its last report. It signs exactly these 48 bytes, the same bytes the `meter` contract verifies:

```text
meter_id (32 bytes) || wh (u64 big-endian) || report_seq (u64 big-endian)
```

- `wh`: watt-hours since the previous report, 0 allowed.
- `report_seq`: starts at 1 and increases by at least 1 with every report. A meter must store it in non-volatile memory and never reuse a value, even after a reset.

Request:

```http
POST /v1/meters/{meter_id}/usage
Content-Type: application/json

{ "wh": "1500", "report_seq": "42", "signature": "<128 hex>" }
```

| Response | Meaning | What the meter does |
| --- | --- | --- |
| `202 Accepted` `{ "status": "queued", "report_seq": "42" }` | signature and sequence are good; the report will reach the chain | moves on to the next report |
| `400 INVALID_PARAMS` | malformed body | logs, drops the report (a bug, not a network fault) |
| `401 BAD_SIGNATURE` | the signature does not match the registered device key | logs; if it repeats, the device key needs re-registering |
| `404 NOT_FOUND` | the meter is not registered | stops reporting until provisioned |
| `409 REPLAYED_REPORT` | `report_seq` is not above the last one the gateway accepted; the body includes `last_seq` | sets its counter above `last_seq` and signs a new report for the same energy |
| `503 UPSTREAM_UNAVAILABLE` or no answer | the gateway cannot accept now | keeps the report and retries with backoff (1 s, doubling, at most 5 min), in order |

A meter keeps unsent reports in order and sends them oldest first. It never merges two signed reports into one.

Recommended report interval: every 15 minutes, or every 100 Wh, whichever comes first.

## On/off command (gateway to meter)

The meter polls for its command, so it works behind any home router:

```http
GET /v1/meters/{meter_id}/command
```

```json
{ "state": "off", "command_seq": "7", "signature": "<128 hex>" }
```

The gateway signs these 50 bytes with its key:

```text
"SRCMD1" (6 ASCII bytes) || meter_id (32 bytes) || state (1 byte: 0x00 off, 0x01 on) || padding 0x00 (3 bytes) || command_seq (u64 big-endian)
```

The meter switches its relay only when the signature verifies with the gateway public key **and** `command_seq` is above the last command it obeyed. It stores the last `command_seq` in non-volatile memory.

Recommended poll interval: every 60 seconds; every 10 seconds for 5 minutes after a top-up is expected (for example after the household scanned the top-up QR code).

## When power goes off and on

- **Off:** the `meter` contract emits `power_off` when a report takes credit to zero. The gateway waits the grace period (`OFF_GRACE_SECS`, default 900 seconds) and then issues `off`, unless a top-up arrived in the meantime. The household always gets warning time; it is never cut mid-report.
- **On:** after a `topped_up` event that leaves credit above zero, the gateway issues `on` at once.
- **Gateway unreachable:** the meter keeps its last state. It never turns itself off because the gateway is silent.
- **Emergency override:** an operator can force a meter on through the gateway (M2, an authenticated operator route). Documenting this with each operator is required before any real deployment (`docs/PRD.md`, risks).

## Version history

| Version | Date | Change |
| --- | --- | --- |
| v1 | 2026-12-10 | first draft (M0) |
