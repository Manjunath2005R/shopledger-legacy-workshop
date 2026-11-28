'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var orders = require('../lib/orders');
var ledger = require('../lib/ledger');

test('order history sorts newest-first by DD/MM/YYYY calendar date', function () {
  var db = {
    orders: [
      { id: 1004, date: '30/01/2022' },
      { id: 1001, date: '28/12/2021' },
      { id: 1008, date: '15/03/2022' }
    ]
  };

  var result = orders.list(db, {});

  assert.deepEqual(result.map(function (order) { return order.id; }), [1008, 1004, 1001]);
});

test('March date range filtering returns only matching dates', function () {
  var db = {
    orders: [
      { id: 1001, date: '28/12/2021' },
      { id: 1004, date: '30/01/2022' },
      { id: 1008, date: '15/03/2022' }
    ]
  };

  var result = orders.list(db, { from: '2022-03-01', to: '2022-03-31' });

  assert.deepEqual(result.map(function (order) { return order.id; }), [1008]);
});

test('numeric-string settlement adds numerically without corrupting the customer balance', function () {
  var db = {
    customers: [{
      id: 9,
      name: 'Meera Joshi',
      openingBalance: 0,
      totalBilled: 2432.01,
      totalSettled: 1200
    }],
    settlements: [],
    nextSettlementId: 501
  };

  var result = ledger.recordSettlement(db, 9, '500', 'upi', 'In-memory characterization');

  assert.equal(result.ok, true);
  assert.equal(result.customer.totalSettled, 1700);
  assert.equal(result.customer.balance, 732.01);
  assert.equal(result.settlement.amount, 500);
});

test('EXPECTED BEHAVIOUR — orders sort newest-first by calendar date with descending ID ties', function () {
  var db = {
    orders: [
      { id: 1004, date: '30/01/2022' },
      { id: 1001, date: '28/12/2021' },
      { id: 1008, date: '15/03/2022' },
      { id: 1010, date: '15/03/2022' },
      { id: 1009, date: '15/03/2022' }
    ]
  };

  assert.deepEqual(
    orders.list(db, {}).map(function (order) { return order.id; }),
    [1010, 1009, 1008, 1004, 1001]
  );
});

test('EXPECTED BEHAVIOUR — ISO and DD/MM/YYYY date ranges return exact inclusive matches', function () {
  var db = {
    orders: [
      { id: 1001, date: '28/12/2021' },
      { id: 1004, date: '30/01/2022' },
      { id: 1007, date: '28/02/2022' },
      { id: 1008, date: '15/03/2022' },
      { id: 1009, date: '01/03/2022' }
    ]
  };
  var isoResult = orders.list(db, { from: '2022-01-30', to: '2022-03-01' });
  var dayFirstResult = orders.list(db, { from: '30/01/2022', to: '01/03/2022' });
  var expectedIds = [1009, 1007, 1004];

  assert.deepEqual(isoResult.map(function (order) { return order.id; }), expectedIds);
  assert.deepEqual(dayFirstResult.map(function (order) { return order.id; }), expectedIds);
});

test('EXPECTED BEHAVIOUR — numeric-string settlements coerce and round currency before updating balances', function () {
  var db = {
    customers: [{
      id: 9,
      name: 'Meera Joshi',
      openingBalance: 0,
      totalBilled: 2432.01,
      totalSettled: 1200
    }],
    settlements: [],
    nextSettlementId: 501
  };

  var result = ledger.recordSettlement(db, 9, '500', 'upi', 'In-memory characterization');

  assert.equal(result.ok, true);
  assert.equal(result.customer.totalSettled, 1700);
  assert.equal(result.customer.balance, 732.01);
  assert.equal(result.settlement.amount, 500);

  var roundingDb = {
    customers: [{
      id: 9,
      name: 'Meera Joshi',
      openingBalance: 0,
      totalBilled: 2432.01,
      totalSettled: 1200
    }],
    settlements: [],
    nextSettlementId: 501
  };
  var roundedResult = ledger.recordSettlement(roundingDb, 9, '0.126', 'upi', 'Rounding check');
  assert.equal(roundedResult.settlement.amount, 0.13);
  assert.equal(roundedResult.customer.totalSettled, 1200.13);
  assert.equal(roundedResult.customer.balance, 1231.88);
});

test('EXPECTED BEHAVIOUR — rounded-zero, nonpositive, and invalid settlement amounts are rejected without mutation', function () {
  var invalidAmounts = [0, -1, '0', '-1', 'abc', '0.004', '', null, NaN, Infinity, undefined];

  invalidAmounts.forEach(function (amount) {
    var customer = {
      id: 9,
      name: 'Meera Joshi',
      openingBalance: 0,
      totalBilled: 2432.01,
      totalSettled: 1200
    };
    var db = { customers: [customer], settlements: [], nextSettlementId: 501 };

    var result = ledger.recordSettlement(db, 9, amount, 'upi', 'In-memory validation');

    assert.equal(result.ok, false, 'amount should be rejected: ' + String(amount));
    assert.equal(customer.totalSettled, 1200);
    assert.equal(customer.balance, undefined);
    assert.equal(db.settlements.length, 0);
  });
});
