var express = require('express');
var store = require('../lib/store');
var ledger = require('../lib/ledger');
var mutex = require('../lib/mutex');
var auditChain = require('../lib/audit-chain');

var router = express.Router();

router.get('/customers', function (req, res) {
  var db = store.read();
  res.json({
    customers: ledger.listCustomers(db),
    settlements: (db.settlements || []).slice(0, 25)
  });
});

router.post('/customers/:id/settle', function (req, res, next) {
  return mutex.withLock(function () {
    var db = store.read();
    var body = req.body || {};

    var result = ledger.recordSettlement(
      db,
      req.params.id,
      body.amount,
      body.mode || 'upi',
      body.note || ''
    );

    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }

    store.appendAudit(
      db,
      'KHATA_SETTLEMENT',
      result.customer.name + ' settled ₹' + result.settlement.amount + ' via ' + (body.mode || 'upi').toUpperCase()
    );
    auditChain.appendAuditChain(db, {
      action: 'KHATA_SETTLEMENT',
      orderOrCustomerId: result.customer.id,
      amount: result.settlement.amount
    });
    store.write(db);

    res.status(201).json(result);
  }).catch(next);
});

module.exports = router;
