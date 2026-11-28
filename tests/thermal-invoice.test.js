'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var invoice = require('../lib/invoice');

test('invoice includes an 80mm thermal print toggle while preserving standard invoice rendering', function () {
  var html = invoice.render({
    id: 1042,
    date: '28/11/2026',
    customer: 'Test Customer',
    paymentMode: 'cash',
    items: [{ name: 'Rice & grains', sku: 'RICE-1', hsn: '1006', price: 100, qty: 1 }],
    total: 105
  });

  assert.match(html, /id="thermal-toggle"[^>]*>80mm Thermal Receipt<\/button>/);
  assert.match(html, /@page thermal\s*\{[^}]*size:\s*80mm auto/s);
  assert.match(html, /body\.thermal-mode/);
  assert.match(html, /body\.thermal-mode \.line-number/);
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /document\.body\.classList\.toggle\("thermal-mode"\)/);

  assert.match(html, /<title>Tax Invoice #1042/);
  assert.match(html, /Rice &amp; grains/);
  assert.match(html, /Print Invoice/);
  assert.match(html, /\.sheet\{max-width:780px/);
  assert.match(html, /\.btn-print,\.btn-thermal\{display:none\}/);
});
