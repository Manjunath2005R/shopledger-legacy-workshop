'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var gstr1 = require('../lib/gstr1');

test('GSTR-1 groups taxable lines across orders by HSN and GST rate', function () {
  var db = {
    orders: [
      {
        status: 'completed',
        coupon: 'WELCOME',
        items: [
          { hsn: '1006', name: 'Rice, "premium"', price: 100, qty: 2 },
          { hsn: '1006', name: 'Rice extra', price: 50, qty: 1 },
          { hsn: '0405', name: 'Ghee', price: 100, qty: 1 }
        ]
      },
      {
        status: 'pending',
        coupon: '',
        items: [
          { hsn: '1006', name: 'Rice, "premium"', price: 50, qty: 2, gstRate: 12 },
          { hsn: '1006', name: 'Rice extra', price: 100, qty: 1 }
        ]
      },
      {
        status: 'cancelled',
        coupon: '',
        items: [{ hsn: '9999', name: 'Cancelled item', price: 999, qty: 1 }]
      }
    ]
  };

  var rows = gstr1.buildSummary(db);

  assert.deepEqual(rows, [
    {
      hsn: '0405',
      description: 'Ghee',
      gstRate: 12,
      totalQty: 1,
      taxableValue: 95,
      cgst: 5.7,
      sgst: 5.7,
      totalTax: 11.4,
      invoiceValue: 106.4
    },
    {
      hsn: '1006',
      description: 'Rice, "premium", Rice extra',
      gstRate: 5,
      totalQty: 4,
      taxableValue: 337.5,
      cgst: 8.44,
      sgst: 8.44,
      totalTax: 16.88,
      invoiceValue: 354.38
    },
    {
      hsn: '1006',
      description: 'Rice, "premium"',
      gstRate: 12,
      totalQty: 2,
      taxableValue: 100,
      cgst: 6,
      sgst: 6,
      totalTax: 12,
      invoiceValue: 112
    }
  ]);
  assert.equal(rows.some(function (row) { return row.hsn === '9999'; }), false);
});

test('GSTR-1 splits GST evenly between CGST and SGST', function () {
  var rows = gstr1.buildSummary({
    orders: [{ items: [{ hsn: '1006', name: 'Rice', price: 100, qty: 1 }] }]
  });

  assert.equal(rows[0].totalTax, 5);
  assert.equal(rows[0].cgst, 2.5);
  assert.equal(rows[0].sgst, 2.5);
  assert.equal(rows[0].invoiceValue, 105);
});

test('GSTR-1 returns no summary rows for an empty order list', function () {
  assert.deepEqual(gstr1.buildSummary({ orders: [] }), []);
  assert.deepEqual(gstr1.buildSummary({}), []);
});

test('GSTR-1 CSV uses standard headers and escapes commas, quotes, and line breaks', function () {
  var csv = gstr1.toCsv([{
    hsn: '1006',
    description: 'Rice, "premium"\nquality',
    gstRate: 5,
    totalQty: 2,
    taxableValue: 190,
    cgst: 4.75,
    sgst: 4.75,
    totalTax: 9.5,
    invoiceValue: 199.5
  }]);

  assert.equal(csv, [
    'HSN Code,Description,GST Rate %,Total Qty,Taxable Value,CGST,SGST,Total Tax,Invoice Value',
    '1006,"Rice, ""premium""\nquality",5,2,190.00,4.75,4.75,9.50,199.50'
  ].join('\r\n') + '\r\n');
});
