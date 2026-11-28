# ShopLedger

ShopLedger POS is a small point-of-sale application for retail and wholesale billing. It manages product inventory, GST invoices, orders, customer Khata balances and settlements, and tax reports.

## Stack and storage

- Node.js with CommonJS modules and Express 4 for the HTTP API and server-rendered invoice page.
- Browser UI built with HTML, CSS, and JavaScript.
- Application data is stored as JSON in `data/db.json`. The persistence module reads and writes that file; writes use a temporary file followed by a rename.
- GSTR-1 reporting groups order lines by HSN and GST rate and can export a CSV.

## Quickstart

```sh
npm install
npm start
node --test
```

The server starts on the port configured in `config.js` (3000 by default). `node --test` runs the built-in Node.js test runner. The package's `npm test` script is currently a placeholder and exits with an error.

## Module map

| Area | Responsibility |
| --- | --- |
| `server.js` | Creates the Express app, mounts API routers, serves static UI assets, and renders invoice pages. |
| `routes/` | Product, order, customer, pricing, and report HTTP endpoints. |
| `lib/` | Business logic for orders, inventory, pricing, coupons, customers, reports, invoices, GSTR-1, and JSON storage. |
| `public/` | POS and reporting browser interface, styles, and client-side interactions. |
| `config.js` | Shop details, server port, tax defaults, coupon definitions, and admin key. |
| `data/db.json` | Persistent products, orders, customers, settlements, audit entries, and ID counters. |
| `tests/` | Node.js built-in test-runner tests, including storage, reporting, invoice, inventory, and Khata coverage. |
| `.github/workflows/ci.yml` | Runs `node --test` on pushes and pull requests using Node.js 20 and 22. |

## Isolated bug-fix pull requests

- **#1 Invoice GST & Coupon Caps:** aligns invoice totals and GST breakdown with checkout coupon caps and item GST rates.
- **#2 Last-Unit Stock & Cancellation Restore:** permits ordering the final sellable unit and restores inventory when an order is cancelled without double restoration.
- **#3 Chronological Order History & Numeric Khata Settlements:** sorts and date-filters orders chronologically and applies numeric, validated Khata settlements.

## Engineering upgrades on `feat/improvisations`

- **Crash-Safe Atomic JSON Storage:** writes serialized data to a temporary file in the target directory, syncs it, and renames it over the database file.
- **GSTR-1 HSN-Wise Tax Summary & CSV Export:** summarizes non-cancelled order lines by HSN and GST rate and provides a CSV download and audit view.
- **80mm Thermal Receipt Print Mode:** adds an invoice-page toggle and compact thermal print styling while retaining the standard invoice print layout.
- **GitHub Actions CI:** runs the Node.js test suite on Node.js 20 and 22 for pushes and pull requests.

## Engineering & Architecture Decisions

- **Atomic persistence:** JSON is written to a temporary file, fsynced, and renamed into place; the containing directory is also synced where supported.
- **Concurrency control:** an in-process async mutex wraps each order and Khata mutation from database read through write, preventing concurrent requests from interleaving those steps.
- **Audit integrity:** order creation, cancellation, and Khata settlement events form a SHA-256 hash chain that the audit endpoint verifies.
- **Money precision:** checkout, invoice, GST, and Khata calculations use integer cents internally so rounded line taxes and balances stay in parity.
- **Invariant coverage:** `tests/invariants.test.js` runs a seeded 250-step simulation of orders, coupons, cancellations, and settlements, checking invoice parity, stock, Khata balances, and audit-chain integrity.

## Request lifecycle

```mermaid
flowchart LR
  A[HTTP Request] --> B[Idempotency Guard]
  B --> C[Async Mutex]
  C --> D[Cent-Exact Pricing and Inventory Engine]
  D --> E[SHA-256 Audit Chain]
  E --> F[Atomic fsync Store]
```

The idempotency guard is bypassed when no key is supplied. The mutex protects the full mutation transaction, including database reads and writes.

## Idempotency and benchmark

`POST /api/orders` and `POST /api/khata/:id/settle` accept an `Idempotency-Key` header. A repeated key and endpoint with the same canonical JSON payload replays the cached status and response body with `X-Idempotent-Replay: true`. Reusing that key and endpoint with a different payload returns `409` with a payload mismatch error. The in-memory FIFO cache holds up to 500 entries and resets when the process restarts.

Run `node scripts/benchmark.js` to execute 1,000 deterministic mixed ledger operations against a temporary JSON store. The report includes throughput, latency percentiles, invariant drift, and SHA-256 chain verification.
