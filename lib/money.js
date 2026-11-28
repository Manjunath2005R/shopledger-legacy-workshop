'use strict';

exports.toCents = function (amount) {
  return Math.round((Number(amount) + 1e-9) * 100);
};

exports.fromCents = function (cents) {
  return Number(cents) / 100;
};

exports.add = function (left, right) {
  return exports.fromCents(exports.toCents(left) + exports.toCents(right));
};

exports.subtract = function (left, right) {
  return exports.fromCents(exports.toCents(left) - exports.toCents(right));
};
