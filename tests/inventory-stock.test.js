'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var inventory = require('../lib/inventory');
var orders = require('../lib/orders');

test('exactly all remaining sellable units can be ordered and physical stock is deducted', function () {
  var products = [
    { id: 6, sku: 'DRY-001', name: 'A2 Gir Cow Ghee 500ml', stock: 1, reserved: 0 },
    { id: 11, sku: 'SPC-001', name: 'Byadgi Chilli Powder', stock: 4, reserved: 3 }
  ];
  var items = [{ id: 6, qty: 1 }, { id: 11, qty: 1 }];

  assert.deepEqual(inventory.check(products, items), { ok: true });
  inventory.reserve(products, items);

  assert.deepEqual(products.map(function (product) { return product.stock; }), [0, 3]);
  assert.deepEqual(products.map(function (product) { return product.reserved; }), [0, 3]);
});

test('cancelling pending order 1007 marks it cancelled and restores its physical stock', function () {
  var products = [
    { id: 6, sku: 'DRY-001', name: 'A2 Gir Cow Ghee 500ml', stock: 2, reserved: 0 }
  ];
  var order = {
    id: 1007,
    status: 'pending',
    paymentMode: 'cash',
    items: [{ id: 6, sku: 'DRY-001', name: 'A2 Gir Cow Ghee 500ml', price: 450, qty: 1 }],
    total: 472.5
  };
  var db = { products: products, orders: [order] };

  inventory.reserve(products, order.items);
  assert.equal(products[0].stock, 1);

  var result = orders.cancel(db, 1007, 'Cancelled from Order History');

  assert.equal(result.ok, true);
  assert.equal(result.order.status, 'cancelled');
  assert.equal(products[0].stock, 2);
  assert.equal(products[0].reserved, 0);
});

test('EXPECTED BEHAVIOUR — ordering the exact remaining sellable stock succeeds and deducts physical stock', function () {
  var products = [
    { id: 6, sku: 'DRY-001', name: 'A2 Gir Cow Ghee 500ml', stock: 1, reserved: 0 },
    { id: 11, sku: 'SPC-001', name: 'Byadgi Chilli Powder', stock: 4, reserved: 3 }
  ];
  var items = [{ id: 6, qty: 1 }, { id: 11, qty: 1 }];

  assert.deepEqual(inventory.check(products, items), { ok: true });
  inventory.reserve(products, items);

  assert.equal(products[0].stock, 0);
  assert.equal(products[0].reserved, 0);
  assert.equal(products[1].stock, 3);
  assert.equal(products[1].reserved, 3);
});

test('EXPECTED BEHAVIOUR — cancelling pending order 1007 restores each item once', function () {
  var products = [
    { id: 6, sku: 'DRY-001', name: 'A2 Gir Cow Ghee 500ml', stock: 2, reserved: 0 },
    { id: 11, sku: 'SPC-001', name: 'Byadgi Chilli Powder', stock: 5, reserved: 3 }
  ];
  var order = {
    id: 1007,
    status: 'pending',
    paymentMode: 'cash',
    items: [
      { id: 6, sku: 'DRY-001', name: 'A2 Gir Cow Ghee 500ml', price: 450, qty: 1 },
      { id: 11, sku: 'SPC-001', name: 'Byadgi Chilli Powder', price: 220, qty: 2 }
    ],
    total: 1000
  };
  var db = { products: products, orders: [order] };

  inventory.reserve(products, order.items);
  assert.deepEqual(products.map(function (product) { return product.stock; }), [1, 3]);

  var result = orders.cancel(db, 1007, 'Cancelled from Order History');

  assert.equal(result.ok, true);
  assert.equal(result.order.status, 'cancelled');
  assert.deepEqual(products.map(function (product) { return product.stock; }), [2, 5]);
  assert.deepEqual(products.map(function (product) { return product.reserved; }), [0, 3]);

  var secondResult = orders.cancel(db, 1007, 'Duplicate cancellation');
  assert.equal(secondResult.ok, false);
  assert.deepEqual(products.map(function (product) { return product.stock; }), [2, 5]);
  assert.deepEqual(products.map(function (product) { return product.reserved; }), [0, 3]);
});

test('stock checks reject zero sellable stock, nonpositive quantities, and duplicate lines that exceed stock', function () {
  var products = [
    { id: 1, name: 'Zero stock', stock: 0, reserved: 0 },
    { id: 2, name: 'All units reserved', stock: 2, reserved: 3 },
    { id: 3, name: 'One unit', stock: 1, reserved: 0 },
    { id: 4, name: 'Negative stock', stock: -1, reserved: 0 }
  ];

  assert.equal(inventory.check(products, [{ id: 1, qty: 1 }]).ok, false);
  assert.equal(inventory.check(products, [{ id: 2, qty: 1 }]).ok, false);
  assert.equal(inventory.check(products, [{ id: 3, qty: 0 }]).ok, false);
  assert.equal(inventory.check(products, [{ id: 4, qty: 1 }]).ok, false);
  assert.equal(inventory.check(products, [
    { id: 3, qty: 1 },
    { id: 3, qty: 1 }
  ]).ok, false);
});
