import { escapeHtml, bindSubmitGuard, bindAsyncButton } from './ui.js';

export function createSettingsModule(ctx) {
  const {
    state,
    tabEls,
    listCollection,
    createDoc,
    updateByPath,
    refs,
    changeCurrentPassword,
    setTheme,
    getPreferredTheme,
    setAccentTheme,
    auditModule,
    cashierModule,
    navigateTo,
    onServiceOrdersSettingsChanged,
    backupModule,
    printModule,
    excelModule,
    canImportBackup
  } = ctx;

  let auditFilters = {
    module: '',
    action: '',
    entityType: '',
    entityLabel: '',
    user: '',
    dateFrom: '',
    dateTo: ''
  };

  let shouldShowAuditLogs = false;
  let activeSettingsSection = 'general';

  function getSetupSteps() {
    const manual = state.settings?.setupChecklist || {};
    return [
      { key: 'store', label: 'Identificação e contato da loja', done: Boolean(
        String(state.settings?.storeName || '').trim()
        && state.settings?.storeName !== 'Minha Loja'
        && String(state.settings?.address || '').trim()
        && state.settings?.address !== 'Endereço da loja'
      ) },
      { key: 'cash', label: 'Definir quantidade de caixas', done: Boolean(state.settings?.id && Number(state.settings?.cashRegisterCount || 1) >= 1) },
      { key: 'products', label: 'Cadastrar produtos e categorias', done: (state.products || []).some((item) => item.deleted !== true) },
      { key: 'users', label: 'Criar acessos individuais para a equipe', done: (state.users || []).filter((item) => item.deleted !== true && item.active !== false).length > 1 },
      { key: 'receipt', label: 'Informar que o comprovante é não fiscal', done: manual.receiptReviewed === true },
      { key: 'thermal', label: 'Testar a impressora de comprovantes', done: manual.thermalTested === true },
      { key: 'backup', label: 'Exportar e guardar o primeiro backup', done: manual.backupExported === true }
    ];
  }

  function renderSetupAssistant() {
    const steps = getSetupSteps();
    const done = steps.filter((step) => step.done).length;
    return `
      <div class="table-card setup-assistant">
        <div class="section-header"><div><h3>Assistente de implantação</h3><p class="muted">Checklist recomendado para preparar esta instalação para a loja.</p></div><strong>${done}/${steps.length}</strong></div>
        <div class="stack-list slim-list">${steps.map((step) => `
          <div class="list-item setup-checklist-item">
            <span class="setup-check ${step.done ? 'is-done' : ''}" aria-label="${step.done ? 'Concluído' : 'Pendente'}">${step.done ? '✓' : '•'}</span>
            <span>${escapeHtml(step.label)}</span>
            ${step.key === 'products' ? '<button class="btn btn-secondary" type="button" data-setup-go="products">Abrir produtos</button>' : ''}
            ${step.key === 'cash' ? '<button class="btn btn-secondary" type="button" data-setup-go="cashier">Abrir caixa</button>' : ''}
            ${step.key === 'users' ? '<button class="btn btn-secondary" type="button" data-setup-go="users">Gerir acessos</button>' : ''}
            ${['receipt', 'thermal', 'backup'].includes(step.key) ? `<button class="btn btn-secondary" type="button" data-setup-mark="${step.key}" ${step.done ? 'disabled' : ''}>${step.done ? 'Concluído' : step.key === 'thermal' ? 'Confirmar teste' : 'Marcar como feito'}</button>` : ''}
          </div>`).join('')}</div>
        <p class="auth-hint">Cada cliente usa sua própria instalação Firebase. No plano Spark, mantenha o backup manual em local seguro. A emissão fiscal continua fora desta instalação.</p>
      </div>`;
  }

  async function markSetupStep(key) {
    const setupChecklist = { ...(state.settings?.setupChecklist || {}) };
    const field = key === 'receipt' ? 'receiptReviewed' : key === 'thermal' ? 'thermalTested' : key === 'backup' ? 'backupExported' : '';
    if (!field) return;
    setupChecklist[field] = true;
    const existing = (await listCollection('settings')).find((item) => item.scope === 'system');
    if (existing) {
      await updateByPath('settings', existing.id, { setupChecklist });
      state.settings = { ...state.settings, id: existing.id, setupChecklist };
    } else {
      const id = await createDoc(refs.settings, { ...state.settings, scope: 'system', setupChecklist });
      state.settings = { ...state.settings, id, setupChecklist };
    }
    render();
  }

  function applySettingsSection() {
    tabEls.settings.querySelectorAll('[data-settings-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.settingsPanel !== activeSettingsSection;
    });
    tabEls.settings.querySelectorAll('[data-settings-section]').forEach((button) => {
      const active = button.dataset.settingsSection === activeSettingsSection;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  async function saveServiceOrdersSettings() {
    const form = tabEls.settings.querySelector('#service-orders-settings-form');
    if (!form) return;
    const enabled = form.elements.serviceOrdersEnabled.checked;
    const branch = String(form.elements.serviceOrdersBranch.value || 'informatica');
    const branchCustom = String(form.elements.serviceOrdersBranchCustom.value || '').trim();
    const allowedBranches = ['informatica', 'celulares', 'impressoras', 'refrigeracao', 'eletrodomesticos', 'automotiva', 'outros'];
    if (!allowedBranches.includes(branch)) {
      alert('Selecione um ramo válido para as ordens de serviço.');
      return;
    }
    if (enabled && branch === 'outros' && !branchCustom) {
      alert('Descreva o ramo de assistência selecionado como "Outro".');
      form.elements.serviceOrdersBranchCustom.focus();
      return;
    }

    const payload = {
      serviceOrdersEnabled: enabled,
      serviceOrdersBranch: branch,
      serviceOrdersBranchCustom: branch === 'outros' ? branchCustom : ''
    };
    try {
      const existing = (await listCollection('settings')).find((item) => item.scope === 'system');
      if (existing) {
        await updateByPath('settings', existing.id, payload);
        state.settings = { ...state.settings, ...payload, id: existing.id, scope: 'system' };
      } else {
        const id = await createDoc(refs.settings, { ...state.settings, ...payload, scope: 'system' });
        state.settings = { ...state.settings, ...payload, id, scope: 'system' };
      }
    } catch (error) {
      alert(error.message || 'Não foi possível salvar a configuração das ordens de serviço.');
      return;
    }
    try {
      await auditModule?.log?.({
        module: 'settings',
        action: 'service_orders_configure',
        entityType: 'settings',
        entityId: state.settings.id || '',
        entityLabel: 'Módulo de ordens de serviço',
        description: `OS ${enabled ? 'ativada' : 'desativada'} para o ramo ${branch === 'outros' ? branchCustom : branch}.`,
        metadata: payload
      });
    } catch (error) {
      console.warn('Não foi possível registrar a auditoria da configuração de OS:', error);
    }
    onServiceOrdersSettingsChanged?.();
    showToast(enabled ? 'Módulo de ordens de serviço ativado.' : 'Módulo de ordens de serviço desativado.', 'success');
  }

  async function saveSettings() {
    const form = tabEls.settings.querySelector('#settings-form');
    const payload = Object.fromEntries(new FormData(form).entries());

    payload.lowStockThreshold = Number(payload.lowStockThreshold || 5);
    payload.cashRegisterCount = Number(payload.cashRegisterCount || 1);
    if (!Number.isInteger(payload.cashRegisterCount)
      || payload.cashRegisterCount < 1
      || payload.cashRegisterCount > 10) {
      alert('A quantidade de terminais precisa ser um número inteiro entre 1 e 10.');
      return;
    }
    payload.operatorDiscountLimit = Number(payload.operatorDiscountLimit ?? 0);
    payload.thermalCompactMode = payload.thermalCompactMode === 'true';
    payload.thermalAutoPrint = payload.thermalAutoPrint === 'true';

    if (!Number.isFinite(payload.operatorDiscountLimit)
      || payload.operatorDiscountLimit < 0
      || payload.operatorDiscountLimit > 100) {
      alert('O limite de desconto para operadores deve estar entre 0% e 100%.');
      return;
    }

    const chosenTheme = payload.theme || 'system';
    delete payload.theme;
    payload.accentTheme = ['blue', 'emerald', 'violet'].includes(payload.accentTheme)
      ? payload.accentTheme
      : 'blue';

    const existing = (await listCollection('settings')).find((item) => item.scope === 'system');

    const previous = existing || {};

    const changes = [];
    const fieldsToTrack = [
      { field: 'storeName', label: 'Nome da loja' },
      { field: 'address', label: 'Endereço da loja' },
      { field: 'phone', label: 'Telefone da loja' },
      { field: 'thermalWidth', label: 'Largura térmica' },
      { field: 'thermalCompactMode', label: 'Modo compacto' },
      { field: 'thermalAutoPrint', label: 'Impressão automática' },
      { field: 'warrantyText', label: 'Texto de garantia' },
      { field: 'lowStockThreshold', label: 'Limite de estoque baixo' },
      { field: 'cashRegisterCount', label: 'Quantidade de caixas' },
      { field: 'operatorDiscountLimit', label: 'Limite de desconto do operador (%)' },
      { field: 'accentTheme', label: 'Cor de destaque' }
    ];

    fieldsToTrack.forEach(({ field, label }) => {
      const oldValue = previous[field];
      const newValue = payload[field];
      if (String(oldValue ?? '') !== String(newValue ?? '')) {
        changes.push({
          field,
          label,
          from: oldValue ?? '',
          to: newValue ?? ''
        });
      }
    });

    if (existing) {
      await updateByPath('settings', existing.id, {
        ...payload,
        scope: 'system'
      });

      await auditModule.log({
        module: 'settings',
        action: 'update',
        entityType: 'settings',
        entityId: existing.id,
        entityLabel: 'Configurações gerais',
        description: 'Configurações gerais atualizadas.',
        metadata: { changes }
      });
    } else {
      const createdId = await createDoc(refs.settings, {
        ...payload,
        scope: 'system'
      });

      await auditModule.log({
        module: 'settings',
        action: 'create',
        entityType: 'settings',
        entityId: createdId,
        entityLabel: 'Configurações gerais',
        description: 'Configurações gerais criadas.',
        metadata: { changes }
      });
      state.settings = { ...state.settings, ...payload, id: createdId, scope: 'system' };
    }

    if (existing) state.settings = { ...state.settings, ...payload, id: existing.id, scope: 'system' };

    setTheme(chosenTheme);
    setAccentTheme(payload.accentTheme);
    alert('Configurações salvas com sucesso.');
  }

  async function savePassword() {
    const form = tabEls.settings.querySelector('#password-form');
    const formData = new FormData(form);

    const currentPassword = String(formData.get('currentPassword') || '');
    const newPassword = String(formData.get('newPassword') || '');

    await changeCurrentPassword(currentPassword, newPassword);

    await auditModule.log({
      module: 'settings',
      action: 'password_change',
      entityType: 'user',
      entityId: state.currentUser?.uid || '',
      entityLabel: state.currentUser?.fullName || '',
      description: 'Senha do usuário alterada.',
      metadata: {
        changes: [
          {
            field: 'password',
            label: 'Senha',
            from: '********',
            to: '********'
          }
        ]
      }
    });

    form.reset();
    alert('Senha atualizada com sucesso.');
  }

  function bindAuditFilters() {
    tabEls.settings.querySelector('#audit-filter-apply')?.addEventListener('click', () => {
      auditFilters.module = tabEls.settings.querySelector('#audit-filter-module')?.value || '';
      auditFilters.action = tabEls.settings.querySelector('#audit-filter-action')?.value || '';
      auditFilters.entityType = tabEls.settings.querySelector('#audit-filter-entity-type')?.value || '';
      auditFilters.entityLabel = tabEls.settings.querySelector('#audit-filter-entity-label')?.value || '';
      auditFilters.user = tabEls.settings.querySelector('#audit-filter-user')?.value || '';
      auditFilters.dateFrom = tabEls.settings.querySelector('#audit-filter-date-from')?.value || '';
      auditFilters.dateTo = tabEls.settings.querySelector('#audit-filter-date-to')?.value || '';
      shouldShowAuditLogs = true;
      render();
    });

    tabEls.settings.querySelector('#audit-filter-clear')?.addEventListener('click', () => {
      auditFilters = {
        module: '',
        action: '',
        entityType: '',
        entityLabel: '',
        user: '',
        dateFrom: '',
        dateTo: ''
      };
      shouldShowAuditLogs = false;
      render();
    });
  }

  function bindBackupEvents() {
    bindAsyncButton(tabEls.settings.querySelector('#backup-export-btn'), async () => {
      backupModule.downloadBackup();
      await markSetupStep('backup');
    }, { busyLabel: 'Exportando...' });

    const input = tabEls.settings.querySelector('#backup-import-file');
    const previewHost = tabEls.settings.querySelector('#backup-import-preview');
    input?.addEventListener('change', async () => {
      if (!input.files?.[0]) {
        if (previewHost) previewHost.textContent = 'Selecione um arquivo para validar e visualizar os registros.';
        return;
      }
      try {
        const result = await backupModule.previewBackupFile(input.files[0]);
        if (!previewHost) return;
        if (!result.valid) {
          previewHost.innerHTML = `<strong>Backup inválido</strong><ul>${result.errors.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
          return;
        }
        const counts = Object.entries(result.counts).map(([name, count]) => `${name}: ${count}`).join(' · ') || 'Nenhum registro para importar';
        const warnings = result.warnings.length ? `<ul>${result.warnings.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : '';
        previewHost.innerHTML = `<strong>Backup válido · ${result.total} registro(s)</strong><p>${escapeHtml(counts)}</p>${warnings}<p>Os documentos com o mesmo ID serão substituídos. Os demais dados atuais serão mantidos.</p>`;
      } catch (error) {
        if (previewHost) previewHost.textContent = error.message || 'Não foi possível validar o arquivo.';
      }
    });

    bindAsyncButton(tabEls.settings.querySelector('#backup-import-btn'), async () => {
      if (!canImportBackup(state.currentUser)) {
        alert('Somente o usuário master pode importar backup.');
        return;
      }

      const file = input?.files?.[0];

      if (!file) {
        alert('Selecione um arquivo de backup em JSON.');
        return;
      }

      const preview = await backupModule.previewBackupFile(file);
      if (!preview.valid) throw new Error(preview.errors.join('\n'));
      const records = Object.entries(preview.counts).map(([name, count]) => `${name}: ${count}`).join('\n');
      const warnings = preview.warnings.length ? `\n\nAvisos:\n${preview.warnings.join('\n')}` : '';
      const confirmed = window.confirm(
        `Backup válido com ${preview.total} registro(s).\n\n${records}${warnings}\n\nA importação substitui documentos de mesmo ID e mantém os outros registros. Alguns históricos imutáveis já existentes serão ignorados. Deseja continuar?`
      );
      if (!confirmed) return;
      await backupModule.importBackupFile(file);
      if (previewHost) previewHost.textContent = 'Importação concluída. Os dados serão atualizados conforme sincronização do Firestore.';
      input.value = '';
    }, { busyLabel: 'Importando...' });
  }

  function bindExcelEvents() {
    bindAsyncButton(tabEls.settings.querySelector('#excel-export-btn'), async () => {
      excelModule.exportAllExcel();
    }, { busyLabel: 'Exportando...' });

    bindAsyncButton(tabEls.settings.querySelector('#excel-import-btn'), async () => {
      if (!canImportBackup(state.currentUser)) {
        alert('Somente o usuário master pode importar Excel.');
        return;
      }

      const input = tabEls.settings.querySelector('#excel-import-file');
      const file = input?.files?.[0];

      if (!file) {
        alert('Selecione um arquivo Excel.');
        return;
      }

      await excelModule.importExcelFile(file);
      input.value = '';
    }, { busyLabel: 'Importando...' });
  }

  function bindPrintEvents() {
    bindAsyncButton(tabEls.settings.querySelector('#thermal-test-print-btn'), async () => {
      printModule.printSaleReceipt({
        customerName: 'Cliente teste',
        paymentMethod: 'Dinheiro',
        subtotal: 50,
        discount: 5,
        total: 45,
        amountPaid: 50,
        change: 5,
        items: [
          { productId: '1', name: 'Produto teste 1', quantity: 1, unitPrice: 20, total: 20 },
          { productId: '2', name: 'Produto teste 2', quantity: 1, unitPrice: 30, total: 30 }
        ]
      });
    }, { busyLabel: 'Abrindo...' });
  }

  function bindAuditPrint() {
    bindAsyncButton(tabEls.settings.querySelector('#audit-print-btn'), async () => {
      auditModule.printFilteredLogs(auditFilters, shouldShowAuditLogs);
    }, { busyLabel: 'Abrindo...' });
  }

  function bindEvents() {
    tabEls.settings.querySelectorAll('[data-setup-go]').forEach((button) => {
      button.addEventListener('click', () => navigateTo?.(button.dataset.setupGo));
    });
    tabEls.settings.querySelectorAll('[data-setup-mark]').forEach((button) => {
      button.addEventListener('click', async () => {
        try {
          await markSetupStep(button.dataset.setupMark);
          if (button.dataset.setupMark === 'receipt') alert('Confirme ao cliente que este comprovante é não fiscal e não substitui documento fiscal.');
        } catch (error) { alert(error.message || 'Não foi possível atualizar o checklist.'); }
      });
    });
    tabEls.settings.querySelectorAll('[data-settings-section]').forEach((button) => {
      button.addEventListener('click', () => {
        activeSettingsSection = button.dataset.settingsSection || 'general';
        applySettingsSection();
      });
    });

    bindSubmitGuard(tabEls.settings.querySelector('#settings-form'), saveSettings, {
      busyLabel: 'Salvando...'
    });

    bindSubmitGuard(tabEls.settings.querySelector('#service-orders-settings-form'), saveServiceOrdersSettings, {
      busyLabel: 'Salvando...'
    });
    const serviceOrdersBranch = tabEls.settings.querySelector('#service-orders-branch');
    const serviceOrdersCustom = tabEls.settings.querySelector('#service-orders-branch-custom-wrap');
    const updateCustomBranchVisibility = () => {
      if (serviceOrdersCustom) serviceOrdersCustom.hidden = serviceOrdersBranch?.value !== 'outros';
    };
    serviceOrdersBranch?.addEventListener('change', updateCustomBranchVisibility);
    updateCustomBranchVisibility();

    bindSubmitGuard(tabEls.settings.querySelector('#password-form'), savePassword, {
      busyLabel: 'Atualizando...'
    });

    bindAuditFilters();
    bindBackupEvents();
    bindExcelEvents();
    bindPrintEvents();
    bindAuditPrint();
  }

  function renderFinancialSummary() {
    const accounts = state.accountsReceivable || [];
    const cashSessions = state.cashSessions || [];

    const totalOpen = accounts.reduce((sum, item) => sum + Number(item.openAmount || 0), 0);
    const totalReceived = accounts.reduce((sum, item) => sum + Number(item.receivedAmount || 0), 0);

    const overdueCount = accounts.filter((item) => {
      if (!item.dueDate || Number(item.openAmount || 0) <= 0) return false;

      const due = new Date(`${item.dueDate}T00:00:00`);
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      return due < today;
    }).length;

    const latestCash = [...cashSessions].sort((a, b) => {
      const da = a.openedAt?.toDate ? a.openedAt.toDate().getTime() : new Date(a.openedAt || 0).getTime();
      const db = b.openedAt?.toDate ? b.openedAt.toDate().getTime() : new Date(b.openedAt || 0).getTime();
      return db - da;
    })[0];

    return `
      <div class="cards-grid">
        <div class="metric-card">
          <span>Contas em aberto</span>
          <strong>${totalOpen.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</strong>
        </div>
        <div class="metric-card">
          <span>Total já recebido</span>
          <strong>${totalReceived.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</strong>
        </div>
        <div class="metric-card">
          <span>Contas vencidas</span>
          <strong>${overdueCount}</strong>
        </div>
        <div class="metric-card">
          <span>Último fechamento</span>
          <strong>${latestCash ? (latestCash.closingAmount || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : 'R$ 0,00'}</strong>
        </div>
      </div>
    `;
  }

  function render() {
    const selectedTheme = getPreferredTheme();
    const selectedAccent = state.settings?.accentTheme || 'blue';
    const thermalWidth = state.settings?.thermalWidth || '80mm';
    const thermalCompactMode = Boolean(state.settings?.thermalCompactMode);
    const thermalAutoPrint = Boolean(state.settings?.thermalAutoPrint);
    const configuredDiscountLimit = Number(state.settings?.operatorDiscountLimit);
    const operatorDiscountLimit = Number.isFinite(configuredDiscountLimit)
      ? Math.min(100, Math.max(0, configuredDiscountLimit))
      : 0;
    const cashRegisterCount = Math.max(1, Math.min(10, Number(state.settings?.cashRegisterCount || 1)));
    const serviceOrdersEnabled = state.settings?.serviceOrdersEnabled === true;
    const selectedServiceBranch = state.settings?.serviceOrdersBranch || 'informatica';

    tabEls.settings.innerHTML = `
      <div class="section-stack">
        <div class="settings-module-nav" role="group" aria-label="Módulos de configurações">
          <button class="btn btn-secondary" type="button" data-settings-section="general">Sistema</button>
          <button class="btn btn-secondary" type="button" data-settings-section="service_orders">Ramo e módulos</button>
          <button class="btn btn-secondary" type="button" data-settings-section="security">Segurança</button>
          <button class="btn btn-secondary" type="button" data-settings-section="data">Dados e backup</button>
          <button class="btn btn-secondary" type="button" data-settings-section="cash">Caixa e financeiro</button>
          <button class="btn btn-secondary" type="button" data-settings-section="audit">Auditoria</button>
        </div>
        <div class="panel" data-settings-panel="general">
          <div class="section-header">
            <h2>Geral</h2>
            <span class="muted">Ajustes principais do sistema</span>
          </div>

          ${renderSetupAssistant()}

          <form id="settings-form" class="form-grid mobile-optimized">
            <label>
              Nome da loja
              <input name="storeName" value="${escapeHtml(state.settings?.storeName || '')}" />
            </label>

            <label>
              Endereço
              <input name="address" value="${escapeHtml(state.settings?.address || '')}" />
            </label>

            <label>
              Telefone da loja
              <input name="phone" value="${escapeHtml(state.settings?.phone || state.settings?.storePhone || '')}" />
            </label>

            <label>
              Limite de estoque baixo
              <input name="lowStockThreshold" type="number" min="1" value="${Number(state.settings?.lowStockThreshold || 5)}" />
            </label>

            <label>
              Terminais de caixa
              <input name="cashRegisterCount" type="number" min="1" max="10" step="1" value="${cashRegisterCount}" />
            </label>

            <label>
              Tema do sistema
              <select name="theme">
                <option value="system" ${selectedTheme === 'system' ? 'selected' : ''}>Automático</option>
                <option value="light" ${selectedTheme === 'light' ? 'selected' : ''}>Claro</option>
                <option value="dark" ${selectedTheme === 'dark' ? 'selected' : ''}>Escuro</option>
              </select>
            </label>

            <label>
              Cor de destaque
              <select name="accentTheme">
                <option value="blue" ${selectedAccent === 'blue' ? 'selected' : ''}>Azul</option>
                <option value="emerald" ${selectedAccent === 'emerald' ? 'selected' : ''}>Esmeralda</option>
                <option value="violet" ${selectedAccent === 'violet' ? 'selected' : ''}>Violeta</option>
              </select>
            </label>

            <label>
              Limite de desconto do operador (%)
              <input name="operatorDiscountLimit" type="number" min="0" max="100" step="0.5" value="${operatorDiscountLimit}" />
            </label>

            <label>
              Largura térmica
              <select name="thermalWidth">
                <option value="58mm" ${thermalWidth === '58mm' ? 'selected' : ''}>58mm</option>
                <option value="80mm" ${thermalWidth === '80mm' ? 'selected' : ''}>80mm</option>
              </select>
            </label>

            <label>
              Modo compacto
              <select name="thermalCompactMode">
                <option value="true" ${thermalCompactMode ? 'selected' : ''}>Ativado</option>
                <option value="false" ${!thermalCompactMode ? 'selected' : ''}>Desativado</option>
              </select>
            </label>

            <label>
              Imprimir automaticamente
              <select name="thermalAutoPrint">
                <option value="true" ${thermalAutoPrint ? 'selected' : ''}>Ativado</option>
                <option value="false" ${!thermalAutoPrint ? 'selected' : ''}>Desativado</option>
              </select>
            </label>

            <label style="grid-column:1 / -1;">
              Texto de garantia
              <textarea name="warrantyText">${escapeHtml(state.settings?.warrantyText || '')}</textarea>
            </label>

            <div class="form-actions" style="grid-column:1 / -1;">
              <button class="btn btn-primary" type="submit">Salvar configurações</button>
              <button class="btn btn-secondary" type="button" id="thermal-test-print-btn">Teste térmico</button>
            </div>
          </form>
        </div>

        <div class="panel" data-settings-panel="service_orders">
          <div class="section-header">
            <div><h2>Ramo e ordens de serviço</h2><span class="muted">Configure a especialidade desta instalação e libere uma área própria para a equipe técnica.</span></div>
          </div>
          <form id="service-orders-settings-form" class="form-grid mobile-optimized">
            <label class="service-orders-enable-setting" style="grid-column:1 / -1;">
              <span><strong>Ativar módulo de ordens de serviço</strong><small class="muted">Ao ativar, a aba aparece para os usuários com permissão de Ordens de serviço.</small></span>
              <input name="serviceOrdersEnabled" type="checkbox" value="true" ${serviceOrdersEnabled ? 'checked' : ''} />
            </label>
            <label>Ramo de atendimento
              <select id="service-orders-branch" name="serviceOrdersBranch">
                <option value="informatica" ${selectedServiceBranch === 'informatica' ? 'selected' : ''}>Assistência técnica em computadores e informática</option>
                <option value="celulares" ${selectedServiceBranch === 'celulares' ? 'selected' : ''}>Manutenção de celulares</option>
                <option value="impressoras" ${selectedServiceBranch === 'impressoras' ? 'selected' : ''}>Manutenção de impressoras</option>
                <option value="refrigeracao" ${selectedServiceBranch === 'refrigeracao' ? 'selected' : ''}>Refrigeração e ar-condicionado</option>
                <option value="eletrodomesticos" ${selectedServiceBranch === 'eletrodomesticos' ? 'selected' : ''}>Eletrodomésticos</option>
                <option value="automotiva" ${selectedServiceBranch === 'automotiva' ? 'selected' : ''}>Manutenção automotiva</option>
                <option value="outros" ${selectedServiceBranch === 'outros' ? 'selected' : ''}>Outro ramo</option>
              </select>
            </label>
            <label id="service-orders-branch-custom-wrap" ${selectedServiceBranch === 'outros' ? '' : 'hidden'}>Descreva o ramo
              <input name="serviceOrdersBranchCustom" value="${escapeHtml(state.settings?.serviceOrdersBranchCustom || '')}" maxlength="100" placeholder="Ex.: manutenção de equipamentos industriais" />
            </label>
            <div class="auth-hint" style="grid-column:1 / -1;">As ordens, clientes, equipamentos, orçamentos, técnicos e atualizações são gravados nesta instalação Firebase e sincronizados em tempo real entre os usuários autorizados. Gerencie a permissão na aba Usuários.</div>
            <div class="form-actions" style="grid-column:1 / -1;"><button class="btn btn-primary" type="submit">Salvar configuração do módulo</button></div>
          </form>
        </div>

        <div class="panel" data-settings-panel="security">
          <div class="section-header">
            <h2>Segurança</h2>
            <span class="muted">Troca de senha da sessão atual</span>
          </div>

          <form id="password-form" class="form-grid mobile-optimized">
            <label>
              Senha atual
              <input name="currentPassword" type="password" required />
            </label>

            <label>
              Nova senha
              <input name="newPassword" type="password" required />
            </label>

            <div class="form-actions" style="grid-column:1 / -1;">
              <button class="btn btn-primary" type="submit">Trocar senha</button>
            </div>
          </form>

          <div class="auth-hint" style="margin-top:12px;">
            Usuários inativos não conseguem entrar. As permissões são conferidas tanto na interface quanto nas regras do Firestore.
          </div>
        </div>

        <div class="panel" data-settings-panel="data">
          <div class="section-header">
            <h2>Backup e importação</h2>
            <span class="muted">JSON e Excel</span>
          </div>

          <div class="grid-2">
            <div class="table-card">
              <div class="section-header">
                <h3>Backup JSON</h3>
              </div>
              <div class="auth-hint" style="margin-bottom:12px;">Exportar a base em JSON.</div>
              <div class="form-actions">
                <button class="btn btn-secondary" type="button" id="backup-export-btn">Exportar backup</button>
              </div>
            </div>

            <div class="table-card">
              <div class="section-header">
                <h3>Importação JSON</h3>
              </div>
              <div class="auth-hint" style="margin-bottom:12px;">Restaurar dados por arquivo JSON.</div>
              <input id="backup-import-file" type="file" accept=".json" />
              <div id="backup-import-preview" class="auth-hint" aria-live="polite" style="margin-top:10px;">Selecione um arquivo para validar e visualizar os registros.</div>
              <div class="form-actions" style="margin-top:12px;">
                <button class="btn btn-secondary" type="button" id="backup-import-btn">Importar backup</button>
              </div>
            </div>

            <div class="table-card">
              <div class="section-header">
                <h3>Exportação Excel</h3>
              </div>
              <div class="auth-hint" style="margin-bottom:12px;">Exportar planilhas em um único arquivo.</div>
              <div class="form-actions">
                <button class="btn btn-secondary" type="button" id="excel-export-btn">Exportar Excel</button>
              </div>
            </div>

            <div class="table-card">
              <div class="section-header">
                <h3>Importação Excel</h3>
              </div>
              <div class="auth-hint" style="margin-bottom:12px;">Importar produtos, categorias, clientes, contas e cupons.</div>
              <input id="excel-import-file" type="file" accept=".xlsx,.xls" />
              <div class="form-actions" style="margin-top:12px;">
                <button class="btn btn-secondary" type="button" id="excel-import-btn">Importar Excel</button>
              </div>
            </div>
          </div>
        </div>

        <div class="panel settings-financial-scroll" data-settings-panel="cash">
          <div class="section-header">
            <h2>Resumo financeiro</h2>
            <span class="muted">Visão rápida</span>
          </div>
          ${renderFinancialSummary()}
        </div>

        <div class="table-card" data-settings-panel="audit">
          <div class="section-header">
            <h2>Auditoria</h2>
            <div class="form-actions">
              <button class="btn btn-secondary" type="button" id="audit-print-btn">Imprimir filtro</button>
            </div>
          </div>

          <div class="search-row" style="margin-bottom:14px;">
            <input id="audit-filter-module" placeholder="Módulo" value="${escapeHtml(auditFilters.module)}" />
            <input id="audit-filter-action" placeholder="Ação" value="${escapeHtml(auditFilters.action)}" />
            <input id="audit-filter-entity-type" placeholder="Tipo" value="${escapeHtml(auditFilters.entityType)}" />
            <input id="audit-filter-entity-label" placeholder="Registro" value="${escapeHtml(auditFilters.entityLabel)}" />
            <input id="audit-filter-user" placeholder="Usuário" value="${escapeHtml(auditFilters.user)}" />
            <input id="audit-filter-date-from" type="date" value="${auditFilters.dateFrom}" />
            <input id="audit-filter-date-to" type="date" value="${auditFilters.dateTo}" />
            <button class="btn btn-secondary" type="button" id="audit-filter-apply">Filtrar</button>
            <button class="btn btn-secondary" type="button" id="audit-filter-clear">Limpar</button>
          </div>

          <div class="settings-audit-scroll settings-audit-host">
            ${auditModule.renderAuditTable(auditFilters, shouldShowAuditLogs, 80)}
          </div>
        </div>
      </div>
    `;

    applySettingsSection();
    bindEvents();
  }

  return {
    render
  };
}
