'use strict';

var crypto = require('crypto');

var GENESIS_HASH = '0'.repeat(64);
var FIELDS = ['index', 'timestamp', 'action', 'orderOrCustomerId', 'amount', 'prevHash'];

function hashEntry(entry) {
  var payload = {};
  for (var i = 0; i < FIELDS.length; i++) payload[FIELDS[i]] = entry[FIELDS[i]];
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

exports.appendAuditChain = function (db, event) {
  if (db.auditChain === undefined) db.auditChain = [];
  if (!Array.isArray(db.auditChain)) throw new TypeError('Audit chain must be an array');
  var previous = db.auditChain.length ? db.auditChain[db.auditChain.length - 1].hash : GENESIS_HASH;
  var entry = {
    index: db.auditChain.length,
    timestamp: event.timestamp || new Date().toISOString(),
    action: String(event.action),
    orderOrCustomerId: event.orderOrCustomerId == null ? null : event.orderOrCustomerId,
    amount: Number(event.amount || 0),
    prevHash: previous
  };
  entry.hash = hashEntry(entry);
  db.auditChain.push(entry);
  return entry;
};

exports.verifyAuditChain = function (db) {
  if (db && Object.prototype.hasOwnProperty.call(db, 'auditChain') && !Array.isArray(db.auditChain)) {
    return { valid: false, brokenIndex: 0, length: 0 };
  }
  var chain = db && Array.isArray(db.auditChain) ? db.auditChain : [];
  var previous = GENESIS_HASH;

  for (var i = 0; i < chain.length; i++) {
    var entry = chain[i];
    if (!entry || entry.index !== i || typeof entry.timestamp !== 'string' || typeof entry.action !== 'string' ||
        !Number.isFinite(entry.amount) || entry.prevHash !== previous || entry.hash !== hashEntry(entry)) {
      return { valid: false, brokenIndex: i, length: chain.length };
    }
    previous = entry.hash;
  }

  return { valid: true, brokenIndex: null, length: chain.length };
};
