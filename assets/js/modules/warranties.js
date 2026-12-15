import { escapeHtml, renderBlocked, showToast } from './ui.js';

const WARRANTY_STATUSES = [
  'Aberto',
  'Em análise',
  'Aguardando fornecedor',
  'Aguardando cliente',
  'Resolvido',
  'Negado'
];

export function createWarrantiesModule(ctx) {
  const { state, tabEls, updateByPath, formatDateTime, hasPermission, auditModule } = ctx;
  let filters = { query: '', status: '' };

  function getRows() {
    const query = filters.query.trim().toLocaleLowerCase('pt-BR');
    return (state.warrantyCases || [])
      .filter((item) => {
        const haystack = [
          item.id,
          item.customerName,
          item.productName,
          item.issue,
          item.saleId
        ].join(' ').toLocaleLowerCase('pt-BR');
        return (!query || haystack.includes(query))
          && (!filters.status || item.status === filters.status);
      })
      .sort((a, b) => {
        const dateA = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : new Date(a.createdAt || 0).getTime();
        const dateB = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : new Date(b.createdAt || 0).getTime();
        return dateB - dateA;
      });
  }

  function getCounts() {
    const rows = state.warrantyCases || [];
    return {
      total: rows.length,
      open: rows.filter((item) => !['Resolvido', 'Negado'].includes(item.status)).length,
      waiting: rows.filter((item) => ['Aguardando fornecedor', 'Aguardando cliente'].includes(item.status)).length,
      closed: rows.filter((item) => ['Resolvido', 'Negado'].includes(item.status)).length
    };
  }

  function render() {
    const root = tabEls.warranties;
    if (!root) return;
    if (!hasPermission(state.currentUser, 'warranties')) {
      root.innerHTML = renderBlocked();
      return;
    }

    const rows = getRows();
    const counts = getCounts();
    root.innerHTML = `
      <div class="section-stack">
        <div class="cards-grid">
          <div class="metric-card"><span>Protocolos</span><strong>${counts.total}</strong></div>
          <div class="metric-card"><span>Em andamento</span><strong>${counts.open}</strong></div>
          <div class="metric-card"><span>Aguardando retorno</span><strong>${counts.waiting}</strong></div>
          <div class="metric-card"><span>Concluídos</span><strong>${counts.closed}</strong></div>
        </div>

        <section class="panel">
          <div class="section-header">
            <div><h2>Garantias e assistência</h2><span class="muted">Consulte protocolos e atualize o andamento sem abrir o histórico de vendas.</span></div>
            <span class="muted">${rows.length} resultado(s)</span>
          </div>
          <div class="search-row" style="flex-wrap:wrap;">
            <input id="warranty-filter-query" type="search" placeholder="Buscar protocolo, cliente, produto ou relato" value="${escapeHtml(filters.query)}" />
            <select id="warranty-filter-status" aria-label="Filtrar por status">
              <option value="">Todos os status</option>
              ${WARRANTY_STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${filters.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}
            </select>
            <button class="btn btn-secondary" id="warranty-filter-apply" type="button">Filtrar</button>
            <button class="btn btn-secondary" id="warranty-filter-clear" type="button">Limpar</button>
          </div>

          <div class="table-wrap" style="margin-top:14px;">
            <table>
              <thead><tr><th>Protocolo</th><th>Cliente</th><th>Produto</th><th>Relato</th><th>Validade</th><th>Abertura</th><th>Status</th><th>Ação</th></tr></thead>
              <tbody>
                ${rows.map((item) => `
                  <tr>
                    <td title="${escapeHtml(item.id)}">${escapeHtml(String(item.id || '').slice(0, 8) || '-')}</td>
                    <td>${escapeHtml(item.customerName || 'Balcão')}</td>
                    <td>${escapeHtml(item.productName || 'Produto')}</td>
                    <td><details><summary>Ver relato</summary><span class="muted">${escapeHtml(item.issue || 'Sem relato informado.')}</span></details></td>
                    <td>${item.expiresAt ? escapeHtml(formatDateTime(item.expiresAt)) : 'Sem prazo'}</td>
                    <td>${escapeHtml(formatDateTime(item.createdAt))}</td>
                    <td><select data-warranty-status="${escapeHtml(item.id)}" aria-label="Status do protocolo ${escapeHtml(String(item.id || '').slice(0, 8))}">
                      ${WARRANTY_STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${item.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}
                    </select></td>
                    <td><button class="btn btn-primary" type="button" data-warranty-save="${escapeHtml(item.id)}">Salvar</button></td>
                  </tr>
                `).join('') || '<tr><td colspan="8"><div class="empty-state">Nenhum protocolo encontrado.</div></td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;

    root.querySelector('#warranty-filter-apply')?.addEventListener('click', () => {
      filters.query = root.querySelector('#warranty-filter-query')?.value || '';
      filters.status = root.querySelector('#warranty-filter-status')?.value || '';
      render();
    });
    root.querySelector('#warranty-filter-clear')?.addEventListener('click', () => {
      filters = { query: '', status: '' };
      render();
    });

    root.querySelectorAll('[data-warranty-save]').forEach((button) => {
      button.addEventListener('click', async () => {
        const id = button.dataset.warrantySave;
        const status = root.querySelector(`[data-warranty-status="${CSS.escape(id)}"]`)?.value || 'Aberto';
        const resolvedAt = ['Resolvido', 'Negado'].includes(status) ? new Date() : null;
        button.disabled = true;
        try {
          await updateByPath('warranty_cases', id, {
            status,
            resolvedAt,
            updatedAt: new Date(),
            updatedById: state.currentUser?.uid || '',
            updatedByName: state.currentUser?.fullName || ''
          });
          state.warrantyCases = (state.warrantyCases || []).map((item) => item.id === id
            ? { ...item, status, resolvedAt, updatedAt: new Date() }
            : item);
          try {
            await auditModule?.log?.({
              module: 'warranties',
              action: 'warranty_status',
              entityType: 'warranty_case',
              entityId: id,
              entityLabel: id,
              description: `Status da garantia atualizado para ${status}.`,
              metadata: { status }
            });
          } catch (auditError) {
            console.warn('Não foi possível registrar a auditoria da garantia:', auditError);
          }
          showToast('Status do protocolo atualizado.', 'success');
          render();
        } catch (error) {
          alert(error.message || 'Não foi possível atualizar o protocolo.');
          button.disabled = false;
        }
      });
    });
  }

  return { render };
}
