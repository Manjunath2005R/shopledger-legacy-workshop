'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');
var pricing = require('../lib/pricing');
var invoice = require('../lib/invoice');

function getProductSnapshot() {
  if (process.env.SHOPLEDGER_TEST_DB_COPY) {
    var copyPath = path.resolve(process.env.SHOPLEDGER_TEST_DB_COPY);
    var liveDbPath = path.resolve(__dirname, '../data/db.json');
    assert.notEqual(copyPath, liveDbPath, 'tests must not read data/db.json');
    var snapshot = JSON.parse(fs.readFileSync(copyPath, 'utf8'));
    return snapshot.products;
  }

  return [
    { id: 1, name: 'Indrayani Basmati Rice 5kg', sku: 'GRN-001', hsn: '1006', price: 640 },
    { id: 7, name: 'Pasteurized Table Butter 500g', sku: 'DAI-002', hsn: '0405', price: 260 },
    { id: 8, name: 'Assam CTC Masala Chai 250g', sku: 'BEV-001', hsn: '0902', price: 140 }
  ];
}

test('invoice matches checkout total and SAVE10 discount cap', function () {
  var items = [
    { id: 1, name: 'Bulk item', sku: 'BULK-1', hsn: '0902', price: 2000, qty: 1 }
  ];
  var checkout = pricing.computeTotals(items, 'SAVE10');
  var invoiceFigures = invoice.computeInvoiceFigures({ items: items, coupon: 'SAVE10' });
  var html = invoice.render({
    id: 1,
    date: '01/01/2026',
    customer: 'In-memory customer',
    paymentMode: 'cash',
    coupon: 'SAVE10',
    items: items,
    total: checkout.total
  });

  assert.equal(checkout.discount, 150);
  assert.equal(checkout.tax, 333);
  assert.equal(checkout.total, 2183);

  assert.equal(invoiceFigures.discount, checkout.discount);
  assert.equal(invoiceFigures.tax, checkout.tax);
  assert.equal(invoiceFigures.total, checkout.total);
  assert.match(html, /Invoice Total<\/td><td class="r">₹2183\.00/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});

test('invoice GST amounts use the checkout 5%, 12%, and 18% HSN slabs', function () {
  var items = [
    { id: 1, name: 'Rice', sku: 'RICE', hsn: '1006', price: 100, qty: 1 },
    { id: 2, name: 'Ghee', sku: 'GHEE', hsn: '0405', price: 100, qty: 1 },
    { id: 3, name: 'Tea', sku: 'TEA', hsn: '0902', price: 100, qty: 1 }
  ];
  var checkout = pricing.computeTotals(items, '');
  var invoiceFigures = invoice.computeInvoiceFigures({ items: items, coupon: '' });
  var html = invoice.render({
    id: 2,
    date: '01/01/2026',
    customer: 'In-memory customer',
    paymentMode: 'cash',
    items: items,
    total: checkout.total
  });

  assert.deepEqual(checkout.lines.map(function (line) { return line.gstPercent; }), [5, 12, 18]);
  assert.deepEqual(checkout.lines.map(function (line) { return line.tax; }), [5, 12, 18]);
  assert.equal(checkout.tax, 35);
  assert.equal(checkout.cgst, 17.5);
  assert.equal(checkout.sgst, 17.5);
  assert.equal(checkout.total, 335);

  assert.deepEqual(invoiceFigures.rows.map(function (row) { return row.gstPercent; }), [5, 12, 18]);
  assert.deepEqual(invoiceFigures.rows.map(function (row) { return row.lineTax; }), [5, 12, 18]);
  assert.equal(invoiceFigures.tax, checkout.tax);
  assert.equal(invoiceFigures.cgst, checkout.cgst);
  assert.equal(invoiceFigures.sgst, checkout.sgst);
  assert.equal(invoiceFigures.total, checkout.total);
  assert.match(html, /₹35\.00/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});

test('invoice uses HSN GST figures and renders their combined GST total', function () {
  var order = {
    id: 3,
    date: '01/01/2026',
    customer: 'In-memory customer',
    paymentMode: 'cash',
    items: [{ id: 1, name: 'Rice', sku: 'RICE', hsn: '1006', price: 100, qty: 1 }],
    total: 105
  };
  var figures = invoice.computeInvoiceFigures(order);
  var html = invoice.render(order);

  assert.equal(figures.rows[0].gstPercent, 5);
  assert.equal(figures.rows[0].lineTax, 5);
  assert.equal(figures.tax, 5);
  assert.equal(figures.cgst, 2.5);
  assert.equal(figures.sgst, 2.5);
  assert.equal(figures.total, 105);
  assert.match(html, /CGST \+ SGST \(Total GST\)/);
  assert.doesNotMatch(html, /<td>CGST<\/td>|<td>SGST<\/td>/);
});

test('Ticket #1 — invoice matches the SAVE10 cap and 5%, 12%, and 18% HSN GST breakdown', function () {
  var products = getProductSnapshot();
  var selected = [
    { id: 1, qty: 2 },
    { id: 7, qty: 1 },
    { id: 8, qty: 1 }
  ];
  var items = selected.map(function (selection) {
    var product = products.find(function (candidate) { return candidate.id === selection.id; });
    return {
      id: product.id,
      name: product.name,
      sku: product.sku,
      hsn: product.hsn,
      price: product.price,
      qty: selection.qty
    };
  });
  var checkout = pricing.computeTotals(items, 'SAVE10');
  var order = {
    id: 1009,
    date: '28/11/2026',
    customer: 'In-memory reproduction',
    paymentMode: 'cash',
    coupon: 'SAVE10',
    items: items,
    total: checkout.total
  };
  var invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.equal(checkout.discount, 150);
  assert.equal(checkout.tax, 109.65);
  assert.equal(checkout.total, 1639.65);
  assert.equal(invoiceFigures.discount, checkout.discount);
  assert.equal(invoiceFigures.tax, checkout.tax);
  assert.equal(invoiceFigures.total, checkout.total);
  assert.deepEqual(
    invoiceFigures.rows.map(function (row) { return row.gstPercent; }),
    [5, 12, 18]
  );
  assert.deepEqual(
    invoiceFigures.rows.map(function (row) { return row.lineTax; }),
    checkout.lines.map(function (line) { return line.tax; })
  );
});
