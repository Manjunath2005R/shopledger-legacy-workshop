# Repository Guide

## Stack

- Node.js CommonJS application using Express 4 and `body-parser`.
- Browser UI uses static HTML, CSS, and JavaScript with `XMLHttpRequest`.
- Application data is stored in `data/db.json` through synchronous file reads and writes in `lib/store.js`.

## Module Map

- `server.js`: configures Express, serves `public/`, mounts the routers, and serves printable invoice HTML.
- `routes/`: HTTP endpoints for orders, products/coupons, customers/settlements, and reports/pricing preview/admin export.
- `lib/`: order lifecycle (`orders.js`), stock (`inventory.js`), pricing and tax (`pricing.js`, `tax.js`, `coupons.js`), Khata ledger (`ledger.js`), invoices (`invoice.js`), reports (`reports.js`), dates (`dates.js`), and JSON persistence/audit (`store.js`).
- `config.js`: port, shop details, tax slabs, inventory defaults, and coupons.
- `public/`: browser interface (`index.html`), client behavior (`js/app.js`), and styles (`css/style.css`).
- `data/db.json`: persisted products, orders, customers, settlements, and audit records.

## Commands

- `npm start`: start the Express app using `node server.js`.
- `node --test`: run Node.js's built-in test runner. No test files are currently present.

## Rules

1. Write characterization tests before changing behaviour.
2. Change only the module the ticket is about.
3. Tests never touch data/db.json.
4. Add no dependencies.
