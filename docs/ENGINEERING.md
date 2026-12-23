# Engineering notes

[Overview](../README.md) · [Walkthrough in Indonesian](DEMO.md) · [OpenAPI specification](../openapi.json) · [Continuous integration](../.github/workflows/ci.yml)

## Order lifecycle

```mermaid
stateDiagram-v2
    [*] --> received
    received --> packed
    received --> cancelled
    packed --> cancelled
    packed --> transit
    transit --> delivered
    transit --> failed
    failed --> transit : Retry
    failed --> returned : Warehouse accepts parcel
    cancelled --> [*]
    returned --> [*]
    delivered --> [*]
```

Each request to `POST /api/orders/{awb}/events` supplies the current `version`, the desired `status` and an optional `note`. A conditional SQL update rejects stale writes with HTTP 409. The status update, its event, and any change in stock commit together.

| Role | Permitted changes |
|---|---|
| Penjual · `seller` | Create or import orders, cancel before handoff |
| Staf gudang · `warehouse` | Add inventory, pack orders, receive returns |
| Kurir · `courier` | Pick up, deliver, record failed attempts, retry delivery |
| Administrator · `admin` | Perform all supported transitions and stock operations |
| Guest | Track one shipment by its resi via `GET /api/track/{awb}` |

All staff can read the shared workspace. A public tracking response includes city, service, status and standard event descriptions. Internal notes, recipient names, and street addresses stay out of that response.

## Failure handling

| Failure | Handling | See |
|---|---|---|
| A seller resubmits the same order | Normalize both identifiers. A unique constraint on `(merchant_id, external_order_id)` prevents another order and stock deduction. | [store.go](../store.go) |
| The last unit is claimed twice | The inventory update has a non-negative balance condition. An unsuccessful allocation rolls back the insert. | [store.go](../store.go) |
| The broker is offline during an upload | The batch and tasks commit to SQL before HTTP 202. The dispatcher retries the connection and scans due tasks. | [jobs.go](../jobs.go) |
| A broker delivery is repeated | A consumer locks the task row in MySQL, checks the stored outcome and skips completed work. | [jobs.go](../jobs.go) |
| The cache is stale or unreachable | The current SQL revision selects the cache key. A miss loads the history from SQL. A connection failure bypasses Redis. | [read.go](../read.go) |

### Import path

1. The API checks CSV structure, UTF-8 and limits of 5,000 rows and 2 MiB per multipart request. A valid upload creates one batch and one pending task per data row.
2. The dispatcher publishes just `batch_id` and `row_no`. The payload stays in SQL. A publisher confirmation defers the next attempt for two minutes while the task remains pending. Republishing after that lease expires is safe.
3. Two consumers receive up to four unacknowledged deliveries each. A successful order, its inventory movement, the first event and the task result share a transaction. The consumer acknowledges the message after commit.
4. A savepoint allows an invalid or duplicate order to roll back while the corresponding row result is retained. Processing errors get up to three recorded attempts. The terminal state is `FAILED` and the message is rejected to the `.dead` queue. A lost SQL connection can also cause the channel to close and the broker to redeliver unfinished work.

