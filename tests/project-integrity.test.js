import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { escapeHtml } from '../assets/js/modules/ui.js';
import { toNumber } from '../assets/js/services/utils.js';
import { buildSalesReportMetrics, getSaleNetTotal } from '../assets/js/modules/report-metrics.js';
import { validateBackupObject } from '../assets/js/modules/backup.js';
import { calculateSaleReturn } from '../assets/js/services/sales-return-math.js';
import { rankProductSearchResults } from '../assets/js/services/product-search.js';
import { createServiceOrdersModule } from '../assets/js/modules/service-orders.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const toProjectPath = (relativePath) => path.resolve(projectRoot, relativePath);
const readProjectFile = (relativePath) => readFileSync(toProjectPath(relativePath), 'utf8');

function collectFiles(directory, extension) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectFiles(target, extension);
    return target.endsWith(extension) ? [target] : [];
  });
}

function getLocalImports(source) {
  return Array.from(
    source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"]([^'"]+)['"]/g),
    (match) => match[1]
  ).filter((specifier) => specifier.startsWith('./') || specifier.startsWith('../'));
}

function getAppModuleGraph(entryFile, visited = new Set()) {
  const absolutePath = toProjectPath(entryFile);
  if (visited.has(absolutePath)) return visited;
  visited.add(absolutePath);

  const source = readFileSync(absolutePath, 'utf8');
  for (const specifier of getLocalImports(source)) {
    const dependency = path.resolve(path.dirname(absolutePath), specifier);
    assert.ok(existsSync(dependency), `Missing local import: ${specifier} in ${entryFile}`);
    getAppModuleGraph(path.relative(projectRoot, dependency), visited);
  }
  return visited;
}

test('local imports and HTML references resolve to existing files', () => {
  const modules = collectFiles(path.join(projectRoot, 'assets', 'js'), '.js');
  for (const file of modules) {
    for (const specifier of getLocalImports(readFileSync(file, 'utf8'))) {
      const dependency = path.resolve(path.dirname(file), specifier);
      assert.ok(existsSync(dependency), `${path.relative(projectRoot, file)} imports missing ${specifier}.`);
    }
  }

  const html = readProjectFile('index.html');
  const localReferences = Array.from(html.matchAll(/(?:src|href)=["'](\.[^"']+)["']/g), (match) => match[1]);
  for (const reference of localReferences) {
    assert.ok(existsSync(toProjectPath(reference)), `Missing local HTML resource: ${reference}`);
  }
});

test('manifest is valid JSON and all declared icons exist', () => {
  const manifest = JSON.parse(readProjectFile('manifest.webmanifest'));
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
  for (const icon of manifest.icons) {
    assert.ok(existsSync(toProjectPath(icon.src)), `Missing manifest icon: ${icon.src}`);
  }
});

test('HTML escaping protects global search results from stored markup', () => {
  assert.equal(
    escapeHtml('<img src=x onerror="alert(1)">'),
    '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'
  );

  const app = readProjectFile('assets/js/app.js');
  assert.match(app, /Resultados para: "\$\{escapeHtml\(rawTerm\)\}"/);
  assert.match(app, /<strong>\$\{escapeHtml\(item\.label\)\}<\/strong>/);
  assert.match(app, /<span>\$\{escapeHtml\(item\.subtitle\)\}<\/span>/);
});

test('POS product search ranks names starting with the query above internal matches', () => {
  const products = [
    { id: 'font', name: 'FONTE ATX 220W' },
    { id: 'keyboard', name: 'TECLADO NUMÉRICO' },
    { id: 'mouse', name: 'Mouse Térmico' }
  ];

  assert.deepEqual(
    rankProductSearchResults(products, 't').map((product) => product.id),
    ['keyboard', 'mouse', 'font']
  );
  assert.deepEqual(
    rankProductSearchResults(products, 'tec').map((product) => product.id),
    ['keyboard']
  );
});

