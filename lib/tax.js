var config = require('../config');
var money = require('./money');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

exports.round2 = round2;

// Resolves the GST rate (as a decimal, e.g. 0.05, 0.12, 0.18) for a product or order line item
exports.getRateForItem = function (item) {
  if (!item) return config.tax.defaultRate;

  if (typeof item.gstRate === 'number' && !isNaN(item.gstRate)) {
    return item.gstRate > 1 ? item.gstRate / 100 : item.gstRate;
  }

  if (item.hsn && config.tax.hsnSlabs && config.tax.hsnSlabs[item.hsn] != null) {
    return config.tax.hsnSlabs[item.hsn] / 100;
  }

  return config.tax.defaultRate;
};

exports.getSlabPercent = function (item) {
  return Math.round(exports.getRateForItem(item) * 100);
};

// Intra-state Maharashtra supply splits GST equally into CGST + SGST
exports.splitCgstSgst = function (taxAmount) {
  var taxCents = money.toCents(taxAmount);
  var cgstCents = Math.round(taxCents / 2);
  var half = money.fromCents(cgstCents);
  var remainder = money.fromCents(taxCents - cgstCents);
  return {
    cgst: half,
    sgst: remainder
  };
};
