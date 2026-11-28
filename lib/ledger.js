var dates = require('./dates');
var money = require('./money');

function findCustomer(db, id) {
  if (!id || !db.customers) return null;
  for (var i = 0; i < db.customers.length; i++) {
    if (db.customers[i].id == id) return db.customers[i];
  }
  return null;
}

exports.findCustomer = findCustomer;

exports.listCustomers = function (db) {
  return (db.customers || []).map(function (c) {
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      type: c.type || 'Retail',
      gstin: c.gstin || '',
      creditLimit: c.creditLimit || 5000,
      openingBalance: c.openingBalance || 0,
      totalBilled: c.totalBilled || 0,
      totalSettled: c.totalSettled || 0,
      balance: money.subtract(money.add(c.openingBalance || 0, c.totalBilled || 0), c.totalSettled || 0)
    };
  });
};

// Called when an order is placed with paymentMode === 'khata'
exports.chargeOrderToKhata = function (db, customerId, orderTotal) {
  var c = findCustomer(db, customerId);
  if (!c) return { ok: false, error: 'Customer account not found for Khata billing' };

  var currentBalance = money.subtract(money.add(c.openingBalance || 0, c.totalBilled || 0), c.totalSettled || 0);
  var projected = money.add(currentBalance, orderTotal);

  if (c.creditLimit && projected > c.creditLimit) {
    return {
      ok: false,
      error: 'Khata credit limit exceeded for ' + c.name + ' (Limit: ₹' + c.creditLimit + ', Projected: ₹' + projected.toFixed(2) + ')'
    };
  }

  c.totalBilled = money.add(c.totalBilled || 0, orderTotal);
  c.balance = money.subtract(money.add(c.openingBalance || 0, c.totalBilled), c.totalSettled || 0);
  return { ok: true, customer: c };
};

exports.reverseOrderDebit = function (db, customerId, orderTotal) {
  var c = findCustomer(db, customerId);
  if (!c) return;
  c.totalBilled = Math.max(0, money.subtract(c.totalBilled || 0, orderTotal));
  c.balance = money.subtract(money.add(c.openingBalance || 0, c.totalBilled), c.totalSettled || 0);
};

// Records a customer payment settling their outstanding Khata balance
exports.recordSettlement = function (db, customerId, amount, mode, note) {
  var c = findCustomer(db, customerId);
  if (!c) return { ok: false, error: 'Customer not found' };

  var numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0 || money.toCents(numericAmount) <= 0) {
    return { ok: false, error: 'Settlement amount must be greater than zero' };
  }
  numericAmount = money.fromCents(money.toCents(numericAmount));

  // Update customer ledger totals
  c.totalSettled = money.add(c.totalSettled || 0, numericAmount);
  c.balance = money.subtract(money.add(c.openingBalance || 0, c.totalBilled || 0), c.totalSettled);

  var entry = {
    id: db.nextSettlementId++,
    customerId: c.id,
    customerName: c.name,
    date: dates.today(),
    amount: numericAmount,
    mode: mode || 'upi',
    note: note || 'Khata settlement'
  };

  if (!db.settlements) db.settlements = [];
  db.settlements.unshift(entry);

  return {
    ok: true,
    settlement: entry,
    customer: c
  };
};
