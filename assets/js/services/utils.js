export const ROLES = ['Administrador', 'Gerente', 'Operador'];

export const ACCESS_LEVELS = ['master', 'admin', 'manager', 'operator'];

export const AREAS = [
  'Geral',
  'Caixa',
  'Vendas',
  'Cupons',
  'Estoque',
  'Financeiro',
  'Clientes',
  'Fornecedores',
  'Compras',
  'Entregas',
  'Relatórios',
  'Usuários',
  'Configurações'
];

export const paymentMethods = [
  'Dinheiro',
  'Pix',
  'Cartão de Débito',
  'Cartão de Crédito',
  'Boleto',
  'Transferência'
];

export const deliveryStatuses = [
  'Pendente',
  'Em preparo',
  'Saiu para entrega',
  'Entregue',
  'Cancelada'
];

const MODULE_OPTIONS = [
  'dashboard',
  'cashier',
  'sales',
  'service_orders',
  'coupons',
  'products',
  'reports',
  'deliveries',
  'clients',
  'suppliers',
  'purchases',
  'payables',
  'users',
  'settings'
];

export function currency(value) {
  return Number(value || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });
}

export function toNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }

  let normalized = String(value ?? '').trim().replace(/[^\d,.-]/g, '');
  if (!normalized) return 0;

  const negative = normalized.startsWith('-');
  normalized = negative ? normalized.slice(1) : normalized;
  if (normalized.includes('-')) return 0;
  if (!normalized || !/^\d[\d.,]*$/.test(normalized)) return 0;

  const hasComma = normalized.includes(',');
  const hasDot = normalized.includes('.');
  let integer = normalized;
  let fraction = '';

  if (hasComma && hasDot) {
    const decimalSeparator = normalized.lastIndexOf(',') > normalized.lastIndexOf('.') ? ',' : '.';
    const groupingSeparator = decimalSeparator === ',' ? '.' : ',';
    const decimalIndex = normalized.lastIndexOf(decimalSeparator);
    const rawInteger = normalized.slice(0, decimalIndex);
    fraction = normalized.slice(decimalIndex + 1);
    const groupedIntegerPattern = new RegExp(`^\\d{1,3}(?:\\${groupingSeparator}\\d{3})+$`);
    if (fraction && !/^\d+$/.test(fraction)) return 0;
    if (rawInteger.includes(groupingSeparator)) {
      if (!groupedIntegerPattern.test(rawInteger)) return 0;
      integer = rawInteger.split(groupingSeparator).join('');
    } else {
      if (!/^\d+$/.test(rawInteger)) return 0;
      integer = rawInteger;
    }
  } else if (hasComma || hasDot) {
    const separator = hasComma ? ',' : '.';
    const parts = normalized.split(separator);
    if (parts.length === 2) {
      [integer, fraction] = parts;
      if (!/^\d+$/.test(integer) || (fraction && !/^\d+$/.test(fraction))) return 0;
    } else {
      const groupedPattern = new RegExp(`^\\d{1,3}(?:\\${separator}\\d{3})+$`);
      if (!groupedPattern.test(normalized)) return 0;
      integer = parts.join('');
    }
  } else if (!/^\d+$/.test(normalized)) {
    return 0;
  }

  const parsed = Number(`${negative ? '-' : ''}${integer || '0'}${fraction ? `.${fraction}` : ''}`);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatDate(value) {
  if (!value) return '-';

  if (value?.toDate && typeof value.toDate === 'function') {
    return value.toDate().toLocaleDateString('pt-BR');
  }

  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString('pt-BR');
  }

  return String(value);
}

export function formatDateTime(value) {
  if (!value) return '-';

  if (value?.toDate && typeof value.toDate === 'function') {
    return value.toDate().toLocaleString('pt-BR');
  }

  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleString('pt-BR');
  }

  return String(value);
}

export function timestampFromDateTime(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function canImportBackup(user) {
  return String(user?.accessLevel || '') === 'master';
}

export function isAdmin(user) {
  const level = String(user?.accessLevel || '');
  return user?.active !== false && user?.deleted !== true && (level === 'master' || level === 'admin');
}

export function canAssignAccessLevel(currentUser, targetAccessLevel) {
  const actorLevel = String(currentUser?.accessLevel || '');
  const targetLevel = String(targetAccessLevel || '');

  if (actorLevel === 'master') {
    return true;
  }

  if (actorLevel === 'admin') {
    return ['manager', 'operator'].includes(targetLevel);
  }

  return false;
}

export function canEditTargetUser(currentUser, targetUser) {
  const actorLevel = String(currentUser?.accessLevel || '');
  const targetLevel = String(targetUser?.accessLevel || '');

  if (actorLevel === 'master') {
    return true;
  }

  if (actorLevel === 'admin') {
    return targetLevel !== 'master' && targetLevel !== 'admin';
  }

  return false;
}

export function canInactivateTargetUser(currentUser, targetUser) {
  return canEditTargetUser(currentUser, targetUser);
}

export function ensurePermissionsByRole(role, accessLevel) {
  const normalizedLevel = String(accessLevel || 'operator');
  const normalizedRole = String(role || '').toLowerCase();

  if (normalizedLevel === 'master') {
    return [...MODULE_OPTIONS];
  }

  if (normalizedLevel === 'admin') {
    return [
      'dashboard',
      'sales',
      'coupons',
      'products',
      'reports',
      'deliveries',
      'clients',
      'suppliers',
      'purchases',
      'payables',
      'users',
      'settings'
    ];
  }

  if (normalizedLevel === 'manager') {
    return [
      'dashboard',
      'sales',
      'coupons',
      'products',
      'reports',
      'deliveries',
      'clients',
      'suppliers',
      'purchases',
      'payables',
      'settings'
    ];
  }

  if (normalizedRole.includes('finance')) {
    return ['dashboard', 'reports', 'clients', 'payables'];
  }

  if (normalizedRole.includes('estoque')) {
    return ['dashboard', 'products', 'suppliers', 'purchases'];
  }

  return ['dashboard', 'sales', 'products', 'deliveries', 'clients'];
}

export function hasPermission(user, area) {
  if (!user || user.active === false || user.deleted === true) {
    return false;
  }

  if (String(user.accessLevel || '') === 'master') {
    return true;
  }

  const permissions = Array.isArray(user.permissions) ? user.permissions : [];
  return permissions.includes(area);
}
