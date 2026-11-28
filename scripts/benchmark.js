'use strict';

var fs = require('node:fs');
var os = require('node:os');
var path = require('node:path');
var performance = require('node:perf_hooks').performance;
var auditChain = require('../lib/audit-chain');
var coupons = require('../lib/coupons');
var inventory = require('../lib/inventory');
var invoice = require('../lib/invoice');
var ledger = require('../lib/ledger');
var money = require('../lib/money');
var orders = require('../lib/orders');
var pricing = require('../lib/pricing');
var store = require('../lib/store');

function seededRandom(seed) {
  return function () {
    seed |= 0;
    seed = seed + 0x6D2B79F5 | 0;
    var value = Math.imul(seed ^ seed >>> 15, 1 | seed);
    value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function percentile(sorted, fraction) {
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] || 0;
}

function main() {
  var tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'shopledger-benchmark-'));
  var databasePath = path.join(tempDirectory, 'db.json');
  var initialStock = 10000;
  var db = {
    products: [
      { id: 1, sku: 'RICE', name: 'Rice', hsn: '1006', price: 81.27, stock: initialStock, reserved: 0 },
      { id: 2, sku: 'GHEE', name: 'Ghee', hsn: '0405', price: 136.49, stock: initialStock, reserved: 0 },
      { id: 3, sku: 'TEA', name: 'Tea', hsn: '0902', price: 59.95, stock: initialStock, reserved: 0 }
    ],
    orders: [],
    customers: [{ id: 9, name: 'Benchmark Customer', openingBalance: 12.34, totalBilled: 0, totalSettled: 0, balance: 12.34, creditLimit: 100000000 }],
    settlements: [], auditLog: [], auditChain: [], nextOrderId: 1001, nextSettlementId: 501
  };
  var random = seededRandom(0xB3AC2026);
  var latencies = [];
  var counts = { orders: 0, coupons: 0, cancellations: 0, settlements: 0 };
  var invariantDriftCents = 0;
  var started = performance.now();

  try {
    store.write(db, databasePath);
    for (var step = 0; step < 1000; step++) {
      var operationStarted = performance.now();
      var roll = random();
      var activeOrders = db.orders.filter(function (order) { return order.status !== 'cancelled'; });

      if (roll < 0.58 || !activeOrders.length) {
        var items = [];
        var itemCount = 1 + Math.floor(random() * 3);
        for (var i = 0; i < itemCount; i++) {
          var product = db.products[Math.floor(random() * db.products.length)];
          items.push({ id: product.id, sku: product.sku, name: product.name, hsn: product.hsn, price: product.price, qty: 1 + Math.floor(random() * 4) });
        }

        var subtotal = pricing.subtotal(items);
        var couponOptions = ['', 'SAVE10', 'WELCOME', 'FLAT50'];
        var coupon = couponOptions[Math.floor(random() * couponOptions.length)];
        if (coupon && !coupons.validate(coupon, subtotal).valid) coupon = '';
        if (coupon) counts.coupons++;

        var totals = pricing.computeTotals(items, coupon);
        if (!inventory.check(db.products, items).ok) throw new Error('Unexpected stock rejection at operation ' + step);
        var paymentMode = random() < 0.35 ? 'khata' : 'cash';
        if (paymentMode === 'khata' && !ledger.chargeOrderToKhata(db, 9, totals.total).ok) {
          throw new Error('Unexpected Khata rejection at operation ' + step);
        }
        inventory.reserve(db.products, items);
        var order = orders.add(db, {
          customer: 'Benchmark Customer', customerId: paymentMode === 'khata' ? 9 : null,
          paymentMode: paymentMode, status: random() < 0.2 ? 'pending' : 'completed', items: items, coupon: coupon,
          subtotal: totals.subtotal, discount: totals.discount, tax: totals.tax, total: totals.total
        });
        auditChain.appendAuditChain(db, { action: 'ORDER_CREATED', orderOrCustomerId: order.id, amount: order.total });
        counts.orders++;
      } else if (roll < 0.8) {
        var target = activeOrders[Math.floor(random() * activeOrders.length)];
        var cancelled = orders.cancel(db, target.id, 'Benchmark cancellation');
        if (!cancelled.ok) throw new Error(cancelled.error);
        auditChain.appendAuditChain(db, { action: 'ORDER_CANCELLED', orderOrCustomerId: target.id, amount: -Math.abs(target.total) });
        counts.cancellations++;
      } else {
        var amount = money.fromCents(1 + Math.floor(random() * 125000));
        var settlement = ledger.recordSettlement(db, 9, String(amount), 'upi', 'Benchmark settlement');
        if (!settlement.ok) throw new Error(settlement.error);
        auditChain.appendAuditChain(db, { action: 'KHATA_SETTLEMENT', orderOrCustomerId: 9, amount: settlement.settlement.amount });
        counts.settlements++;
      }

      store.write(db, databasePath);
      db = store.read(databasePath);

      db.orders.forEach(function (order) {
        var checkout = pricing.computeTotals(order.items, order.coupon);
        var taxInvoice = invoice.computeInvoiceFigures(order);
        invariantDriftCents = Math.max(
          invariantDriftCents,
          Math.abs(money.toCents(taxInvoice.total) - money.toCents(order.total)),
          Math.abs(money.toCents(taxInvoice.tax) - money.toCents(checkout.tax)),
          Math.abs(money.toCents(order.tax) - money.toCents(checkout.tax))
        );
      });

      var customer = db.customers[0];
      var balanceCents = money.toCents(customer.openingBalance) + money.toCents(customer.totalBilled) - money.toCents(customer.totalSettled);
      invariantDriftCents = Math.max(invariantDriftCents, Math.abs(money.toCents(customer.balance) - balanceCents));
      db.products.forEach(function (product) {
        if (product.stock < 0 || product.stock < Number(product.reserved || 0)) {
          throw new Error('Stock invariant failed for ' + product.sku + ' at operation ' + step);
        }
        var activeQuantity = 0;
        db.orders.forEach(function (order) {
          if (order.status === 'cancelled') return;
          order.items.forEach(function (item) {
            if (item.id === product.id) activeQuantity += Number(item.qty);
          });
        });
        if (product.stock !== initialStock - activeQuantity) {
          throw new Error('Stock ledger drift for ' + product.sku + ' at operation ' + step);
        }
      });
      var chainStatus = auditChain.verifyAuditChain(db);
      if (!chainStatus.valid) throw new Error('Audit chain is broken at link ' + chainStatus.brokenIndex);
      latencies.push(performance.now() - operationStarted);
    }

    if (!counts.orders || !counts.coupons || !counts.cancellations || !counts.settlements) {
      throw new Error('Seeded sequence did not exercise every operation category');
    }
    if (invariantDriftCents !== 0) throw new Error('Invariant drift detected: ' + money.fromCents(invariantDriftCents));

    var elapsedMs = performance.now() - started;
    latencies.sort(function (a, b) { return a - b; });
    var finalChain = auditChain.verifyAuditChain(db);
    process.stdout.write([
      'ShopLedger benchmark: 1,000 operations',
      'Orders: ' + counts.orders + ' (coupon orders: ' + counts.coupons + '), cancellations: ' + counts.cancellations + ', settlements: ' + counts.settlements,
      'Total time: ' + elapsedMs.toFixed(2) + ' ms; throughput: ' + (1000 / (elapsedMs / 1000)).toFixed(2) + ' ops/sec',
      'Latency: p50 ' + percentile(latencies, 0.50).toFixed(3) + ' ms; p95 ' + percentile(latencies, 0.95).toFixed(3) + ' ms; p99 ' + percentile(latencies, 0.99).toFixed(3) + ' ms',
      'Invariant drift: ₹' + money.fromCents(invariantDriftCents).toFixed(2),
      'SHA-256 audit chain: ' + (finalChain.valid ? 'verified (' + finalChain.length + ' events)' : 'FAILED')
    ].join('\n') + '\n');
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  process.stderr.write('Benchmark failed: ' + error.message + '\n');
  process.exitCode = 1;
}
