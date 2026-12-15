function getItemKey(item = {}) {
  return String(item.productId || item.id || item.name || 'produto sem identificação');
}

export function getSaleNetTotal(sale = {}) {
  return Math.max(0, Number(sale.total || 0) - Number(sale.returnedAmount || 0));
}

export function buildSalesReportMetrics(sales = []) {
  const summary = {
    grossSales: 0,
    returns: 0,
    netSales: 0,
    count: 0,
    ticket: 0,
    estimatedProfit: 0,
    profitCoveredSales: 0,
    operators: new Map(),
    payments: new Map(),
    products: new Map(),
    customers: new Map()
  };

  for (const sale of sales) {
    if (sale.deleted === true) continue;
    const gross = Math.max(0, Number(sale.total || 0));
    const returned = Math.min(gross, Math.max(0, Number(sale.returnedAmount || 0)));
    const net = gross - returned;
    summary.grossSales += gross;
    summary.returns += returned;
    summary.netSales += net;
    summary.count += 1;

    const returnedQuantities = sale.returnedQuantities || {};
    let costIsComplete = (sale.items || []).length > 0;
    let cost = 0;
    for (const item of sale.items || []) {
      const key = getItemKey(item);
      const quantity = Math.max(0, Number(item.quantity || 0) - Number(returnedQuantities[key] || 0));
      const rawCost = item.unitCost;
      const unitCost = Number(rawCost);
      const hasCost = item.costSnapshotAvailable === true
        || (rawCost !== null && rawCost !== undefined && Number.isFinite(unitCost) && unitCost > 0);
      if (!hasCost) costIsComplete = false;
      if (hasCost) cost += Math.max(0, unitCost) * quantity;

      const existing = summary.products.get(key) || {
        id: key,
        name: item.name || 'Produto sem nome',
        quantity: 0,
        returnedQuantity: 0,
        netQuantity: 0,
        revenue: 0
      };
      const soldQuantity = Math.max(0, Number(item.quantity || 0));
      const returnedQuantity = Math.min(soldQuantity, Math.max(0, Number(returnedQuantities[key] || 0)));
      existing.quantity += soldQuantity;
      existing.returnedQuantity += returnedQuantity;
      existing.netQuantity += soldQuantity - returnedQuantity;
      existing.revenue += Math.max(0, Number(item.total || (soldQuantity * Number(item.unitPrice || 0))))
        * (soldQuantity ? (soldQuantity - returnedQuantity) / soldQuantity : 0);
      summary.products.set(key, existing);
    }
    if (costIsComplete) {
      summary.estimatedProfit += net - cost;
      summary.profitCoveredSales += 1;
    }

    const customerId = String(sale.customerId || '').trim();
    const customerKey = customerId ? `client:${customerId}` : `name:${String(sale.customerName || 'Balcão').trim().toLowerCase()}`;
    const customer = summary.customers.get(customerKey) || {
      id: customerId,
      name: sale.customerName || 'Balcão',
      total: 0,
      salesCount: 0
    };
    customer.total += net;
    customer.salesCount += 1;
    summary.customers.set(customerKey, customer);

    const operator = String(sale.cashierId || sale.cashierName || 'Não identificado');
    const operatorData = summary.operators.get(operator) || {
      name: sale.cashierName || 'Não identificado',
      total: 0,
      count: 0
    };
    operatorData.total += net;
    operatorData.count += 1;
    summary.operators.set(operator, operatorData);

    const payments = Array.isArray(sale.payments) && sale.payments.length
      ? sale.payments
      : [{ method: sale.paymentMethod || 'Não identificado', amount: gross }];
    const basePaymentTotal = payments.reduce((sum, item) => sum + Math.max(0, Number(item.amount || 0)), 0);
    for (const payment of payments) {
      const method = String(payment.method || 'Não identificado');
      const paymentSummary = summary.payments.get(method) || { name: method, total: 0 };
      const share = basePaymentTotal ? Number(payment.amount || 0) / basePaymentTotal : 0;
      paymentSummary.total += net * share;
      summary.payments.set(method, paymentSummary);
    }
  }

  summary.ticket = summary.count ? summary.netSales / summary.count : 0;
  return summary;
}

