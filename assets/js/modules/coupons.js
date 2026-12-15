import { escapeHtml, bindSubmitGuard, bindAsyncButton, showToast } from './ui.js';

export function createCouponsModule(ctx) {
  const { state, tabEls, refs, createDoc, updateByPath, toNumber, currency, auditModule } = ctx;
  let filters = { term: '', status: '' };
  let editingCouponId = '';
  let savingCoupon = false;

  function getRows() {
    return (state.coupons || []).filter((coupon) => coupon.deleted !== true);
  }

  function getFilteredRows() {
    return getRows().filter((coupon) => {
      const term = filters.term.toLocaleLowerCase('pt-BR');
      const matchesTerm = !term || [coupon.code, coupon.name].some((value) => String(value || '').toLocaleLowerCase('pt-BR').includes(term));
      const matchesStatus = !filters.status || (filters.status === 'active' ? coupon.active === true : coupon.active !== true);
      return matchesTerm && matchesStatus;
    });
  }

  function formatDiscount(coupon) {
    return coupon.type === 'percent' ? `${Number(coupon.value || 0)}%` : currency(coupon.value || 0);
  }

  async function saveCoupon() {
    if (savingCoupon) return;
    savingCoupon = true;
    try {
      const form = tabEls.coupons.querySelector('#coupon-form');
      if (!form) return;
      const values = Object.fromEntries(new FormData(form).entries());
      const code = String(values.code || '').trim().toLocaleUpperCase('pt-BR').replace(/\s+/g, '');
      const type = values.type === 'percent' ? 'percent' : 'fixed';
      const rawValue = String(values.value || '').trim();
      const rawMinSubtotal = String(values.minSubtotal || '').trim();
      const rawUsageLimit = String(values.usageLimit || '0').trim();
      const value = toNumber(values.value);
      const minSubtotal = toNumber(values.minSubtotal);
      const usageLimit = toNumber(rawUsageLimit);
      const active = values.active === 'true';
      const validMoney = (raw) => {
        if (!raw) return true;
        const normalized = raw.replace(/\s/g, '');
        return /^\d+(?:[.,]\d*)?$/.test(normalized)
          || /^\d{1,3}(?:\.\d{3})+(?:,\d*)?$/.test(normalized)
          || /^\d{1,3}(?:,\d{3})+(?:\.\d*)?$/.test(normalized);
      };

      if (!/^[A-Z0-9_-]{3,32}$/.test(code)) {
        showToast('Use um código de 3 a 32 caracteres: letras, números, hífen ou sublinhado.', 'error');
        return;
      }
      if (!String(values.name || '').trim()) {
        showToast('Informe o nome do cupom.', 'error');
        return;
      }
      if (!validMoney(rawValue) || !validMoney(rawMinSubtotal)) {
        showToast('Revise o valor do desconto e o subtotal mínimo.', 'error');
        return;
      }
      if (!(value > 0) || (type === 'percent' && value > 100)) {
        showToast(type === 'percent' ? 'O percentual deve ser maior que zero e até 100%.' : 'O valor do desconto deve ser maior que zero.', 'error');
        return;
      }
      if (minSubtotal < 0 || !Number.isInteger(usageLimit) || usageLimit < 0) {
        showToast('O subtotal mínimo não pode ser negativo e o limite deve ser um número inteiro a partir de zero.', 'error');
        return;
      }
      if (values.validFrom && values.validUntil && values.validUntil < values.validFrom) {
        showToast('A data final deve ser igual ou posterior à data inicial.', 'error');
        return;
      }

      const duplicate = getRows().find((coupon) => coupon.id !== editingCouponId && String(coupon.code || '').toUpperCase() === code);
      if (duplicate) {
        showToast('Já existe um cupom com esse código.', 'error');
        return;
      }

      const payload = {
        code,
        name: String(values.name || '').trim(),
        type,
        value,
        minSubtotal,
        usageLimit,
        validFrom: values.validFrom || '',
        validUntil: values.validUntil || '',
        active,
        deleted: false
      };

      if (editingCouponId) {
        await updateByPath('coupons', editingCouponId, payload);
        await auditModule.log({ module: 'coupons', action: 'update', entityType: 'coupon', entityId: editingCouponId, entityLabel: code, description: 'Cupom atualizado.' });
        showToast('Cupom atualizado.', 'success');
      } else {
        payload.usageCount = 0;
        const id = await createDoc(refs.coupons, payload);
        await auditModule.log({ module: 'coupons', action: 'create', entityType: 'coupon', entityId: id, entityLabel: code, description: 'Cupom criado.' });
        showToast('Cupom criado.', 'success');
      }
      closeCouponModal();
      render();
    } catch (error) {
      console.error('Falha ao salvar cupom:', error);
      showToast(error?.message || 'Não foi possível salvar o cupom.', 'error');
    } finally {
      savingCoupon = false;
    }
  }

  function closeCouponModal() {
    const modalRoot = document.getElementById('modal-root');
    if (modalRoot) modalRoot.innerHTML = '';
    editingCouponId = '';
  }

  function openCouponModal(couponId = '') {
    editingCouponId = couponId;
    const coupon = getRows().find((row) => row.id === couponId) || null;
    const modalRoot = document.getElementById('modal-root');
    if (!modalRoot) return;

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="coupon-modal-backdrop">
        <div class="modal-card coupon-modal-card">
          <div class="section-header">
            <div><h2>${coupon ? 'Editar cupom' : 'Novo cupom'}</h2><span class="muted">Desconto promocional aplicado no PDV.</span></div>
            <button class="btn btn-secondary" type="button" id="coupon-modal-close">Fechar</button>
          </div>
          <form id="coupon-form" class="form-grid mobile-optimized">
            <label>Código
              <input name="code" required maxlength="32" value="${escapeHtml(coupon?.code || '')}" placeholder="EX.: VOLTA10" autocomplete="off" />
            </label>
            <label>Nome interno
              <input name="name" required value="${escapeHtml(coupon?.name || '')}" placeholder="Ex.: Promoção de boas-vindas" />
            </label>
            <label>Tipo de desconto
              <select name="type">
                <option value="percent" ${coupon?.type === 'percent' ? 'selected' : ''}>Percentual</option>
                <option value="fixed" ${coupon?.type === 'fixed' ? 'selected' : ''}>Valor fixo (R$)</option>
              </select>
            </label>
            <label>Desconto
              <input name="value" type="text" inputmode="decimal" required value="${Number(coupon?.value || 0)}" placeholder="0,00" />
            </label>
            <label>Subtotal mínimo (R$)
              <input name="minSubtotal" type="text" inputmode="decimal" value="${Number(coupon?.minSubtotal || 0)}" placeholder="0,00" />
            </label>
            <label>Limite de utilizações
              <input name="usageLimit" type="number" min="0" step="1" value="${Number(coupon?.usageLimit || 0)}" />
              <span class="muted">0 significa sem limite.</span>
            </label>
            <label>Válido a partir de<input name="validFrom" type="date" value="${escapeHtml(coupon?.validFrom || '')}" /></label>
            <label>Válido até<input name="validUntil" type="date" value="${escapeHtml(coupon?.validUntil || '')}" /></label>
            <label>Status
              <select name="active">
                <option value="true" ${coupon?.active !== false ? 'selected' : ''}>Ativo</option>
                <option value="false" ${coupon?.active === false ? 'selected' : ''}>Inativo</option>
              </select>
            </label>
            ${coupon ? `<div class="muted coupon-usage-count">Utilizações registradas: ${Number(coupon.usageCount || 0)}${coupon.usageLimit ? ` de ${Number(coupon.usageLimit)}` : ''}</div>` : ''}
            <div class="form-actions" style="grid-column:1 / -1;">
              <button class="btn btn-primary" type="submit">${coupon ? 'Salvar alterações' : 'Criar cupom'}</button>
              <button class="btn btn-secondary" type="button" id="coupon-modal-cancel">Cancelar</button>
            </div>
          </form>
        </div>
      </div>
    `;
    modalRoot.querySelector('#coupon-modal-close')?.addEventListener('click', closeCouponModal);
    modalRoot.querySelector('#coupon-modal-cancel')?.addEventListener('click', closeCouponModal);
    modalRoot.querySelector('#coupon-modal-backdrop')?.addEventListener('click', (event) => {
      if (event.target.id === 'coupon-modal-backdrop') closeCouponModal();
    });
    bindSubmitGuard(modalRoot.querySelector('#coupon-form'), saveCoupon, { busyLabel: 'Salvando...' });
  }

  function bindEvents() {
    bindAsyncButton(tabEls.coupons.querySelector('#coupon-create'), async () => openCouponModal(), { busyLabel: 'Abrindo...' });
    tabEls.coupons.querySelector('#coupon-filter-apply')?.addEventListener('click', () => {
      filters.term = tabEls.coupons.querySelector('#coupon-filter-term')?.value || '';
      filters.status = tabEls.coupons.querySelector('#coupon-filter-status')?.value || '';
      render();
    });
    tabEls.coupons.querySelector('#coupon-filter-term')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        tabEls.coupons.querySelector('#coupon-filter-apply')?.click();
      }
    });
    tabEls.coupons.querySelector('#coupon-filter-clear')?.addEventListener('click', () => {
      filters = { term: '', status: '' };
      render();
    });

    tabEls.coupons.querySelectorAll('[data-coupon-edit]').forEach((button) => {
      button.addEventListener('click', () => openCouponModal(button.dataset.couponEdit));
    });
    tabEls.coupons.querySelectorAll('[data-coupon-toggle]').forEach((button) => {
      button.addEventListener('click', async () => {
        const coupon = getRows().find((row) => row.id === button.dataset.couponToggle);
        if (!coupon) return;
        try {
          await updateByPath('coupons', coupon.id, { active: coupon.active !== true });
          await auditModule.log({ module: 'coupons', action: coupon.active === true ? 'deactivate' : 'activate', entityType: 'coupon', entityId: coupon.id, entityLabel: coupon.code, description: coupon.active === true ? 'Cupom desativado.' : 'Cupom ativado.' });
          render();
          showToast(coupon.active === true ? 'Cupom desativado.' : 'Cupom ativado.', 'success');
        } catch (error) {
          console.error('Falha ao alterar status do cupom:', error);
          showToast(error?.message || 'Não foi possível alterar o status do cupom.', 'error');
        }
      });
    });
    tabEls.coupons.querySelectorAll('[data-coupon-delete]').forEach((button) => {
      button.addEventListener('click', async () => {
        const coupon = getRows().find((row) => row.id === button.dataset.couponDelete);
        if (!coupon || !window.confirm(`Excluir o cupom ${coupon.code}?`)) return;
        try {
          await updateByPath('coupons', coupon.id, { active: false, deleted: true });
          await auditModule.log({ module: 'coupons', action: 'delete', entityType: 'coupon', entityId: coupon.id, entityLabel: coupon.code, description: 'Cupom excluído.' });
          showToast('Cupom excluído.', 'success');
          render();
        } catch (error) {
          console.error('Falha ao excluir cupom:', error);
          showToast(error?.message || 'Não foi possível excluir o cupom.', 'error');
        }
      });
    });
  }

  function render() {
    const rows = getFilteredRows();
    const activeCount = getRows().filter((coupon) => coupon.active === true).length;
    tabEls.coupons.innerHTML = `
      <div class="section-stack">
        <div class="cards-grid">
          <div class="metric-card"><span>Cupons cadastrados</span><strong>${getRows().length}</strong></div>
          <div class="metric-card"><span>Cupons ativos</span><strong>${activeCount}</strong></div>
          <div class="metric-card"><span>Exibidos</span><strong>${rows.length}</strong></div>
        </div>
        <div class="entity-toolbar panel">
          <div><h2 style="margin:0 0 6px;">Cupons de desconto</h2><p class="muted">Crie promoções e acompanhe utilizações no PDV.</p></div>
          <button class="btn btn-primary" id="coupon-create" type="button">Novo cupom</button>
        </div>
        <div class="table-card">
          <div class="section-header"><h2>Cupons cadastrados</h2><span class="muted">${rows.length} resultado(s)</span></div>
          <div class="search-row">
            <input id="coupon-filter-term" placeholder="Buscar por código ou nome" value="${escapeHtml(filters.term)}" />
            <select id="coupon-filter-status"><option value="">Todos os status</option><option value="active" ${filters.status === 'active' ? 'selected' : ''}>Ativos</option><option value="inactive" ${filters.status === 'inactive' ? 'selected' : ''}>Inativos</option></select>
            <button class="btn btn-secondary" id="coupon-filter-apply" type="button">Filtrar</button>
            <button class="btn btn-secondary" id="coupon-filter-clear" type="button">Limpar</button>
          </div>
          <div class="table-wrap scroll-dual" style="margin-top:14px;">
            <table><thead><tr><th>Código</th><th>Descrição</th><th>Desconto</th><th>Subtotal mínimo</th><th>Utilizações</th><th>Validade</th><th>Status</th><th>Ações</th></tr></thead>
              <tbody>${rows.map((coupon) => `
                <tr>
                  <td><strong>${escapeHtml(coupon.code || '-')}</strong></td>
                  <td>${escapeHtml(coupon.name || '-')}</td>
                  <td>${formatDiscount(coupon)}</td>
                  <td>${currency(coupon.minSubtotal || 0)}</td>
                  <td>${Number(coupon.usageCount || 0)}${coupon.usageLimit ? ` / ${Number(coupon.usageLimit)}` : ' / ∞'}</td>
                  <td>${escapeHtml(coupon.validFrom || 'Sem início')} · ${escapeHtml(coupon.validUntil || 'Sem fim')}</td>
                  <td><span class="tag ${coupon.active === true ? 'success' : 'warning'}">${coupon.active === true ? 'Ativo' : 'Inativo'}</span></td>
                  <td><div class="actions-inline-compact"><button class="btn btn-secondary" type="button" data-coupon-edit="${escapeHtml(coupon.id)}">Editar</button><button class="btn btn-secondary" type="button" data-coupon-toggle="${escapeHtml(coupon.id)}">${coupon.active === true ? 'Desativar' : 'Ativar'}</button><button class="btn btn-danger" type="button" data-coupon-delete="${escapeHtml(coupon.id)}">Excluir</button></div></td>
                </tr>`).join('') || '<tr><td colspan="8">Nenhum cupom encontrado.</td></tr>'}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;
    bindEvents();
  }

  return { render };
}
