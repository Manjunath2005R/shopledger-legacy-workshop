var pricing = require('./pricing');
var tax = require('./tax');

function round2(value) {
  return Math.round((Number(value) + 1e-9) * 100) / 100;
}

exports.buildSummary = function (db) {
  var grouped = Object.create(null);
  var orders = db && db.orders || [];

  for (var i = 0; i < orders.length; i++) {
    var order = orders[i];
    if (String(order.status || '').toLowerCase() === 'cancelled') continue;

    var items = order.items || [];
    var totals = pricing.computeTotals(items, order.coupon);
    for (var j = 0; j < totals.lines.length; j++) {
      var line = totals.lines[j];
      var item = items[j];
      var hsn = String(line.hsn || '');
      var gstRate = line.gstPercent;
      var key = JSON.stringify([hsn, gstRate]);
      var group = grouped[key];

      if (!group) {
        group = grouped[key] = {
          hsn: hsn,
          descriptionParts: [],
          gstRate: gstRate,
          totalQty: 0,
          taxableValue: 0,
          totalTax: 0
        };
      }

      var description = String(line.name || '');
      if (description && group.descriptionParts.indexOf(description) === -1) {
        group.descriptionParts.push(description);
      }
      group.totalQty += Number(item.qty) || 0;
      group.taxableValue = round2(group.taxableValue + line.taxable);
      group.totalTax = round2(group.totalTax + line.tax);
    }
  }

  return Object.keys(grouped).map(function (key) {
    var group = grouped[key];
    var split = tax.splitCgstSgst(group.totalTax);
    return {
      hsn: group.hsn,
      description: group.descriptionParts.join(', '),
      gstRate: group.gstRate,
      totalQty: group.totalQty,
      taxableValue: round2(group.taxableValue),
      cgst: split.cgst,
      sgst: split.sgst,
      totalTax: round2(group.totalTax),
      invoiceValue: round2(group.taxableValue + group.totalTax)
    };
  }).sort(function (a, b) {
    if (a.hsn !== b.hsn) return a.hsn < b.hsn ? -1 : 1;
    return a.gstRate - b.gstRate;
  });
};

function csvCell(value) {
  var text = String(value == null ? '' : value);
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

function amount(value) {
  return round2(value).toFixed(2);
}

exports.toCsv = function (rows) {
  var output = [[
    'HSN Code',
    'Description',
    'GST Rate %',
    'Total Qty',
    'Taxable Value',
    'CGST',
    'SGST',
    'Total Tax',
    'Invoice Value'
  ].map(csvCell).join(',')];

  (rows || []).forEach(function (row) {
    output.push([
      row.hsn,
      row.description,
      row.gstRate,
      row.totalQty,
      amount(row.taxableValue),
      amount(row.cgst),
      amount(row.sgst),
      amount(row.totalTax),
      amount(row.invoiceValue)
    ].map(csvCell).join(','));
  });

  return output.join('\r\n') + '\r\n';
};
