var express = require('express');
var store = require('../lib/store');
var inventory = require('../lib/inventory');
var pricing = require('../lib/pricing');
var coupons = require('../lib/coupons');
var orders = require('../lib/orders');
var ledger = require('../lib/ledger');
var mutex = require('../lib/mutex');
var auditChain = require('../lib/audit-chain');
var idempotency = require('../lib/idempotency');

var router = express.Router();

router.get('/orders', function (req, res) {
  var db = store.read();
  var filters = {
    status: req.query.status || 'all',
    search: req.query.search || '',
    from: req.query.from || '',
    to: req.query.to || ''
  };
  res.json(orders.list(db, filters));
});

router.get('/orders/:id', function (req, res) {
  var db = store.read();
  var o = orders.get(db, req.params.id);
  if (!o) return res.status(404).json({ error: 'Order not found' });
  res.json(o);
});

router.post('/orders', function (req, res, next) {
  return idempotency.execute(req, res, function () {
    return mutex.withLock(function () {
      var db = store.read();
      var body = req.body || {};
      var items = [];

      if (!body.items || !body.items.length) {
        return { status: 400, body: { error: 'Pick at least one item to place an order' } };
      }

      for (var i = 0; i < body.items.length; i++) {
        var p = inventory.find(db.products, body.items[i].id);
        if (!p) {
          return { status: 400, body: { error: 'Unknown product ID ' + body.items[i].id } };
        }
        var q = parseInt(body.items[i].qty, 10);
        if (!q || q < 1) q = 1;

        items.push({
          id: p.id,
          sku: p.sku,
          name: p.name,
          hsn: p.hsn,
          price: p.price,
          qty: q
        });
      }

      var stock = inventory.check(db.products, items);
      if (!stock.ok) {
        return { status: 409, body: { error: stock.msg } };
      }

      var sub = pricing.subtotal(items);
      var rawCoupon = coupons.normalizeCode(body.coupon);
      if (rawCoupon) {
        var checkCoupon = coupons.validate(rawCoupon, sub);
        if (!checkCoupon.valid) {
          return { status: 400, body: { error: checkCoupon.error } };
        }
      }

      var totals = pricing.computeTotals(items, rawCoupon);
      var paymentMode = (body.paymentMode || 'cash').toLowerCase();
      var customerName = (body.customer || '').trim() || 'Walk-in';
      var customerId = body.customerId ? Number(body.customerId) : null;

      if (customerId) {
        var custObj = ledger.findCustomer(db, customerId);
        if (custObj) customerName = custObj.name;
      }

      if (paymentMode === 'khata') {
        if (!customerId) {
          return { status: 400, body: { error: 'Select a registered Khata customer account for credit billing' } };
        }
        var khataRes = ledger.chargeOrderToKhata(db, customerId, totals.total);
        if (!khataRes.ok) {
          return { status: 409, body: { error: khataRes.error } };
        }
      }

      inventory.reserve(db.products, items);

      var order = orders.add(db, {
        customer: customerName,
        customerId: customerId,
        paymentMode: paymentMode,
        status: body.status || 'completed',
        items: items,
        coupon: rawCoupon,
        subtotal: totals.subtotal,
        discount: totals.discount,
        tax: totals.tax,
        total: totals.total
      });

      store.appendAudit(db, 'ORDER_CREATED', 'Order #' + order.id + ' (' + customerName + ') ₹' + order.total.toFixed(2));
      auditChain.appendAuditChain(db, {
        action: 'ORDER_CREATED',
        orderOrCustomerId: order.id,
        amount: order.total
      });
      store.write(db);
      return { status: 201, body: order };
    });
  }).catch(next);
});

router.post('/orders/:id/cancel', function (req, res, next) {
  return mutex.withLock(function () {
  var db = store.read();
  var reason = (req.body && req.body.reason) ? req.body.reason : 'Cancelled from order desk';
  var result = orders.cancel(db, req.params.id, reason);

  if (!result.ok) {
    return res.status(400).json({ error: result.error });
  }

  store.appendAudit(db, 'ORDER_CANCELLED', 'Order #' + result.order.id + ' cancelled');
  auditChain.appendAuditChain(db, {
    action: 'ORDER_CANCELLED',
    orderOrCustomerId: result.order.id,
    amount: -Math.abs(Number(result.order.total || 0))
  });
  store.write(db);

  res.json(result.order);
  }).catch(next);
});

module.exports = router;
