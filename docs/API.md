# solaroll-meter-gateway API

The gateway's public surface: configuration, HTTP routes and errors. The messages meters send and receive are specified in [`METER_PROTOCOL.md`](METER_PROTOCOL.md). Change these files first, in their own commit, then the code, then the tests.

The **M** column says which milestone implements each item.

## What the gateway guarantees

1. **It cannot invent usage.** It holds no device keys; every report it submits was signed by the meter, and the `meter` contract checks that signature again.
2. **Reports reach the chain in order, once.** Accepted reports are kept on disk per meter and submitted in `report_seq` order until the chain confirms them.
3. **Power is never cut without warning.** An off command waits the grace period after `power_off`, and a top-up in that window cancels it.
4. **It knows nothing personal.** Meter ids, keys, watt-hours and addresses only.

## Configuration

Read once at start-up from the environment; the service refuses to start and lists every problem if a value is missing or invalid. `.env.example` has every variable with a safe placeholder.

| Variable | M | Required | Meaning |
| --- | --- | --- | --- |
| `STELLAR_NETWORK` | M0 | yes | `testnet` (`mainnet` refused until the mainnet milestone) |
| `STELLAR_RPC_URL` | M0 | yes | https URL of a Soroban RPC server |
| `STELLAR_NETWORK_PASSPHRASE` | M0 | yes | the network passphrase |
| `PORT` | M0 | no, 8080 | HTTP port |
| `LOG_LEVEL` | M0 | no, `info` | `fatal` to `trace` |
| `METER_CONTRACT_ID` | M2 | yes | from `deployments/testnet.json` in `solaroll-contracts` |
| `GATEWAY_SECRET` | M2 | yes | Stellar secret seed of the gateway account; signs `report_usage` transactions and on/off commands. Testnet only; never committed |
| `DATA_DIR` | M2 | no, `./data` | where the report queue and command state are kept |
| `OFF_GRACE_SECS` | M2 | no, 900 | wait between `power_off` and the off command |
| `EVENT_POLL_SECS` | M2 | no, 5 | how often contract events are read |

## Routes

| Method and path | M | Auth | Success | Errors |
| --- | --- | --- | --- | --- |
| `GET /health` | M0 | none | `200 { "status": "ok", "version", "network" }` | |
| `POST /v1/meters/:meterId/usage` | M2 | device signature in the body | `202 { "status": "queued", "report_seq" }` | `INVALID_PARAMS`, `BAD_SIGNATURE`, `NOT_FOUND`, `REPLAYED_REPORT`, `UPSTREAM_UNAVAILABLE` |
| `GET /v1/meters/:meterId/command` | M2 | none (the response is signed) | `200 { "state", "command_seq", "signature" }` | `NOT_FOUND` |
| `GET /v1/gateway` | M2 | none | `200 { "public_key", "protocol": "v1" }`, for installers provisioning meters | |

Bodies and fields are defined in `METER_PROTOCOL.md`.

## Errors

Every error has the same shape and never contains internal details:

```json
{ "error": { "code": "REPLAYED_REPORT", "message": "report_seq must be above 41", "last_seq": "41" } }
```

| Code | HTTP | Meaning |
| --- | --- | --- |
| `INVALID_PARAMS` | 400 | the request does not match the schema |
| `BAD_SIGNATURE` | 401 | the device signature does not verify |
| `NOT_FOUND` | 404 | unknown route or unregistered meter |
| `REPLAYED_REPORT` | 409 | `report_seq` is not above the last accepted one; `last_seq` is included |
| `RATE_LIMITED` | 429 | too many requests from one client |
| `UPSTREAM_UNAVAILABLE` | 503 | Stellar RPC cannot be reached; retry later |
| `INTERNAL` | 500 | anything else; details go to the log only |

## Scripts

| Script | M | What it does |
| --- | --- | --- |
| `npm run dev` | M0 | the service with reload, reading `.env` |
| `npm run simulate` | M2 | a simulated household meter against a running gateway |