test('service orders render branch, searchable work orders and live status summaries', () => {
  const root = {
    innerHTML: '',
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const serviceOrders = createServiceOrdersModule({
    state: {
      currentUser: { uid: 'tech-1', fullName: 'Técnico', permissions: ['service_orders'] },
      settings: { serviceOrdersBranch: 'impressoras' },
      clients: [],
      serviceOrders: [{
        id: 'abc12345-resto',
        customerName: 'Ana Maria',
        deviceType: 'Impressora',
        reportedProblem: 'Não imprime',
        status: 'Pronta',
        priority: 'Alta',
        createdAt: new Date('2026-12-15T12:00:00Z'),
        estimateAmount: 85
      }]
    },
    tabEls: { service_orders: root },
    refs: {},
    createDoc: async () => 'new-id',
    updateByPath: async () => {},
    formatDateTime: () => '15/12/2026',
    currency: (value) => `R$ ${Number(value).toFixed(2)}`,
    toNumber: Number,
    hasPermission: () => true
  });

  serviceOrders.render();
  assert.match(root.innerHTML, /Manutenção de impressoras/);
  assert.match(root.innerHTML, /OS-ABC12345/);
  assert.match(root.innerHTML, /Ana Maria/);
  assert.match(root.innerHTML, /Não imprime/);
  assert.match(root.innerHTML, /Prontas para retirada/);
  assert.match(root.innerHTML, /R\$ 85\.00/);
});

test('service order module activation, permissions, realtime sync and Firestore rules are connected', () => {
  const html = readProjectFile('index.html');
  const app = readProjectFile('assets/js/app.js');
  const settings = readProjectFile('assets/js/modules/settings.js');
  const users = readProjectFile('assets/js/modules/users.js');
  const utils = readProjectFile('assets/js/services/utils.js');
  const db = readProjectFile('assets/js/services/db.js');
  const backup = readProjectFile('assets/js/modules/backup.js');
  const excel = readProjectFile('assets/js/modules/excel.js');
  const rules = readProjectFile('firestore.rules');
  const worker = readProjectFile('service-worker.js');
  const module = readProjectFile('assets/js/modules/service-orders.js');

  assert.match(html, /data-tab="service_orders"/);
  assert.match(html, /id="tab-service-orders"/);
  assert.match(settings, /name="serviceOrdersEnabled"/);
  assert.match(settings, /name="serviceOrdersBranch"/);
  assert.match(settings, /onServiceOrdersSettingsChanged/);
  assert.match(app, /subscribeCollection\('service_orders'/);
  assert.match(app, /serviceOrdersEnabled !== true/);
  assert.match(users, /value: 'service_orders'/);
  assert.match(utils, /'service_orders'/);
  assert.match(db, /serviceOrders: collection\(db, "service_orders"\)/);
  assert.match(backup, /'service_orders'/);
  assert.match(backup, /service_orders: sanitizeDocs\(state\.serviceOrders\)/);
  assert.match(excel, /'OrdensServico'/);
  assert.match(rules, /match \/service_orders\/\{docId\}/);
  assert.match(rules, /hasArea\("service_orders"\)/);
  assert.match(rules, /function validServiceOrderData/);
  assert.match(rules, /allow create: if hasArea\("service_orders"\) && validServiceOrderData/);
  assert.match(worker, /\.\/assets\/js\/modules\/service-orders\.js/);
  assert.match(module, /Ordem de servi/);
  assert.match(module, /reportedProblem/);
  assert.match(module, /history/);
});

test('locale-aware money parsing accepts comma, decimal point and grouped Brazilian currency', () => {
  assert.equal(toNumber('39,90'), 39.9);
  assert.equal(toNumber('39.90'), 39.9);
  assert.equal(toNumber('R$ 1.234,56'), 1234.56);
  assert.equal(toNumber('R$ 1,234.56'), 1234.56);
  assert.equal(toNumber('1.234.567'), 1234567);
  assert.equal(toNumber('1,234,567'), 1234567);
  assert.equal(toNumber('1.234.567,89'), 1234567.89);
  assert.equal(toNumber('1.234,'), 1234);
  assert.equal(toNumber('1.2.3'), 0);
});

test('PWA shell caches every local module required by the app entry point', () => {
  const worker = readProjectFile('service-worker.js');
  const shellMatch = worker.match(/const APP_SHELL = \[([\s\S]*?)\];/);
  assert.ok(shellMatch, 'APP_SHELL was not found in service worker.');

  const shellFiles = new Set(
    Array.from(shellMatch[1].matchAll(/["']([^"']+)["']/g), (match) => match[1])
  );
  const requiredModules = getAppModuleGraph('assets/js/app.js');
  for (const modulePath of requiredModules) {
    const shellPath = `./${path.relative(projectRoot, modulePath).split(path.sep).join('/')}`;
    assert.ok(shellFiles.has(shellPath), `Offline cache is missing ${shellPath}.`);
  }

  for (const shellFile of shellFiles) {
    if (shellFile.startsWith('./')) {
      assert.ok(existsSync(toProjectPath(shellFile)), `Pre-cached file does not exist: ${shellFile}`);
    }
  }
});

test('service worker preserves other app caches and bypasses Firestore data requests', async () => {
  const listeners = Object.create(null);
  const deletedCaches = [];
  const savedResponses = new Map();
  const cache = {
    async match(request) {
      return savedResponses.get(typeof request === 'string' ? request : request.url);
    },
    async put(request, response) {
      savedResponses.set(typeof request === 'string' ? request : request.url, response);
    }
  };
  const cacheStorage = {
    async open() { return cache; },
    async keys() {
      return ['gestao-iii-shell-v3', 'unrelated-app-cache', 'gestao-iii-shell-v4'];
    },
    async delete(name) {
      deletedCaches.push(name);
      return true;
    }
  };
  const self = {
    location: { origin: 'https://shop.example' },
    clients: { claim: async () => {} },
    addEventListener(name, listener) { listeners[name] = listener; },
    skipWaiting: async () => {}
  };
  let networkCalls = 0;
  const response = { ok: true, type: 'cors', clone() { return this; } };
  const worker = readProjectFile('service-worker.js');
  runInNewContext(worker, {
    self,
    caches: cacheStorage,
    fetch: async () => { networkCalls += 1; return response; },
    URL,
    Set,
    Promise
  });

  let activation;
  listeners.activate({ waitUntil(promise) { activation = promise; } });
  await activation;
  assert.deepEqual(deletedCaches, ['gestao-iii-shell-v3', 'gestao-iii-shell-v4']);

  let apiRequestHandled = false;
  listeners.fetch({
    request: {
      url: 'https://firestore.googleapis.com/v1/projects/demo:runQuery',
      method: 'GET',
      mode: 'cors'
    },
    respondWith() { apiRequestHandled = true; }
  });
  assert.equal(apiRequestHandled, false);

  let vendorRequest;
  listeners.fetch({
    request: {
      url: 'https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js',
      method: 'GET',
      mode: 'cors'
    },
    respondWith(promise) { vendorRequest = promise; }
  });
  await vendorRequest;
  assert.equal(networkCalls, 1);
  assert.equal(savedResponses.has('https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js'), true);
});

test('Firestore user rules prevent admin self-promotion and master account changes', () => {
  const rules = readProjectFile('firestore.rules');
  const userRules = rules.split('match /users/{userId} {')[1]?.split('\n    }')[0];
  assert.ok(userRules, 'Rules for the users collection were not found.');

  assert.match(
    userRules,
    /allow create:[\s\S]*isMaster\(\)[\s\S]*isAdmin\(\)[\s\S]*request\.resource\.data\.accessLevel in \["admin", "manager", "operator", "standard"\]/
  );
  assert.match(
    userRules,
    /allow update:[\s\S]*isMaster\(\)[\s\S]*isAdmin\(\)[\s\S]*!isSelf\(userId\)[\s\S]*resource\.data\.accessLevel != "master"[\s\S]*request\.resource\.data\.accessLevel in \["admin", "manager", "operator", "standard"\]/
  );
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
});

test('checkout uses a transaction for sale, stock and cash session writes', () => {
  const database = readProjectFile('assets/js/services/db.js');
  const sales = readProjectFile('assets/js/modules/sales.js');
  const cashier = readProjectFile('assets/js/modules/cashier.js');

  assert.match(database, /export async function saveSaleWithStock[\s\S]*?runTransaction\(db/);
  assert.match(database, /transaction\.update\(productRefs\.get\(change\.productId\)/);
  assert.match(database, /transaction\.set\(movementRef/);
  assert.match(database, /transaction\.set\(saleRef, nextSale\)/);
  assert.match(database, /previousSale\.idempotencyKey === idempotencyKey/);
  assert.match(database, /if \(productIds\.size > 200\)/);
  assert.match(sales, /cashSessionId: cashSession\.id/);
  assert.match(sales, /if \(!cashSession\)/);
  assert.match(cashier, /closeCashSessionAtomically/);
});

test('Firestore rules permit sales-only stock quantity changes and scope control state', () => {
  const rules = readProjectFile('firestore.rules');
  const productRules = rules.split('match /products/{docId} {')[1]?.split('\n    }')[0];
  const controlRules = rules.split('match /system_state/{docId} {')[1]?.split('\n    }')[0];

  assert.match(productRules, /hasArea\("sales"\)[\s\S]*affectedKeys\(\)\.hasOnly\(\["quantity", "updatedAt"\]\)/);
  assert.match(controlRules, /docId\.matches\('cash_session_control/);
  assert.match(rules, /function validSaleTotals\(\)[\s\S]*discount <= request\.resource\.data\.subtotal[\s\S]*total == request\.resource\.data\.subtotal - request\.resource\.data\.discount/);
});

test('sales report metrics separate gross, returns, net revenue and product/customer identities', () => {
  const sales = [
    {
      id: 'sale-a', customerId: 'client-a', customerName: 'Mesmo nome', cashierName: 'Caixa A',
      total: 90, returnedAmount: 10, subtotal: 100, discount: 0,
      payments: [{ method: 'Pix', amount: 90 }],
      items: [{ productId: 'product-a', name: 'Produto repetido', quantity: 2, unitPrice: 50, total: 100, unitCost: 20, costSnapshotAvailable: true }],
      returnedQuantities: { 'product-a': 1 }
    },
    {
      id: 'sale-b', customerId: 'client-b', customerName: 'Mesmo nome', cashierName: 'Caixa B',
      total: 40, subtotal: 40, discount: 0,
      payments: [{ method: 'Dinheiro', amount: 40 }],
      items: [{ productId: 'product-b', name: 'Produto repetido', quantity: 1, unitPrice: 40, total: 40, unitCost: 15, costSnapshotAvailable: true }]
    }
  ];
  const metrics = buildSalesReportMetrics(sales);
  assert.equal(metrics.grossSales, 130);
  assert.equal(metrics.returns, 10);
  assert.equal(metrics.netSales, 120);
  assert.equal(getSaleNetTotal(sales[0]), 80);
  assert.equal(metrics.products.size, 2);
  assert.equal(metrics.customers.size, 2);
  assert.equal(metrics.profitCoveredSales, 2);
  assert.equal(metrics.estimatedProfit, 85);
});

test('backup validation rejects inconsistent sale totals and reports idless restore risk', () => {
  const valid = validateBackupObject({
    format: 'gestao-v-backup', version: 2,
    data: { sales: [{ id: 'sale-1', subtotal: 100, discount: 5, total: 95 }], products: [{ name: 'Sem ID' }] }
  });
  assert.equal(valid.valid, true);
  assert.match(valid.warnings.join(' '), /sem ID/);

  const invalid = validateBackupObject({
    version: 2,
    data: { sales: [{ id: 'sale-2', subtotal: 100, discount: 10, total: 95 }] }
  });
  assert.equal(invalid.valid, false);
  assert.match(invalid.errors.join(' '), /totais da venda inconsistentes/);
});

test('sale returns prorate discounts and reject quantities above the unreturned balance', () => {
  const sale = {
    subtotal: 100,
    discount: 10,
    total: 90,
    returnedAmount: 0,
    returnedQuantities: {},
    items: [{ productId: 'p-1', name: 'Produto', quantity: 2, unitPrice: 50, total: 100 }]
  };
  const firstReturn = calculateSaleReturn(sale, [{ productId: 'p-1', quantity: 1 }]);
  assert.equal(firstReturn.refundAmount, 45);
  assert.deepEqual(firstReturn.returnedQuantities, { 'p-1': 1 });
  assert.throws(() => calculateSaleReturn({ ...sale, ...firstReturn, returnedAmount: 45 }, [{ productId: 'p-1', quantity: 2 }]), /excede o saldo vendido/);
  assert.throws(() => calculateSaleReturn(sale, [{ productId: 'p-1', quantity: 0.5 }]), /números inteiros/);
});

test('cash terminals, returns, warranty, installation checklist and backup preview are connected', () => {
  const database = readProjectFile('assets/js/services/db.js');
  const cashier = readProjectFile('assets/js/modules/cashier.js');
  const sales = readProjectFile('assets/js/modules/sales.js');
  const settings = readProjectFile('assets/js/modules/settings.js');
  const backup = readProjectFile('assets/js/modules/backup.js');
  const app = readProjectFile('assets/js/app.js');
  const rules = readProjectFile('firestore.rules');

  assert.match(database, /function getCashSessionControlRef/);
  assert.match(database, /cash_session_control_\$\{safeRegisterId\}/);
  assert.match(cashier, /cashRegisterCount/);
  assert.match(sales, /createSaleReturnAtomically/);
  assert.match(sales, /renderWarrantyModal/);
  assert.match(settings, /Assistente de implantação/);
  assert.match(backup, /validateBackupObject/);
  assert.match(backup, /CREATE_ONLY_COLLECTIONS/);
  assert.match(app, /cashier: document\.getElementById\('tab-cashier'\)/);
  assert.match(rules, /match \/sales_returns/);
  assert.match(rules, /match \/warranty_cases/);
});

test('appearance themes and operator discount limit are configurable per installation', () => {
  const theme = readProjectFile('assets/js/modules/theme.js');
  const settings = readProjectFile('assets/js/modules/settings.js');
  const sales = readProjectFile('assets/js/modules/sales.js');
  const css = readProjectFile('assets/css/style.css');

  assert.match(theme, /setAccentTheme/);
  assert.match(theme, /data-accent/);
  assert.match(settings, /value="emerald"/);
  assert.match(settings, /value="violet"/);
  assert.match(settings, /operatorDiscountLimit/);
  assert.match(sales, /function getDiscountError/);
  assert.match(sales, /getDiscountError\(discount, subtotal\)/);
  assert.match(sales, /getDiscountError\(totals\.discount, totals\.subtotal\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /body\.pos-workspace\s*\{\s*overflow: hidden/);
  assert.match(css, /#tab-sales \.sale-cart-items-v3\s*\{[\s\S]*overflow: auto/);
  assert.match(css, /body\.pos-focus-mode \.sidebar,[\s\S]*body\.pos-focus-mode \.topbar/);
});

test('POS focus mode and app brand are available and cached for installation', () => {
  const sales = readProjectFile('assets/js/modules/sales.js');
  const app = readProjectFile('assets/js/app.js');
  const html = readProjectFile('index.html');
  const manifest = JSON.parse(readProjectFile('manifest.webmanifest'));
  const worker = readProjectFile('service-worker.js');

  assert.match(sales, /id="pos-fullscreen-btn"/);
  assert.match(sales, /requestFullscreen/);
  assert.match(sales, /fullscreenchange/);
  assert.match(app, /classList\.toggle\('pos-workspace', tab === 'sales'\)/);
  assert.match(html, /gestao-v-mark\.svg/);
  assert.ok(manifest.icons.some((icon) => icon.src.endsWith('gestao-v-mark.svg')));
  assert.match(worker, /gestao-v-mark\.svg/);
  assert.match(worker, /\$\{CACHE_PREFIX\}v\d+/);
});

test('POS keyboard shortcuts stay discoverable in a compact toolbar menu', () => {
  const sales = readProjectFile('assets/js/modules/sales.js');
  const css = readProjectFile('assets/css/style.css');

  assert.match(sales, /<details class="sale-shortcuts-menu">/);
  for (const key of ['F2', 'F3', 'F4', 'F7', 'F8', 'ESC']) {
    assert.match(sales, new RegExp(`class="shortcut-key">${key}<`));
  }
  assert.match(css, /#tab-sales \.sale-shortcuts-popover\s*\{[\s\S]*position: absolute/);
  assert.match(sales, /const shortcutsMenu = tabEls\.sales\.querySelector\('\.sale-shortcuts-menu\[open\]'\)/);
  assert.doesNotMatch(css, /sale-shortcuts-panel\s*\{\s*display:\s*none/);
});

test('client suggestions render from registered customers and modal root stays in POS fullscreen tree', () => {
  const sales = readProjectFile('assets/js/modules/sales.js');
  const html = readProjectFile('index.html');

  assert.match(sales, /function renderClientSuggestions/);
  assert.match(sales, /state\.clients \|\| \[\]/);
  assert.match(sales, /id="sale-client-suggestions"/);
  assert.match(html, /<section id="app-screen"[\s\S]*<div id="modal-root"><\/div>[\s\S]*<\/section>/);
});

test('product categories support filtered listing and batch reassignment', () => {
  const products = readProjectFile('assets/js/modules/products.js');
  const excel = readProjectFile('assets/js/modules/excel.js');

  assert.match(products, /name="category"/);
  assert.match(products, /name="salePrice" type="text" inputmode="decimal"/);
  assert.match(products, /id="product-category-filter"/);
  assert.match(products, /id="product-bulk-category-apply"/);
  assert.match(products, /bulk_product_update/);
  assert.match(excel, /costPrice: toNumber\(row\.Custo/);
  assert.match(excel, /salePrice: toNumber\(row\.Venda/);
});

test('coupon management, POS application and atomic usage tracking are wired', () => {
  const app = readProjectFile('assets/js/app.js');
  const sales = readProjectFile('assets/js/modules/sales.js');
  const coupons = readProjectFile('assets/js/modules/coupons.js');
  const database = readProjectFile('assets/js/services/db.js');
  const rules = readProjectFile('firestore.rules');

  assert.match(app, /createCouponsModule/);
  assert.match(sales, /function applySaleCoupon/);
  assert.match(sales, /couponId: appliedCoupon\?\.id/);
  assert.match(coupons, /id="coupon-create"/);
  assert.match(coupons, /data-coupon-edit/);
  assert.match(database, /transaction\.get\(couponRef\)/);
  assert.match(database, /usageCount: Number\(couponSnapshot\.data\(\)\.usageCount \|\| 0\) \+ 1/);
  assert.match(rules, /match \/coupons\//);
  assert.match(rules, /request\.resource\.data\.usageCount == resource\.data\.usageCount \+ 1/);
});

test('settings resources are divided into persistent internal sections', () => {
  const settings = readProjectFile('assets/js/modules/settings.js');

  assert.match(settings, /data-settings-section="general"/);
  assert.match(settings, /data-settings-section="security"/);
  assert.match(settings, /data-settings-section="data"/);
  assert.match(settings, /data-settings-section="cash"/);
  assert.match(settings, /data-settings-section="audit"/);
  assert.match(settings, /activeSettingsSection/);
});

test('client installation files are valid and keep sample configuration out of hosting', () => {
  const firebase = JSON.parse(readProjectFile('firebase.json'));
  const exampleConfig = readProjectFile('assets/js/services/firebase-config.example.js');

  assert.equal(firebase.firestore.rules, 'firestore.rules');
  assert.equal(firebase.hosting.public, '.');
  assert.ok(firebase.hosting.ignore.includes('**/*.example.*'));
  assert.match(exampleConfig, /apiKey/);
  assert.match(exampleConfig, /PASTE_CUSTOMER_API_KEY/);
  assert.match(exampleConfig, /CUSTOMER_PROJECT_ID/);
});

test('client account action opens a customer-linked account manager', () => {
  const clients = readProjectFile('assets/js/modules/clients-tab.js');
  const accounts = readProjectFile('assets/js/modules/accounts.js');

  assert.match(clients, /accountsModule\.openClientAccountsModal\(btn\.dataset\.clientAccount\)/);
  assert.match(accounts, /function openClientAccountsModal\(clientId\)/);
  assert.match(accounts, /clientId: client\.id, clientName: client\.name/);
});

test('warranties are manageable outside sales while POS can still open tickets', () => {
  const html = readProjectFile('index.html');
  const app = readProjectFile('assets/js/app.js');
  const warrantyModule = readProjectFile('assets/js/modules/warranties.js');
  const users = readProjectFile('assets/js/modules/users.js');
  const rules = readProjectFile('firestore.rules');
  const worker = readProjectFile('service-worker.js');
  const sales = readProjectFile('assets/js/modules/sales.js');

  assert.match(html, /data-tab="warranties"/);
  assert.match(html, /id="tab-warranties"/);
  assert.match(app, /createWarrantiesModule/);
  assert.match(warrantyModule, /data-warranty-save/);
  assert.match(users, /value: 'warranties'/);
  assert.match(rules, /hasArea\("warranties"\)/);
  assert.match(worker, /\.\/assets\/js\/modules\/warranties\.js/);
  assert.match(sales, /data-sale-warranty/);
  assert.match(sales, /renderWarrantyModal\(sale\)/);
});

test('settings navigation stays reachable while the module list scrolls', () => {
  const html = readProjectFile('index.html');
  const css = readProjectFile('assets/css/style.css');

  assert.ok(html.indexOf('<div class="sidebar-footer">') < html.indexOf('data-tab="settings"'));
  assert.ok(css.includes('grid-template-rows: auto minmax(0, 1fr) auto;'));
  assert.ok(css.includes('overflow-y: auto'));
});
