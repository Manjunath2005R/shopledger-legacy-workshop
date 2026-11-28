var tax = require('./tax');
var coupons = require('./coupons');
var money = require('./money');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

exports.round2 = round2;

exports.subtotal = function (items) {
  var cents = 0;
  for (var i = 0; i < items.length; i++) {
    cents += money.toCents(items[i].price) * Number(items[i].qty);
  }
  return money.fromCents(cents);
};

exports.discount = function (subtotal, code) {
  return coupons.calculateDiscount(subtotal, code);
};

// Updated Jul 2021 (Vikram):
// 1. Apportion cart-level coupon discount across line items proportionally
// 2. Apply item-specific HSN GST slab (5%, 12%, 18%) on post-discount taxable value
exports.computeTotals = function (items, code) {
  var sub = exports.subtotal(items);
  var disc = exports.discount(sub, code);
  var subtotalCents = money.toCents(sub);
  var discountCents = Math.min(subtotalCents, Math.max(0, money.toCents(disc)));
  var grossCents = [];
  var lineDiscountCents = [];
  var allocatedDiscount = 0;
  var remainders = [];

  for (var g = 0; g < items.length; g++) {
    var itemGrossCents = money.toCents(items[g].price) * Number(items[g].qty);
    grossCents.push(itemGrossCents);
    var exactDiscount = subtotalCents > 0 ? (discountCents * itemGrossCents) / subtotalCents : 0;
    var wholeDiscount = Math.floor(exactDiscount);
    lineDiscountCents.push(wholeDiscount);
    allocatedDiscount += wholeDiscount;
    remainders.push({ index: g, fraction: exactDiscount - wholeDiscount });
  }

  remainders.sort(function (a, b) {
    return b.fraction - a.fraction || a.index - b.index;
  });
  for (var r = 0; allocatedDiscount < discountCents && remainders.length; r++, allocatedDiscount++) {
    lineDiscountCents[remainders[r % remainders.length].index]++;
  }

  var totalTaxCents = 0;
  var lineBreakdowns = [];

  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var lineGross = money.fromCents(grossCents[i]);
    var lineDiscount = money.fromCents(lineDiscountCents[i]);
    var taxableCents = grossCents[i] - lineDiscountCents[i];
    var lineTaxable = money.fromCents(taxableCents);
    var rate = tax.getRateForItem(it);
    var lineTaxCents = Math.round(taxableCents * rate + 1e-9);
    var lineTax = money.fromCents(lineTaxCents);

    totalTaxCents += lineTaxCents;
    lineBreakdowns.push({
      id: it.id,
      name: it.name,
      hsn: it.hsn || '',
      gstPercent: Math.round(rate * 100),
      gross: lineGross,
      discount: lineDiscount,
      taxable: lineTaxable,
      tax: lineTax,
      net: money.fromCents(taxableCents + lineTaxCents)
    });
  }

  var taxableCents = subtotalCents - discountCents;
  var totalTax = money.fromCents(totalTaxCents);
  var split = tax.splitCgstSgst(totalTax);

  return {
    subtotal: money.fromCents(subtotalCents),
    discount: money.fromCents(discountCents),
    taxable: money.fromCents(taxableCents),
    tax: totalTax,
    cgst: split.cgst,
    sgst: split.sgst,
    total: money.fromCents(taxableCents + totalTaxCents),
    lines: lineBreakdowns
  };
};