The transport provides at-least-once delivery. The SQL constraints and task outcomes protect the business operation from repeated delivery. [RabbitMQ acknowledgements and publisher confirms](https://www.rabbitmq.com/docs/confirms) describe the two sides of this protocol.

### Tracking path

`GET /api/track/{awb}` first reads basic order data and its revision from SQL. A Redis key stores only the event list for that revision. The TTL is 60 seconds. After a committed change, the application deletes the old key and uses the new revision for subsequent reads. `X-Cache` reports `HIT`, `MISS` or `BYPASS`. The browser polls the open tracking page every 4.5 seconds.

## Local development

### Build from a clean checkout

Use Go 1.25.3 or later and Node.js 24 with npm. Build the frontend first because the Go binary embeds `web/dist` and the Swagger files. Repeat this build after frontend changes.

```sh
cd web
npm ci
npm run build
cd ..
go run .
```

Open [localhost on port 8740](http://127.0.0.1:8740). With no service variables set, the server binds to loopback, starts a local worker and stores a SQLite database at `var/shipflow.db`. Redis is off in this mode. The dashboard starts as Administrator. Use the account menu to switch roles. Stop with Ctrl+C.

For frontend development, leave Go running and run `npm run dev` from `web` in another terminal. Vite proxies API requests to port 8740.

### Full Windows stack

After building the frontend, stop the standalone server and run this command from the repository root in PowerShell on Windows x64.

```powershell
powershell.exe -NoProfile -File .\ops\windows.ps1 -Action run
```

The [launcher](../ops/windows.ps1) downloads approximately 555 MB on first use. It checks the pinned SHA-256 of each archive before extracting MySQL, Erlang, RabbitMQ and the [community Windows port of Redis](https://github.com/redis-windows/redis-windows). It runs local processes without installing services. Use [Docker Compose](../README.md#quick-start) if you prefer containers.

- The application uses `127.0.0.1:8740`. MySQL, Redis and RabbitMQ use ports `13310`, `16382` and `15679` respectively. Erlang uses ports `30304` and `24565`.
- The launcher keeps credentials and persistent data under `var/stack`. Never share that directory. The engine cache is under `var/engines` unless `SF_ENGINE_DIR` is set.
- Ctrl+C stops the application. If the terminal closed unexpectedly, run the same script with `-Action stop` from the same checkout to stop leftover services.

### Configuration

| Variable | Purpose |
|---|---|
| `SF_SEED` | Set to `0` on first startup to keep only the SKU catalog. Existing data is preserved. |
| `SF_DB` / `SF_MYSQL_DSN` | SQLite path or MySQL connection string. A MySQL DSN selects MySQL. |
| `SF_AMQP_URL` / `SF_QUEUE` | Broker URL and queue name. Default queue is `shipflow.orders.v1`. |
| `SF_REDIS_ADDR` / `SF_REDIS_PASSWORD` / `SF_CACHE_PREFIX` | Redis connection, optional password and key namespace. |
| `SF_LISTEN` | HTTP bind address. The passwordless demo is restricted to loopback. |
| `SF_PASSWORD_ADMIN` | Enables password authentication. Set `SF_PASSWORD_SELLER`, `SF_PASSWORD_WAREHOUSE` and `SF_PASSWORD_COURIER` to enable additional roles. |

Docker Compose reads the local `.env` and maps it to the container environment. Standalone Go reads process environment variables. Database credentials in a persistent volume are initialized on first use. Changing the example file later does not update existing users.

## Verification

Build the frontend first. Run the Go and browser checks from the repository root.

```sh
go vet ./...
go test -v -count=1 ./...
cd web
npx playwright install chromium
npm run test:e2e
```

The four browser tests use a separate in-memory server on port 8741. They cover guest tracking, 16 Swagger operations, responsive layouts, a printed label, delivery failure, returns, restocking, duplicate imports and courier permissions. To use Chrome already installed on Windows, set `$env:PW_CHROME='1'` before running the browser tests.

### Reproduce the RabbitMQ disconnect

From the repository root on Windows, stop the running stack before starting the integration test.

```powershell
powershell.exe -NoProfile -File .\ops\windows.ps1 -Action test
```

For other systems, [the CI workflow](../.github/workflows/ci.yml) supplies dedicated service containers. Set `SF_TEST_DSN` to a disposable database ending in `_test`, plus `SF_TEST_AMQP` and `SF_TEST_REDIS`. Set `SF_TEST_REDIS_PASSWORD` if needed. Run `go test -v -count=1 -run TestRealStack .`. Without `SF_TEST_DSN`, the live test is skipped.

[The test](../app_test.go) isolates each run with a new merchant, queue and key prefix. A test hook closes the connection after the first commit. The test requires at least one replay, then checks order counts and stock after both imports. Exact redelivery counts can vary. One local run produced the following log.

```text
round 1: new=1000 duplicates=0 stock delta=1000 redeliveries=1
round 2: new=0 duplicates=1000 stock delta=1000 redeliveries=1
tracking MISS -> HIT -> cancel -> MISS, stock restored
```

The final check creates a separate order, reads its event list twice, cancels the order and verifies a fresh cache miss plus restored stock. The test checks a connection loss at the acknowledgement boundary. It does not terminate the operating system process.

## Operational limits

Use fictional data. This portfolio demo has role-level accounts, 12-hour in-memory sessions, shared staff views, process-local counters and a single warehouse. Restarting the app clears sessions and counters. The seed data is created once. For public hosting, the application would need individual identities, tenant isolation, rate limits, managed secrets, HTTPS, and a retention policy for order and import data.
