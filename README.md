# solaroll-meter-gateway

The bridge between **Solaroll** meters and Stellar. Solaroll is pay-as-you-go solar: households prepay for electricity in USDC, a smart meter stays on while they have credit, and the mini-grid operator is paid as power is used.

The gateway carries usage reports that each meter signs with its own key to the `meter` contract, and sends signed on/off commands back when credit runs out or is topped up. It also ships a meter simulator, so the whole flow runs without hardware.

## Why it cannot cheat a household

- **It holds no device keys.** Every report it submits was signed by the meter; the contract checks the signature again.
- **Reports reach the chain in order, once.** Each report has a sequence number the contract requires to increase.
- **No cut-off without warning.** The off command waits a grace period after credit runs out, and a top-up in that window cancels it.
- **Nothing personal.** Meter ids, keys, watt-hours and addresses only.

## How it fits

```mermaid
flowchart LR
  Meter[meter device or simulator] -->|signed usage| Gateway[solaroll-meter-gateway]
  Gateway -->|report_usage| Contract[meter contract]
  Contract -->|power_off / topped_up events| Gateway
  Gateway -->|signed on/off command| Meter
```

| Document | What it holds |
| --- | --- |
| [`docs/METER_PROTOCOL.md`](docs/METER_PROTOCOL.md) | The messages a meter sends and receives, for hardware makers |
| [`docs/API.md`](docs/API.md) | Configuration, routes and errors |
| [`docs/PRD.md`](docs/PRD.md) | What the product must do and for whom |
| [`docs/PROJECT_PLAN.md`](docs/PROJECT_PLAN.md) | Every repo, milestones and starter issues |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Components, data flow, trust boundaries and state |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Dated decisions |

## Status

| Milestone | State |
| --- | --- |
| M0 bootstrap: protocol v1, API, config, health, message encoding, CI | done |
| M1 contracts (in `solaroll-contracts`) | done, on testnet |
| M2 gateway and simulator: a simulated meter goes on after a top-up and off when credit runs out, on testnet | done (run of 2026-12-11 below) |

Testnet only. Threat model: [`docs/THREAT_MODEL.md`](https://github.com/solaroll/solaroll-contracts/blob/main/docs/THREAT_MODEL.md) in `solaroll-contracts`. See [`HANDOFF.md`](HANDOFF.md) for the current state and the next step.

## Quick start

Requirements: Node.js 22 or later.

```bash
git clone https://github.com/solaroll/solaroll-meter-gateway.git
cd solaroll-meter-gateway
npm ci
cp .env.example .env      # then set METER_CONTRACT_ID and GATEWAY_SECRET
npm test
npm run dev               # then: curl localhost:8080/health
```

## Testnet demo with the simulated meter

Ids are in `deployments/testnet.json` in `solaroll-contracts`. Identities live in the Stellar CLI key store: `solaroll-gateway` is the gateway the meter contract trusts, `solaroll-admin` issues the test USDC, and any funded identity can act as operator.

```bash
# .env: METER_CONTRACT_ID from deployments/testnet.json, GATEWAY_SECRET from `stellar keys secret solaroll-gateway`.
# OFF_GRACE_SECS=20 makes the demo quick.
npm run dev
npm run simulate -- init     # prints meter_id and device_key
stellar contract invoke --id <meter> --source-account solaroll-operator --network testnet -- \
  register_meter --operator solaroll-operator --meter_id <meter_id> --device_key <device_key> \
  --household <any G address> --tariff_per_kwh 2000000
stellar contract invoke --id <meter> --source-account solaroll-admin --network testnet -- \
  top_up --payer solaroll-admin --meter_id <meter_id> --amount 1000000
npm run simulate -- poll           # relay on
npm run simulate -- report 2000    # 2 kWh costs more than the 0.1 USDC credit
# wait for the report to confirm and OFF_GRACE_SECS to pass
npm run simulate -- poll           # relay off
```

Run of 2026-12-11: the relay went on after a 0.1 USDC top-up, a 2 kWh report took credit to zero and emitted `power_off`, the gateway issued `off` after the grace period, and a second top-up turned the relay back on. The operator could claim the 0.1 USDC charged.

With Docker:

```bash
docker build -t solaroll-meter-gateway .
docker run --rm -p 8080:8080 --env-file .env solaroll-meter-gateway
```

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`AGENTS.md`](AGENTS.md). Change `docs/METER_PROTOCOL.md` or `docs/API.md` first, in its own commit, then the code and tests. Report security problems privately through the Security tab ([`SECURITY.md`](SECURITY.md)).

## Other Solaroll repos

- [`solaroll-contracts`](https://github.com/solaroll/solaroll-contracts): the `meter` and `revenue` Soroban contracts (Rust)
- [`solaroll-operator-web`](https://github.com/solaroll/solaroll-operator-web): operator dashboard and the household top-up page (Next.js)

## Licence

[Apache-2.0](LICENSE).
