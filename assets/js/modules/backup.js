import { showToast } from './ui.js';

const BACKUP_COLLECTIONS = [
  'products',
  'sales',
  'sales_returns',
  'warranty_cases',
  'service_orders',
  'coupons',
  'deliveries',
  'clients',
  'inventory_movements',
  'cash_sessions',
  'system_state',
  'accounts_receivable',
  'suppliers',
  'accounts_payable',
  'purchase_orders',
  'purchases',
  'settings'
];
const CREATE_ONLY_COLLECTIONS = new Set(['inventory_movements', 'sales_returns']);
const MAX_BACKUP_DOCUMENTS = 20000;

export function validateBackupObject(parsed) {
  const errors = [];
  const warnings = [];
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, errors: ['O arquivo precisa conter um objeto JSON.'], warnings, counts: {}, total: 0 };
  }
  if (![1, 2].includes(Number(parsed.version)) || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return { valid: false, errors: ['Formato ou versão de backup não reconhecidos.'], warnings, counts: {}, total: 0 };
  }

  const counts = {};
  let total = 0;
  let missingIdCount = 0;
  const unknown = Object.keys(parsed.data).filter((key) => !BACKUP_COLLECTIONS.includes(key) && key !== 'users' && key !== 'audit_logs');
  if (unknown.length) warnings.push(`Coleções desconhecidas serão ignoradas: ${unknown.join(', ')}.`);
  if (Array.isArray(parsed.data.users) && parsed.data.users.length) {
    warnings.push('Usuários não são restaurados pelo backup; crie as contas no Firebase Authentication e cadastre-as novamente.');
  }
  if (Array.isArray(parsed.data.audit_logs) && parsed.data.audit_logs.length) {
    warnings.push('O histórico de auditoria é somente leitura e não será restaurado.');
  }
  const openCashSessions = Array.isArray(parsed.data.cash_sessions)
    ? parsed.data.cash_sessions.filter((session) => session?.status === 'open')
    : [];
  const activeRegisters = new Set();
  openCashSessions.forEach((session, index) => {
    const registerId = String(session.cashRegisterId || 'main');
    if (!/^(main|register-(?:[2-9]|10))$/.test(registerId)) {
      errors.push(`cash_sessions[${index + 1}]: identificador de terminal inválido.`);
    }
    if (activeRegisters.has(registerId)) {
      errors.push(`cash_sessions[${index + 1}]: mais de um caixa aberto para o terminal ${registerId}.`);
    }
    activeRegisters.add(registerId);
  });
  if (openCashSessions.length) {
    warnings.push('O backup contém caixa(s) aberto(s); a restauração reativará esses terminais e seus respectivos vínculos.');
  }

  for (const collectionName of BACKUP_COLLECTIONS) {
    const rows = parsed.data[collectionName];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) {
      errors.push(`${collectionName}: esperado uma lista de registros.`);
      continue;
    }
    counts[collectionName] = rows.length;
    total += rows.length;
    const ids = new Set();
    rows.forEach((row, index) => {
      const label = `${collectionName}[${index + 1}]`;
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        errors.push(`${label}: registro inválido.`);
        return;
      }
      if (row.id !== undefined) {
        const id = String(row.id).trim();
        if (!id || id.includes('/') || id.length > 1500) {
          errors.push(`${label}: identificador inválido.`);
        } else if (ids.has(id)) {
          errors.push(`${label}: identificador duplicado (${id}).`);
        } else {
          ids.add(id);
        }
      } else {
        missingIdCount += 1;
      }
      if (collectionName === 'sales') {
        const subtotal = Number(row.subtotal);
        const discount = Number(row.discount);
        const totalValue = Number(row.total);
        if (![subtotal, discount, totalValue].every(Number.isFinite)
          || subtotal < 0 || discount < 0 || discount > subtotal
          || Math.abs(totalValue - (subtotal - discount)) > 0.01) {
          errors.push(`${label}: totais da venda inconsistentes.`);
        }
      }
      if (collectionName === 'system_state'
        && (!/^cash_session_control(?:_[a-zA-Z0-9_-]+)?$/.test(String(row.id || ''))
          || row.status !== 'open'
          || !String(row.openSessionId || '').trim())) {
        errors.push(`${label}: controle de caixa inválido.`);
      }
    });
  }

  const cashSessionIds = new Set((Array.isArray(parsed.data.cash_sessions) ? parsed.data.cash_sessions : [])
    .map((session) => String(session?.id || '')).filter(Boolean));
  (Array.isArray(parsed.data.system_state) ? parsed.data.system_state : []).forEach((control, index) => {
    if (control?.openSessionId && cashSessionIds.size && !cashSessionIds.has(String(control.openSessionId))) {
      errors.push(`system_state[${index + 1}]: o caixa vinculado não está incluído no backup.`);
    }
  });

  if (total > MAX_BACKUP_DOCUMENTS) {
    errors.push(`O backup excede o limite de ${MAX_BACKUP_DOCUMENTS} registros por importação.`);
  }
  if (missingIdCount) {
    warnings.push(`${missingIdCount} registro(s) sem ID serão criados com novos identificadores e podem gerar duplicatas ao importar novamente.`);
  }
  if (Object.values(counts).some((count) => count > 450)) {
    warnings.push('A importação será feita em etapas para respeitar os limites do Firestore.');
  }
  return { valid: errors.length === 0, errors, warnings, counts, total };
}

