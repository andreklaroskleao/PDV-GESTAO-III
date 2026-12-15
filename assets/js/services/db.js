import {
  collection,
  addDoc,
  doc,
  setDoc,
  updateDoc,
  getDocs,
  query,
  serverTimestamp,
  onSnapshot,
  runTransaction,
  writeBatch
} from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js';

import { db } from './firebase-config.js';
import { calculateSaleReturn } from './sales-return-math.js';

export const refs = {
  users: collection(db, "users"),
  products: collection(db, "products"),
  sales: collection(db, "sales"),
  coupons: collection(db, "coupons"),
  deliveries: collection(db, "deliveries"),
  settings: collection(db, "settings"),
  inventoryMovements: collection(db, "inventory_movements"),
  auditLogs: collection(db, "audit_logs"),
  clients: collection(db, "clients"),
  cashSessions: collection(db, "cash_sessions"),
  accountsReceivable: collection(db, "accounts_receivable"),
  suppliers: collection(db, "suppliers"),
  accountsPayable: collection(db, "accounts_payable"),
  purchaseOrders: collection(db, "purchase_orders"),
  purchases: collection(db, "purchases"),
  salesReturns: collection(db, "sales_returns"),
  warrantyCases: collection(db, "warranty_cases"),
  serviceOrders: collection(db, "service_orders"),
  notifications: collection(db,"notifications")
};

export async function createDoc(collectionRef, payload) {
  const data = { ...payload };

  if (!("createdAt" in data)) {
    data.createdAt = serverTimestamp();
  }

  if (!("updatedAt" in data)) {
    data.updatedAt = serverTimestamp();
  }

  const ref = await addDoc(collectionRef, data);
  return ref.id;
}

export async function updateByPath(collectionName, id, payload) {
  const ref = doc(db, collectionName, id);
  await updateDoc(ref, {
    ...payload,
    updatedAt: serverTimestamp()
  });
}

export async function setDocByPath(collectionName, id, payload) {
  const cleanId = String(id || '').trim();
  if (!cleanId || cleanId.includes('/')) throw new Error('Identificador de documento inválido.');
  await setDoc(doc(db, collectionName, cleanId), {
    ...payload,
    updatedAt: serverTimestamp()
  });
}

export async function createDocByPathIfMissing(collectionName, id, payload) {
  const cleanId = String(id || '').trim();
  if (!cleanId || cleanId.includes('/')) throw new Error('Identificador de documento inválido.');
  const targetRef = doc(db, collectionName, cleanId);
  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(targetRef);
    if (snapshot.exists()) return false;
    transaction.set(targetRef, {
      ...payload,
      updatedAt: serverTimestamp()
    });
    return true;
  });
}

export async function updateProductsBulk(productUpdates = {}) {
  const entries = Object.entries(productUpdates).filter(([id, fields]) => id && fields && typeof fields === 'object');
  if (!entries.length) throw new Error('Nenhuma alteração foi informada.');
  if (entries.length > 450) throw new Error('Atualize no máximo 450 produtos por operação.');
  const allowedFields = new Set(['category', 'status', 'supplier', 'salePrice']);
  const batch = writeBatch(db);
  entries.forEach(([id, fields]) => {
    const clean = Object.fromEntries(Object.entries(fields).filter(([key]) => allowedFields.has(key)));
    if (!Object.keys(clean).length) throw new Error('Os campos de atualização em lote são inválidos.');
    if ('salePrice' in clean && (!Number.isFinite(Number(clean.salePrice)) || Number(clean.salePrice) < 0)) {
      throw new Error('O preço de venda em lote precisa ser um valor positivo.');
    }
    batch.update(doc(refs.products, id), { ...clean, updatedAt: serverTimestamp() });
  });
  await batch.commit();
  return entries.length;
}

function getCashSessionControlRef(registerId = 'main') {
  const safeRegisterId = String(registerId || 'main').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'main';
  const controlId = safeRegisterId === 'main'
    ? 'cash_session_control'
    : `cash_session_control_${safeRegisterId}`;
  return doc(db, 'system_state', controlId);
}

