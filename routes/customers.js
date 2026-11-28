var express = require('express');
var store = require('../lib/store');
var ledger = require('../lib/ledger');
var mutex = require('../lib/mutex');
var auditChain = require('../lib/audit-chain');
var idempotency = require('../lib/idempotency');

var router = express.Router();

router.get('/customers', function (req, res) {
  var db = store.read();
  res.json({
    customers: ledger.listCustomers(db),
    settlements: (db.settlements || []).slice(0, 25)
  });
});

function settleCustomer(req, res, next) {
  return idempotency.execute(req, res, function () {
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
        return { status: 400, body: { error: result.error } };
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
      return { status: 201, body: result };
    });
  }).catch(next);
}

router.post('/customers/:id/settle', settleCustomer);
router.post('/khata/:id/settle', settleCustomer);

module.exports = router;
