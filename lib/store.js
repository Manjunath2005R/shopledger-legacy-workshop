var fs = require('fs');
var path = require('path');
var crypto = require('crypto');

var DB_FILE = path.join(__dirname, '..', 'data', 'db.json');

function ensureStructure(db) {
  if (!db.products) db.products = [];
  if (!db.orders) db.orders = [];
  if (!db.customers) db.customers = [];
  if (!db.settlements) db.settlements = [];
  if (!db.auditLog) db.auditLog = [];
  if (!db.nextOrderId) db.nextOrderId = 1001;
  if (!db.nextSettlementId) db.nextSettlementId = 501;
  return db;
}

exports.read = function (filePath) {
  var raw = fs.readFileSync(filePath || DB_FILE, 'utf8');
  var parsed = JSON.parse(raw);
  return ensureStructure(parsed);
};

function syncDirectory(directory) {
  if (process.platform === 'win32') return;
  var fd = fs.openSync(directory, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

exports.write = function (db, filePath) {
  ensureStructure(db);
  var target = filePath || DB_FILE;
  var directory = path.dirname(target);
  var serialized = JSON.stringify(db, null, 2);
  if (typeof serialized !== 'string') {
    throw new TypeError('Database state must serialize to JSON');
  }

  var mode = 0o666;
  try {
    mode = fs.statSync(target).mode & 0o777;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  var tempFile = path.join(
    directory,
    '.' + path.basename(target) + '.' + process.pid + '.' + crypto.randomBytes(8).toString('hex') + '.tmp'
  );
  var fd;
  var tempCreated = false;

  try {
    fd = fs.openSync(tempFile, 'wx', mode);
    tempCreated = true;
    fs.writeFileSync(fd, serialized, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tempFile, target);
    tempCreated = false;
  } catch (error) {
    if (fd !== undefined && fd !== null) {
      try { fs.closeSync(fd); } catch (closeError) {}
    }
    if (tempCreated) {
      try { fs.unlinkSync(tempFile); } catch (unlinkError) {}
    }
    throw error;
  }

  syncDirectory(directory);
};

exports.appendAudit = function (db, action, details) {
  if (!db.auditLog) db.auditLog = [];
  db.auditLog.unshift({
    ts: new Date().toISOString(),
    action: action,
    details: details || ''
  });
  if (db.auditLog.length > 100) {
    db.auditLog = db.auditLog.slice(0, 100);
  }
};
