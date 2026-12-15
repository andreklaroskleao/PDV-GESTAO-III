import { escapeHtml, showToast, bindAsyncButton } from './ui.js';
import { rankProductSearchResults } from '../services/product-search.js';

export function createSalesModule(ctx) {
  const {
    state,
    refs,
    createDoc,
    saveSaleWithStock,
    createSaleReturnAtomically,
    updateByPath,
    tabEls,
    currency,
    toNumber,
    formatDateTime,
    paymentMethods,
    clientsModule,
    cashierModule,
    printModule,
    auditModule
  } = ctx;

  const UNIDENTIFIED_CUSTOMER = 'Cliente não identificado';

  let saleFilters = { customer: '', paymentMethod: '', dateFrom: '', dateTo: '' };
  let keyboardBound = false;
  let fullscreenStateBound = false;
  let isFinishingSale = false;
  let searchTerm = '';
  let selectedClient = null;
  let clientSuggestionEventsBound = false;
  let appliedCoupon = null;

  function getLocalDateKey() {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function getCouponError(coupon, subtotal = 0) {
    if (!coupon || coupon.deleted === true || coupon.active !== true) return 'Cupom não encontrado ou inativo.';
    const today = getLocalDateKey();
    if (coupon.validFrom && coupon.validFrom > today) return 'Este cupom ainda não está válido.';
    if (coupon.validUntil && coupon.validUntil < today) return 'Este cupom expirou.';
    const usageLimit = Number(coupon.usageLimit || 0);
    if (usageLimit > 0 && Number(coupon.usageCount || 0) >= usageLimit) return 'Este cupom atingiu o limite de utilizações.';
    if (subtotal < Number(coupon.minSubtotal || 0)) return `O subtotal mínimo para este cupom é ${currency(coupon.minSubtotal)}.`;
    return '';
  }

  function getCouponDiscount(coupon, subtotal) {
    const value = Math.max(0, Number(coupon?.value || 0));
    const amount = coupon?.type === 'percent' ? subtotal * value / 100 : value;
    return Math.min(subtotal, Math.round(amount * 100) / 100);
  }

  function setCouponStatus(message, isError = false) {
    const status = tabEls.sales?.querySelector('#sale-coupon-status');
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('is-error', isError);
  }

  function applySaleCoupon() {
    const input = tabEls.sales.querySelector('#sale-coupon-code');
    const code = String(input?.value || '').trim().toLocaleUpperCase('pt-BR');
    const coupon = (state.coupons || []).find((item) => String(item.code || '').toLocaleUpperCase('pt-BR') === code);
    const subtotal = (state.cart || []).reduce((sum, item) => sum + Number(item.salePrice || 0) * Number(item.quantity || 0), 0);
    const error = getCouponError(coupon, subtotal);
    if (error) {
      appliedCoupon = null;
      const discountInput = tabEls.sales.querySelector('input[name="discount"]');
      if (discountInput) discountInput.value = '0';
      setCouponStatus(error, true);
      updateSaleSummary();
      return;
    }

    const discount = getCouponDiscount(coupon, subtotal);
    if (discount <= 0) {
      appliedCoupon = null;
      const discountInput = tabEls.sales.querySelector('input[name="discount"]');
      if (discountInput) discountInput.value = '0';
      setCouponStatus('O cupom não gera desconto para este subtotal.', true);
      updateSaleSummary();
      return;
    }

    appliedCoupon = { ...coupon, discount };
    const discountInput = tabEls.sales.querySelector('input[name="discount"]');
    if (discountInput) discountInput.value = discount.toFixed(2);
    setCouponStatus(`${coupon.code}: desconto de ${currency(discount)} aplicado.`);
    updateSaleSummary();
  }

  function clearSaleCoupon({ resetDiscount = true } = {}) {
    appliedCoupon = null;
    const input = tabEls.sales?.querySelector('#sale-coupon-code');
    if (input) input.value = '';
    if (resetDiscount) {
      const discountInput = tabEls.sales?.querySelector('input[name="discount"]');
      if (discountInput) discountInput.value = '0';
    }
    setCouponStatus('Cupom não aplicado.');
    updateSaleSummary();
  }

  function syncAppliedCoupon() {
    if (!appliedCoupon) return;
    const coupon = (state.coupons || []).find((item) => item.id === appliedCoupon.id);
    const subtotal = (state.cart || []).reduce((sum, item) => sum + Number(item.salePrice || 0) * Number(item.quantity || 0), 0);
    const error = getCouponError(coupon, subtotal);
    if (error) {
      appliedCoupon = null;
      const discountInput = tabEls.sales?.querySelector('input[name="discount"]');
      if (discountInput) discountInput.value = '0';
      setCouponStatus(error, true);
      return;
    }
    const discount = getCouponDiscount(coupon, subtotal);
    appliedCoupon = { ...coupon, discount };
    const discountInput = tabEls.sales?.querySelector('input[name="discount"]');
    if (discountInput) discountInput.value = discount.toFixed(2);
    setCouponStatus(`${coupon.code}: desconto de ${currency(discount)} aplicado.`);
  }

  function hideClientSuggestions() {
    const input = tabEls.sales?.querySelector('#sale-customer-name');
    const host = tabEls.sales?.querySelector('#sale-client-suggestions');
    if (host) host.hidden = true;
    input?.setAttribute('aria-expanded', 'false');
  }

  function selectClient(client) {
    if (!client) return;
    selectedClient = client;
    const input = tabEls.sales?.querySelector('#sale-customer-name');
    const cpfCheck = tabEls.sales?.querySelector('#sale-include-cpf');
    const cpfInput = tabEls.sales?.querySelector('#sale-customer-cpf');
    const clientCpf = getClientCpf(client);
    if (input) input.value = client.name || '';
    if (cpfCheck) {
      cpfCheck.checked = Boolean(clientCpf);
      cpfCheck.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (cpfInput) cpfInput.value = clientCpf;
    hideClientSuggestions();
  }

  function renderClientSuggestions(term = '') {
    const input = tabEls.sales?.querySelector('#sale-customer-name');
    const host = tabEls.sales?.querySelector('#sale-client-suggestions');
    if (!input || !host) return;

    const normalizedTerm = String(term || '').trim().toLocaleLowerCase('pt-BR');
    const rows = (state.clients || [])
      .filter((client) => client.deleted !== true && client.active !== false)
      .filter((client) => !normalizedTerm || [client.name, client.phone, client.document, client.email]
        .some((value) => String(value || '').toLocaleLowerCase('pt-BR').includes(normalizedTerm)))
      .slice(0, 8);

    if (!rows.length) {
      host.innerHTML = `<div class="sale-client-suggestions-empty">${normalizedTerm ? 'Nenhum cliente encontrado.' : 'Nenhum cliente cadastrado.'}</div>`;
      host.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      return;
    }

    host.innerHTML = rows.map((client) => `
      <button class="sale-client-suggestion" type="button" role="option" data-sale-client-id="${escapeHtml(client.id)}">
        <strong>${escapeHtml(client.name || 'Cliente')}</strong>
        <span>${escapeHtml(client.phone || 'Sem telefone')} · ${escapeHtml(client.document || 'Sem documento')}</span>
      </button>
    `).join('');
    host.hidden = false;
    input.setAttribute('aria-expanded', 'true');

    host.querySelectorAll('[data-sale-client-id]').forEach((button) => {
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => {
        const client = (state.clients || []).find((item) => item.id === button.dataset.saleClientId);
        selectClient(client);
      });
    });
  }

  function bindClientSuggestions() {
    const input = tabEls.sales?.querySelector('#sale-customer-name');
    if (!input) return;

    input.addEventListener('focus', () => renderClientSuggestions(input.value));
    input.addEventListener('input', () => {
      if (selectedClient) {
        selectedClient = null;
        const cpfCheck = tabEls.sales.querySelector('#sale-include-cpf');
        const cpfInput = tabEls.sales.querySelector('#sale-customer-cpf');
        if (cpfCheck) {
          cpfCheck.checked = false;
          cpfCheck.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (cpfInput) cpfInput.value = '';
      }
      renderClientSuggestions(input.value);
    });
    input.addEventListener('keydown', (event) => {
      const first = tabEls.sales.querySelector('#sale-client-suggestions [data-sale-client-id]');
      if (event.key === 'Enter' && first) {
        event.preventDefault();
        first.click();
      } else if (event.key === 'Escape' && !tabEls.sales.querySelector('#sale-client-suggestions')?.hidden) {
        event.preventDefault();
        event.stopPropagation();
        hideClientSuggestions();
      }
    });

    if (!clientSuggestionEventsBound) {
      tabEls.sales.addEventListener('click', (event) => {
        if (!event.target.closest('.sale-customer-control')) hideClientSuggestions();
      });
      clientSuggestionEventsBound = true;
    }
  }

  function focusSearchInput() {
    const input = tabEls.sales?.querySelector('#sale-product-search');
    if (input) {
      input.focus();
      input.select?.();
    }
  }

  function syncFullscreenButton() {
    const button = tabEls.sales?.querySelector('#pos-fullscreen-btn');
    if (!button) return;

    const active = document.body.classList.contains('pos-focus-mode');
    button.setAttribute('aria-pressed', String(active));
    button.querySelector('[data-fullscreen-label]')?.replaceChildren(
      document.createTextNode(active ? 'Sair da tela cheia' : 'Tela cheia')
    );
    button.title = active ? 'Voltar para a tela normal' : 'Expandir o PDV para tela cheia';
  }

  function bindFullscreenButton() {
    const button = tabEls.sales?.querySelector('#pos-fullscreen-btn');
    if (!button) return;

    button.addEventListener('click', async () => {
      const appScreen = document.getElementById('app-screen');
      const active = document.body.classList.contains('pos-focus-mode');

      if (active) {
        document.body.classList.remove('pos-focus-mode');
        if (document.fullscreenElement) {
          try {
            await document.exitFullscreen();
          } catch (error) {
            console.warn('Não foi possível sair da tela cheia do navegador.', error);
          }
        }
      } else {
        document.body.classList.add('pos-focus-mode');
        if (typeof appScreen?.requestFullscreen === 'function') {
          try {
            await appScreen.requestFullscreen();
          } catch (error) {
            showToast('O modo de foco foi ativado. Use o botão novamente para sair.', 'info');
          }
        }
      }

      syncFullscreenButton();
    });

    if (!fullscreenStateBound) {
      document.addEventListener('fullscreenchange', () => {
        if (!document.fullscreenElement) document.body.classList.remove('pos-focus-mode');
        syncFullscreenButton();
      });
      fullscreenStateBound = true;
    }

    syncFullscreenButton();
  }

  function getActiveProducts() {
    return (state.products || []).filter(
      (item) => item.deleted !== true && item.status !== 'inativo'
    );
  }

  function getProductById(productId) {
    return getActiveProducts().find((item) => item.id === productId) || null;
  }

  function getProductByBarcode(barcode) {
    const value = String(barcode || '').trim();
    if (!value) return null;
    return (
      getActiveProducts().find((item) => String(item.barcode || '').trim() === value) || null
    );
  }

  function getAvailableStock(productId) {
    const product = getProductById(productId);
    return Number(product?.quantity || 0);
  }

  function getCartRow(productId) {
    return (state.cart || []).find((item) => item.id === productId) || null;
  }

  function clearCartWithFeedback() {
    state.cart = [];
    appliedCoupon = null;
    const discountInput = tabEls.sales?.querySelector('input[name="discount"]');
    if (discountInput) discountInput.value = '0';
    const paymentLines = tabEls.sales?.querySelector('#sale-payment-lines');
    if (paymentLines) paymentLines.innerHTML = renderPaymentLine({ method: paymentMethods?.[0], amount: 0 });
    render();
    showToast('Carrinho limpo.', 'info');
  }

  function renderPaymentLine(payment = {}) {
    const method = payment.method || paymentMethods?.[0] || 'Dinheiro';
    const amount = Number(payment.amount || 0);

    return `
      <div class="sale-payment-line">
        <label>Forma
          <select data-sale-payment-method>
            ${paymentMethods.map((item) => `<option value="${escapeHtml(item)}" ${item === method ? 'selected' : ''}>${escapeHtml(item)}</option>`).join('')}
          </select>
        </label>
        <label>Valor recebido
          <input data-sale-payment-amount type="number" step="0.01" min="0" value="${amount}" />
        </label>
        <button class="btn btn-secondary" type="button" data-sale-payment-remove aria-label="Remover forma de pagamento" title="Remover">×</button>
      </div>
    `;
  }

  function getPaymentBreakdown() {
    const lines = Array.from(tabEls.sales?.querySelectorAll('.sale-payment-line') || []);
    return lines.map((line) => ({
      method: line.querySelector('[data-sale-payment-method]')?.value || paymentMethods?.[0] || 'Dinheiro',
      amount: Math.max(0, toNumber(line.querySelector('[data-sale-payment-amount]')?.value || 0))
    }));
  }

  function getPaymentTotals(total) {
    const payments = getPaymentBreakdown();
    const amountPaid = Math.round(payments.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
    const cashPaid = Math.round(payments
      .filter((item) => item.method.toLowerCase().includes('dinheiro'))
      .reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
    const change = Math.max(0, Math.round((amountPaid - total) * 100) / 100);

    return { payments, amountPaid, cashPaid, change, changeCoveredByCash: change <= cashPaid };
  }

  function getDiscountPolicy(subtotal) {
    const accessLevel = String(state.currentUser?.accessLevel || 'operator');
    if (['master', 'admin', 'manager'].includes(accessLevel)) {
      return { allowedAmount: subtotal, limitPercent: 100, unrestricted: true };
    }

    const configuredLimit = Number(state.settings?.operatorDiscountLimit);
    const limitPercent = Number.isFinite(configuredLimit)
      ? Math.min(100, Math.max(0, configuredLimit))
      : 0;
    return {
      allowedAmount: Math.round(subtotal * limitPercent) / 100,
      limitPercent,
      unrestricted: false
    };
  }

  function getDiscountError(discount, subtotal) {
    if (!Number.isFinite(discount) || discount < 0) {
      return 'Informe um desconto válido.';
    }
    if (discount > subtotal + 0.005) {
      return 'O desconto não pode ser maior que o subtotal.';
    }

    const policy = getDiscountPolicy(subtotal);
    const matchesAppliedCoupon = Boolean(appliedCoupon && Math.abs(discount - appliedCoupon.discount) < 0.005);
    if (!matchesAppliedCoupon && !policy.unrestricted && discount > policy.allowedAmount + 0.005) {
      return `Limite de desconto do operador: ${policy.limitPercent}% (${currency(policy.allowedAmount)}).`;
    }
    return '';
  }

  function calculateCartTotal() {
    const discountInput = tabEls.sales?.querySelector('input[name="discount"]');

    const subtotal = (state.cart || []).reduce((sum, item) => {
      return sum + Number(item.salePrice || 0) * Number(item.quantity || 0);
    }, 0);

    const discount = toNumber(discountInput?.value || 0);
    const total = Math.max(0, subtotal - discount);
    const { amountPaid, change, cashPaid, changeCoveredByCash, payments } = getPaymentTotals(total);

    return { subtotal, discount, total, amountPaid, change, cashPaid, changeCoveredByCash, payments };
  }

  function updateSaleSummary() {
    syncAppliedCoupon();
    const { subtotal, discount, total, amountPaid, change } = calculateCartTotal();

    const subtotalEl = tabEls.sales.querySelector('#sale-subtotal');
    const discountEl = tabEls.sales.querySelector('#sale-discount-view');
    const totalEl = tabEls.sales.querySelector('#sale-total');
    const changeEl = tabEls.sales.querySelector('#sale-change');
    const countEl = tabEls.sales.querySelector('#sale-items-count');
    const countLabelEl = tabEls.sales.querySelector('#sale-items-label');
    const discountHintEl = tabEls.sales.querySelector('#sale-discount-hint');
    const statusEl = tabEls.sales.querySelector('.sale-summary-status');

    if (subtotalEl) subtotalEl.textContent = currency(subtotal);
    if (discountEl) discountEl.textContent = currency(discount);
    if (totalEl) totalEl.textContent = currency(total);
    if (changeEl) changeEl.textContent = currency(change);
    const itemCount = (state.cart || []).length;
    if (countEl) countEl.textContent = String(itemCount);
    if (countLabelEl) countLabelEl.textContent = itemCount === 1 ? 'item' : 'itens';
    if (statusEl) {
      const amountDue = Math.max(0, total - amountPaid);
      statusEl.textContent = total <= 0.005
        ? 'Aguardando itens'
        : amountDue > 0.005
          ? `Falta ${currency(amountDue)}`
          : change > 0.005
            ? `Troco ${currency(change)}`
            : 'Valor recebido';
    }
    if (discountHintEl) {
      const policy = getDiscountPolicy(subtotal);
      discountHintEl.textContent = policy.unrestricted
        ? 'Gerentes e administradores podem aplicar descontos até o subtotal.'
        : `Seu limite é ${policy.limitPercent}% do subtotal (${currency(policy.allowedAmount)}).`;
    }
  }

  function bindPaymentEvents() {
    const container = tabEls.sales.querySelector('#sale-payment-lines');
    const addButton = tabEls.sales.querySelector('#sale-add-payment-btn');
    if (!container || !addButton) return;

    container.addEventListener('input', updateSaleSummary);
    container.addEventListener('change', updateSaleSummary);
    container.addEventListener('click', (event) => {
      const removeButton = event.target.closest('[data-sale-payment-remove]');
      if (!removeButton) return;

      const lines = container.querySelectorAll('.sale-payment-line');
      if (lines.length > 1) {
        removeButton.closest('.sale-payment-line')?.remove();
      } else {
        const amount = container.querySelector('[data-sale-payment-amount]');
        if (amount) amount.value = '0';
      }
      updateSaleSummary();
    });

    addButton.addEventListener('click', () => {
      container.insertAdjacentHTML('beforeend', renderPaymentLine({ method: paymentMethods?.[0], amount: 0 }));
      container.querySelector('.sale-payment-line:last-child [data-sale-payment-method]')?.focus();
      updateSaleSummary();
    });
  }

  function normalizeCustomerName(value) {
    const name = String(value || '').trim();
    return name || UNIDENTIFIED_CUSTOMER;
  }

  function normalizeCustomerCpf(value) {
    return String(value || '').trim();
  }

  function getClientCpf(client) {
    return String(
      client?.cpf ||
      client?.document ||
      client?.documentNumber ||
      client?.taxId ||
      ''
    ).trim();
  }

  function normalizeSaleItemsForEdition(items) {
    if (!Array.isArray(items)) return [];
    return items
      .map((item) => ({
        id: item.productId || item.id || '',
        productId: item.productId || item.id || '',
        name: item.name || '',
        salePrice: Number(item.unitPrice || item.salePrice || 0),
        quantity: Number(item.quantity || 0),
        barcode: item.barcode || ''
      }))
      .filter((item) => item.id && item.quantity > 0);
  }

  function normalizeSaleForPrint(sale) {
    return {
      customerName: normalizeCustomerName(sale.customerName),
      customerCpf: normalizeCustomerCpf(sale.customerCpf),
      paymentMethod: sale.paymentMethod || '',
      createdAt: sale.createdAt || null,
      saleDateTimeLabel: sale.saleDateTimeLabel || formatDateTime(sale.createdAt),
      subtotal: Number(sale.subtotal || 0),
      discount: Number(sale.discount || 0),
      total: Number(sale.total || 0),
      amountPaid: Number(sale.amountPaid || 0),
      change: Number(sale.change || 0),
      notes: sale.notes || '',
      payments: Array.isArray(sale.payments) ? sale.payments : [],
      items: Array.isArray(sale.items)
        ? sale.items.map((item) => ({
            productId: item.productId || '',
            name: item.name || '',
            quantity: Number(item.quantity || 0),
            unitPrice: Number(item.unitPrice || 0),
            total: Number(item.total || 0)
          }))
        : []
    };
  }

  function addProductToCart(productId) {
    const product = getProductById(productId);
    if (!product) return;

    const existing = getCartRow(productId);
    const currentQty = Number(existing?.quantity || 0);
    const stockQty = getAvailableStock(productId);

    if (currentQty + 1 > stockQty) {
      showToast('Quantidade maior que o estoque disponível.', 'error');
      return;
    }

    if (existing) {
      existing.quantity += 1;
    } else {
      state.cart.push({
        id: product.id,
        name: product.name,
        salePrice: Number(product.salePrice || 0),
        quantity: 1,
        barcode: product.barcode
      });
    }

    render();
    showToast('Produto adicionado à venda.', 'success');
  }

  function changeCartQuantity(productId, delta) {
    const row = getCartRow(productId);
    const stockQty = getAvailableStock(productId);
    if (!row) return;

    const nextQty = Number(row.quantity || 0) + Number(delta || 0);

    if (nextQty <= 0) {
      state.cart = (state.cart || []).filter((item) => item.id !== productId);
      render();
      return;
    }

    if (nextQty > stockQty) {
      showToast('Quantidade maior que o estoque disponível.', 'error');
      return;
    }

    row.quantity = nextQty;
    render();
  }

  function tryAddProductByBarcode(barcode, showWarning = true) {
    const product = getProductByBarcode(barcode);
    if (!product) {
      if (showWarning) showToast('Produto não cadastrado.', 'error');
      return false;
    }

    addProductToCart(product.id);

    const input = tabEls.sales.querySelector('#sale-product-search');
    if (input) {
      input.value = '';
      searchTerm = '';
      input.focus();
    }

    return true;
  }

  function renderSearchResults() {
    const resultsEl = tabEls.sales.querySelector('#sale-search-results');
    if (!resultsEl) return;

    const term = String(searchTerm || '').trim();

    if (!term) {
      resultsEl.innerHTML = `
        <div class="empty-state sale-compact-empty">
          <strong>Pesquise um produto</strong>
          <span>Digite nome ou código de barras.</span>
        </div>
      `;
      return;
    }

    const results = rankProductSearchResults(getActiveProducts(), term).slice(0, 50);

    resultsEl.innerHTML =
      results
        .map(
          (product) => `
            <div class="list-row sale-result-row">
              <div>
                <strong>${escapeHtml(product.name)}</strong>
                <div class="muted">
                  ${escapeHtml(product.barcode || 'Sem código')} · Estoque: ${Number(product.quantity || 0)} · ${currency(product.salePrice || 0)}
                </div>
              </div>
              <button class="btn btn-secondary" type="button" data-add-product="${escapeHtml(product.id)}">Adicionar</button>
            </div>
          `
        )
        .join('') ||
      `
        <div class="empty-state sale-compact-empty">
          <strong>Nenhum produto encontrado</strong>
          <span>Refine sua pesquisa.</span>
        </div>
      `;

    resultsEl.querySelectorAll('[data-add-product]').forEach((btn) => {
      btn.addEventListener('click', () => addProductToCart(btn.dataset.addProduct));
    });
  }

  function renderCart() {
    const cartEl = tabEls.sales.querySelector('#sale-cart-items');
    if (!cartEl) return;

    if (!(state.cart || []).length) {
      cartEl.innerHTML = `
        <div class="empty-state sale-compact-empty">
          <strong>Carrinho vazio</strong>
          <span>Adicione produtos à venda.</span>
        </div>
      `;
      return;
    }

    cartEl.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Produto</th>
              <th>Unit.</th>
              <th>Qtd</th>
              <th>Total</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            ${state.cart.map((item) => `
              <tr>
                <td><strong>${escapeHtml(item.name)}</strong></td>
                <td>${currency(Number(item.salePrice || 0))}</td>
                <td>${Number(item.quantity || 0)}</td>
                <td>${currency(Number(item.salePrice || 0) * Number(item.quantity || 0))}</td>
                <td>
                  <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    <button class="btn btn-secondary" type="button" data-cart-decrease="${escapeHtml(item.id)}">−</button>
                    <button class="btn btn-secondary" type="button" data-cart-increase="${escapeHtml(item.id)}">+</button>
                    <button class="btn btn-danger" type="button" data-cart-remove="${escapeHtml(item.id)}">Remover</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;

    cartEl.querySelectorAll('[data-cart-decrease]').forEach((btn) => {
      btn.addEventListener('click', () => changeCartQuantity(btn.dataset.cartDecrease, -1));
    });

    cartEl.querySelectorAll('[data-cart-increase]').forEach((btn) => {
      btn.addEventListener('click', () => changeCartQuantity(btn.dataset.cartIncrease, 1));
    });

    cartEl.querySelectorAll('[data-cart-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.cart = state.cart.filter((item) => item.id !== btn.dataset.cartRemove);
        render();
      });
    });
  }

  function buildItemMap(items = []) {
    const map = new Map();
    items.forEach((item) => {
      const key = String(item.productId || item.id || '').trim();
      if (!key) return;
      map.set(key, Number(item.quantity || 0));
    });
    return map;
  }

  const PENDING_SALE_KEY = 'gestao-pending-sale-v1';

  function getPendingSaleId(fingerprint) {
    const storageKey = `${PENDING_SALE_KEY}-${state.currentUser?.uid || 'anonymous'}`;

    try {
      const pending = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
      if (pending?.fingerprint === fingerprint && pending?.saleId) return pending.saleId;

      const saleId = globalThis.crypto?.randomUUID?.()
        || `${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
      sessionStorage.setItem(storageKey, JSON.stringify({ fingerprint, saleId }));
      return saleId;
    } catch (error) {
      return globalThis.crypto?.randomUUID?.()
        || `${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
    }
  }

  function clearPendingSaleId() {
    const storageKey = `${PENDING_SALE_KEY}-${state.currentUser?.uid || 'anonymous'}`;
    try {
      sessionStorage.removeItem(storageKey);
    } catch (error) {
      // The pending key is a convenience; Firestore still validates stock atomically.
    }
  }

  function getOpenCashSession() {
    return cashierModule?.getOpenSession?.() || null;
  }

  function validateStockForEditedItems(originalItems = [], nextItems = []) {
    const originalMap = buildItemMap(originalItems);

    for (const item of nextItems) {
      const product = getProductById(item.productId);
      if (!product) {
        throw new Error(`Produto "${item.name || item.productId}" não encontrado.`);
      }

      const available = Number(product.quantity || 0) + Number(originalMap.get(item.productId) || 0);
      const requested = Number(item.quantity || 0);

      if (requested <= 0) {
        throw new Error(`Quantidade inválida para "${product.name}".`);
      }

      if (requested > available) {
        throw new Error(`Estoque insuficiente para "${product.name}". Disponível para edição: ${available}.`);
      }
    }
  }

  function buildSaleItemsPayload(items = []) {
    return items.map((item) => ({
      productId: item.id || item.productId || '',
      name: item.name || '',
      quantity: Number(item.quantity || 0),
      unitPrice: Number(item.salePrice || item.unitPrice || 0),
      total: Number(item.quantity || 0) * Number(item.salePrice || item.unitPrice || 0)
    }));
  }

  async function logSaleAudit({
    action,
    sale,
    reason,
    previousSale,
    nextSale
  }) {
    if (!auditModule?.log) return;

    const metadata = {
      reason: reason || '',
      saleId: sale?.id || '',
      customerName: sale?.customerName || '',
      total: Number(sale?.total || 0)
    };

    if (previousSale || nextSale) {
      metadata.previous = previousSale || null;
      metadata.next = nextSale || null;
    }

    await auditModule.log({
      module: 'sales',
      action,
      entityType: 'sale',
      entityId: sale?.id || '',
      entityLabel: sale?.customerName || sale?.id || 'Venda',
      description:
        action === 'delete'
          ? 'Venda excluída.'
          : action === 'update'
            ? 'Venda editada.'
            : 'Venda criada.',
      metadata
    });
  }

  function resetSaleForm() {
    state.cart = [];
    searchTerm = '';
    selectedClient = null;
    appliedCoupon = null;

    const searchInput = tabEls.sales.querySelector('#sale-product-search');
    if (searchInput) searchInput.value = '';

    const customerInput = tabEls.sales.querySelector('#sale-customer-name');
    const discountInput = tabEls.sales.querySelector('input[name="discount"]');
    const notesInput = tabEls.sales.querySelector('textarea[name="notes"]');
    const cpfCheck = tabEls.sales.querySelector('#sale-include-cpf');
    const cpfInput = tabEls.sales.querySelector('#sale-customer-cpf');
    const paymentLines = tabEls.sales.querySelector('#sale-payment-lines');

    if (customerInput) customerInput.value = '';
    if (discountInput) discountInput.value = '0';
    if (notesInput) notesInput.value = '';
    if (cpfCheck) cpfCheck.checked = false;
    if (cpfInput) cpfInput.value = '';
    if (paymentLines) paymentLines.innerHTML = renderPaymentLine({ method: paymentMethods?.[0] || 'Dinheiro', amount: 0 });

    render();
    focusSearchInput();
  }

  async function finishSale() {
    if (isFinishingSale) return;
    isFinishingSale = true;

    try {
      if (navigator.onLine === false) {
        throw new Error('Sem conexão com a internet. O carrinho foi mantido; reconecte e tente novamente.');
      }

      if (!(state.cart || []).length) {
        alert('Adicione pelo menos um produto à venda.');
        return;
      }

      const cashSession = getOpenCashSession();
      if (!cashSession) {
        throw new Error('Abra o caixa antes de finalizar uma venda.');
      }

      const notes = tabEls.sales.querySelector('textarea[name="notes"]')?.value || '';
      const customerNameRaw = tabEls.sales.querySelector('#sale-customer-name')?.value || '';
      const includeCpf = Boolean(tabEls.sales.querySelector('#sale-include-cpf')?.checked);
      const customerCpfRaw = tabEls.sales.querySelector('#sale-customer-cpf')?.value || '';

      const customerName = normalizeCustomerName(customerNameRaw);
      const customerCpf = includeCpf ? normalizeCustomerCpf(customerCpfRaw) : '';

      const {
        subtotal,
        discount,
        total,
        amountPaid,
        change,
        cashPaid,
        changeCoveredByCash,
        payments
      } = calculateCartTotal();

      const usedMethods = [...new Set(payments
        .filter((payment) => payment.amount > 0)
        .map((payment) => payment.method))];
      const paymentMethod = usedMethods.length > 1 ? 'Misto' : (usedMethods[0] || paymentMethods?.[0] || 'Dinheiro');

      if (appliedCoupon) {
        const latestCoupon = (state.coupons || []).find((item) => item.id === appliedCoupon.id);
        const couponError = getCouponError(latestCoupon, subtotal);
        if (couponError) throw new Error(couponError);
        if (Math.abs(discount - getCouponDiscount(latestCoupon, subtotal)) >= 0.005) {
          throw new Error('O valor do desconto do cupom mudou. Aplique o cupom novamente.');
        }
      }

      const discountError = getDiscountError(discount, subtotal);
      if (discountError) throw new Error(discountError);

      if (amountPaid < total) {
        alert('O valor pago é menor que o total da venda.');
        return;
      }

      if (change > 0 && (!changeCoveredByCash || cashPaid < change)) {
        alert('O troco só pode ser devolvido a partir do valor recebido em dinheiro.');
        return;
      }

      const items = buildSaleItemsPayload(state.cart);
      const saleCreatedAt = new Date();
      const saleDateTimeLabel = saleCreatedAt.toLocaleString('pt-BR');

      const payload = {
        customerId: selectedClient?.id || '',
        customerName,
        customerCpf,
        couponId: appliedCoupon?.id || '',
        couponCode: appliedCoupon?.code || '',
        paymentMethod,
        subtotal,
        discount,
        total,
        amountPaid,
        change,
        payments: payments.filter((payment) => payment.amount > 0),
        notes,
        items,
        cashierName: state.currentUser?.fullName || '',
        cashSessionId: cashSession.id,
        cashRegisterId: cashierModule?.getSelectedRegister?.()?.id || 'main',
        deleted: false,
        createdAt: saleCreatedAt,
        saleDateTimeLabel,
        editCount: 0
      };

      const fingerprint = JSON.stringify({
        userId: state.currentUser?.uid || '',
        cashSessionId: cashSession.id,
        registerId: payload.cashRegisterId,
        customerId: selectedClient?.id || '',
        couponId: appliedCoupon?.id || '',
        customerName,
        customerCpf,
        paymentMethod,
        discount,
        amountPaid,
        payments: payments.filter((payment) => payment.amount > 0),
        items
      });
      const saleId = getPendingSaleId(fingerprint);
      const idempotencyKey = saleId;
      payload.idempotencyKey = idempotencyKey;

      const result = await saveSaleWithStock({
        saleId,
        payload,
        nextItems: items,
        reason: 'Baixa por venda finalizada',
        actor: state.currentUser,
        idempotencyKey,
        cashSessionId: cashSession.id,
        couponId: appliedCoupon?.id || ''
      });

      if (!result.alreadyCommitted) {
        await logSaleAudit({
          action: 'create',
          sale: { ...payload, id: saleId },
          reason: 'Venda finalizada'
        });
      }

      clearPendingSaleId();
      resetSaleForm();
      showToast(
        result.alreadyCommitted
          ? 'Esta venda já estava registrada; evitei duplicá-la.'
          : 'Venda finalizada com sucesso.',
        'success'
      );

      try {
        printModule.printSaleReceipt({ ...payload, id: saleId });
      } catch (printError) {
        console.error(printError);
        showToast('Venda registrada. Não foi possível abrir a impressão do comprovante.', 'error');
      }
    } catch (error) {
      console.error(error);
      alert(error.message || 'Erro ao finalizar venda.');
    } finally {
      isFinishingSale = false;
    }
  }

  function bindKeyboardShortcuts() {
    if (keyboardBound) return;
    keyboardBound = true;

    document.addEventListener('keydown', (event) => {
      if (!tabEls.sales?.classList.contains('active')) return;

      const modalOpen = Boolean(document.querySelector('#modal-root .modal-backdrop'));
      if (modalOpen) return;

      if (event.key === 'F2') {
        event.preventDefault();
        focusSearchInput();
        return;
      }

      if (event.key === 'F3') {
        event.preventDefault();
        tabEls.sales.querySelector('#sale-select-client-btn')?.click();
        return;
      }

      if (event.key === 'F4') {
        event.preventDefault();
        tabEls.sales.querySelector('#sale-clear-client-btn')?.click();
        return;
      }

      if (event.key === 'F7') {
        event.preventDefault();
        tabEls.sales.querySelector('#sale-open-history-btn')?.click();
        return;
      }

      if (event.key === 'F8') {
        event.preventDefault();
        tabEls.sales.querySelector('#finish-sale-btn')?.click();
        return;
      }

      if (event.key === 'Escape') {
        if (!tabEls.sales.querySelector('#sale-client-suggestions')?.hidden) {
          event.preventDefault();
          hideClientSuggestions();
          return;
        }
        const shortcutsMenu = tabEls.sales.querySelector('.sale-shortcuts-menu[open]');
        if (shortcutsMenu) {
          event.preventDefault();
          shortcutsMenu.open = false;
          return;
        }
        if (document.fullscreenElement) return;
        if (document.body.classList.contains('pos-focus-mode')) {
          event.preventDefault();
          tabEls.sales.querySelector('#pos-fullscreen-btn')?.click();
          return;
        }
        event.preventDefault();
        tabEls.sales.querySelector('#clear-cart-btn')?.click();
      }
    });
  }

  function openClientPicker({ onSelect } = {}) {
    const modalRoot = document.getElementById('modal-root');
    if (!modalRoot) return;

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="sale-client-modal-backdrop">
        <div class="modal-card">
          <div class="section-header">
            <h2>Selecionar cliente</h2>
            <button class="btn btn-secondary" type="button" id="sale-client-modal-close">Fechar</button>
          </div>
          <div id="sale-client-picker-host"></div>
        </div>
      </div>
    `;

    const closeModal = () => {
      modalRoot.innerHTML = '';
    };

    modalRoot.querySelector('#sale-client-modal-close')?.addEventListener('click', closeModal);
    modalRoot.querySelector('#sale-client-modal-backdrop')?.addEventListener('click', (event) => {
      if (event.target.id === 'sale-client-modal-backdrop') closeModal();
    });

    clientsModule.renderClientPicker?.({
      target: '#sale-client-picker-host',
      onSelect: (client) => {
        onSelect?.(client);
        closeModal();
      }
    });
  }

  function openReasonModal({
    title,
    confirmLabel = 'Confirmar',
    buttonClass = 'btn btn-primary',
    placeholder = 'Informe o motivo',
    onConfirm
  }) {
    const modalRoot = document.getElementById('modal-root');
    if (!modalRoot) return;

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="sale-reason-modal-backdrop">
        <div class="modal-card">
          <div class="section-header">
            <h2>${escapeHtml(title || 'Motivo')}</h2>
            <button class="btn btn-secondary" type="button" id="sale-reason-modal-close">Fechar</button>
          </div>
          <label>
            Motivo
            <textarea id="sale-reason-modal-text" rows="5" placeholder="${escapeHtml(placeholder)}"></textarea>
          </label>
          <div class="form-actions" style="margin-top:14px;">
            <button class="${escapeHtml(buttonClass)}" type="button" id="sale-reason-modal-confirm">${escapeHtml(confirmLabel)}</button>
          </div>
        </div>
      </div>
    `;

    const closeModal = () => {
      modalRoot.innerHTML = '';
    };

    modalRoot.querySelector('#sale-reason-modal-close')?.addEventListener('click', closeModal);
    modalRoot.querySelector('#sale-reason-modal-backdrop')?.addEventListener('click', (event) => {
      if (event.target.id === 'sale-reason-modal-backdrop') closeModal();
    });

    bindAsyncButton(
      modalRoot.querySelector('#sale-reason-modal-confirm'),
      async () => {
        const reason = modalRoot.querySelector('#sale-reason-modal-text')?.value || '';
        if (!String(reason || '').trim()) {
          alert('Informe o motivo.');
          return;
        }

        await onConfirm?.(String(reason).trim());
        closeModal();
      },
      { busyLabel: 'Salvando...' }
    );
  }

  async function deleteSale(saleId, reason) {
    const sale = (state.sales || []).find((item) => item.id === saleId);
    if (!sale) {
      alert('Venda não encontrada.');
      return;
    }

    if (sale.deleted === true) {
      alert('Esta venda já foi excluída.');
      return;
    }

    const payload = {
      deleted: true,
      deletionReason: reason,
      deletedAt: new Date(),
      deletedById: state.currentUser?.uid || '',
      deletedByName: state.currentUser?.fullName || ''
    };

    await saveSaleWithStock({
      saleId: sale.id,
      payload,
      nextItems: [],
      reason: `Estorno por exclusão de venda. Motivo: ${reason}`,
      actor: state.currentUser
    });

    await logSaleAudit({
      action: 'delete',
      sale: sale,
      reason
    });

    showToast('Venda excluída com sucesso.', 'success');
  }

  function getReturnableItems(sale) {
    const map = new Map();
    (sale.items || []).forEach((item) => {
      const productId = String(item.productId || item.id || '').trim();
      if (!productId) return;
      const row = map.get(productId) || { productId, name: item.name || 'Produto', quantity: 0, total: 0 };
      row.quantity += Number(item.quantity || 0);
      row.total += Number(item.total || Number(item.quantity || 0) * Number(item.unitPrice || 0));
      map.set(productId, row);
    });
    return [...map.values()].map((item) => ({
      ...item,
      returned: Number(sale.returnedQuantities?.[item.productId] || 0),
      remaining: Math.max(0, item.quantity - Number(sale.returnedQuantities?.[item.productId] || 0)),
      unitPrice: item.quantity ? item.total / item.quantity : 0
    })).filter((item) => item.remaining > 0);
  }

  function renderSaleReturnModal(sale) {
    const modalRoot = document.getElementById('modal-root');
    if (!modalRoot) return;
    const items = getReturnableItems(sale);
    if (!items.length) {
      showToast('Todos os itens desta venda já foram devolvidos.', 'info');
      return;
    }
    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="sale-return-backdrop"><div class="modal-card" style="max-width:760px;">
        <div class="section-header"><div><h2>Registrar devolução</h2><span class="muted">A venda original será mantida; o estoque e o caixa receberão os ajustes.</span></div><button class="btn btn-secondary" type="button" id="sale-return-close">Fechar</button></div>
        <form id="sale-return-form" class="section-stack">
          <div class="stack-list slim-list">
            ${items.map((item) => `<label class="list-item" style="display:grid;grid-template-columns:auto 1fr 110px;align-items:center;gap:12px;"><input type="checkbox" data-return-product="${escapeHtml(item.productId)}" /><span><strong>${escapeHtml(item.name)}</strong><small>Vendidas ${item.quantity} · já devolvidas ${item.returned} · disponíveis ${item.remaining}</small></span><input type="number" min="1" max="${item.remaining}" step="1" value="1" data-return-quantity="${escapeHtml(item.productId)}" aria-label="Quantidade para devolver" disabled /></label>`).join('')}
          </div>
          <div class="form-grid">
            <label>Forma de reembolso<select name="refundMethod">${paymentMethods.map((method) => `<option value="${escapeHtml(method)}">${escapeHtml(method)}</option>`).join('')}</select></label>
            <label style="grid-column:1 / -1;">Motivo<textarea name="reason" required maxlength="500"></textarea></label>
          </div>
          <p class="auth-hint">O reembolso usa o preço líquido proporcional ao desconto da venda. Trocas devem ser registradas como devolução e uma nova venda.</p>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Confirmar devolução</button></div>
        </form>
      </div></div>`;

    const close = () => { modalRoot.innerHTML = ''; };
    modalRoot.querySelector('#sale-return-close')?.addEventListener('click', close);
    modalRoot.querySelector('#sale-return-backdrop')?.addEventListener('click', (event) => { if (event.target.id === 'sale-return-backdrop') close(); });
    modalRoot.querySelectorAll('[data-return-product]').forEach((checkbox) => {
      checkbox.addEventListener('change', () => {
        const quantity = modalRoot.querySelector(`[data-return-quantity="${CSS.escape(checkbox.dataset.returnProduct)}"]`);
        if (quantity) quantity.disabled = !checkbox.checked;
      });
    });
    modalRoot.querySelector('#sale-return-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const selectedItems = [...modalRoot.querySelectorAll('[data-return-product]:checked')].map((checkbox) => ({
        productId: checkbox.dataset.returnProduct,
        quantity: Number(modalRoot.querySelector(`[data-return-quantity="${CSS.escape(checkbox.dataset.returnProduct)}"]`)?.value || 0)
      }));
      if (!selectedItems.length) { alert('Selecione ao menos um item.'); return; }
      const values = Object.fromEntries(new FormData(event.currentTarget).entries());
      if (!String(values.reason || '').trim()) { alert('Informe o motivo da devolução.'); return; }
      try {
        const result = await createSaleReturnAtomically({
          saleId: sale.id,
          items: selectedItems,
          reason: values.reason,
          refundMethod: values.refundMethod,
          actor: state.currentUser
        });
        const returnedQuantities = { ...(sale.returnedQuantities || {}) };
        selectedItems.forEach((item) => { returnedQuantities[item.productId] = Number(returnedQuantities[item.productId] || 0) + item.quantity; });
        const updatedSale = { ...sale, returnedQuantities, returnedAmount: Number(sale.returnedAmount || 0) + result.refundAmount, returnCount: Number(sale.returnCount || 0) + 1 };
        state.sales = (state.sales || []).map((row) => row.id === sale.id ? updatedSale : row);
        state.salesReturns = [{ ...result, saleId: sale.id, saleLabel: sale.customerName || sale.id, refundMethod: values.refundMethod, reason: values.reason, returnedByName: state.currentUser?.fullName || '', createdAt: new Date() }, ...(state.salesReturns || [])];
        await auditModule.log({ module: 'sales', action: 'return', entityType: 'sale', entityId: sale.id, entityLabel: sale.customerName || sale.id, description: 'Devolução registrada com reposição de estoque.', metadata: { returnId: result.id, refundAmount: result.refundAmount, refundMethod: values.refundMethod, items: result.items } });
        close();
        showToast(`Devolução registrada: ${currency(result.refundAmount)}.`, 'success');
        openHistoryModal();
      } catch (error) {
        alert(error.message || 'Não foi possível registrar a devolução.');
      }
    });
  }

  const WARRANTY_STATUSES = ['Aberto', 'Em análise', 'Aguardando fornecedor', 'Aguardando cliente', 'Resolvido', 'Negado'];

  function renderWarrantyModal(sale) {
    const modalRoot = document.getElementById('modal-root');
    if (!modalRoot) return;
    const saleItems = [...new Map((sale.items || []).map((item) => [String(item.productId || item.id || ''), item])).values()]
      .filter((item) => item.productId || item.id);
    const cases = (state.warrantyCases || []).filter((item) => item.saleId === sale.id);
    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="warranty-modal-backdrop"><div class="modal-card" style="max-width:820px;">
        <div class="section-header"><div><h2>Garantia e assistência</h2><span class="muted">Registre protocolo, defeito e andamento por venda.</span></div><button class="btn btn-secondary" type="button" id="warranty-modal-close">Fechar</button></div>
        <div class="section-stack">
          <form id="warranty-case-form" class="form-grid">
            <label>Produto<select name="productId" required>${saleItems.map((item) => `<option value="${escapeHtml(item.productId || item.id)}">${escapeHtml(item.name || 'Produto')} · ${Number(item.warrantyMonths || 0)} mês(es)</option>`).join('')}</select></label>
            <label style="grid-column:1 / -1;">Relato do problema<textarea name="issue" required maxlength="1000"></textarea></label>
            <div class="form-actions" style="grid-column:1 / -1;"><button class="btn btn-primary" type="submit">Abrir protocolo</button></div>
          </form>
          <div class="table-card"><h3>Protocolos desta venda</h3><div class="stack-list slim-list">${cases.map((item) => `<div class="list-item"><div><strong>${escapeHtml(item.productName || 'Produto')} · ${escapeHtml(item.status || 'Aberto')}</strong><small>${escapeHtml(item.issue || '')} · Prazo cadastrado: ${item.expiresAt ? escapeHtml(formatDateTime(item.expiresAt)) : 'sem prazo específico'}</small><small>Protocolo ${escapeHtml(item.id)}</small></div><div class="inline-row"><select data-warranty-status="${escapeHtml(item.id)}">${WARRANTY_STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${item.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}</select><button class="btn btn-secondary" type="button" data-warranty-save="${escapeHtml(item.id)}">Salvar status</button></div></div>`).join('') || '<div class="empty-state">Nenhum protocolo registrado para esta venda.</div>'}</div></div>
        </div>
      </div></div>`;

    const close = () => { modalRoot.innerHTML = ''; };
    modalRoot.querySelector('#warranty-modal-close')?.addEventListener('click', close);
    modalRoot.querySelector('#warranty-modal-backdrop')?.addEventListener('click', (event) => { if (event.target.id === 'warranty-modal-backdrop') close(); });
    modalRoot.querySelector('#warranty-case-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(event.currentTarget).entries());
      const item = saleItems.find((row) => String(row.productId || row.id || '') === values.productId);
      if (!item) return;
      try {
        const months = Math.max(0, Number(item.warrantyMonths || 0));
        const saleDate = sale.createdAt?.toDate ? sale.createdAt.toDate() : new Date(sale.createdAt || Date.now());
        const expiresAt = Number.isNaN(saleDate.getTime()) ? new Date() : saleDate;
        if (months > 0) expiresAt.setMonth(expiresAt.getMonth() + months);
        const payload = {
          saleId: sale.id,
          customerId: sale.customerId || '',
          customerName: sale.customerName || 'Balcão',
          productId: values.productId,
          productName: item.name || '',
          warrantyMonths: months,
          expiresAt: months > 0 ? expiresAt : null,
          issue: String(values.issue || '').trim(),
          status: 'Aberto',
          openedById: state.currentUser?.uid || '',
          openedByName: state.currentUser?.fullName || ''
        };
        const id = await createDoc(refs.warrantyCases, payload);
        state.warrantyCases = [{ ...payload, id, createdAt: new Date() }, ...(state.warrantyCases || [])];
        await auditModule.log({ module: 'sales', action: 'warranty_open', entityType: 'warranty_case', entityId: id, entityLabel: item.name || id, description: 'Protocolo de garantia aberto.', metadata: { saleId: sale.id, productId: values.productId } });
        renderWarrantyModal(sale);
        showToast('Protocolo de garantia aberto.', 'success');
      } catch (error) { alert(error.message || 'Não foi possível abrir o protocolo.'); }
    });
    modalRoot.querySelectorAll('[data-warranty-save]').forEach((button) => {
      button.addEventListener('click', async () => {
        const id = button.dataset.warrantySave;
        const status = modalRoot.querySelector(`[data-warranty-status="${CSS.escape(id)}"]`)?.value || 'Aberto';
        try {
          await updateByPath('warranty_cases', id, { status, resolvedAt: ['Resolvido', 'Negado'].includes(status) ? new Date() : null, updatedById: state.currentUser?.uid || '', updatedByName: state.currentUser?.fullName || '' });
          state.warrantyCases = (state.warrantyCases || []).map((item) => item.id === id ? { ...item, status, resolvedAt: ['Resolvido', 'Negado'].includes(status) ? new Date() : null } : item);
          await auditModule.log({ module: 'sales', action: 'warranty_status', entityType: 'warranty_case', entityId: id, entityLabel: id, description: `Status de garantia alterado para ${status}.`, metadata: { status } });
          renderWarrantyModal(sale);
          showToast('Status do protocolo atualizado.', 'success');
        } catch (error) { alert(error.message || 'Não foi possível atualizar o protocolo.'); }
      });
    });
  }

  function calculateDraftTotals(draft, formData) {
    const subtotal = (draft.items || []).reduce((sum, item) => {
      return sum + Number(item.salePrice || 0) * Number(item.quantity || 0);
    }, 0);

    const discount = toNumber(formData.discount || 0);
    const total = Math.max(0, subtotal - discount);
    const amountPaid = toNumber(formData.amountPaid || 0);
    const change = Math.max(0, amountPaid - total);

    return { subtotal, discount, total, amountPaid, change };
  }

  function renderEditSaleModal(sale) {
    const modalRoot = document.getElementById('modal-root');
    if (!modalRoot) return;

    const originalItems = Array.isArray(sale.items) ? sale.items : [];
    const originalMap = buildItemMap(originalItems);

    const draft = {
      customerName:
        String(sale.customerName || '').trim() === UNIDENTIFIED_CUSTOMER
          ? ''
          : String(sale.customerName || '').trim(),
      includeCpf: Boolean(String(sale.customerCpf || '').trim()),
      customerCpf: String(sale.customerCpf || '').trim(),
      paymentMethod: sale.paymentMethod || paymentMethods?.[0] || 'Dinheiro',
      discount: Number(sale.discount || 0),
      amountPaid: Number(sale.amountPaid || 0),
      notes: sale.notes || '',
      items: normalizeSaleItemsForEdition(originalItems)
    };

    let editSearchTerm = '';

    function closeModal() {
      modalRoot.innerHTML = '';
    }

    function getEditableAvailableStock(productId) {
      return Number(getAvailableStock(productId) || 0) + Number(originalMap.get(productId) || 0);
    }

    function getDraftItem(productId) {
      return draft.items.find((item) => item.id === productId) || null;
    }

    function addProductToDraft(productId) {
      const product = getProductById(productId);
      if (!product) return;

      const existing = getDraftItem(productId);
      const currentQty = Number(existing?.quantity || 0);
      const allowed = getEditableAvailableStock(productId);

      if (currentQty + 1 > allowed) {
        showToast('Quantidade maior que o estoque disponível para edição.', 'error');
        return;
      }

      if (existing) {
        existing.quantity += 1;
      } else {
        draft.items.push({
          id: product.id,
          name: product.name,
          salePrice: Number(product.salePrice || 0),
          quantity: 1,
          barcode: product.barcode
        });
      }

      renderDraftItems();
      renderDraftSummary();
      renderEditSearchResults();
    }

    function changeDraftQuantity(productId, delta) {
      const row = getDraftItem(productId);
      if (!row) return;

      const nextQty = Number(row.quantity || 0) + Number(delta || 0);

      if (nextQty <= 0) {
        draft.items = draft.items.filter((item) => item.id !== productId);
        renderDraftItems();
        renderDraftSummary();
        renderEditSearchResults();
        return;
      }

      if (nextQty > getEditableAvailableStock(productId)) {
        showToast('Quantidade maior que o estoque disponível para edição.', 'error');
        return;
      }

      row.quantity = nextQty;
      renderDraftItems();
      renderDraftSummary();
      renderEditSearchResults();
    }

    function renderDraftItems() {
      const host = modalRoot.querySelector('#sale-edit-items');
      if (!host) return;

      if (!draft.items.length) {
        host.innerHTML = `
          <div class="empty-state">
            <strong>Nenhum item</strong>
            <span>Adicione produtos à venda editada.</span>
          </div>
        `;
        return;
      }

      host.innerHTML = draft.items
        .map(
          (item) => `
            <div class="list-row">
              <div>
                <strong>${escapeHtml(item.name)}</strong>
                <div class="muted">
                  ${currency(item.salePrice || 0)} · Disponível para edição: ${getEditableAvailableStock(item.id)}
                </div>
              </div>
              <div style="display:flex; gap:6px; align-items:center;">
                <button class="btn btn-secondary" type="button" data-edit-cart-decrease="${escapeHtml(item.id)}">−</button>
                <strong>${Number(item.quantity || 0)}</strong>
                <button class="btn btn-secondary" type="button" data-edit-cart-increase="${escapeHtml(item.id)}">+</button>
                <button class="btn btn-danger" type="button" data-edit-cart-remove="${escapeHtml(item.id)}">Remover</button>
              </div>
            </div>
          `
        )
        .join('');

      host.querySelectorAll('[data-edit-cart-decrease]').forEach((btn) => {
        btn.addEventListener('click', () => changeDraftQuantity(btn.dataset.editCartDecrease, -1));
      });

      host.querySelectorAll('[data-edit-cart-increase]').forEach((btn) => {
        btn.addEventListener('click', () => changeDraftQuantity(btn.dataset.editCartIncrease, 1));
      });

      host.querySelectorAll('[data-edit-cart-remove]').forEach((btn) => {
        btn.addEventListener('click', () => {
          draft.items = draft.items.filter((item) => item.id !== btn.dataset.editCartRemove);
          renderDraftItems();
          renderDraftSummary();
          renderEditSearchResults();
        });
      });
    }

    function renderEditSearchResults() {
      const host = modalRoot.querySelector('#sale-edit-search-results');
      if (!host) return;

      const term = String(editSearchTerm || '').trim().toLowerCase();

      if (!term) {
        host.innerHTML = `
          <div class="empty-state">
            <strong>Pesquisar produto</strong>
            <span>Digite nome ou código de barras para adicionar itens.</span>
          </div>
        `;
        return;
      }

      const results = getActiveProducts()
        .filter((product) =>
          [product.name, product.barcode, product.brand, product.supplier]
            .join(' ')
            .toLowerCase()
            .includes(term)
        )
        .slice(0, 50);

      host.innerHTML =
        results
          .map((product) => {
            const currentQty = Number(getDraftItem(product.id)?.quantity || 0);
            const allowed = getEditableAvailableStock(product.id);
            return `
              <div class="list-row">
                <div>
                  <strong>${escapeHtml(product.name)}</strong>
                  <div class="muted">
                    ${escapeHtml(product.barcode || 'Sem código')} · Estoque atual: ${Number(product.quantity || 0)} · Disponível para edição: ${allowed} · Já na venda: ${currentQty}
                  </div>
                </div>
                <button class="btn btn-secondary" type="button" data-edit-add-product="${escapeHtml(product.id)}">Adicionar</button>
              </div>
            `;
          })
          .join('') ||
        `
          <div class="empty-state">
            <strong>Nenhum produto encontrado</strong>
            <span>Refine sua pesquisa.</span>
          </div>
        `;

      host.querySelectorAll('[data-edit-add-product]').forEach((btn) => {
        btn.addEventListener('click', () => addProductToDraft(btn.dataset.editAddProduct));
      });
    }

    function renderDraftSummary() {
      const totals = calculateDraftTotals(draft, {
        discount: modalRoot.querySelector('#sale-edit-discount')?.value || draft.discount,
        amountPaid: modalRoot.querySelector('#sale-edit-amount-paid')?.value || draft.amountPaid
      });

      const subtotalEl = modalRoot.querySelector('#sale-edit-subtotal');
      const discountEl = modalRoot.querySelector('#sale-edit-discount-view');
      const totalEl = modalRoot.querySelector('#sale-edit-total');
      const changeEl = modalRoot.querySelector('#sale-edit-change');

      if (subtotalEl) subtotalEl.textContent = currency(totals.subtotal);
      if (discountEl) discountEl.textContent = currency(totals.discount);
      if (totalEl) totalEl.textContent = currency(totals.total);
      if (changeEl) changeEl.textContent = currency(totals.change);
    }

    async function saveEditedSale() {
      if (!draft.items.length) {
        alert('A venda precisa ter pelo menos um item.');
        return;
      }

      const reason = String(modalRoot.querySelector('#sale-edit-reason')?.value || '').trim();
      if (!reason) {
        alert('Informe o motivo da edição.');
        return;
      }

      const includeCpf = Boolean(modalRoot.querySelector('#sale-edit-include-cpf')?.checked);
      const customerName = normalizeCustomerName(
        modalRoot.querySelector('#sale-edit-customer-name')?.value || ''
      );
      const customerCpf = includeCpf
        ? normalizeCustomerCpf(modalRoot.querySelector('#sale-edit-customer-cpf')?.value || '')
        : '';

      const paymentMethod =
        modalRoot.querySelector('#sale-edit-payment-method')?.value || 'Dinheiro';
      const notes = modalRoot.querySelector('#sale-edit-notes')?.value || '';
      const discount = toNumber(modalRoot.querySelector('#sale-edit-discount')?.value || 0);
      const payments = paymentMethod === 'Misto'
        ? (Array.isArray(sale.payments) ? sale.payments : [])
        : [{
            method: paymentMethod,
            amount: toNumber(modalRoot.querySelector('#sale-edit-amount-paid')?.value || 0)
          }];
      const amountPaid = paymentMethod === 'Misto'
        ? payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0)
        : toNumber(modalRoot.querySelector('#sale-edit-amount-paid')?.value || 0);

      const nextItems = buildSaleItemsPayload(draft.items);
      validateStockForEditedItems(originalItems, nextItems);

      const totals = calculateDraftTotals(draft, { discount, amountPaid });

      const discountError = getDiscountError(totals.discount, totals.subtotal);
      if (discountError) {
        alert(discountError);
        return;
      }

      if (totals.amountPaid < totals.total) {
        alert('O valor pago é menor que o total da venda.');
        return;
      }
      const cashPaid = payments
        .filter((payment) => String(payment.method || '').toLowerCase().includes('dinheiro'))
        .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
      if (totals.change > cashPaid) {
        alert('O troco só pode ser devolvido a partir do valor recebido em dinheiro.');
        return;
      }

      const payload = {
        customerName,
        customerCpf,
        paymentMethod,
        subtotal: totals.subtotal,
        discount: totals.discount,
        total: totals.total,
        amountPaid: totals.amountPaid,
        change: totals.change,
        payments: payments.filter((payment) => Number(payment.amount || 0) > 0),
        notes,
        items: nextItems,
        editedAt: new Date(),
        editedById: state.currentUser?.uid || '',
        editedByName: state.currentUser?.fullName || '',
        lastEditReason: reason,
        editCount: Number(sale.editCount || 0) + 1
      };

      await saveSaleWithStock({
        saleId: sale.id,
        payload,
        nextItems,
        reason: `Ajuste por edição de venda. Motivo: ${reason}`,
        actor: state.currentUser
      });

      await logSaleAudit({
        action: 'update',
        sale: { ...sale, ...payload },
        reason,
        previousSale: sale,
        nextSale: { ...sale, ...payload }
      });

      closeModal();
      showToast('Venda atualizada com sucesso.', 'success');
    }

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="sale-edit-modal-backdrop">
        <div class="modal-card" style="max-width:980px; width:min(980px, calc(100vw - 24px));">
          <div class="section-header">
            <h2>Editar venda</h2>
            <button class="btn btn-secondary" type="button" id="sale-edit-modal-close">Fechar</button>
          </div>

          <div class="section-stack">
            <div class="panel">
              <div class="section-header">
                <h3>Cliente</h3>
                <span class="muted">Atualize cliente e CPF do cupom</span>
              </div>

              <div class="sales-search-toolbar" style="margin-bottom:14px;">
                <div class="sales-search-main">
                  <input
                    id="sale-edit-product-search"
                    type="text"
                    placeholder="Digite nome do produto ou código de barras"
                    autocomplete="off"
                  />
                </div>
                <div class="sales-search-actions">
                  <button class="btn btn-secondary" type="button" id="sale-edit-select-client-btn">Selecionar cliente</button>
                  <button class="btn btn-secondary" type="button" id="sale-edit-clear-client-btn">Limpar cliente</button>
                </div>
              </div>

              <div class="form-grid" style="margin-bottom:14px;">
                <label style="grid-column:1 / -1;">
                  Cliente
                  <input id="sale-edit-customer-name" type="text" value="${escapeHtml(draft.customerName)}" placeholder="Deixe em branco para cliente não identificado" />
                </label>

                <label style="grid-column:1 / -1; display:flex; align-items:center; gap:8px;">
                  <input id="sale-edit-include-cpf" type="checkbox" style="width:auto;" ${draft.includeCpf ? 'checked' : ''} />
                  <span>Inserir CPF no cupom</span>
                </label>

                <label id="sale-edit-cpf-wrap" style="grid-column:1 / -1; ${draft.includeCpf ? '' : 'display:none;'}">
                  CPF
                  <input id="sale-edit-customer-cpf" type="text" value="${escapeHtml(draft.customerCpf)}" placeholder="Digite o CPF do cliente" />
                </label>
              </div>

              <div id="sale-edit-search-results"></div>
            </div>

            <div class="panel">
              <div class="section-header">
                <h3>Itens da venda</h3>
                <span class="muted">${draft.items.length} item(ns)</span>
              </div>

              <div id="sale-edit-items"></div>

              <div class="form-grid" style="margin-top:14px;">
                <label>
                  Forma de pagamento
                  <select id="sale-edit-payment-method">
                    ${draft.paymentMethod === 'Misto' ? '<option value="Misto" selected>Pagamento dividido</option>' : ''}
                    ${paymentMethods.map((method) => `
                      <option value="${escapeHtml(method)}" ${draft.paymentMethod === method ? 'selected' : ''}>${escapeHtml(method)}</option>
                    `).join('')}
                  </select>
                </label>

                <label>
                  Desconto
                  <input id="sale-edit-discount" type="number" step="0.01" min="0" value="${Number(draft.discount || 0)}" />
                </label>

                <label>
                  Valor pago
                  <input id="sale-edit-amount-paid" type="number" step="0.01" min="0" value="${Number(draft.amountPaid || 0)}" ${draft.paymentMethod === 'Misto' ? 'disabled' : ''} />
                </label>
                <span id="sale-edit-payment-note" class="muted" style="grid-column:1 / -1; ${draft.paymentMethod === 'Misto' ? '' : 'display:none;'}">A divisão atual será mantida enquanto “Pagamento dividido” estiver selecionado. Escolha uma forma única para substituir a divisão.</span>

                <label style="grid-column:1 / -1;">
                  Observações
                  <textarea id="sale-edit-notes">${escapeHtml(draft.notes || '')}</textarea>
                </label>

                <label style="grid-column:1 / -1;">
                  Motivo da edição
                  <textarea id="sale-edit-reason" placeholder="Descreva o motivo da edição" required></textarea>
                </label>
              </div>

              <div class="summary-box" style="margin-top:14px;">
                <div class="summary-line"><span>Subtotal</span><strong id="sale-edit-subtotal">${currency(Number(sale.subtotal || 0))}</strong></div>
                <div class="summary-line"><span>Desconto</span><strong id="sale-edit-discount-view">${currency(Number(sale.discount || 0))}</strong></div>
                <div class="summary-line total"><span>Total</span><strong id="sale-edit-total">${currency(Number(sale.total || 0))}</strong></div>
                <div class="summary-line"><span>Troco</span><strong id="sale-edit-change">${currency(Number(sale.change || 0))}</strong></div>
              </div>

              <div class="form-actions" style="margin-top:14px;">
                <button class="btn btn-primary" type="button" id="sale-edit-save-btn">Salvar alterações</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    modalRoot.querySelector('#sale-edit-modal-close')?.addEventListener('click', closeModal);
    modalRoot.querySelector('#sale-edit-modal-backdrop')?.addEventListener('click', (event) => {
      if (event.target.id === 'sale-edit-modal-backdrop') closeModal();
    });

    modalRoot.querySelector('#sale-edit-product-search')?.addEventListener('input', (event) => {
      editSearchTerm = event.currentTarget.value || '';
      renderEditSearchResults();
    });

    modalRoot.querySelector('#sale-edit-product-search')?.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();

      const product = getProductByBarcode(event.currentTarget.value || '');
      if (!product) {
        showToast('Produto não cadastrado.', 'error');
        return;
      }

      addProductToDraft(product.id);
      event.currentTarget.value = '';
      editSearchTerm = '';
      renderEditSearchResults();
    });

    const bindEditCpfToggle = () => {
      const checkbox = modalRoot.querySelector('#sale-edit-include-cpf');
      const wrap = modalRoot.querySelector('#sale-edit-cpf-wrap');
      const input = modalRoot.querySelector('#sale-edit-customer-cpf');

      if (!checkbox || !wrap || !input) return;

      const sync = () => {
        const checked = checkbox.checked;
        wrap.style.display = checked ? '' : 'none';
        if (!checked) input.value = '';
      };

      checkbox.addEventListener('change', sync);
      sync();
    };

    bindAsyncButton(
      modalRoot.querySelector('#sale-edit-select-client-btn'),
      async () => {
        openClientPicker({
          onSelect: (client) => {
            const nameInput = modalRoot.querySelector('#sale-edit-customer-name');
            const cpfCheck = modalRoot.querySelector('#sale-edit-include-cpf');
            const cpfInput = modalRoot.querySelector('#sale-edit-customer-cpf');
            const clientCpf = getClientCpf(client);

            if (nameInput) nameInput.value = client?.name || '';
            if (clientCpf) {
              if (cpfCheck) cpfCheck.checked = true;
              if (cpfInput) cpfInput.value = clientCpf;
            }

            bindEditCpfToggle();
          }
        });
      },
      { busyLabel: 'Abrindo...' }
    );

    bindAsyncButton(
      modalRoot.querySelector('#sale-edit-clear-client-btn'),
      async () => {
        const nameInput = modalRoot.querySelector('#sale-edit-customer-name');
        const cpfCheck = modalRoot.querySelector('#sale-edit-include-cpf');
        const cpfInput = modalRoot.querySelector('#sale-edit-customer-cpf');

        if (nameInput) nameInput.value = '';
        if (cpfCheck) cpfCheck.checked = false;
        if (cpfInput) cpfInput.value = '';

        bindEditCpfToggle();
        showToast('Cliente limpo.', 'info');
      },
      { busyLabel: 'Limpando...' }
    );

    modalRoot.querySelector('#sale-edit-discount')?.addEventListener('input', renderDraftSummary);
    modalRoot.querySelector('#sale-edit-amount-paid')?.addEventListener('input', renderDraftSummary);
    modalRoot.querySelector('#sale-edit-payment-method')?.addEventListener('change', (event) => {
      const isMixed = event.currentTarget.value === 'Misto';
      const amountInput = modalRoot.querySelector('#sale-edit-amount-paid');
      const paymentNote = modalRoot.querySelector('#sale-edit-payment-note');
      if (amountInput) amountInput.disabled = isMixed;
      if (paymentNote) paymentNote.style.display = isMixed ? '' : 'none';
      renderDraftSummary();
    });

    bindAsyncButton(
      modalRoot.querySelector('#sale-edit-save-btn'),
      async () => {
        await saveEditedSale();
      },
      { busyLabel: 'Salvando...' }
    );

    bindEditCpfToggle();
    renderDraftItems();
    renderEditSearchResults();
    renderDraftSummary();
  }

  function getFilteredSales() {
    return (state.sales || []).filter((sale) => {
      if (sale.deleted === true) return false;

      const customer = String(sale.customerName || '').toLowerCase();
      const paymentMethod = String(sale.paymentMethod || '');
      const hasPaymentMethod = paymentMethod === saleFilters.paymentMethod
        || (Array.isArray(sale.payments) && sale.payments.some((payment) => payment.method === saleFilters.paymentMethod));
      const created = sale.createdAt?.toDate ? sale.createdAt.toDate() : new Date(sale.createdAt || 0);
      const createdKey = Number.isNaN(created.getTime())
        ? ''
        : `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, '0')}-${String(created.getDate()).padStart(2, '0')}`;

      return (
        (!saleFilters.customer || customer.includes(saleFilters.customer.toLowerCase())) &&
        (!saleFilters.paymentMethod || hasPaymentMethod) &&
        (!saleFilters.dateFrom || !createdKey || createdKey >= saleFilters.dateFrom) &&
        (!saleFilters.dateTo || !createdKey || createdKey <= saleFilters.dateTo)
      );
    });
  }

  function buildHistoryRows() {
    const rows = getFilteredSales();

    return (
      rows.map((sale) => `
        <tr>
          <td>${escapeHtml(formatDateTime(sale.createdAt))}</td>
          <td>${escapeHtml(normalizeCustomerName(sale.customerName))}</td>
          <td>${escapeHtml(sale.paymentMethod || '-')}</td>
          <td>${currency(Math.max(0, Number(sale.total || 0) - Number(sale.returnedAmount || 0)))}${Number(sale.returnedAmount || 0) > 0 ? `<small>Devolvido: ${currency(sale.returnedAmount)}</small>` : ''}</td>
          <td>${Array.isArray(sale.items) ? sale.items.length : 0}</td>
          <td>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn btn-secondary" type="button" data-print-sale="${escapeHtml(sale.id)}">Imprimir</button>
              <button class="btn btn-secondary" type="button" data-sale-return="${escapeHtml(sale.id)}" ${getReturnableItems(sale).length ? '' : 'disabled'}>Devolver</button>
              <button class="btn btn-secondary" type="button" data-sale-warranty="${escapeHtml(sale.id)}">Garantia</button>
              <button class="btn btn-secondary" type="button" data-edit-sale="${escapeHtml(sale.id)}" ${Number(sale.returnCount || 0) > 0 ? 'disabled title="Venda com devolução registrada"' : ''}>Editar</button>
              <button class="btn btn-danger" type="button" data-delete-sale="${escapeHtml(sale.id)}" ${Number(sale.returnCount || 0) > 0 ? 'disabled title="Venda com devolução registrada"' : ''}>Excluir</button>
            </div>
          </td>
        </tr>
      `).join('') || '<tr><td colspan="6">Nenhuma venda encontrada.</td></tr>'
    );
  }

  function bindHistoryActions(scopeEl) {
    scopeEl.querySelectorAll('[data-print-sale]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sale = (state.sales || []).find((item) => item.id === btn.dataset.printSale);
        if (!sale) return;
        printModule.printSaleReceipt(normalizeSaleForPrint(sale));
      });
    });

    scopeEl.querySelectorAll('[data-sale-return]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sale = (state.sales || []).find((item) => item.id === btn.dataset.saleReturn);
        if (sale) renderSaleReturnModal(sale);
      });
    });

    scopeEl.querySelectorAll('[data-sale-warranty]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sale = (state.sales || []).find((item) => item.id === btn.dataset.saleWarranty);
        if (sale) renderWarrantyModal(sale);
      });
    });

    scopeEl.querySelectorAll('[data-edit-sale]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sale = (state.sales || []).find((item) => item.id === btn.dataset.editSale);
        if (!sale) return;
        renderEditSaleModal(sale);
      });
    });

    scopeEl.querySelectorAll('[data-delete-sale]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sale = (state.sales || []).find((item) => item.id === btn.dataset.deleteSale);
        if (!sale) return;

        openReasonModal({
          title: 'Excluir venda',
          confirmLabel: 'Excluir venda',
          buttonClass: 'btn btn-danger',
          placeholder: 'Descreva o motivo da exclusão',
          onConfirm: async (reason) => {
            await deleteSale(sale.id, reason);
            const historyTable = document.querySelector('#sales-history-modal-table');
            if (historyTable) {
              historyTable.innerHTML = buildHistoryRows();
              bindHistoryActions(historyTable.closest('.modal-card') || historyTable.parentElement);
            }
          }
        });
      });
    });
  }

  function renderReturnsHistory() {
    const rows = [...(state.salesReturns || [])].slice(0, 100);
    return `
      <div class="table-card" style="margin-bottom:14px;">
        <div class="section-header"><h3>Devoluções recentes</h3><span class="muted">${rows.length} registro(s)</span></div>
        <div class="table-wrap"><table><thead><tr><th>Data</th><th>Venda/cliente</th><th>Reembolso</th><th>Forma</th><th>Motivo</th></tr></thead><tbody>
          ${rows.map((item) => `<tr><td>${escapeHtml(formatDateTime(item.createdAt))}</td><td>${escapeHtml(item.saleLabel || item.saleId || '-')}</td><td>${currency(item.refundAmount || 0)}</td><td>${escapeHtml(item.refundMethod || '-')}</td><td>${escapeHtml(item.reason || '-')}</td></tr>`).join('') || '<tr><td colspan="5">Nenhuma devolução registrada.</td></tr>'}
        </tbody></table></div>
      </div>`;
  }

  function openHistoryModal() {
    const modalRoot = document.getElementById('modal-root');
    if (!modalRoot) return;

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="sales-history-modal-backdrop">
        <div class="modal-card sales-history-modal-card" style="width:min(1100px, calc(100vw - 24px)); max-width:min(1100px, calc(100vw - 24px));">
          <div class="section-header">
            <div>
              <h2>Histórico de vendas</h2>
              <span class="muted">Filtros, impressão, edição e exclusão</span>
            </div>
            <button class="btn btn-secondary" type="button" id="sales-history-modal-close">Fechar</button>
          </div>

          <div class="search-row sales-history-filters" style="margin-bottom:14px;">
            <input id="sales-filter-customer" placeholder="Cliente" value="${escapeHtml(saleFilters.customer)}" />
            <select id="sales-filter-payment">
              <option value="">Todas as formas</option>
              ${paymentMethods.map((method) => `<option value="${escapeHtml(method)}" ${saleFilters.paymentMethod === method ? 'selected' : ''}>${escapeHtml(method)}</option>`).join('')}
              <option value="Misto" ${saleFilters.paymentMethod === 'Misto' ? 'selected' : ''}>Pagamento dividido</option>
            </select>
            <input id="sales-filter-date-from" type="date" value="${saleFilters.dateFrom}" />
            <input id="sales-filter-date-to" type="date" value="${saleFilters.dateTo}" />
            <button class="btn btn-secondary" type="button" id="sales-filter-apply">Filtrar</button>
            <button class="btn btn-secondary" type="button" id="sales-filter-clear">Limpar</button>
          </div>

          ${renderReturnsHistory()}

          <div class="table-wrap scroll-dual">
            <table>
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Cliente</th>
                  <th>Pagamento</th>
                  <th>Total</th>
                  <th>Itens</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody id="sales-history-modal-table">${buildHistoryRows()}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    const closeModal = () => {
      modalRoot.innerHTML = '';
    };

    const modalCard = modalRoot.querySelector('.sales-history-modal-card');
    const table = modalRoot.querySelector('#sales-history-modal-table');

    modalRoot.querySelector('#sales-history-modal-close')?.addEventListener('click', closeModal);
    modalRoot.querySelector('#sales-history-modal-backdrop')?.addEventListener('click', (event) => {
      if (event.target.id === 'sales-history-modal-backdrop') closeModal();
    });

    bindHistoryActions(modalCard);

    modalRoot.querySelector('#sales-filter-apply')?.addEventListener('click', () => {
      saleFilters.customer = modalRoot.querySelector('#sales-filter-customer')?.value || '';
      saleFilters.paymentMethod = modalRoot.querySelector('#sales-filter-payment')?.value || '';
      saleFilters.dateFrom = modalRoot.querySelector('#sales-filter-date-from')?.value || '';
      saleFilters.dateTo = modalRoot.querySelector('#sales-filter-date-to')?.value || '';
      table.innerHTML = buildHistoryRows();
      bindHistoryActions(modalCard);
    });

    bindAsyncButton(
      modalRoot.querySelector('#sales-filter-clear'),
      async () => {
        saleFilters = { customer: '', paymentMethod: '', dateFrom: '', dateTo: '' };
        modalRoot.querySelector('#sales-filter-customer').value = '';
        modalRoot.querySelector('#sales-filter-payment').value = '';
        modalRoot.querySelector('#sales-filter-date-from').value = '';
        modalRoot.querySelector('#sales-filter-date-to').value = '';
        table.innerHTML = buildHistoryRows();
        bindHistoryActions(modalCard);
      },
      { busyLabel: 'Limpando...' }
    );
  }

  function bindCpfToggle() {
    const checkbox = tabEls.sales.querySelector('#sale-include-cpf');
    const wrap = tabEls.sales.querySelector('#sale-cpf-wrap');
    const input = tabEls.sales.querySelector('#sale-customer-cpf');

    if (!checkbox || !wrap || !input) return;

    const sync = () => {
      const checked = checkbox.checked;
      wrap.style.display = checked ? '' : 'none';
      if (!checked) input.value = '';
    };

    checkbox.addEventListener('change', sync);
    sync();
  }

 function render() {
  const { subtotal, discount, total, change } = calculateCartTotal();
  const currentPayments = getPaymentBreakdown();
  const paymentLinesMarkup = (currentPayments.length
    ? currentPayments
    : [{ method: paymentMethods?.[0] || 'Dinheiro', amount: 0 }])
    .map((payment) => renderPaymentLine(payment))
    .join('');

  tabEls.sales.innerHTML = `
    <div class="sales-compact-page">
      <div class="sales-compact-grid">
        <div class="sales-compact-left">
          <div class="sale-pos-toolbar">
            <div class="sale-pos-brand">
              <img class="brand-mark" src="./assets/icons/gestao-v-mark.svg" alt="" />
              <strong>PDV</strong>
            </div>
            <div class="sale-customer-control">
              <label class="sale-customer-field" for="sale-customer-name">
                <span class="sale-field-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.2"/><path d="M5 20a7 7 0 0 1 14 0"/></svg></span>
                <input id="sale-customer-name" type="text" value="${escapeHtml(selectedClient?.name || '')}" placeholder="Cliente não identificado" aria-label="Buscar cliente cadastrado ou informar cliente" aria-controls="sale-client-suggestions" aria-expanded="false" autocomplete="off" />
              </label>
              <div id="sale-client-suggestions" class="sale-client-suggestions" role="listbox" aria-label="Clientes cadastrados" hidden></div>
            </div>
            <button class="btn btn-secondary sale-tool-button" type="button" id="sale-select-client-btn">Selecionar cliente</button>
            <button class="btn btn-secondary sale-tool-button sale-clear-client-button" type="button" id="sale-clear-client-btn" aria-label="Limpar cliente" title="Limpar cliente">Limpar</button>
            <button class="btn btn-secondary sale-tool-button sale-history-button" type="button" id="sale-open-history-btn">Histórico</button>
            <details class="sale-shortcuts-menu">
              <summary class="btn btn-secondary sale-tool-button" aria-label="Mostrar atalhos do teclado" title="Atalhos do teclado">
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h.01M10.5 9h.01M14 9h.01M17.5 9h.01M7 12.5h.01M10.5 12.5h.01M14 12.5h.01M17.5 12.5h.01M8 16h8"/></svg>
                <span>Atalhos</span>
              </summary>
              <div class="shortcut-card sale-shortcuts-row sale-shortcuts-popover" role="group" aria-label="Atalhos de teclado do PDV">
                <div class="shortcut-row"><span class="shortcut-key">F2</span><span class="shortcut-label">Buscar produto</span></div>
                <div class="shortcut-row"><span class="shortcut-key">F3</span><span class="shortcut-label">Selecionar cliente</span></div>
                <div class="shortcut-row"><span class="shortcut-key">F4</span><span class="shortcut-label">Limpar cliente</span></div>
                <div class="shortcut-row"><span class="shortcut-key">F7</span><span class="shortcut-label">Abrir histórico</span></div>
                <div class="shortcut-row"><span class="shortcut-key">F8</span><span class="shortcut-label">Finalizar venda</span></div>
                <div class="shortcut-row"><span class="shortcut-key">ESC</span><span class="shortcut-label">Limpar carrinho ou sair da tela cheia</span></div>
              </div>
            </details>
            <button class="btn btn-secondary sale-tool-button sale-fullscreen-button" type="button" id="pos-fullscreen-btn" aria-pressed="false" title="Expandir o PDV para tela cheia">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/></svg>
              <span data-fullscreen-label>Tela cheia</span>
            </button>
            <label class="sale-cpf-check" for="sale-include-cpf">
              <input id="sale-include-cpf" type="checkbox" ${getClientCpf(selectedClient) ? 'checked' : ''} />
              <span>CPF</span>
            </label>
            <label id="sale-cpf-wrap" class="sale-cpf-field" style="display:none;">
              CPF
              <input id="sale-customer-cpf" type="text" value="${escapeHtml(getClientCpf(selectedClient))}" placeholder="000.000.000-00" inputmode="numeric" />
            </label>
          </div>

          <div class="panel sale-search-panel">
            <div class="sale-search-heading">
              <strong>Buscar produto</strong>
              <span class="sale-shortcut-hint">F2</span>
            </div>

            <input
              id="sale-product-search"
              type="text"
              placeholder="Nome ou código de barras"
              aria-label="Buscar produto por nome ou código de barras"
              autocomplete="off"
              value="${escapeHtml(searchTerm)}"
            />

            <div id="sale-search-results" class="panel-scroll sale-search-results-v3" style="margin-top:8px;"></div>
          </div>

          <div class="panel sale-cart-panel">
            <div class="section-header">
              <div>
                <h3>Carrinho</h3>
              </div>
              <span class="sale-cart-count"><span id="sale-items-count">${state.cart.length}</span> <span id="sale-items-label">${state.cart.length === 1 ? 'item' : 'itens'}</span></span>
            </div>

            <div id="sale-cart-items" class="panel-scroll sale-cart-items-v3"></div>
          </div>
        </div>

        <div class="sales-right-column">
          <div class="panel cash-highlight sale-summary-panel">
            <div class="section-header">
              <div>
                <h3>Resumo da venda</h3>
              </div>
              <span class="sale-summary-status" role="status" aria-live="polite" aria-atomic="true">Aguardando itens</span>
            </div>

            <div class="sale-summary-grid">
              <div class="sale-payment-group">
                <div class="sale-payment-heading">
                  <strong>Pagamento</strong>
                  <button class="btn btn-secondary" type="button" id="sale-add-payment-btn">+ Forma</button>
                </div>
                <div id="sale-payment-lines">${paymentLinesMarkup}</div>
              </div>

              <label class="sale-discount-field">
                Desconto
                <input name="discount" type="number" step="0.01" min="0" value="${discount}" />
                <span id="sale-discount-hint" class="muted sale-discount-hint"></span>
              </label>

              <details class="sale-coupon-details">
                <summary>Aplicar cupom <span>${appliedCoupon ? escapeHtml(appliedCoupon.code) : 'Opcional'}</span></summary>
                <div class="sale-coupon-controls">
                  <input id="sale-coupon-code" type="text" placeholder="Código do cupom" aria-label="Código do cupom" value="${escapeHtml(appliedCoupon?.code || '')}" />
                  <button class="btn btn-secondary" type="button" id="sale-apply-coupon">Aplicar</button>
                  <button class="btn btn-secondary" type="button" id="sale-remove-coupon">Remover</button>
                </div>
                <span id="sale-coupon-status" class="sale-coupon-status" role="status" aria-live="polite">${appliedCoupon ? `${escapeHtml(appliedCoupon.code)}: desconto de ${currency(appliedCoupon.discount)} aplicado.` : 'Cupom não aplicado.'}</span>
              </details>

              <details class="sale-notes-collapsible">
                <summary>Adicionar observação <span>Opcional</span></summary>
                <textarea name="notes" placeholder="Observações da venda"></textarea>
              </details>
            </div>

            <div class="summary-box">
              <div class="summary-line"><span>Subtotal</span><strong id="sale-subtotal">${currency(subtotal)}</strong></div>
              <div class="summary-line"><span>Desconto</span><strong id="sale-discount-view">${currency(discount)}</strong></div>
              <div class="summary-line total"><span>Total</span><strong id="sale-total">${currency(total)}</strong></div>
              <div class="summary-line"><span>Troco</span><strong id="sale-change">${currency(change)}</strong></div>
            </div>

            <div class="form-actions sale-summary-actions">
              <button class="btn btn-primary" type="button" id="finish-sale-btn">Finalizar venda</button>
              <button class="btn btn-secondary" type="button" id="clear-cart-btn">Limpar carrinho</button>
            </div>
          </div>

        </div>
      </div>
    </div>
  `;

  const searchInput = tabEls.sales.querySelector('#sale-product-search');
  bindFullscreenButton();
  bindClientSuggestions();

  searchInput?.addEventListener('input', (event) => {
    searchTerm = event.currentTarget.value || '';
    renderSearchResults();
  });

  searchInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      tryAddProductByBarcode(event.currentTarget.value || '', true);
    }
  });

  bindAsyncButton(
    tabEls.sales.querySelector('#sale-select-client-btn'),
    async () => {
      openClientPicker({
        onSelect: (client) => {
          selectClient(client);
        }
      });
    },
    { busyLabel: 'Abrindo...' }
  );

  bindAsyncButton(
    tabEls.sales.querySelector('#sale-clear-client-btn'),
    async () => {
      const clientInput = tabEls.sales.querySelector('#sale-customer-name');
      const cpfCheck = tabEls.sales.querySelector('#sale-include-cpf');
      const cpfInput = tabEls.sales.querySelector('#sale-customer-cpf');

      if (clientInput) clientInput.value = '';
      selectedClient = null;
      hideClientSuggestions();
      if (cpfCheck) cpfCheck.checked = false;
      if (cpfInput) cpfInput.value = '';

      bindCpfToggle();
      showToast('Cliente limpo.', 'info');
    },
    { busyLabel: 'Limpando...' }
  );

  bindAsyncButton(
    tabEls.sales.querySelector('#sale-open-history-btn'),
    async () => {
      openHistoryModal();
    },
    { busyLabel: 'Abrindo...' }
  );

  tabEls.sales.querySelector('input[name="discount"]')?.addEventListener('input', (event) => {
    if (appliedCoupon && Math.abs(toNumber(event.currentTarget.value) - appliedCoupon.discount) >= 0.005) {
      clearSaleCoupon({ resetDiscount: false });
      return;
    }
    updateSaleSummary();
  });
  tabEls.sales.querySelector('#sale-apply-coupon')?.addEventListener('click', applySaleCoupon);
  tabEls.sales.querySelector('#sale-remove-coupon')?.addEventListener('click', () => clearSaleCoupon());
  tabEls.sales.querySelector('#sale-coupon-code')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      applySaleCoupon();
    }
  });
  bindPaymentEvents();

  bindAsyncButton(
    tabEls.sales.querySelector('#finish-sale-btn'),
    async () => {
      await finishSale();
    },
    { busyLabel: 'Finalizando...' }
  );

  bindAsyncButton(
    tabEls.sales.querySelector('#clear-cart-btn'),
    async () => {
      clearCartWithFeedback();
    },
    { busyLabel: 'Limpando...' }
  );

  renderSearchResults();
  renderCart();
  updateSaleSummary();
  bindCpfToggle();
  bindKeyboardShortcuts();
  focusSearchInput();
}

  return {
    render
  };
}
