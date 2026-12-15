import { escapeHtml } from './ui.js';

export function createDashboardModule(ctx) {
  const { state, tabEls, currency, formatDateTime, navigateTo, hasPermission } = ctx;

  function canOpenTab(tab) {
    if (tab === 'cashier') return ['cashier', 'sales', 'settings'].some((area) => hasPermission?.(state.currentUser, area));
    return Boolean(hasPermission?.(state.currentUser, tab));
  }

  function renderSimpleList(items) {
    if (!items.length) {
      return '<div class="empty-state">Nada para exibir.</div>';
    }

    return `
      <div class="stack-list slim-list dashboard-list-scroll">
        ${items.map((text) => `
          <div class="list-item">
            <span>${escapeHtml(text)}</span>
          </div>
        `).join('')}
      </div>
    `;
  }

  function getLowStockProducts() {
    const threshold = Number(state.settings?.lowStockThreshold || 5);
    return (state.products || []).filter((item) => {
      return item.deleted !== true
        && item.status !== 'inativo'
        && Number(item.quantity || 0) <= threshold;
    });
  }

  function getTopSelling(limit = 5, days = 30) {
    const map = new Map();
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - Math.max(0, days - 1));

    (state.sales || [])
      .filter((sale) => {
        if (sale.deleted === true) return false;
        const saleDate = getSalesDate(sale.createdAt);
        return saleDate && saleDate >= start && saleDate <= now;
      })
      .forEach((sale) => {
        (sale.items || []).forEach((item) => {
          const key = String(item.productId || item.id || item.name || '').trim();
          if (!key) return;
          const current = map.get(key) || { productId: item.productId || item.id || '', name: item.name || 'Produto', qty: 0 };
          const returned = Number(sale.returnedQuantities?.[key] || 0);
          current.qty += Math.max(0, Number(item.quantity || 0) - returned);
          map.set(key, current);
        });
      });

    return [...map.values()]
      .sort((a, b) => b.qty - a.qty)
      .slice(0, limit);
  }

  function getLowSelling(limit = 5) {
    const sold = getTopSelling(9999);
    const soldMap = new Map(sold.map((item) => [item.productId || item.name, item.qty]));

    return (state.products || [])
      .filter((item) => item.deleted !== true && item.status !== 'inativo')
      .map((item) => ({ name: item.name, qty: soldMap.get(item.id) ?? soldMap.get(item.name) ?? 0 }))
      .sort((a, b) => a.qty - b.qty)
      .slice(0, limit);
  }

  function getSalesDate(dateLike) {
    const date = dateLike?.toDate ? dateLike.toDate() : new Date(dateLike || 0);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function isSameDay(a, b) {
    return a.getFullYear() === b.getFullYear()
      && a.getMonth() === b.getMonth()
      && a.getDate() === b.getDate();
  }

  function getTodaySales() {
    const today = new Date();

    return (state.sales || []).filter((sale) => {
      if (sale.deleted === true) return false;
      const saleDate = getSalesDate(sale.createdAt);
      return saleDate && isSameDay(saleDate, today);
    });
  }

  function getMonthSales() {
    const today = new Date();

    return (state.sales || []).filter((sale) => {
      if (sale.deleted === true) return false;
      const saleDate = getSalesDate(sale.createdAt);
      return saleDate
        && saleDate.getFullYear() === today.getFullYear()
        && saleDate.getMonth() === today.getMonth();
    });
  }

  function getOverdueReceivables() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return (state.accountsReceivable || []).filter((item) => {
      if (item.deleted === true || Number(item.openAmount || 0) <= 0 || !item.dueDate) return false;
      const dueDate = new Date(`${item.dueDate}T00:00:00`);
      return !Number.isNaN(dueDate.getTime()) && dueDate < today;
    });
  }

  function getOverduePayables() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return (state.accountsPayable || []).filter((item) => {
      if (item.deleted === true || Number(item.openAmount || 0) <= 0 || !item.dueDate) return false;
      const dueDate = new Date(`${item.dueDate}T00:00:00`);
      return !Number.isNaN(dueDate.getTime()) && dueDate < today;
    });
  }

  function getOverdueDeliveries() {
    const now = new Date();
    const terminal = new Set(['concluido', 'cancelado', 'cancelada', 'entregue']);
    return (state.deliveries || []).filter((item) => {
      const status = String(item.status || '').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (item.deleted === true || terminal.has(status)) return false;
      const due = item.scheduledAt?.toDate ? item.scheduledAt.toDate() : new Date(item.scheduledAt || item.scheduledDate || 0);
      return Number.isFinite(due.getTime()) && due.getTime() > 0 && due < now;
    });
  }

  function getTodayDeliveries() {
    const today = new Date();

    return (state.deliveries || []).filter((item) => {
      if (item.deleted === true) return false;
      if (['cancelada', 'cancelado'].includes(String(item.status || '').toLocaleLowerCase('pt-BR'))) return false;
      const raw = item.scheduledAt?.toDate ? item.scheduledAt.toDate() : new Date(item.scheduledAt || 0);
      return !Number.isNaN(raw.getTime()) && isSameDay(raw, today);
    });
  }

  function getPendingDeliveries() {
    const terminalStatuses = new Set(['concluido', 'cancelado', 'cancelada', 'entregue']);
    const normalizeStatus = (status) => String(status || '')
      .toLocaleLowerCase('pt-BR')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const timestamp = (item) => {
      const raw = item.scheduledAt?.toDate
        ? item.scheduledAt.toDate()
        : new Date(item.scheduledAt || item.scheduledDate || 0);
      return Number.isNaN(raw.getTime()) || !item.scheduledAt && !item.scheduledDate ? Number.MAX_SAFE_INTEGER : raw.getTime();
    };

    return (state.deliveries || [])
      .filter((item) => item.deleted !== true && !terminalStatuses.has(normalizeStatus(item.status)))
      .sort((a, b) => timestamp(a) - timestamp(b))
      .slice(0, 8);
  }

  function getLast7DaysSales() {
    const today = new Date();
    const result = [];

    for (let i = 6; i >= 0; i -= 1) {
      const day = new Date(today);
      day.setHours(0, 0, 0, 0);
      day.setDate(today.getDate() - i);

      const nextDay = new Date(day);
      nextDay.setDate(day.getDate() + 1);

      const total = (state.sales || []).reduce((sum, sale) => {
        if (sale.deleted === true) return sum;
        const saleDate = getSalesDate(sale.createdAt);
        if (!saleDate) return sum;
        return saleDate >= day && saleDate < nextDay ? sum + Math.max(0, Number(sale.total || 0) - Number(sale.returnedAmount || 0)) : sum;
      }, 0);

      result.push({
        label: day.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }),
        total
      });
    }

    return result;
  }

  function renderMiniChart(data) {
    const max = Math.max(...data.map((item) => item.total), 1);
    const highestIndex = data.findIndex((item) => item.total === max);

    function shortCurrency(value) {
      const amount = Number(value || 0);
      if (amount >= 1000) {
        return `R$ ${(amount / 1000).toFixed(1).replace('.', ',')}k`;
      }
      return amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    return `
      <div class="dashboard-sales-7d-chart">
        ${data.map((item, index) => {
          const height = item.total <= 0 ? 8 : Math.max(12, (item.total / max) * 180);
          const isHighest = index === highestIndex;
          const labelValue = shortCurrency(item.total);

          return `
            <div class="dashboard-sales-7d-col">
              <div class="dashboard-sales-7d-value ${isHighest ? 'is-highlight' : ''}">${labelValue}</div>
              <div class="dashboard-sales-7d-bar-wrap">
                <div class="dashboard-sales-7d-bar ${isHighest ? 'is-highlight' : ''}" style="height:${height}px;"></div>
              </div>
              <div class="dashboard-sales-7d-label">${item.label}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function render() {
    const todaySales = getTodaySales();
    const monthSales = getMonthSales();
    const todayDeliveries = getTodayDeliveries();
    const pendingDeliveries = getPendingDeliveries();
    const lowStock = getLowStockProducts();
    const topSelling = getTopSelling(8);
    const lowSelling = getLowSelling(8);
    const last7Days = getLast7DaysSales();
    const overdueReceivables = getOverdueReceivables();
    const overduePayables = getOverduePayables();
    const overdueDeliveries = getOverdueDeliveries();
    const openCashSessions = (state.cashSessions || []).filter((session) => session.status === 'open');
    const activeProducts = (state.products || []).filter((product) => product.deleted !== true && product.status !== 'inativo');
    const stockProducts = (state.products || []).filter((product) => product.deleted !== true);
    const stockAtCost = stockProducts.reduce((sum, product) => sum + Number(product.quantity || 0) * Number(product.costPrice || 0), 0);
    const stockCostCoverage = stockProducts.filter((product) => Number(product.costPrice || 0) > 0).length;

    const netSaleTotal = (rows) => rows.reduce((sum, sale) => sum + Math.max(0, Number(sale.total || 0) - Number(sale.returnedAmount || 0)), 0);
    const todaySalesTotal = netSaleTotal(todaySales);
    const monthSalesTotal = netSaleTotal(monthSales);
    const averageTicket = todaySales.length ? todaySalesTotal / todaySales.length : 0;

    tabEls.dashboard.innerHTML = `
      <div class="section-stack">
        <div class="table-card dashboard-actions-card">
          <div class="section-header"><div><h2>Pendências para resolver</h2><p class="muted">Atalhos levam direto ao módulo responsável.</p></div></div>
          <div class="inline-row dashboard-action-list">
            ${canOpenTab('products') ? `<button class="btn btn-secondary" type="button" data-dashboard-go="products">Estoque baixo · ${lowStock.length}</button>` : ''}
            ${canOpenTab('clients') ? `<button class="btn btn-secondary" type="button" data-dashboard-go="clients">Contas a receber vencidas · ${overdueReceivables.length}</button>` : ''}
            ${canOpenTab('payables') ? `<button class="btn btn-secondary" type="button" data-dashboard-go="payables">Contas a pagar vencidas · ${overduePayables.length}</button>` : ''}
            ${canOpenTab('deliveries') ? `<button class="btn btn-secondary" type="button" data-dashboard-go="deliveries">Entregas atrasadas · ${overdueDeliveries.length}</button>` : ''}
            ${canOpenTab('cashier') ? `<button class="btn btn-secondary" type="button" data-dashboard-go="cashier">Caixas abertos · ${openCashSessions.length}</button>` : ''}
          </div>
        </div>

        <div class="cards-grid">
          <div class="metric-card">
            <span>Faturamento hoje</span>
            <strong>${currency(todaySalesTotal)}</strong>
            <small>${todaySales.length} venda(s) · líquido de devoluções</small>
          </div>

          <div class="metric-card">
            <span>Faturamento no mês</span>
            <strong>${currency(monthSalesTotal)}</strong>
            <small>${monthSales.length} venda(s) · líquido de devoluções</small>
          </div>

          <div class="metric-card">
            <span>Ticket médio hoje</span>
            <strong>${currency(averageTicket)}</strong>
            <small>Faturamento do dia ÷ vendas</small>
          </div>

          <div class="metric-card">
            <span>Entregas hoje</span>
            <strong>${todayDeliveries.length}</strong>
            <small>Agendadas para a data local</small>
          </div>

          <div class="metric-card">
            <span>Estoque baixo</span>
            <strong>${lowStock.length}</strong>
            <small>Limite configurado: ${Number(state.settings?.lowStockThreshold || 5)} un.</small>
          </div>

          <div class="metric-card">
            <span>Contas vencidas</span>
            <strong>${overdueReceivables.length}</strong>
            <small>Recebimentos em aberto após vencimento</small>
          </div>

          <div class="metric-card">
            <span>Estoque a custo</span>
            <strong>${currency(stockAtCost)}</strong>
            <small>Custo declarado em ${stockCostCoverage}/${stockProducts.length} produto(s)</small>
          </div>
        </div>

        <div class="table-card">
          <div class="section-header">
            <h2>Vendas dos últimos 7 dias</h2>
            <span class="muted">Por data da venda · últimos 7 dias</span>
          </div>
          ${renderMiniChart(last7Days)}
        </div>

        <div class="dashboard-card-grid">
          <div class="table-card">
            <div class="section-header">
              <h2>Produtos com estoque baixo</h2>
              <span class="muted">${lowStock.length} item(ns)</span>
            </div>

            <div class="dashboard-list-scroll">
              ${lowStock.length
                ? `
                  <div class="stack-list slim-list">
                    ${lowStock.map((item) => `
                      <div class="list-item">
                        <strong>${escapeHtml(item.name || '-')}</strong>
                        <span>Estoque atual: ${Number(item.quantity || 0)}</span>
                      </div>
                    `).join('')}
                  </div>
                `
                : '<div class="empty-state">Nenhum produto em estoque baixo.</div>'
              }
            </div>
          </div>

          <div class="table-card">
            <div class="section-header">
              <h2>Entregas pendentes</h2>
              <span class="muted">${pendingDeliveries.length} item(ns)</span>
            </div>

            <div class="dashboard-list-scroll">
              ${pendingDeliveries.length
                ? `
                  <div class="stack-list slim-list">
                    ${pendingDeliveries.map((item) => `
                      <div class="list-item">
                        <strong>${escapeHtml(item.customerName || 'Cliente')}</strong>
                        <span>${escapeHtml(item.status || '-')} · ${item.scheduledAt ? formatDateTime(item.scheduledAt) : escapeHtml(item.scheduledDate || '-')}</span>
                      </div>
                    `).join('')}
                  </div>
                `
                : '<div class="empty-state">Nenhuma entrega pendente.</div>'
              }
            </div>
          </div>

          <div class="table-card">
            <div class="section-header">
              <h2>Mais vendidos (30 dias)</h2>
              <span class="muted">${topSelling.length} item(ns)</span>
            </div>
            ${renderSimpleList(topSelling.map((item) => `${item.name} · ${item.qty} un.`))}
          </div>

          <div class="table-card">
            <div class="section-header">
              <h2>Menor giro (30 dias)</h2>
              <span class="muted">${lowSelling.length} item(ns)</span>
            </div>
            ${renderSimpleList(lowSelling.map((item) => `${item.name} · ${item.qty} un.`))}
          </div>
        </div>
      </div>
    `;

    tabEls.dashboard.querySelectorAll('[data-dashboard-go]').forEach((button) => {
      button.addEventListener('click', () => navigateTo?.(button.dataset.dashboardGo));
    });
  }

  return {
    render,
    getLowStockProducts
  };
}
