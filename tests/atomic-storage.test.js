'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var os = require('node:os');
var path = require('node:path');
var store = require('../lib/store');

function createTemporaryDatabase(t) {
  var directory = fs.mkdtempSync(path.join(os.tmpdir(), 'shopledger-store-'));
  t.after(function () {
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return path.join(directory, 'db.json');
}

test('atomic writes persist valid JSON and leave no temporary files behind', function (t) {
  var file = createTemporaryDatabase(t);
  var db = {
    products: [],
    orders: [{ id: 1001, total: 125.5 }],
    customers: [{ id: 1, name: 'Test Customer' }],
    settlements: [],
    auditLog: [],
    nextOrderId: 1002,
    nextSettlementId: 501
  };

  store.write(db, file);

  var serialized = fs.readFileSync(file, 'utf8');
  assert.deepEqual(JSON.parse(serialized), db);
  assert.deepEqual(store.read(file), db);
  assert.deepEqual(
    fs.readdirSync(path.dirname(file)).filter(function (name) { return name.endsWith('.tmp'); }),
    []
  );
});

test('sequential atomic updates preserve full order, customer, and settlement ledger state', function (t) {
  var file = createTemporaryDatabase(t);
  store.write({
    products: [],
    orders: [],
    customers: [{ id: 1, name: 'Meera Joshi', totalBilled: 2500, totalSettled: 1000 }],
    settlements: [],
    auditLog: [],
    nextOrderId: 1001,
    nextSettlementId: 501
  }, file);

  for (var i = 0; i < 3; i++) {
    var db = store.read(file);
    db.customers[0].totalSettled += 125.25;
    db.settlements.unshift({ id: db.nextSettlementId++, customerId: 1, amount: 125.25 });
    db.orders.push({ id: db.nextOrderId++, total: 250 });
    store.write(db, file);
  }

  var finalDb = store.read(file);
  assert.equal(finalDb.customers[0].totalSettled, 1375.75);
  assert.deepEqual(finalDb.settlements.map(function (entry) { return entry.id; }), [503, 502, 501]);
  assert.deepEqual(finalDb.orders.map(function (order) { return order.id; }), [1001, 1002, 1003]);
  assert.equal(finalDb.nextOrderId, 1004);
  assert.equal(finalDb.nextSettlementId, 504);
});

test('failed serialization leaves the existing database file intact', function (t) {
  var file = createTemporaryDatabase(t);
  var initialDb = {
    products: [],
    orders: [{ id: 1001, total: 200 }],
    customers: [],
    settlements: [],
    auditLog: [],
    nextOrderId: 1002,
    nextSettlementId: 501
  };
  store.write(initialDb, file);
  var originalContents = fs.readFileSync(file, 'utf8');
  var invalidDb = { orders: [] };
  invalidDb.circular = invalidDb;

  assert.throws(function () { store.write(invalidDb, file); }, /circular/i);
  assert.equal(fs.readFileSync(file, 'utf8'), originalContents);
  assert.deepEqual(
    fs.readdirSync(path.dirname(file)).filter(function (name) { return name.endsWith('.tmp'); }),
    []
  );
});
