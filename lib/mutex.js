'use strict';

var tail = Promise.resolve();

exports.withLock = function (operation) {
  if (typeof operation !== 'function') {
    return Promise.reject(new TypeError('withLock requires a function'));
  }

  var current = tail.then(operation, operation);
  tail = current.then(function () {}, function () {});
  return current;
};
