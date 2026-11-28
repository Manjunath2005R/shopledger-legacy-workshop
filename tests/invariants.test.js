'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var auditChain = require('../lib/audit-chain');
var inventory = require('../lib/inventory');
var invoice = require('../lib/invoice');
var ledger = require('../lib/ledger');
var money = require('../lib/money');
var orders = require('../lib/orders');
var pricing = require('../lib/pricing');
var coupons = require('../lib/coupons');
var store = require('../lib/store');
var orderRouter = require('../routes/orders');
var customerRouter = require('../routes/customers');
var reportsRouter = require('../routes/reports');

function routeHandler(router, path, method) {
  var layer = router.stack.find(function (candidate) {
    return candidate.route && candidate.route.path === path && candidate.route.methods[method];
  });
  assert.ok(layer, 'expected route ' + method.toUpperCase() + ' ' + path);
  return layer.route.stack[0].handle;
}

function responseRecorder() {
  return {
    statusCode: 200,
    body: null,
    status: function (code) { this.statusCode = code; return this; },
    json: function (value) { this.body = value; return this; }
  };
}

test('concurrent checkout requests for the exact last sellable unit serialize to one success', async function (t) {
  var db = {
    products: [{ id: 7, sku: 'LAST-1', name: 'Last unit', hsn: '1006', price: 100, stock: 1, reserved: 0 }],
    orders: [], customers: [], settlements: [], auditLog: [], nextOrderId: 1001, nextSettlementId: 501
  };
  var oldRead = store.read;
  var oldWrite = store.write;
  var writes = 0;
  t.after(function () { store.read = oldRead; store.write = oldWrite; });
  store.read = function () { return db; };
  store.write = function (written) { assert.equal(written, db); writes++; };

  var handler = routeHandler(orderRouter, '/orders', 'post');
  var responses = [responseRecorder(), responseRecorder()];
  await Promise.all(responses.map(function (res) {
    return handler({ body: { items: [{ id: 7, qty: 1 }] } }, res, function (error) {
      if (error) throw error;
    });
  }));

  assert.deepEqual(responses.map(function (res) { return res.statusCode; }).sort(), [201, 409]);
  assert.equal(db.products[0].stock, 0);
  assert.ok(db.products[0].stock >= 0);
  assert.equal(db.orders.length, 1);
  assert.equal(writes, 1);
  assert.deepEqual(auditChain.verifyAuditChain(db), { valid: true, brokenIndex: null, length: 1 });
});

test('audit chain verifier reports the exact link with a mutated field', function () {
  var db = { auditChain: [] };
  auditChain.appendAuditChain(db, { action: 'ORDER_CREATED', orderOrCustomerId: 1001, amount: 105 });
  auditChain.appendAuditChain(db, { action: 'ORDER_CANCELLED', orderOrCustomerId: 1001, amount: -105 });
  auditChain.appendAuditChain(db, { action: 'KHATA_SETTLEMENT', orderOrCustomerId: 9, amount: 20 });

  db.auditChain[1].amount = -104;

  assert.deepEqual(auditChain.verifyAuditChain(db), { valid: false, brokenIndex: 1, length: 3 });
});

test('audit verification endpoint returns chain integrity for the stored ledger', async function (t) {
  var db = { auditChain: [] };
  auditChain.appendAuditChain(db, { action: 'ORDER_CREATED', orderOrCustomerId: 3, amount: 42 });
  var oldRead = store.read;
  t.after(function () { store.read = oldRead; });
  store.read = function () { return db; };

  var handler = routeHandler(reportsRouter, '/audit/verify', 'get');
  var result;
  handler({}, { json: function (body) { result = body; } });
  assert.deepEqual(result, { valid: true, brokenIndex: null, length: 1 });
});

test('concurrent Khata settlements serialize, round to cents, and append both audit events', async function (t) {
  var db = {
    products: [], orders: [],
    customers: [{ id: 9, name: 'Khata Customer', openingBalance: 10, totalBilled: 0, totalSettled: 0, balance: 10 }],
    settlements: [], auditLog: [], auditChain: [], nextSettlementId: 501
  };
  var oldRead = store.read;
  var oldWrite = store.write;
  t.after(function () { store.read = oldRead; store.write = oldWrite; });
  store.read = function () { return db; };
  store.write = function (written) { assert.equal(written, db); };

  var handler = routeHandler(customerRouter, '/customers/:id/settle', 'post');
  var responses = [responseRecorder(), responseRecorder()];
  await Promise.all(responses.map(function (res) {
    return handler({ params: { id: '9' }, body: { amount: '125.105', mode: 'upi' } }, res, function (error) {
      if (error) throw error;
    });
  }));

  assert.deepEqual(responses.map(function (res) { return res.statusCode; }), [201, 201]);
  assert.equal(db.customers[0].totalSettled, 250.22);
  assert.equal(db.customers[0].balance, -240.22);
  assert.equal(db.settlements.length, 2);
  assert.deepEqual(auditChain.verifyAuditChain(db), { valid: true, brokenIndex: null, length: 2 });
});

test('checkout and invoice share the SAVE10 cap and 5%, 12%, and 18% GST math', function () {
  var items = [
    { id: 1, name: 'Rice', hsn: '1006', price: 1000, qty: 1 },
    { id: 2, name: 'Ghee', hsn: '0405', price: 1000, qty: 1 },
    { id: 3, name: 'Tea', hsn: '0902', price: 1000, qty: 1 }
  ];
  var checkout = pricing.computeTotals(items, 'SAVE10');
  var taxInvoice = invoice.computeInvoiceFigures({ items: items, coupon: 'SAVE10' });

  assert.equal(checkout.discount, 150);
  assert.equal(money.toCents(taxInvoice.discount), money.toCents(checkout.discount));
  assert.equal(money.toCents(taxInvoice.tax), money.toCents(checkout.tax));
  assert.equal(money.toCents(taxInvoice.total), money.toCents(checkout.total));
  assert.deepEqual(taxInvoice.rows.map(function (row) { return row.gstPercent; }), [5, 12, 18]);
});

