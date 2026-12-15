import { escapeHtml, showToast, bindSubmitGuard } from './ui.js';

const SERVICE_ORDER_STATUSES = [
  'Recebida',
  'Em diagnóstico',
  'Aguardando aprovação',
  'Aguardando peça',
  'Em execução',
  'Pronta',
  'Entregue',
  'Cancelada'
];

const SERVICE_ORDER_BRANCHES = [
  { value: 'informatica', label: 'Assistência de informática e computadores' },
  { value: 'celulares', label: 'Manutenção de celulares' },
  { value: 'impressoras', label: 'Manutenção de impressoras' },
  { value: 'refrigeracao', label: 'Refrigeração e ar-condicionado' },
  { value: 'eletrodomesticos', label: 'Eletrodomésticos' },
  { value: 'automotiva', label: 'Manutenção automotiva' },
  { value: 'outros', label: 'Outro ramo de assistência' }
];

const PRIORITIES = ['Normal', 'Alta', 'Urgente'];
const CLOSED_STATUSES = new Set(['Entregue', 'Cancelada']);
const EDIT_FIELD_LABELS = {
  customerId: 'cliente vinculado',
  customerName: 'cliente',
  customerPhone: 'telefone',
  deviceType: 'equipamento',
  brand: 'marca',
  model: 'modelo',
  serialNumber: 'número de série / IMEI',
  accessories: 'acessórios',
  reportedProblem: 'problema informado',
  initialCondition: 'condição de entrada',
  diagnosis: 'diagnóstico',
  servicePerformed: 'serviço realizado',
  partsUsed: 'peças e materiais',
  estimateAmount: 'orçamento',
  finalAmount: 'valor final',
  expectedDate: 'previsão',
  technicianName: 'técnico responsável',
  priority: 'prioridade',
  status: 'status'
};