function toPortableValue(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value.toDate === 'function') return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(toPortableValue);
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([, child]) => child !== undefined)
      .map(([key, child]) => [key, toPortableValue(child)]));
  }
  return value;
}

export function createBackupModule(ctx) {
  const {
    state,
    refs,
    createDoc,
    updateByPath,
    setDocByPath,
    createDocByPathIfMissing,
    listCollection,
    auditModule
  } = ctx;
  let preparedBackup = null;
  let preparedFileKey = '';

  function sanitizeDocs(rows) {
    return (rows || []).map((row) => toPortableValue(row));
  }

  function buildBackupObject() {
    const data = {
      products: sanitizeDocs(state.products),
      sales: sanitizeDocs(state.sales),
      sales_returns: sanitizeDocs(state.salesReturns),
      warranty_cases: sanitizeDocs(state.warrantyCases),
      service_orders: sanitizeDocs(state.serviceOrders),
      coupons: sanitizeDocs(state.coupons),
      deliveries: sanitizeDocs(state.deliveries),
      clients: sanitizeDocs(state.clients),
      inventory_movements: sanitizeDocs(state.inventoryMovements),
      cash_sessions: sanitizeDocs(state.cashSessions),
      system_state: (state.cashSessions || []).filter((session) => session.status === 'open').map((session) => {
        const registerId = String(session.cashRegisterId || 'main').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'main';
        return {
          id: registerId === 'main' ? 'cash_session_control' : `cash_session_control_${registerId}`,
          openSessionId: session.id,
          status: 'open'
        };
      }),
      accounts_receivable: sanitizeDocs(state.accountsReceivable),
      suppliers: sanitizeDocs(state.suppliers),
      accounts_payable: sanitizeDocs(state.accountsPayable),
      purchase_orders: sanitizeDocs(state.purchaseOrders),
      purchases: sanitizeDocs(state.purchases),
      settings: state.settings ? [toPortableValue(state.settings)] : []
    };
    return {
      format: 'gestao-v-backup',
      exportedAt: new Date().toISOString(),
      version: 2,
      excludedCollections: ['users', 'audit_logs'],
      data
    };
  }

  function downloadBackup() {
    const payload = buildBackupObject();
    const blob = new Blob(
      [JSON.stringify(payload, null, 2)],
      { type: 'application/json;charset=utf-8' }
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    link.href = url;
    link.download = `backup-gestao-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast('Backup exportado com sucesso.', 'success');
  }

  async function previewBackupFile(file) {
    if (!file) throw new Error('Selecione um arquivo JSON.');
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch (error) {
      throw new Error('O arquivo não contém um JSON válido.');
    }
    const validation = validateBackupObject(parsed);
    if (!validation.valid) {
      preparedBackup = null;
      preparedFileKey = '';
      return validation;
    }
    preparedBackup = parsed;
    preparedFileKey = `${file.name}:${file.size}:${file.lastModified}`;
    return validation;
  }

  async function importBackupFile(file) {
    if (!file) throw new Error('Nenhum arquivo selecionado.');
    const fileKey = `${file.name}:${file.size}:${file.lastModified}`;
    if (!preparedBackup || preparedFileKey !== fileKey) {
      const validation = await previewBackupFile(file);
      if (!validation.valid) throw new Error(validation.errors.join('\n'));
    }
    const validation = validateBackupObject(preparedBackup);
    if (!validation.valid) throw new Error(validation.errors.join('\n'));

    const refMap = {
      products: refs.products,
      deliveries: refs.deliveries,
      clients: refs.clients,
      cash_sessions: refs.cashSessions,
      accounts_receivable: refs.accountsReceivable,
      inventory_movements: refs.inventoryMovements,
      sales: refs.sales,
      sales_returns: refs.salesReturns,
      warranty_cases: refs.warrantyCases,
      service_orders: refs.serviceOrders,
      coupons: refs.coupons,
      settings: refs.settings,
      suppliers: refs.suppliers,
      accounts_payable: refs.accountsPayable,
      purchase_orders: refs.purchaseOrders,
      purchases: refs.purchases
    };
    let imported = 0;
    let skipped = 0;
    let collectionName = '';
    let currentLabel = '';
    try {
      for (collectionName of BACKUP_COLLECTIONS) {
        const docs = preparedBackup.data[collectionName] || [];
        for (let index = 0; index < docs.length; index += 1) {
          const docItem = docs[index];
          currentLabel = `${collectionName}[${index + 1}]${docItem.id ? ` (${docItem.id})` : ''}`;
          const clean = { ...docItem };
          delete clean.id;
          if (collectionName === 'system_state') {
            await setDocByPath(collectionName, docItem.id, clean);
          } else if (collectionName === 'settings') {
            const existing = (await listCollection('settings')).find((item) => item.scope === 'system');
            if (existing?.id) {
              await updateByPath('settings', existing.id, clean);
            } else if (docItem.id && setDocByPath) {
              await setDocByPath(collectionName, docItem.id, clean);
            } else {
              await createDoc(refMap.settings, clean);
            }
          } else if (docItem.id && CREATE_ONLY_COLLECTIONS.has(collectionName)) {
            const created = await createDocByPathIfMissing(collectionName, docItem.id, clean);
            if (created) imported += 1;
            else skipped += 1;
          } else if (docItem.id && setDocByPath) {
            await setDocByPath(collectionName, docItem.id, clean);
          } else {
            await createDoc(refMap[collectionName], clean);
          }
          if (!(docItem.id && CREATE_ONLY_COLLECTIONS.has(collectionName))) imported += 1;
        }
      }
    } catch (error) {
      throw new Error(`Importação interrompida em ${currentLabel}. ${imported} registro(s) foram aplicados; ${skipped} movimento(s) imutável(is) já existiam. ${error.message || 'Falha no Firestore.'}`);
    }

    await auditModule.log({
      module: 'backup',
      action: 'import',
      entityType: 'system',
      entityId: '',
      entityLabel: 'Backup JSON',
      description: 'Importação de backup executada.',
      metadata: { imported, skipped, version: preparedBackup.version }
    });
    preparedBackup = null;
    preparedFileKey = '';
    showToast(`Importação concluída: ${imported} registro(s), ${skipped} movimento(s) já existente(s).`, 'success');
    return { imported, skipped };
  }

  return {
    buildBackupObject,
    downloadBackup,
    previewBackupFile,
    importBackupFile
  };
}