test('250-step seeded order, coupon, cancellation, and settlement simulation preserves ledger invariants', function () {
  var db = {
    products: [
      { id: 1, sku: 'RICE', name: 'Rice', hsn: '1006', price: 81.27, stock: 1000, reserved: 0 },
      { id: 2, sku: 'GHEE', name: 'Ghee', hsn: '0405', price: 136.49, stock: 1000, reserved: 0 },
      { id: 3, sku: 'TEA', name: 'Tea', hsn: '0902', price: 59.95, stock: 1000, reserved: 0 }
    ],
    orders: [],
    customers: [{ id: 9, name: 'Simulation Customer', openingBalance: 12.34, totalBilled: 0, totalSettled: 0, balance: 12.34, creditLimit: 1000000 }],
    settlements: [], auditLog: [], auditChain: [], nextOrderId: 1001, nextSettlementId: 501
  };
  var seed = 0x51A7E;
  var counts = { orders: 0, coupons: 0, cancellations: 0, settlements: 0 };
  function random() {
    seed |= 0;
    seed = seed + 0x6D2B79F5 | 0;
    var value = Math.imul(seed ^ seed >>> 15, 1 | seed);
    value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  }

  for (var step = 0; step < 250; step++) {
    var roll = random();
    var activeOrders = db.orders.filter(function (order) { return order.status !== 'cancelled'; });

    if (roll < 0.58 || !activeOrders.length) {
      var itemCount = 1 + Math.floor(random() * 3);
      var items = [];
      for (var i = 0; i < itemCount; i++) {
        var product = db.products[Math.floor(random() * db.products.length)];
        items.push({ id: product.id, sku: product.sku, name: product.name, hsn: product.hsn, price: product.price, qty: 1 + Math.floor(random() * 4) });
      }
      var subtotal = pricing.subtotal(items);
      var choices = ['', 'SAVE10', 'WELCOME', 'FLAT50'];
      var coupon = choices[Math.floor(random() * choices.length)];
      if (coupon && !coupons.validate(coupon, subtotal).valid) coupon = '';
      if (coupon) counts.coupons++;
      var totals = pricing.computeTotals(items, coupon);
      assert.equal(inventory.check(db.products, items).ok, true);
      var paymentMode = random() < 0.35 ? 'khata' : 'cash';
      if (paymentMode === 'khata') assert.equal(ledger.chargeOrderToKhata(db, 9, totals.total).ok, true);
      inventory.reserve(db.products, items);
      var order = orders.add(db, {
        customer: 'Simulation Customer', customerId: paymentMode === 'khata' ? 9 : null,
        paymentMode: paymentMode, status: random() < 0.2 ? 'pending' : 'completed', items: items, coupon: coupon,
        subtotal: totals.subtotal, discount: totals.discount, tax: totals.tax, total: totals.total
      });
      counts.orders++;
      auditChain.appendAuditChain(db, { action: 'ORDER_CREATED', orderOrCustomerId: order.id, amount: order.total });
    } else if (roll < 0.8) {
      var target = activeOrders[Math.floor(random() * activeOrders.length)];
      var stockBeforeCancellation = db.products.map(function (product) { return product.stock; });
      var cancelled = orders.cancel(db, target.id, 'Seeded simulation cancellation');
      assert.equal(cancelled.ok, true);
      var expectedRestoredStock = stockBeforeCancellation.slice();
      target.items.forEach(function (item) {
        var productIndex = db.products.findIndex(function (product) { return product.id === item.id; });
        expectedRestoredStock[productIndex] += item.qty;
      });
      assert.deepEqual(db.products.map(function (product) { return product.stock; }), expectedRestoredStock);
      counts.cancellations++;
      auditChain.appendAuditChain(db, { action: 'ORDER_CANCELLED', orderOrCustomerId: target.id, amount: -Math.abs(target.total) });
    } else {
      var settlementAmount = money.fromCents(1 + Math.floor(random() * 125000));
      var settlement = ledger.recordSettlement(db, 9, String(settlementAmount), 'upi', 'Seeded simulation');
      assert.equal(settlement.ok, true);
      counts.settlements++;
      auditChain.appendAuditChain(db, { action: 'KHATA_SETTLEMENT', orderOrCustomerId: 9, amount: settlement.settlement.amount });
    }

    db.orders.forEach(function (order) {
      var checkout = pricing.computeTotals(order.items, order.coupon);
      var taxInvoice = invoice.computeInvoiceFigures(order);
      assert.equal(money.toCents(taxInvoice.total), money.toCents(order.total));
      assert.equal(money.toCents(taxInvoice.tax), money.toCents(checkout.tax));
      assert.equal(money.toCents(order.tax), money.toCents(checkout.tax));
    });

    var customer = db.customers[0];
    var exactBalance = money.toCents(customer.openingBalance) + money.toCents(customer.totalBilled) - money.toCents(customer.totalSettled);
    assert.equal(money.toCents(customer.balance), exactBalance);
    db.products.forEach(function (product) {
      assert.ok(product.stock >= 0, product.sku + ' stock went negative at step ' + step);
      assert.ok(product.stock >= (product.reserved || 0), product.sku + ' physical stock fell below reservations at step ' + step);
    });
    assert.equal(auditChain.verifyAuditChain(db).valid, true, 'audit chain failed at step ' + step);
  }

  assert.ok(counts.orders > 0 && counts.coupons > 0 && counts.cancellations > 0 && counts.settlements > 0);
});
