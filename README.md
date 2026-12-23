<p align="center"><img src="web/public/mark.svg" width="52" alt="ShipFlow parcel logo"></p>

<h1 align="center">ShipFlow</h1>

<p align="center"><strong>Order fulfillment, warehouse inventory and parcel tracking for a single distribution hub.</strong></p>

<p align="center">
  <a href="https://github.com/BillyNabil/ShipFlow/actions/workflows/ci.yml"><img alt="Build and integration tests" src="https://github.com/BillyNabil/ShipFlow/actions/workflows/ci.yml/badge.svg"></a>
  <br>
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/DEMO.md">Demo in Bahasa Indonesia</a> ·
  <a href="docs/ENGINEERING.md">Engineering notes</a> ·
  <a href="openapi.json">OpenAPI</a>
</p>

A seller uploads a thousand orders. The connection drops, so they upload the file again. Meanwhile, a worker loses its connection just after saving an order. **How many units should leave the warehouse?** With one unit per order, the answer is still 1,000.

ShipFlow makes that failure visible. Operators can inspect individual CSV rows, trace each stock movement to an order, and resolve a failed delivery by retrying it or accepting a return.

[![ShipFlow dashboard with weekly shipment volume, outstanding deliveries and inventory alerts](docs/dashboard.png)](docs/dashboard.png)

**Backend** · Go, Gin, MySQL, RabbitMQ, Redis<br>
**Interface** · React, TypeScript, Vite, Swagger UI<br>
**Delivery** · Docker Compose, GitHub Actions, Playwright

## The replay test

[The integration test](app_test.go) imports [1,000 distinct orders](samples/orders-1000.csv) twice. During the first pass it drops the consumer connection **after the SQL commit and before the RabbitMQ acknowledgement**. At least one committed task must be delivered again for the test to pass.

| Input | New orders | Duplicates | Total units deducted so far |
|---|---:|---:|---:|
| First upload with an interrupted worker | 1,000 | 0 | 1,000 |
| Same file uploaded again | 0 | 1,000 | 1,000 |

The test checks data integrity for two batches. It makes no throughput claim. [See the exact assertions and reproduction steps](docs/ENGINEERING.md#verification).

## A shipment from both sides

| Warehouse operator | Customer |
|:---:|:---:|
| [![Operator choosing to retry a failed delivery or accept a return](docs/delivery.png)](docs/delivery.png) | <a href="docs/tracking.png"><img src="docs/tracking.png" width="174" alt="Public mobile tracking timeline"></a> |
| A failed delivery keeps stock allocated until the parcel returns. | Tracking hides names, addresses and internal notes. |

[CSV results](docs/import.png) · [Warehouse](docs/warehouse.png) · [Shipping label](docs/label.png) · [Service health](docs/services.png) · [Mobile dashboard](docs/mobile.png)

## Quick start

With Docker Compose available, run these commands from a terminal. On PowerShell use `Copy-Item .env.example .env` for the copy step.

```sh
git clone https://github.com/BillyNabil/ShipFlow.git
cd ShipFlow
cp .env.example .env
docker compose up --build --wait
```

Open [ShipFlow](http://127.0.0.1:8740), select **Administrator** and use `SF_PASSWORD_ADMIN` from your local `.env`. The included passwords are examples for a local demo. Replace them before using a shared machine. Only the application and the [RabbitMQ console](http://127.0.0.1:15672) publish ports to localhost.

- **No Docker** · [Run the embedded SQLite demo or the full Windows stack](docs/ENGINEERING.md#local-development).
- **API** · Sign in first, then open [Swagger UI](http://127.0.0.1:8740/docs/) in the same browser. The UI uses the session cookie.
- **Stop** · `docker compose down` keeps the database and queue volumes.

### Try it in three minutes

1. Open **Gudang** and note the available quantity for `BOX-01`. A fresh demo has 8 SKUs and 1,288 fictional orders spanning 30 days.
2. Open **Impor CSV** and upload [orders.csv](samples/orders.csv). On a fresh database the result is 90 created, 5 duplicates and 5 invalid rows. Filter by **Tidak valid** to see the reason for each rejected row.
3. Repeat the upload. Confirm 95 duplicates, 5 invalid rows and no further stock decrease.
4. Open a new order. Choose **Selesai dikemas → Serahkan ke kurir → Gagal antar**. Enter a reason, then select **Terima retur**. Look up that tracking number in the warehouse movement history.
5. Open **Status sistem** to inspect the queue, database and cache. Reopen the same tracking number within a minute to see the Redis hit counter change.

## How it works

```mermaid
flowchart LR
    UI["React dashboard"] --> API["Go / Gin"]
    Guest["Public tracking"] --> API
    API -->|orders, stock, tasks| DB[("MySQL")]
    API -->|versioned timelines| Cache[("Redis")]
    DB -->|pending tasks| Pub["Dispatcher"]
    Pub -->|batch ID + row| MQ["RabbitMQ"]
    MQ --> Workers["Two consumers"]
    Workers -->|atomic order and stock update| DB
```

- [**Order and warehouse logic**](store.go) uses a unique merchant/order pair, a stock check inside the transaction, and a revision number for each status change.
- [**CSV processing**](jobs.go) stores pending rows in a transactional outbox. Publisher confirms, manual acknowledgements and a dead-letter queue support retries.
- [**Tracking**](read.go) reads the current revision from SQL and caches the corresponding event history for 60 seconds. A Redis outage falls back to SQL.
- [**The API**](main.go) checks each role's write permissions. The operator dashboard and workers run in one Go process.

## Scope

This is an independent logistics simulation with fictional data, one warehouse and one SKU per order. Operators share a workspace. Tracking polls for status changes every 4.5 seconds. QR codes link to the host that printed the label, so localhost links work on that computer. There is no live carrier, GPS or payment integration.

For the state machine, access matrix, retry limits, test commands and known limitations, see [Engineering notes](docs/ENGINEERING.md).
