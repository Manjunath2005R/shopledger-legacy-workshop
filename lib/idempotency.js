'use strict';

var crypto = require('crypto');

var MAX_ENTRIES = 500;
var entries = new Map();

function canonicalize(value) {
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalize).join(',') + ']';
  }
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(function (key) {
      return JSON.stringify(key) + ':' + canonicalize(value[key]);
    }).join(',') + '}';
  }
  return JSON.stringify(value);
}

function hashBody(body) {
  return crypto.createHash('sha256').update(canonicalize(body)).digest('hex');
}

function endpointFor(req) {
  var path = req.path || req.url || '/';
  return String(req.method || 'POST').toUpperCase() + ' ' + (req.baseUrl || '') + path.split('?')[0];
}

function send(res, result, replay) {
  if (replay) res.set('X-Idempotent-Replay', 'true');
  return res.status(result.status).json(result.body);
}

function snapshot(result) {
  var status = Number(result && result.status) || 200;
  var body = result && Object.prototype.hasOwnProperty.call(result, 'body') ? result.body : null;
  return { status: status, body: JSON.parse(JSON.stringify(body)) };
}

exports.execute = function (req, res, operation) {
  var rawKey = req.get ? req.get('Idempotency-Key') : req.headers && req.headers['idempotency-key'];
  var key = String(rawKey || '').trim();
  if (!key) {
    return Promise.resolve().then(operation).then(function (result) { return send(res, snapshot(result), false); });
  }

  var cacheKey = JSON.stringify([endpointFor(req), key]);
  var requestHash = hashBody(req.body == null ? {} : req.body);
  var existing = entries.get(cacheKey);
  if (existing) {
    if (existing.requestHash !== requestHash) {
      return Promise.resolve(send(res, {
        status: 409,
        body: { error: 'Idempotency key conflict: payload mismatch' }
      }, false));
    }
    return existing.promise.then(function (result) { return send(res, result, true); });
  }

  var entry = { requestHash: requestHash, promise: null };
  entries.set(cacheKey, entry);
  while (entries.size > MAX_ENTRIES) {
    entries.delete(entries.keys().next().value);
  }

  entry.promise = Promise.resolve().then(operation).then(snapshot, function (error) {
    if (entries.get(cacheKey) === entry) entries.delete(cacheKey);
    throw error;
  });
  return entry.promise.then(function (result) { return send(res, result, false); });
};

exports._size = function () {
  return entries.size;
};