function normalize(value) {
  return String(value || '')
    .trim()
    .toLocaleLowerCase('pt-BR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function getOrderNumber(order) {
  const saved = String(order?.orderNumber || '').trim();
  if (saved) return saved.toUpperCase();
  return `OS-${String(order?.id || '').slice(0, 8).toUpperCase()}`;
}

function isValidMoneyInput(value) {
  const normalized = String(value || '').trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
  return !normalized || /^(?:\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{0,2})?$/.test(normalized);
}

export function createServiceOrdersModule(ctx) {
  const {
    state,
    tabEls,
    refs,
    createDoc,
    updateByPath,
    formatDateTime,
    currency,
    toNumber,
    hasPermission,
    auditModule
  } = ctx;

  let filters = { query: '', status: '' };
  let isSaving = false;

  function getBranchLabel() {
    const branch = state.settings?.serviceOrdersBranch || 'informatica';
    if (branch === 'outros') {
      return String(state.settings?.serviceOrdersBranchCustom || '').trim() || 'Outro ramo de assistência';
    }
    return SERVICE_ORDER_BRANCHES.find((item) => item.value === branch)?.label || SERVICE_ORDER_BRANCHES[0].label;
  }

  function getRows() {
    const query = normalize(filters.query);
    return (state.serviceOrders || [])
      .filter((order) => {
        const searchable = normalize([
          getOrderNumber(order),
          order.customerName,
          order.customerPhone,
          order.deviceType,
          order.brand,
          order.model,
          order.serialNumber,
          order.reportedProblem,
          order.technicianName
        ].join(' '));
        return (!query || searchable.includes(query))
          && (!filters.status || order.status === filters.status);
      })
      .sort((a, b) => {
        const dateA = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : new Date(a.createdAt || 0).getTime();
        const dateB = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : new Date(b.createdAt || 0).getTime();
        return dateB - dateA;
      });
  }

  function getCounts() {
    const orders = state.serviceOrders || [];
    return {
      total: orders.length,
      open: orders.filter((order) => !CLOSED_STATUSES.has(order.status)).length,
      waiting: orders.filter((order) => ['Aguardando aprovação', 'Aguardando peça'].includes(order.status)).length,
      ready: orders.filter((order) => order.status === 'Pronta').length
    };
  }

  function render() {
    const root = tabEls.service_orders;
    if (!root) return;
    if (!hasPermission(state.currentUser, 'service_orders')) {
      root.innerHTML = '<div class="panel">Você não possui acesso a este módulo.</div>';
      return;
    }

    const rows = getRows();
    const counts = getCounts();
    root.innerHTML = `
      <div class="section-stack service-orders-page">
        <div class="cards-grid">
          <div class="metric-card"><span>Total de OS</span><strong>${counts.total}</strong></div>
          <div class="metric-card"><span>Em andamento</span><strong>${counts.open}</strong></div>
          <div class="metric-card"><span>Aguardando</span><strong>${counts.waiting}</strong></div>
          <div class="metric-card"><span>Prontas para retirada</span><strong>${counts.ready}</strong></div>
        </div>

        <section class="panel">
          <div class="section-header service-orders-heading">
            <div><h2>Ordens de serviço</h2><span class="muted">${escapeHtml(getBranchLabel())} · registros sincronizados entre os acessos desta instalação.</span></div>
            <button class="btn btn-primary" type="button" id="service-order-new">Nova ordem de serviço</button>
          </div>
          <div class="search-row service-orders-filters">
            <input id="service-order-query" type="search" placeholder="Buscar OS, cliente, equipamento ou série" value="${escapeHtml(filters.query)}" />
            <select id="service-order-status" aria-label="Filtrar ordens por status">
              <option value="">Todos os status</option>
              ${SERVICE_ORDER_STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${filters.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}
            </select>
            <button class="btn btn-secondary" type="button" id="service-order-filter">Filtrar</button>
            <button class="btn btn-secondary" type="button" id="service-order-filter-clear">Limpar</button>
            <span class="muted">${rows.length} resultado(s)</span>
          </div>

          <div class="table-wrap service-orders-table-wrap" style="margin-top:14px;">
            <table>
              <thead><tr><th>Ordem</th><th>Cliente</th><th>Equipamento</th><th>Problema informado</th><th>Previsão</th><th>Orçamento</th><th>Status</th><th>Ações</th></tr></thead>
              <tbody>
                ${rows.map((order) => `
                  <tr>
                    <td><strong>${escapeHtml(getOrderNumber(order))}</strong><div class="muted">${escapeHtml(formatDateTime(order.createdAt))}</div></td>
                    <td>${escapeHtml(order.customerName || 'Cliente não informado')}<div class="muted">${escapeHtml(order.customerPhone || '')}</div></td>
                    <td>${escapeHtml([order.deviceType, order.brand, order.model].filter(Boolean).join(' · ') || 'Equipamento')}<div class="muted">Série: ${escapeHtml(order.serialNumber || 'não informada')}</div></td>
                    <td><details><summary>Ver descrição</summary><span class="muted">${escapeHtml(order.reportedProblem || 'Sem descrição.')}</span></details></td>
                    <td>${escapeHtml(order.expectedDate ? new Date(`${order.expectedDate}T00:00:00`).toLocaleDateString('pt-BR') : 'Sem previsão')}</td>
                    <td>${currency(Number(order.estimateAmount || 0))}<div class="muted">${Number(order.finalAmount || 0) > 0 ? `Final: ${currency(Number(order.finalAmount))}` : 'Sem valor final'}</div></td>
                    <td><span class="service-order-status status-${normalize(order.status).replace(/\s+/g, '-')}">${escapeHtml(order.status || 'Recebida')}</span><div class="muted">${escapeHtml(order.priority || 'Normal')}</div></td>
                    <td><button class="btn btn-secondary" type="button" data-service-order-edit="${escapeHtml(order.id)}">Abrir / editar</button></td>
                  </tr>
                `).join('') || '<tr><td colspan="8"><div class="empty-state">Nenhuma ordem encontrada. Crie a primeira OS para começar.</div></td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;

    root.querySelector('#service-order-new')?.addEventListener('click', () => openForm());
    root.querySelector('#service-order-filter')?.addEventListener('click', () => {
      filters.query = root.querySelector('#service-order-query')?.value || '';
      filters.status = root.querySelector('#service-order-status')?.value || '';
      render();
    });
    root.querySelector('#service-order-filter-clear')?.addEventListener('click', () => {
      filters = { query: '', status: '' };
      render();
    });
    root.querySelectorAll('[data-service-order-edit]').forEach((button) => {
      button.addEventListener('click', () => openForm(button.dataset.serviceOrderEdit));
    });
  }

  function renderHistory(order) {
    const history = Array.isArray(order?.history) ? [...order.history].reverse() : [];
    if (!history.length) return '<p class="muted">Sem movimentações registradas.</p>';
    return `<ol class="service-order-history">${history.map((entry) => `
      <li><strong>${escapeHtml(entry.status || 'Atualização')}</strong><span>${escapeHtml(entry.note || '')}</span><small>${escapeHtml(entry.byName || 'Equipe')} · ${escapeHtml(formatDateTime(entry.at))}</small></li>
    `).join('')}</ol>`;
  }

  function openForm(orderId = '') {
    const order = (state.serviceOrders || []).find((item) => item.id === orderId) || null;
    const modalRoot = document.getElementById('modal-root');
    if (!modalRoot) return;
    const clients = (state.clients || []).filter((client) => client.deleted !== true && client.active !== false);
    const customerOptionExists = clients.some((client) => client.id === order?.customerId);
    const customerOptions = clients.map((client) => `<option value="${escapeHtml(client.id)}" ${client.id === order?.customerId ? 'selected' : ''}>${escapeHtml(client.name || 'Cliente')} · ${escapeHtml(client.phone || 'sem telefone')}</option>`).join('');
    const status = order?.status || 'Recebida';

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="service-order-modal-backdrop">
        <section class="modal-card form-modal-card service-order-modal" role="dialog" aria-modal="true" aria-labelledby="service-order-modal-title">
          <div class="section-header"><div><h2 id="service-order-modal-title">${order ? `Editar ${escapeHtml(getOrderNumber(order))}` : 'Nova ordem de serviço'}</h2><span class="muted">${escapeHtml(getBranchLabel())}</span></div><button class="btn btn-secondary" type="button" id="service-order-close">Fechar</button></div>
          <form id="service-order-form" class="form-grid mobile-optimized">
            <label>Vincular cliente cadastrado
              <select name="customerId" id="service-order-customer">
                <option value="">Cliente avulso / preencher abaixo</option>
                ${!customerOptionExists && order?.customerId ? `<option value="${escapeHtml(order.customerId)}" selected>${escapeHtml(order.customerName || 'Cliente cadastrado')}</option>` : ''}
                ${customerOptions}
              </select>
            </label>
            <label>Nome do cliente <input name="customerName" value="${escapeHtml(order?.customerName || '')}" required maxlength="160" /></label>
            <label>Telefone / WhatsApp <input name="customerPhone" value="${escapeHtml(order?.customerPhone || '')}" inputmode="tel" maxlength="40" /></label>
            <label>Tipo de equipamento <input name="deviceType" placeholder="Ex.: notebook, celular, impressora, ar-condicionado" value="${escapeHtml(order?.deviceType || '')}" required maxlength="120" /></label>
            <label>Marca <input name="brand" value="${escapeHtml(order?.brand || '')}" maxlength="100" /></label>
            <label>Modelo <input name="model" value="${escapeHtml(order?.model || '')}" maxlength="120" /></label>
            <label>Número de série / IMEI <input name="serialNumber" value="${escapeHtml(order?.serialNumber || '')}" maxlength="120" /></label>
            <label>Acessórios recebidos <input name="accessories" placeholder="Ex.: fonte, cabo, capa" value="${escapeHtml(order?.accessories || '')}" maxlength="240" /></label>
            <label style="grid-column:1 / -1;">Problema informado pelo cliente <textarea name="reportedProblem" required maxlength="2000">${escapeHtml(order?.reportedProblem || '')}</textarea></label>
            <label style="grid-column:1 / -1;">Condição do equipamento na entrada <textarea name="initialCondition" maxlength="1200">${escapeHtml(order?.initialCondition || '')}</textarea></label>
            <label>Diagnóstico técnico <textarea name="diagnosis" maxlength="2000">${escapeHtml(order?.diagnosis || '')}</textarea></label>
            <label>Serviço realizado / recomendado <textarea name="servicePerformed" maxlength="2000">${escapeHtml(order?.servicePerformed || '')}</textarea></label>
            <label>Peças e materiais <textarea name="partsUsed" maxlength="1200">${escapeHtml(order?.partsUsed || '')}</textarea></label>
            <label>Orçamento estimado (R$) <input name="estimateAmount" inputmode="decimal" value="${escapeHtml(String(order?.estimateAmount ?? ''))}" placeholder="0,00" /></label>
            <label>Valor final (R$) <input name="finalAmount" inputmode="decimal" value="${escapeHtml(String(order?.finalAmount ?? ''))}" placeholder="0,00" /></label>
            <label>Previsão de conclusão <input name="expectedDate" type="date" value="${escapeHtml(order?.expectedDate || '')}" /></label>
            <label>Técnico responsável <input name="technicianName" value="${escapeHtml(order?.technicianName || state.currentUser?.fullName || '')}" maxlength="120" /></label>
            <label>Prioridade <select name="priority">${PRIORITIES.map((priority) => `<option value="${priority}" ${(order?.priority || 'Normal') === priority ? 'selected' : ''}>${priority}</option>`).join('')}</select></label>
            <label>Status <select name="status">${SERVICE_ORDER_STATUSES.map((item) => `<option value="${escapeHtml(item)}" ${status === item ? 'selected' : ''}>${escapeHtml(item)}</option>`).join('')}</select></label>
            ${order ? `<div class="table-card service-order-history-card" style="grid-column:1 / -1;"><h3>Histórico desta OS</h3>${renderHistory(order)}</div>` : ''}
            <div class="form-actions" style="grid-column:1 / -1;"><button class="btn btn-primary" type="submit">${order ? 'Salvar alterações' : 'Criar ordem de serviço'}</button><button class="btn btn-secondary" type="button" id="service-order-cancel">Cancelar</button></div>
          </form>
        </section>
      </div>
    `;

    const close = () => { modalRoot.innerHTML = ''; };
    modalRoot.querySelector('#service-order-close')?.addEventListener('click', close);
    modalRoot.querySelector('#service-order-cancel')?.addEventListener('click', close);
    modalRoot.querySelector('#service-order-modal-backdrop')?.addEventListener('click', (event) => {
      if (event.target.id === 'service-order-modal-backdrop') close();
    });
    modalRoot.querySelector('#service-order-customer')?.addEventListener('change', (event) => {
      const client = clients.find((item) => item.id === event.currentTarget.value);
      const form = modalRoot.querySelector('#service-order-form');
      if (!client || !form) return;
      form.elements.customerName.value = client.name || '';
      form.elements.customerPhone.value = client.phone || '';
    });
    bindSubmitGuard(modalRoot.querySelector('#service-order-form'), async () => {
      try {
        const saved = await saveOrder(modalRoot.querySelector('#service-order-form'), order);
        if (saved) close();
      } catch (error) {
        alert(error.message || 'Não foi possível salvar a ordem de serviço.');
      }
    }, { busyLabel: order ? 'Salvando...' : 'Criando...' });
  }

  async function saveOrder(form, currentOrder) {
    if (isSaving || !form) return false;
    isSaving = true;
    try {
      const values = Object.fromEntries(new FormData(form).entries());
      const customerName = String(values.customerName || '').trim();
      const deviceType = String(values.deviceType || '').trim();
      const reportedProblem = String(values.reportedProblem || '').trim();
      if (!customerName || !deviceType || !reportedProblem) {
        alert('Informe o cliente, o tipo de equipamento e o problema relatado.');
        return false;
      }

      const numericFields = ['estimateAmount', 'finalAmount'];
      if (numericFields.some((field) => !isValidMoneyInput(values[field]))) {
        alert('Informe o orçamento e o valor final com números válidos, usando vírgula ou ponto nos centavos.');
        return false;
      }
      const amounts = Object.fromEntries(numericFields.map((field) => [field, toNumber(values[field] || 0)]));
      if (Object.values(amounts).some((amount) => !Number.isFinite(amount) || amount < 0)) {
        alert('Os valores do orçamento precisam ser iguais ou maiores que zero.');
        return false;
      }
      const status = SERVICE_ORDER_STATUSES.includes(values.status) ? values.status : 'Recebida';
      const technicianName = String(values.technicianName || '').trim();
      const payload = {
        customerId: String(values.customerId || ''),
        customerName,
        customerPhone: String(values.customerPhone || '').trim(),
        branch: currentOrder?.branch || state.settings?.serviceOrdersBranch || 'informatica',
        branchLabel: currentOrder?.branchLabel || getBranchLabel(),
        deviceType,
        brand: String(values.brand || '').trim(),
        model: String(values.model || '').trim(),
        serialNumber: String(values.serialNumber || '').trim(),
        accessories: String(values.accessories || '').trim(),
        reportedProblem,
        initialCondition: String(values.initialCondition || '').trim(),
        diagnosis: String(values.diagnosis || '').trim(),
        servicePerformed: String(values.servicePerformed || '').trim(),
        partsUsed: String(values.partsUsed || '').trim(),
        estimateAmount: amounts.estimateAmount,
        finalAmount: amounts.finalAmount,
        expectedDate: String(values.expectedDate || ''),
        technicianName,
        priority: PRIORITIES.includes(values.priority) ? values.priority : 'Normal',
        status
      };
      const actor = {
        byId: state.currentUser?.uid || '',
        byName: state.currentUser?.fullName || state.currentUser?.email || 'Equipe'
      };

      if (currentOrder) {
        const trackedFields = [
          'customerId', 'customerName', 'customerPhone', 'deviceType', 'brand', 'model', 'serialNumber',
          'accessories', 'reportedProblem', 'initialCondition', 'diagnosis', 'servicePerformed',
          'partsUsed', 'estimateAmount', 'finalAmount', 'expectedDate', 'technicianName', 'priority', 'status'
        ];
        const changed = trackedFields.filter((field) => String(currentOrder[field] ?? '') !== String(payload[field] ?? ''));
        if (!changed.length) {
          showToast('Nenhuma alteração para salvar.', 'info');
          return true;
        }
        const changedLabels = changed.map((field) => EDIT_FIELD_LABELS[field] || field);
        const note = changed.includes('status')
          ? `Status alterado de ${currentOrder.status || 'Recebida'} para ${status}. Campos atualizados: ${changedLabels.join(', ')}.`
          : `Campos atualizados: ${changedLabels.join(', ')}.`;
        const history = [...(Array.isArray(currentOrder.history) ? currentOrder.history : []), {
          status,
          note,
          at: new Date(),
          ...actor
        }].slice(-100);
        await updateByPath('service_orders', currentOrder.id, { ...payload, history });
        state.serviceOrders = (state.serviceOrders || []).map((item) => item.id === currentOrder.id
          ? { ...item, ...payload, history, updatedAt: new Date() }
          : item);
        await logAudit('update', currentOrder.id, getOrderNumber(currentOrder), `OS atualizada. ${note}`);
        showToast(`${getOrderNumber(currentOrder)} atualizada.`, 'success');
      } else {
        const history = [{ status, note: 'Ordem de serviço criada.', at: new Date(), ...actor }];
        const id = await createDoc(refs.serviceOrders, {
          ...payload,
          history,
          createdById: actor.byId,
          createdByName: actor.byName
        });
        const created = { id, ...payload, history, createdAt: new Date(), updatedAt: new Date() };
        state.serviceOrders = [created, ...(state.serviceOrders || [])];
        await logAudit('create', id, getOrderNumber(created), `OS aberta para ${customerName}.`);
        showToast(`${getOrderNumber(created)} criada com sucesso.`, 'success');
      }
      render();
      return true;
    } finally {
      isSaving = false;
    }
  }

  async function logAudit(action, id, label, description) {
    try {
      await auditModule?.log?.({
        module: 'service_orders',
        action,
        entityType: 'service_order',
        entityId: id,
        entityLabel: label,
        description
      });
    } catch (error) {
      console.warn('Não foi possível registrar a auditoria da ordem de serviço:', error);
    }
  }

  return { render };
}