export async function openCashSessionAtomically(payload, registerId = 'main') {
  const sessionRef = doc(refs.cashSessions);
  const cashControlRef = getCashSessionControlRef(registerId);

  return runTransaction(db, async (transaction) => {
    const controlSnapshot = await transaction.get(cashControlRef);
    const activeSessionId = controlSnapshot.data()?.openSessionId || '';

    if (activeSessionId) {
      const activeSession = await transaction.get(doc(refs.cashSessions, activeSessionId));
      if (activeSession.exists() && activeSession.data()?.status === 'open') {
      throw new Error('Já existe um caixa aberto neste terminal.');
      }
    }

    transaction.set(sessionRef, {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    transaction.set(cashControlRef, {
      openSessionId: sessionRef.id,
      status: 'open',
      updatedAt: serverTimestamp()
    });

    return sessionRef.id;
  });
}

export async function appendCashMovementAtomically({ sessionId, field, movement, registerId = 'main' }) {
  if (!['withdrawals', 'supplies'].includes(field)) {
    throw new Error('Tipo de movimentação de caixa inválido.');
  }
  const cashControlRef = getCashSessionControlRef(registerId);

  return runTransaction(db, async (transaction) => {
    const controlSnapshot = await transaction.get(cashControlRef);
    const sessionSnapshot = await transaction.get(doc(refs.cashSessions, sessionId));

    const activeSessionId = controlSnapshot.data()?.openSessionId || '';
    if (!sessionSnapshot.exists()
      || sessionSnapshot.data()?.status !== 'open'
      || (activeSessionId && activeSessionId !== sessionId)) {
      throw new Error('O caixa foi fechado ou substituído. Atualize a tela.');
    }

    const session = sessionSnapshot.data();
    const movements = Array.isArray(session[field]) ? session[field] : [];
    transaction.update(doc(refs.cashSessions, sessionId), {
      [field]: [...movements, movement],
      updatedAt: serverTimestamp()
    });
    if (!activeSessionId) {
      transaction.set(cashControlRef, {
        openSessionId: sessionId,
        status: 'open',
        updatedAt: serverTimestamp()
      });
    }
  });
}

export async function closeCashSessionAtomically({
  sessionId,
  closingAmount,
  notes,
  closedById,
  closedByName,
  legacySummary = {},
  registerId = 'main'
}) {
  const cashControlRef = getCashSessionControlRef(registerId);
  return runTransaction(db, async (transaction) => {
    const controlSnapshot = await transaction.get(cashControlRef);
    const sessionRef = doc(refs.cashSessions, sessionId);
    const sessionSnapshot = await transaction.get(sessionRef);

    const activeSessionId = controlSnapshot.data()?.openSessionId || '';
    if (!sessionSnapshot.exists()
      || sessionSnapshot.data()?.status !== 'open'
      || (activeSessionId && activeSessionId !== sessionId)) {
      throw new Error('O caixa não está mais aberto. Atualize a tela.');
    }

    const session = sessionSnapshot.data();
    const totals = {
      salesTotal: Number(session.salesTotal || 0) + Number(legacySummary.total || 0),
      cashSalesTotal: Number(session.cashSalesTotal || 0) + Number(legacySummary.cash || 0),
      pixSalesTotal: Number(session.pixSalesTotal || 0) + Number(legacySummary.pix || 0),
      cardSalesTotal: Number(session.cardSalesTotal || 0) + Number(legacySummary.card || 0),
      voucherSalesTotal: Number(session.voucherSalesTotal || 0) + Number(legacySummary.voucher || 0),
      otherSalesTotal: Number(session.otherSalesTotal || 0) + Number(legacySummary.other || 0)
    };
    const totalWithdrawals = (session.withdrawals || []).reduce((sum, item) => sum + Number(item.amount || 0), 0);
    const totalSupplies = (session.supplies || []).reduce((sum, item) => sum + Number(item.amount || 0), 0);
    const expectedAmount = Number(session.openingAmount || 0)
      + totals.cashSalesTotal
      + totalSupplies
      - totalWithdrawals;
    const difference = Number(closingAmount || 0) - expectedAmount;

    transaction.update(sessionRef, {
      ...totals,
      closedAt: new Date(),
      status: 'closed',
      expectedAmount,
      closingAmount: Number(closingAmount || 0),
      difference,
      notes: String(notes || session.notes || ''),
      closedById: closedById || '',
      closedByName: closedByName || '',
      updatedAt: serverTimestamp()
    });
    transaction.set(cashControlRef, {
      openSessionId: '',
      status: 'closed',
      updatedAt: serverTimestamp()
    });

    return { ...totals, expectedAmount, difference };
  });
}

function getSalePaymentTotals(sale = {}) {
  if (sale.deleted === true) {
    return { total: 0, cash: 0, pix: 0, card: 0, voucher: 0, other: 0 };
  }

  const payments = Array.isArray(sale.payments) && sale.payments.length
    ? sale.payments
    : [{ method: sale.paymentMethod || '', amount: Number(sale.amountPaid || sale.total || 0) }];
  const totals = { total: Number(sale.total || 0), cash: 0, pix: 0, card: 0, voucher: 0, other: 0 };
  let remainingChange = Number(sale.change || 0);

  for (const payment of payments) {
    const amount = Number(payment.amount || 0);
    const method = String(payment.method || '').toLowerCase();
    let applied = amount;
    if (method.includes('dinheiro')) {
      const returned = Math.min(remainingChange, amount);
      applied = Math.max(0, amount - returned);
      remainingChange -= returned;
      totals.cash += applied;
    } else if (method.includes('pix')) totals.pix += applied;
    else if (method.includes('cart')) totals.card += applied;
    else if (method.includes('vale')) totals.voucher += applied;
    else totals.other += applied;
  }

  return totals;
}

function getItemQuantities(items = []) {
  const quantities = new Map();

  for (const item of items) {
    const productId = String(item.productId || item.id || '').trim();
    const quantity = Number(item.quantity || 0);

    if (!productId || !Number.isFinite(quantity) || quantity < 0) {
      throw new Error('A venda contém um produto ou quantidade inválida.');
    }

    quantities.set(productId, (quantities.get(productId) || 0) + quantity);
  }

  return quantities;
}

/**
 * Saves a sale and every stock adjustment in one Firestore transaction.
 * A caller supplied ID also makes retries safe when the network drops after
 * Firestore commits but before the browser receives the acknowledgement.
 */
export async function saveSaleWithStock({
  saleId,
  payload,
  nextItems = [],
  reason = '',
  actor = {},
  idempotencyKey = '',
  cashSessionId = '',
  couponId = '',
  registerId = ''
}) {
  if (!saleId) throw new Error('Identificador da venda não informado.');

  const saleRef = doc(refs.sales, saleId);
  const nextQuantities = getItemQuantities(nextItems);
  if (nextQuantities.size > 200) {
    throw new Error('A venda excede o limite seguro de itens diferentes por operação.');
  }

  return runTransaction(db, async (transaction) => {
    const saleSnapshot = await transaction.get(saleRef);

    if (saleSnapshot.exists() && idempotencyKey) {
      const previousSale = saleSnapshot.data();
      if (previousSale.idempotencyKey === idempotencyKey) {
        return { id: saleId, alreadyCommitted: true, sale: previousSale };
      }
      throw new Error('Não foi possível confirmar se esta venda já foi registrada.');
    }

    const existingSale = saleSnapshot.exists() ? saleSnapshot.data() : null;
    if (saleSnapshot.exists() && !existingSale) {
      throw new Error('Não foi possível ler a venda para atualizar.');
    }
    if (!saleSnapshot.exists() && payload.deleted === true) {
      throw new Error('A venda não existe mais. Atualize a tela e tente novamente.');
    }
    if (existingSale?.deleted === true && payload.deleted !== true) {
      throw new Error('Esta venda já foi excluída e não pode ser alterada.');
    }
    if (Number(existingSale?.returnCount || 0) > 0 || Number(existingSale?.returnedAmount || 0) > 0) {
      throw new Error('Esta venda já possui devolução registrada e não pode ser editada nem excluída.');
    }

    let couponRef = null;
    let couponSnapshot = null;
    if (couponId && !existingSale) {
      couponRef = doc(refs.coupons, couponId);
      couponSnapshot = await transaction.get(couponRef);
      if (!couponSnapshot.exists()) throw new Error('O cupom selecionado não existe mais.');
      const coupon = couponSnapshot.data();
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const usageLimit = Number(coupon.usageLimit || 0);
      if (coupon.active !== true || coupon.deleted === true) throw new Error('O cupom foi desativado antes da venda.');
      if ((coupon.validFrom && coupon.validFrom > today) || (coupon.validUntil && coupon.validUntil < today)) {
        throw new Error('O cupom está fora do período de validade.');
      }
      if (usageLimit > 0 && Number(coupon.usageCount || 0) >= usageLimit) {
        throw new Error('O limite de utilizações deste cupom foi atingido.');
      }
      if (Number(payload.subtotal || 0) < Number(coupon.minSubtotal || 0)) {
        throw new Error('O subtotal desta venda está abaixo do mínimo do cupom.');
      }
    }

    const originalItems = Array.isArray(existingSale?.items) ? existingSale.items : [];
    const originalQuantities = getItemQuantities(originalItems);
    const productIds = new Set([...originalQuantities.keys(), ...nextQuantities.keys()]);
    if (productIds.size > 200) {
      throw new Error('A edição reúne mais de 200 produtos diferentes em uma única operação.');
    }
    const productRefs = new Map([...productIds].map((id) => [id, doc(refs.products, id)]));

    const linkedCashSessionId = cashSessionId || existingSale?.cashSessionId || '';
    const linkedRegisterId = registerId
      || payload.cashRegisterId
      || existingSale?.cashRegisterId
      || 'main';
    const cashControlRef = getCashSessionControlRef(linkedRegisterId);
    const linkedCashSessionRef = linkedCashSessionId
      ? doc(refs.cashSessions, linkedCashSessionId)
      : null;
    let cashSessionSnapshot = null;
    let cashControlSnapshot = null;
    if (linkedCashSessionRef) {
      cashSessionSnapshot = await transaction.get(linkedCashSessionRef);
      cashControlSnapshot = await transaction.get(cashControlRef);
      if (!cashSessionSnapshot.exists()) {
        throw new Error('O caixa vinculado a esta venda não existe mais.');
      }
      if (idempotencyKey && (cashSessionSnapshot.data()?.status !== 'open'
        || (cashControlSnapshot.data()?.openSessionId
          && cashControlSnapshot.data().openSessionId !== linkedCashSessionId))) {
        throw new Error('O caixa desta venda foi fechado. Abra um caixa e tente novamente.');
      }
    }

    const productSnapshots = await Promise.all(
      [...productRefs.values()].map((productRef) => transaction.get(productRef))
    );
    const productRows = new Map(
      [...productRefs.keys()].map((id, index) => [id, productSnapshots[index]])
    );
    const stockChanges = [];

    for (const productId of productIds) {
      const productSnapshot = productRows.get(productId);
      if (!productSnapshot?.exists()) {
        throw new Error('Um produto da venda não existe mais. Atualize o carrinho.');
      }

      const product = productSnapshot.data();
      const previousQuantity = Number(product.quantity || 0);
      const oldQuantity = Number(originalQuantities.get(productId) || 0);
      const newQuantity = Number(nextQuantities.get(productId) || 0);
      const delta = oldQuantity - newQuantity;
      const resultingQuantity = previousQuantity + delta;

      if (!Number.isFinite(resultingQuantity) || resultingQuantity < 0) {
        throw new Error(`Estoque insuficiente para o produto "${product.name || productId}".`);
      }

      if (delta) {
        stockChanges.push({
          productId,
          product,
          previousQuantity,
          newQuantity: resultingQuantity,
          delta
        });
      }
    }

    for (const change of stockChanges) {
      transaction.update(productRefs.get(change.productId), {
        quantity: change.newQuantity,
        updatedAt: serverTimestamp()
      });

      const movementRef = doc(refs.inventoryMovements);
      transaction.set(movementRef, {
        productId: change.productId,
        productName: change.product.name || '',
        type: change.delta < 0 ? 'saida' : 'entrada',
        quantity: Math.abs(change.delta),
        previousQuantity: change.previousQuantity,
        newQuantity: change.newQuantity,
        reason,
        notes: `Venda ${saleId}`,
        saleId,
        saleLabel: payload.customerName || existingSale?.customerName || saleId,
        userId: actor.uid || '',
        userName: actor.fullName || '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }

    const nextSale = {
      ...(existingSale || {}),
      ...payload,
      cashSessionId: linkedCashSessionId,
      cashRegisterId: linkedRegisterId,
      items: (payload.items || []).map((item) => {
        const previousItem = originalItems.find((row) =>
          String(row.productId || row.id || '') === String(item.productId || item.id || '')
        );
        const product = productRows.get(String(item.productId || item.id || ''))?.data() || {};
        const hasPreviousCost = previousItem?.costSnapshotAvailable === true
          || (previousItem?.unitCost !== null
            && previousItem?.unitCost !== undefined
            && Number.isFinite(Number(previousItem.unitCost))
            && Number(previousItem.unitCost) > 0);
        const hasSnapshot = previousItem
          ? hasPreviousCost
          : Number.isFinite(Number(product.costPrice)) && Number(product.costPrice) > 0;
        return {
          ...item,
          unitCost: hasPreviousCost
            ? Number(previousItem.unitCost)
            : previousItem
              ? null
              : hasSnapshot ? Number(product.costPrice) : null,
          costSnapshotAvailable: hasSnapshot,
          warrantyMonths: previousItem
            ? Math.max(0, Number(previousItem.warrantyMonths || 0))
            : Math.max(0, Number(product.warrantyMonths || 0))
        };
      }),
      createdAt: existingSale?.createdAt || payload.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp()
    };

    if (cashSessionSnapshot?.exists()) {
      const session = cashSessionSnapshot.data();
      const previousTotals = existingSale?.cashSessionId === linkedCashSessionId
        ? getSalePaymentTotals(existingSale)
        : getSalePaymentTotals();
      const nextTotals = getSalePaymentTotals(nextSale);
      const changes = {
        salesTotal: nextTotals.total - previousTotals.total,
        cashSalesTotal: nextTotals.cash - previousTotals.cash,
        pixSalesTotal: nextTotals.pix - previousTotals.pix,
        cardSalesTotal: nextTotals.card - previousTotals.card,
        voucherSalesTotal: nextTotals.voucher - previousTotals.voucher,
        otherSalesTotal: nextTotals.other - previousTotals.other
      };
      const aggregate = {
        salesTotal: Math.max(0, Number(session.salesTotal || 0) + changes.salesTotal),
        cashSalesTotal: Math.max(0, Number(session.cashSalesTotal || 0) + changes.cashSalesTotal),
        pixSalesTotal: Math.max(0, Number(session.pixSalesTotal || 0) + changes.pixSalesTotal),
        cardSalesTotal: Math.max(0, Number(session.cardSalesTotal || 0) + changes.cardSalesTotal),
        voucherSalesTotal: Math.max(0, Number(session.voucherSalesTotal || 0) + changes.voucherSalesTotal),
        otherSalesTotal: Math.max(0, Number(session.otherSalesTotal || 0) + changes.otherSalesTotal)
      };

      const sessionUpdate = { ...aggregate, updatedAt: serverTimestamp() };
      if (session.status === 'closed') {
        const withdrawals = (session.withdrawals || []).reduce((sum, item) => sum + Number(item.amount || 0), 0);
        const supplies = (session.supplies || []).reduce((sum, item) => sum + Number(item.amount || 0), 0);
        sessionUpdate.expectedAmount = Number(session.openingAmount || 0)
          + aggregate.cashSalesTotal
          + supplies
          - withdrawals;
        sessionUpdate.difference = Number(session.closingAmount || 0) - sessionUpdate.expectedAmount;
      }

      transaction.update(linkedCashSessionRef, sessionUpdate);
      if (idempotencyKey && !cashControlSnapshot.data()?.openSessionId) {
        transaction.set(cashControlRef, {
          openSessionId: linkedCashSessionId,
          status: 'open',
          updatedAt: serverTimestamp()
        });
      }
    }

    transaction.set(saleRef, nextSale);
    if (couponRef && couponSnapshot?.exists()) {
      transaction.update(couponRef, {
        usageCount: Number(couponSnapshot.data().usageCount || 0) + 1,
        updatedAt: serverTimestamp()
      });
    }
    return { id: saleId, alreadyCommitted: false, sale: nextSale };
  });
}

export async function createSaleReturnAtomically({ saleId, items = [], reason, refundMethod, actor = {} }) {
  if (!saleId) throw new Error('Venda não informada.');
  if (!String(reason || '').trim()) throw new Error('Informe o motivo da devolução.');
  const returnRef = doc(refs.salesReturns);
  const saleRef = doc(refs.sales, saleId);

  return runTransaction(db, async (transaction) => {
    const saleSnapshot = await transaction.get(saleRef);
    if (!saleSnapshot.exists()) throw new Error('A venda não foi encontrada.');
    const sale = saleSnapshot.data();
    if (sale.deleted === true) throw new Error('Não é possível devolver uma venda excluída.');

    const { quantities, returnedQuantities, returnItems, refundAmount } = calculateSaleReturn(sale, items);

    const productRefs = new Map([...quantities.keys()].map((id) => [id, doc(refs.products, id)]));
    const productSnapshots = await Promise.all([...productRefs.values()].map((ref) => transaction.get(ref)));
    const products = new Map([...productRefs.keys()].map((id, index) => [id, productSnapshots[index]]));
    const stockAdjustments = [];
    for (const [productId, quantity] of quantities) {
      const snapshot = products.get(productId);
      if (!snapshot?.exists()) throw new Error(`O produto ${productId} não existe mais.`);
      const product = snapshot.data();
      const previousQuantity = Number(product.quantity || 0);
      stockAdjustments.push({
        productId,
        product,
        previousQuantity,
        quantity,
        nextQuantity: previousQuantity + quantity
      });
    }

    const sessionId = String(sale.cashSessionId || '');
    const sessionRef = sessionId ? doc(refs.cashSessions, sessionId) : null;
    const sessionSnapshot = sessionRef ? await transaction.get(sessionRef) : null;
    const session = sessionSnapshot?.exists() ? sessionSnapshot.data() : null;
    const method = String(refundMethod || 'Dinheiro');
    if (!['Dinheiro', 'Pix', 'Cartão de Débito', 'Cartão de Crédito', 'Boleto', 'Transferência'].includes(method)) {
      throw new Error('Forma de reembolso inválida.');
    }

    const returnId = returnRef.id;
    stockAdjustments.forEach((adjustment) => {
      transaction.update(productRefs.get(adjustment.productId), {
        quantity: adjustment.nextQuantity,
        updatedAt: serverTimestamp()
      });
      const movementRef = doc(refs.inventoryMovements);
      transaction.set(movementRef, {
        productId: adjustment.productId,
        productName: adjustment.product.name || '',
        type: 'entrada',
        quantity: adjustment.quantity,
        previousQuantity: adjustment.previousQuantity,
        newQuantity: adjustment.nextQuantity,
        reason: 'Devolução de venda',
        notes: `Devolução ${returnId} · venda ${saleId}`,
        saleId,
        returnId,
        userId: actor.uid || '',
        userName: actor.fullName || '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    });

    transaction.set(returnRef, {
      saleId,
      saleLabel: sale.customerName || saleId,
      items: returnItems,
      refundAmount,
      refundMethod: method,
      reason: String(reason).trim(),
      returnedById: actor.uid || '',
      returnedByName: actor.fullName || '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    transaction.update(saleRef, {
      returnedQuantities,
      returnedAmount: Math.round((Number(sale.returnedAmount || 0) + refundAmount) * 100) / 100,
      returnCount: Number(sale.returnCount || 0) + 1,
      updatedAt: serverTimestamp()
    });

    if (sessionRef && session) {
      const returnsByMethod = { ...(session.returnsByMethod || {}) };
      returnsByMethod[method] = Number(returnsByMethod[method] || 0) + refundAmount;
      const sessionUpdate = { returnsTotal: Number(session.returnsTotal || 0) + refundAmount, returnsByMethod, updatedAt: serverTimestamp() };
      if (method === 'Dinheiro') {
        sessionUpdate.withdrawals = [
          ...(Array.isArray(session.withdrawals) ? session.withdrawals : []),
          {
            amount: refundAmount,
            reason: `Reembolso da devolução ${returnId}`,
            createdAt: new Date(),
            userId: actor.uid || '',
            userName: actor.fullName || '',
            returnId
          }
        ];
        const withdrawalTotal = sessionUpdate.withdrawals.reduce((sum, row) => sum + Number(row.amount || 0), 0);
        const suppliesTotal = (session.supplies || []).reduce((sum, row) => sum + Number(row.amount || 0), 0);
        sessionUpdate.expectedAmount = Number(session.openingAmount || 0)
          + Number(session.cashSalesTotal || 0)
          + suppliesTotal
          - withdrawalTotal;
        if (session.status === 'closed') {
          sessionUpdate.difference = Number(session.closingAmount || 0) - sessionUpdate.expectedAmount;
        }
      }
      transaction.update(sessionRef, sessionUpdate);
    }
    return { id: returnId, refundAmount, items: returnItems };
  });
}

export async function listCollection(collectionName) {
  const snap = await getDocs(query(collection(db, collectionName)));
  return snap.docs.map((row) => ({
    id: row.id,
    ...row.data()
  }));
}

export function subscribeCollection(collectionName, queryConstraints = [], callback) {
  const q = query(collection(db, collectionName), ...queryConstraints);

  return onSnapshot(q, (snap) => {
    callback(
      snap.docs.map((row) => ({
        id: row.id,
        ...row.data()
      }))
    );
  });
}
