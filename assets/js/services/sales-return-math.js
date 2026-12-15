export function calculateSaleReturn(sale = {}, requestedItems = []) {
  if (!Array.isArray(requestedItems) || !requestedItems.length) {
    throw new Error('Selecione ao menos um item para devolver.');
  }
  if (!requestedItems.every((item) => Number.isInteger(Number(item.quantity)) && Number(item.quantity) > 0)) {
    throw new Error('As quantidades devolvidas precisam ser números inteiros maiores que zero.');
  }

  const quantities = new Map();
  requestedItems.forEach((item) => {
    const productId = String(item.productId || item.id || '').trim();
    if (!productId) throw new Error('A devolução contém um produto sem identificação.');
    quantities.set(productId, (quantities.get(productId) || 0) + Number(item.quantity));
  });
  if (quantities.size > 8) throw new Error('Registre no máximo 8 produtos diferentes por devolução. Faça outra devolução para os itens restantes.');

  const itemByProduct = new Map();
  (sale.items || []).forEach((item) => {
    const productId = String(item.productId || item.id || '').trim();
    if (!productId) return;
    const row = itemByProduct.get(productId) || { ...item, productId, quantity: 0, total: 0 };
    row.quantity += Number(item.quantity || 0);
    row.total += Number(item.total || Number(item.quantity || 0) * Number(item.unitPrice || 0));
    itemByProduct.set(productId, row);
  });

  const returnedQuantities = { ...(sale.returnedQuantities || {}) };
  const returnItems = [];
  let refundAmount = 0;
  const discountRatio = Number(sale.subtotal || 0) > 0
    ? Math.min(1, Math.max(0, Number(sale.discount || 0) / Number(sale.subtotal || 0)))
    : 0;

  for (const [productId, quantity] of quantities) {
    const item = itemByProduct.get(productId);
    const alreadyReturned = Number(returnedQuantities[productId] || 0);
    if (!item || quantity <= 0 || quantity > Number(item.quantity || 0) - alreadyReturned) {
      throw new Error(`A quantidade devolvida excede o saldo vendido do produto ${item?.name || productId}.`);
    }
    const unitPrice = Number(item.unitPrice || (item.quantity ? item.total / item.quantity : 0));
    const itemRefund = Math.round(unitPrice * quantity * (1 - discountRatio) * 100) / 100;
    refundAmount += itemRefund;
    returnedQuantities[productId] = alreadyReturned + quantity;
    returnItems.push({ productId, name: item.name || '', quantity, unitPrice, refundAmount: itemRefund });
  }

  refundAmount = Math.round(refundAmount * 100) / 100;
  if (Number(sale.returnedAmount || 0) + refundAmount > Number(sale.total || 0) + 0.01) {
    throw new Error('A devolução excede o valor líquido ainda não devolvido desta venda.');
  }
  return { quantities, returnedQuantities, returnItems, refundAmount };
}
