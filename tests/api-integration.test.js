'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var os = require('node:os');
var path = require('node:path');
var app = require('../server');
var store = require('../lib/store');
var idempotency = require('../lib/idempotency');

var server;
var tempDirectory;
var databasePath;
var originalRead = store.read;
var originalWrite = store.write;

test.after(async function () {
  store.read = originalRead;
  store.write = originalWrite;
  if (server) {
    await new Promise(function (resolve, reject) {
      server.close(function (error) { if (error) reject(error); else resolve(); });
    });
  }
  if (tempDirectory) fs.rmSync(tempDirectory, { recursive: true, force: true });
});

test('real Express API supports idempotency, reporting, cancellation, security headers, and escaped invoices', async function () {
  tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'shopledger-api-'));
  databasePath = path.join(tempDirectory, 'db.json');
  var initialDb = {
    products: [{ id: 1, sku: 'RICE-1', name: 'Rice', hsn: '1006', price: 100, stock: 2, reserved: 0 }],
    orders: [],
    customers: [{ id: 1, name: 'Khata Customer', openingBalance: 0, totalBilled: 0, totalSettled: 0, balance: 0, creditLimit: 10000 }],
    settlements: [], auditLog: [], auditChain: [], nextOrderId: 1001, nextSettlementId: 501
  };
  originalWrite(initialDb, databasePath);
  store.read = function () { return originalRead(databasePath); };
  store.write = function (db) { return originalWrite(db, databasePath); };

  server = app.listen(0);
  await new Promise(function (resolve) { server.once('listening', resolve); });
  var baseUrl = 'http://127.0.0.1:' + server.address().port;

  var orderBody = { items: [{ id: 1, qty: 1 }], customer: 'Walk-in' };
  var orderResponse = await fetch(baseUrl + '/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'create-order-1' },
    body: JSON.stringify(orderBody)
  });
  assert.equal(orderResponse.status, 201);
  assert.equal(orderResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(orderResponse.headers.get('x-frame-options'), 'DENY');
  var createdOrder = await orderResponse.json();

  var replayResponse = await fetch(baseUrl + '/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'create-order-1' },
    body: JSON.stringify(orderBody)
  });
  assert.equal(replayResponse.status, 201);
  assert.equal(replayResponse.headers.get('x-idempotent-replay'), 'true');
  assert.deepEqual(await replayResponse.json(), createdOrder);

  var conflictResponse = await fetch(baseUrl + '/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'create-order-1' },
    body: JSON.stringify({ items: [{ id: 1, qty: 1 }], customer: 'Different payload' })
  });
  assert.equal(conflictResponse.status, 409);
  assert.deepEqual(await conflictResponse.json(), { error: 'Idempotency key conflict: payload mismatch' });

  var persisted = originalRead(databasePath);
  assert.equal(persisted.orders.length, 1);
  assert.equal(persisted.products[0].stock, 1);

  var auditResponse = await fetch(baseUrl + '/api/audit/verify');
  assert.equal(auditResponse.status, 200);
  assert.equal((await auditResponse.json()).valid, true);

  var csvResponse = await fetch(baseUrl + '/api/reports/gstr1.csv');
  assert.equal(csvResponse.status, 200);
  assert.match(csvResponse.headers.get('content-type'), /text\/csv/);
  assert.match(await csvResponse.text(), /HSN Code,Description,GST Rate %/);

  var cancelResponse = await fetch(baseUrl + '/api/orders/' + createdOrder.id + '/cancel', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'integration test' })
  });
  assert.equal(cancelResponse.status, 200);
  persisted = originalRead(databasePath);
  assert.equal(persisted.orders[0].status, 'cancelled');
  assert.equal(persisted.products[0].stock, 2);

  var settlementBody = { amount: '12.34', mode: 'upi', note: 'API replay check' };
  var settlementRequest = function (body) {
    return fetch(baseUrl + '/api/khata/1/settle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'khata-settlement-1' },
      body: JSON.stringify(body)
    });
  };
  var settlementResponse = await settlementRequest(settlementBody);
  assert.equal(settlementResponse.status, 201);
  await settlementResponse.json();
  var settlementReplay = await settlementRequest(settlementBody);
  assert.equal(settlementReplay.headers.get('x-idempotent-replay'), 'true');
  assert.equal(settlementReplay.status, 201);
  await settlementReplay.json();
  var settlementConflict = await settlementRequest({ amount: '20.00', mode: 'upi', note: 'API replay check' });
  assert.equal(settlementConflict.status, 409);
  assert.deepEqual(await settlementConflict.json(), { error: 'Idempotency key conflict: payload mismatch' });
  persisted = originalRead(databasePath);
  assert.equal(persisted.settlements.length, 1);
  assert.equal(persisted.customers[0].totalSettled, 12.34);
  var finalAuditResponse = await fetch(baseUrl + '/api/audit/verify');
  assert.equal((await finalAuditResponse.json()).valid, true);

  var malformedResponse = await fetch(baseUrl + '/api/orders', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"items":'
  });
  assert.equal(malformedResponse.status, 400);
  assert.deepEqual(await malformedResponse.json(), { error: 'Invalid JSON payload' });
  assert.equal(malformedResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(malformedResponse.headers.get('x-frame-options'), 'DENY');

  var xssCustomer = `Shop <script>alert("x")</script> & '`;
  var xssOrderResponse = await fetch(baseUrl + '/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'xss-order' },
    body: JSON.stringify({ items: [{ id: 1, qty: 1 }], customer: xssCustomer })
  });
  assert.equal(xssOrderResponse.status, 201);
  var xssOrder = await xssOrderResponse.json();
  var invoiceResponse = await fetch(baseUrl + '/orders/' + xssOrder.id + '/invoice');
  assert.equal(invoiceResponse.status, 200);
  var invoiceHtml = await invoiceResponse.text();
  assert.match(invoiceHtml, /Shop &lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; &#39;/);
  assert.equal(invoiceHtml.includes('<script>alert("x")</script>'), false);
});

test('idempotency payloads are canonical and the 500-entry cache evicts FIFO', async function () {
  var calls = 0;
  function request(key, body) {
    return {
      method: 'POST', baseUrl: '/api', path: '/orders', body: body,
      get: function () { return key; }
    };
  }
  function response() {
    return {
      headers: {}, statusCode: 200, body: null,
      set: function (name, value) { this.headers[name] = value; return this; },
      status: function (code) { this.statusCode = code; return this; },
      json: function (body) { this.body = body; return this; }
    };
  }

  await idempotency.execute(request('canonical-key', { b: 2, a: 1 }), response(), function () {
    calls++;
    return { status: 200, body: { calls: calls } };
  });
  var canonicalReplayResponse = response();
  await idempotency.execute(request('canonical-key', { a: 1, b: 2 }), canonicalReplayResponse, function () {
    calls++;
    return { status: 200, body: { calls: calls } };
  });
  assert.equal(calls, 1);
  assert.equal(canonicalReplayResponse.headers['X-Idempotent-Replay'], 'true');

  for (var i = 0; i < 501; i++) {
    await idempotency.execute(request('fifo-key-' + i, { number: i }), response(), function () {
      calls++;
      return { status: 200, body: { ok: true } };
    });
  }

  await idempotency.execute(request('fifo-key-0', { number: 0 }), response(), function () {
    calls++;
    return { status: 200, body: { ok: true } };
  });
  assert.equal(calls, 503);
});
