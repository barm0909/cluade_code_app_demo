import { Fragment, Suspense, lazy, useState, useMemo } from 'react';
import { useInventory, daysUntilExpiry, findProductByScan, totalQuantity, lotUnitCost, csvExportHint, csvExportLabel, salesRows, selectableCustomers, productTaxRate, saleAmounts, taxRateLabel, isMaterial, outboundTypesFor, INBOUND_TYPES } from './useInventory';
import type { Customer, Product, Lot, LotTraceKey, SaleFields, Warehouse, SortField, SortOrder, TransactionType } from './useInventory';
import { ProductModal } from './ProductModal';
import { LotModal } from './LotModal';
import { ShipFefoModal } from './ShipFefoModal';
import { PurchaseReturnModal } from './PurchaseReturnModal';
import { DashboardView } from './DashboardView';
import { InboundPlanView } from './InboundPlanView';
import { SalesOrderView } from './SalesOrderView';
import { SalesView } from './SalesView';
import { LedgerView } from './LedgerView';
import { ProductMasterView } from './ProductMasterView';
import { CategoryMasterView } from './CategoryMasterView';
import { WarehouseMasterView } from './WarehouseMasterView';
import { SupplierMasterView } from './SupplierMasterView';
import { CustomerMasterView } from './CustomerMasterView';
import { StocktakeView } from './StocktakeView';
import { ExpiryBadge, WarehouseDot } from './badges';
import { NumberInput } from './NumberInput';
import { ScanInput } from './ScanInput';
import type { ScanFeedback } from './ScanInput';
import { useConfirm, useNotify } from './useConfirm';
import { SaveBanner, SaveIndicator } from './SaveStatus';
import './App.css';

// 開いたときにしか要らないタブは、選んだ時点で読み込む (xlsx と同じく、メインのバンドルを
// Vite の 500 kB の警告より小さく保つため)。純粋関数は useInventory.ts 側にあるので、
// 分けて読み込むのは画面の部品だけ
const SalesDocumentView = lazy(() => import('./SalesDocumentView').then(m => ({ default: m.SalesDocumentView })));
const ReceivableView = lazy(() => import('./ReceivableView').then(m => ({ default: m.ReceivableView })));
const LotTraceView = lazy(() => import('./LotTraceView').then(m => ({ default: m.LotTraceView })));
const CostHistoryView = lazy(() => import('./CostHistoryView').then(m => ({ default: m.CostHistoryView })));
const StockAnalysisView = lazy(() => import('./StockAnalysisView').then(m => ({ default: m.StockAnalysisView })));
const PurchaseOrderHistoryView = lazy(() => import('./PurchaseOrderHistoryView').then(m => ({ default: m.PurchaseOrderHistoryView })));

function lotRowClass(lot: Lot) {
  if (!lot.expiryDate || lot.quantity <= 0) return '';
  const d = daysUntilExpiry(lot.expiryDate);
  if (d < 0) return 'lot-expired';
  if (d <= 7) return 'lot-expiring';
  return '';
}

interface MoveLotModalProps {
  lot: Lot;
  product: Product;
  warehouses: Warehouse[];
  onMove: (targetWarehouseId: string, quantity: number) => void;
  onClose: () => void;
}

function MoveLotModal({ lot, product, warehouses, onMove, onClose }: MoveLotModalProps) {
  const [targetId, setTargetId] = useState(() => {
    const others = warehouses.filter(w => w.id !== lot.warehouseId);
    return others[0]?.id ?? '';
  });
  const [qty, setQty] = useState(lot.quantity);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetId || qty <= 0) return;
    onMove(targetId, qty);
    onClose();
  };

  const currentWh = warehouses.find(w => w.id === lot.warehouseId);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <h2>ロット移動</h2>
        <p className="move-lot-info">
          <strong>{product.name}</strong> — ロット {lot.lotNo}<br />
          移動元: <WarehouseDot warehouse={currentWh} /> （在庫: {lot.quantity}）
        </p>
        <form onSubmit={handleSubmit}>
          <label htmlFor="move-target">
            移動先倉庫
            <select id="move-target" value={targetId} onChange={e => setTargetId(e.target.value)}>
              {warehouses.filter(w => w.id !== lot.warehouseId).map(w => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </label>
          <label htmlFor="move-qty">
            移動数量
            <NumberInput
              id="move-qty"
              min={1}
              max={lot.quantity}
              required
              value={qty}
              onValueChange={setQty}
            />
          </label>
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>キャンセル</button>
            <button type="submit" className="btn-primary" disabled={!targetId}>移動</button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface StockIoModalProps {
  lot: Lot;
  product: Product;
  warehouses: Warehouse[];
  customers: Customer[];
  direction: 'in' | 'out';
  onSubmit: (quantity: number, type: TransactionType, sale?: SaleFields) => void;
  onClose: () => void;
}

function StockIoModal({ lot, product, warehouses, customers, direction, onSubmit, onClose }: StockIoModalProps) {
  const label = direction === 'in' ? '入庫' : '出庫';
  // 出庫区分は商品で変わる (販売品は売上出庫、資材は資材使用が既定)
  const types = direction === 'in' ? INBOUND_TYPES : outboundTypesFor(product);
  const maxQty = direction === 'in' ? undefined : lot.quantity;
  const [type, setType] = useState<TransactionType>(types[0]);
  const [qty, setQty] = useState(1);
  // 売上出庫のときだけ実売単価と得意先を受け取る (売上管理タブの集計に使われる)
  const [unitPrice, setUnitPrice] = useState(product.price);
  const [customerId, setCustomerId] = useState('');
  const isSale = type === '売上出庫';
  // ロット行の出庫は1ロットだけなので、帳票の1行 = この数量 × 単価 で消費税を計算する
  const sale = saleAmounts([qty], unitPrice, productTaxRate(product));

  const valid = qty > 0 && (maxQty === undefined || qty <= maxQty);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    onSubmit(qty, type, isSale ? { unitPrice, customerId } : undefined);
    onClose();
  };

  const currentWh = warehouses.find(w => w.id === lot.warehouseId);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <h2>{label}</h2>
        <p className="move-lot-info">
          <strong>{product.name}</strong> — ロット {lot.lotNo}<br />
          倉庫: <WarehouseDot warehouse={currentWh} /> （在庫: {lot.quantity}）
        </p>
        <form onSubmit={handleSubmit}>
          <label htmlFor="io-type">
            {label}区分
            <select id="io-type" value={type} onChange={e => setType(e.target.value as TransactionType)}>
              {types.map(t => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </label>
          <label htmlFor="io-qty">
            {label}数量
            <NumberInput
              id="io-qty"
              min={1}
              max={maxQty}
              required
              value={qty}
              onValueChange={setQty}
            />
          </label>
          {isSale && (<>
            <label htmlFor="io-price">
              販売単価 <span className="label-hint">（税抜・円／税率 {taxRateLabel(productTaxRate(product))}。既定は販売定価）</span>
              <NumberInput id="io-price" min={0} value={unitPrice} onValueChange={setUnitPrice} />
            </label>
            <p className="sale-preview">
              <span>売上金額（税抜） <strong>¥{sale.amount.toLocaleString()}</strong></span>
              <span>消費税 ¥{sale.tax.toLocaleString()}</span>
              <span>税込 <strong>¥{sale.amountWithTax.toLocaleString()}</strong></span>
            </p>
            <label htmlFor="io-customer">
              得意先 <span className="label-hint">（任意）</span>
              <select id="io-customer" value={customerId} onChange={e => setCustomerId(e.target.value)}>
                <option value="">得意先なし</option>
                {selectableCustomers(customers, customerId).map(c => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
          </>)}
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>キャンセル</button>
            <button type="submit" className="btn-primary" disabled={!valid}>{label}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function App() {
  const { products, addProduct, updateProduct, deleteProduct, addLot, updateLot, deleteLot, adjustLotQuantity, shipFefo, disposeLots, exportCsv, exportExcel, importExcel, resetToSample, ledger, warehouses, addWarehouse, updateWarehouse, deleteWarehouse, moveLot, categories, addCategory, updateCategory, deleteCategory, applyStocktake, applyMinQuantities, inboundPlans, addInboundPlan, addInboundPlans, updateInboundPlan, cancelInboundPlan, deleteInboundPlan, receiveInboundPlan, suppliers, addSupplier, updateSupplier, deleteSupplier, purchaseOrderPrints, printPurchaseOrder, customers, addCustomer, updateCustomer, deleteCustomer, recordSale, salesOrders, addSalesOrder, updateSalesOrder, cancelSalesOrder, deleteSalesOrder, shipSalesOrder, salesDocumentItems, issueSalesDocument, issueSalesDocuments, deleteSalesDocument, returnSale, returnToSupplier, paymentItems, recordPayment, deletePayment, saveStatus, retrySave, reloadLatest, actor } = useInventory();
  const [editingProduct, setEditingProduct] = useState<Product | null | 'new'>(null);
  const [editingLot, setEditingLot] = useState<{ productId: string; lot: Lot | null } | null>(null);
  const [movingLot, setMovingLot] = useState<{ product: Product; lot: Lot } | null>(null);
  // FEFO出庫は商品単位なので、商品そのものではなく id を持って毎回最新の商品を引き直す
  const [fefoProductId, setFefoProductId] = useState<string | null>(null);
  const [ioLot, setIoLot] = useState<{ product: Product; lot: Lot; direction: 'in' | 'out' } | null>(null);
  // 仕入返品するロット (ロット行の「返品」から開く)
  const [returnLot, setReturnLot] = useState<{ product: Product; lot: Lot } | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
  const [activeTab, setActiveTab] = useState<'dashboard' | 'inventory' | 'inbound' | 'orders' | 'sales' | 'salesDocs' | 'receivables' | 'master' | 'stocktake' | 'ledger' | 'trace' | 'cost' | 'poHistory' | 'analysis'>('inventory');
  // ロット追跡タブで追跡中のロット。在庫一覧の「追跡」ボタンからも指定される
  const [traceTarget, setTraceTarget] = useState<LotTraceKey | null>(null);
  const { confirm, confirmDialog } = useConfirm();
  const { notify, notifyDialog } = useNotify();

  const categoryNameById = useMemo(() => new Map(categories.map(c => [c.id, c.name])), [categories]);
  // 得意先マスタの売上実績 (売上管理タブと同じ純粋関数で組み立てる)
  const sales = useMemo(() => salesRows(ledger, products, customers), [ledger, products, customers]);

  const filtered = useMemo(() => {
    let list = products.filter(p => {
      const q = search.toLowerCase();
      const matchSearch = !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || (p.janCode ?? '').includes(q);
      const matchCategory = !categoryFilter || p.categoryId === categoryFilter;
      const matchWarehouse = !warehouseFilter || p.lots.some(l => l.warehouseId === warehouseFilter);
      return matchSearch && matchCategory && matchWarehouse;
    });
    return [...list].sort((a, b) => {
      // カテゴリはid参照なので、表示名 (マスタ解決後) で並べ替える
      const av = sortField === 'category' ? categoryNameById.get(a.categoryId) ?? '' : a[sortField] ?? '';
      const bv = sortField === 'category' ? categoryNameById.get(b.categoryId) ?? '' : b[sortField] ?? '';
      const cmp = typeof av === 'number' ? av - (bv as number) : String(av).localeCompare(String(bv));
      return sortOrder === 'asc' ? cmp : -cmp;
    });
  }, [products, search, categoryFilter, warehouseFilter, sortField, sortOrder, categoryNameById]);

  const allLots = products.flatMap(p => p.lots);
  const expired = allLots.filter(l => l.quantity > 0 && l.expiryDate && daysUntilExpiry(l.expiryDate) < 0);
  const expiringSoon = allLots.filter(l => l.quantity > 0 && l.expiryDate && daysUntilExpiry(l.expiryDate) >= 0 && daysUntilExpiry(l.expiryDate) <= 7);
  const lowStock = products.filter(p => totalQuantity(p) <= p.minQuantity);

  const toggleExpand = (id: string) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSort = (field: SortField) => {
    if (sortField === field) setSortOrder(o => o === 'asc' ? 'desc' : 'asc');
    else { setSortField(field); setSortOrder('asc'); }
  };
  const sortIcon = (field: SortField) => sortField === field ? (sortOrder === 'asc' ? ' ▲' : ' ▼') : '';

  const totalValue = products.reduce((s, p) => s + totalQuantity(p) * p.price, 0);

  const productRowClass = (p: Product) => {
    const hasExpired = p.lots.some(l => l.quantity > 0 && l.expiryDate && daysUntilExpiry(l.expiryDate) < 0);
    const hasExpiring = p.lots.some(l => l.quantity > 0 && l.expiryDate && daysUntilExpiry(l.expiryDate) >= 0 && daysUntilExpiry(l.expiryDate) <= 7);
    if (hasExpired) return 'row-expired';
    if (hasExpiring) return 'row-expiring';
    if (totalQuantity(p) <= p.minQuantity) return 'row-alert';
    return '';
  };

  // バーコードで商品を呼び出す: その商品だけに絞り込んでロットを開く (絞り込みは JAN、なければ SKU で)
  const handleInventoryScan = (text: string): ScanFeedback => {
    const { product, error } = findProductByScan(products, text);
    if (!product) return { message: error, tone: 'error' };
    setSearch(product.janCode || product.sku);
    setCategoryFilter('');
    setWarehouseFilter('');
    setExpandedIds(prev => new Set(prev).add(product.id));
    return { message: `${product.name}（${product.sku}） 在庫 ${totalQuantity(product)}`, tone: 'ok' };
  };

  const fefoTarget = fefoProductId ? products.find(p => p.id === fefoProductId) ?? null : null;

  const visibleLots = (p: Product) => warehouseFilter
    ? p.lots.filter(l => l.warehouseId === warehouseFilter)
    : p.lots;

  return (
    <div className="app">
      <header className="header">
        <h1>食品在庫管理システム</h1>
        <SaveIndicator state={saveStatus.state} />
        {actor && <span className="header-actor" title="入出庫の記録には、この人が操作者として残ります">{actor}</span>}
        <div className="header-actions">
          <button className="btn-ghost" onClick={async () => {
            const ok = await confirm({
              message: '現在の在庫・入出庫記録をすべて破棄して、サンプルデータに戻します。よろしいですか？',
              confirmLabel: 'リセット',
              tone: 'danger',
            });
            if (ok) resetToSample();
          }}>リセット</button>
          <button className="btn-secondary" onClick={exportCsv} title={csvExportHint('inventory')}>
            {csvExportLabel('inventory')}
          </button>
          <button className="btn-secondary" onClick={() => {
            // xlsx は押した時点で読み込むので、オフラインなどで取得に失敗しうる
            exportExcel().catch(() => notify('Excelファイルの作成に失敗しました。', 'Excelエクスポート'));
          }}>Excelエクスポート</button>
          <label className="btn-secondary" style={{ cursor: 'pointer' }}>
            Excelインポート
            <input type="file" accept=".xlsx,.xls" style={{ display: 'none' }} onChange={async e => {
              const file = e.target.files?.[0];
              if (!file) return;
              e.target.value = '';
              try {
                const { updated, errors } = await importExcel(file);
                const msg = `${updated}件の在庫数を更新しました。` + (errors.length ? `\n\n警告:\n${errors.join('\n')}` : '');
                notify(msg, 'Excelインポート');
              } catch {
                notify('Excelファイルの読み込みに失敗しました。', 'Excelインポート');
              }
            }} />
          </label>
        </div>
      </header>

      <SaveBanner status={saveStatus} onRetry={retrySave} onReload={reloadLatest} />

      {/* ダッシュボード・在庫分析タブは同じ内容をより詳しく出すので、共通のバナー・サマリは重複させない */}
      {activeTab !== 'dashboard' && activeTab !== 'analysis' && (<>
        {expired.length > 0 && (
          <div className="alert-banner danger"><strong>期限切れロットあり:</strong> {expired.map(l => l.lotNo).join('、')}</div>
        )}
        {expiringSoon.length > 0 && (
          <div className="alert-banner warning"><strong>期限間近（7日以内）:</strong> {expiringSoon.map(l => `${l.lotNo}（${daysUntilExpiry(l.expiryDate!)}日後）`).join('、')}</div>
        )}
        {lowStock.length > 0 && (
          <div className="alert-banner info"><strong>在庫不足:</strong> {lowStock.map(p => `${p.name}（残${totalQuantity(p)}）`).join('、')}</div>
        )}

        <div className="stats-row">
          <div className="stat-card"><div className="stat-label">総商品数</div><div className="stat-value">{products.length}</div></div>
          <div className="stat-card"><div className="stat-label">期限切れロット</div><div className="stat-value expired-text">{expired.length}</div></div>
          <div className="stat-card"><div className="stat-label">期限間近ロット</div><div className="stat-value warning-text">{expiringSoon.length}</div></div>
          <div className="stat-card"><div className="stat-label">在庫総額</div><div className="stat-value">¥{totalValue.toLocaleString()}</div></div>
        </div>
      </>)}

      <div className="tabs">
        <button className={activeTab === 'dashboard' ? 'tab active' : 'tab'} onClick={() => setActiveTab('dashboard')}>ダッシュボード</button>
        <button className={activeTab === 'inventory' ? 'tab active' : 'tab'} onClick={() => setActiveTab('inventory')}>在庫一覧</button>
        <button className={activeTab === 'inbound' ? 'tab active' : 'tab'} onClick={() => setActiveTab('inbound')}>入荷予定</button>
        <button className={activeTab === 'orders' ? 'tab active' : 'tab'} onClick={() => setActiveTab('orders')}>受注</button>
        <button className={activeTab === 'sales' ? 'tab active' : 'tab'} onClick={() => setActiveTab('sales')}>売上管理</button>
        <button className={activeTab === 'salesDocs' ? 'tab active' : 'tab'} onClick={() => setActiveTab('salesDocs')}>納品書・請求書</button>
        <button className={activeTab === 'receivables' ? 'tab active' : 'tab'} onClick={() => setActiveTab('receivables')}>入金管理</button>
        <button className={activeTab === 'master' ? 'tab active' : 'tab'} onClick={() => setActiveTab('master')}>商品マスタ</button>
        <button className={activeTab === 'stocktake' ? 'tab active' : 'tab'} onClick={() => setActiveTab('stocktake')}>棚卸</button>
        <button className={activeTab === 'ledger' ? 'tab active' : 'tab'} onClick={() => setActiveTab('ledger')}>入出庫帳票</button>
        <button className={activeTab === 'trace' ? 'tab active' : 'tab'} onClick={() => setActiveTab('trace')}>ロット追跡</button>
        <button className={activeTab === 'cost' ? 'tab active' : 'tab'} onClick={() => setActiveTab('cost')}>原価履歴</button>
        <button className={activeTab === 'poHistory' ? 'tab active' : 'tab'} onClick={() => setActiveTab('poHistory')}>発注履歴</button>
        <button className={activeTab === 'analysis' ? 'tab active' : 'tab'} onClick={() => setActiveTab('analysis')}>在庫分析</button>
      </div>

      <Suspense fallback={<p className="empty">読み込み中…</p>}>
      {activeTab === 'dashboard' ? (
        <DashboardView
          products={products}
          categories={categories}
          warehouses={warehouses}
          ledger={ledger}
          suppliers={suppliers}
          inboundPlans={inboundPlans}
          salesDocumentItems={salesDocumentItems}
          payments={paymentItems}
          onDispose={disposeLots}
          onCreateOrders={addInboundPlans}
        />
      ) : activeTab === 'inbound' ? (
        <InboundPlanView
          inboundPlans={inboundPlans}
          products={products}
          warehouses={warehouses}
          suppliers={suppliers}
          onAdd={addInboundPlan}
          onUpdate={updateInboundPlan}
          onCancel={cancelInboundPlan}
          onDelete={deleteInboundPlan}
          onReceive={receiveInboundPlan}
        />
      ) : activeTab === 'orders' ? (
        <SalesOrderView
          salesOrders={salesOrders}
          products={products}
          customers={customers}
          warehouses={warehouses}
          onAdd={addSalesOrder}
          onUpdate={updateSalesOrder}
          onCancel={cancelSalesOrder}
          onDelete={deleteSalesOrder}
          onShip={shipSalesOrder}
        />
      ) : activeTab === 'sales' ? (
        <SalesView
          ledger={ledger}
          products={products}
          customers={customers}
          warehouses={warehouses}
          onRecordSale={recordSale}
          onReturnSale={returnSale}
        />
      ) : activeTab === 'salesDocs' ? (
        <SalesDocumentView
          items={salesDocumentItems}
          sales={sales}
          customers={customers}
          payments={paymentItems}
          onIssue={issueSalesDocument}
          onIssueMany={issueSalesDocuments}
          onDelete={deleteSalesDocument}
        />
      ) : activeTab === 'receivables' ? (
        <ReceivableView
          items={salesDocumentItems}
          payments={paymentItems}
          sales={sales}
          customers={customers}
          onRecordPayment={recordPayment}
          onDeletePayment={deletePayment}
        />
      ) : activeTab === 'ledger' ? (
        <LedgerView ledger={ledger} warehouses={warehouses} />
      ) : activeTab === 'trace' ? (
        <LotTraceView
          products={products}
          warehouses={warehouses}
          ledger={ledger}
          target={traceTarget}
          onTargetChange={setTraceTarget}
        />
      ) : activeTab === 'cost' ? (
        <CostHistoryView ledger={ledger} suppliers={suppliers} />
      ) : activeTab === 'analysis' ? (
        <StockAnalysisView
          products={products}
          categories={categories}
          ledger={ledger}
          inboundPlans={inboundPlans}
          suppliers={suppliers}
          onApplyMinQuantities={applyMinQuantities}
        />
      ) : activeTab === 'poHistory' ? (
        <PurchaseOrderHistoryView prints={purchaseOrderPrints} suppliers={suppliers} />
      ) : activeTab === 'stocktake' ? (
        <StocktakeView products={products} categories={categories} warehouses={warehouses} onApply={applyStocktake} />
      ) : activeTab === 'master' ? (<>
        <ProductMasterView products={products} categories={categories} onUpdate={updateProduct} onDelete={deleteProduct} onAddClick={() => setEditingProduct('new')} />
        <CategoryMasterView categories={categories} products={products} onAdd={addCategory} onUpdate={updateCategory} onDelete={deleteCategory} />
        <WarehouseMasterView warehouses={warehouses} products={products} inboundPlans={inboundPlans} salesOrders={salesOrders} onAdd={addWarehouse} onUpdate={updateWarehouse} onDelete={deleteWarehouse} />
        <SupplierMasterView suppliers={suppliers} inboundPlans={inboundPlans} products={products} warehouses={warehouses} onAdd={addSupplier} onUpdate={updateSupplier} onDelete={deleteSupplier} onAddInboundPlan={addInboundPlan} onPrint={printPurchaseOrder} />
        <CustomerMasterView customers={customers} sales={sales} salesOrders={salesOrders} payments={paymentItems} onAdd={addCustomer} onUpdate={updateCustomer} onDelete={deleteCustomer} />
      </>) : (<>

      <div className="scan-bar">
        <ScanInput
          label="在庫を呼び出すバーコード"
          hint="その商品だけを一覧に表示し、ロットを開きます"
          onScan={handleInventoryScan}
        />
      </div>
      <div className="controls">
        <input className="search-input" placeholder="商品名・SKU・JANコードで検索..." value={search} onChange={e => setSearch(e.target.value)} />
        <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}>
          <option value="">全カテゴリ</option>
          {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={warehouseFilter} onChange={e => setWarehouseFilter(e.target.value)}>
          <option value="">全倉庫</option>
          {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      </div>

      <div className="table-wrapper">
        <table>
          <thead>
            <tr>
              <th style={{ width: 32 }}></th>
              <th onClick={() => toggleSort('name')} className="sortable">商品名{sortIcon('name')}</th>
              <th onClick={() => toggleSort('sku')} className="sortable">SKU{sortIcon('sku')}</th>
              <th onClick={() => toggleSort('janCode')} className="sortable">JANコード{sortIcon('janCode')}</th>
              <th onClick={() => toggleSort('category')} className="sortable">カテゴリ{sortIcon('category')}</th>
              <th>合計在庫</th>
              <th onClick={() => toggleSort('price')} className="sortable">販売定価(税抜){sortIcon('price')}</th>
              <th onClick={() => toggleSort('costPrice')} className="sortable">原価{sortIcon('costPrice')}</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(p => {
              const expanded = expandedIds.has(p.id);
              const qty = totalQuantity(p);
              const lots = visibleLots(p);
              return (
                <Fragment key={p.id}>
                  <tr className={`product-row ${productRowClass(p)}`} onClick={() => toggleExpand(p.id)}>
                    <td className="expand-cell">{expanded ? '▼' : '▶'}</td>
                    <td><strong>{p.name}</strong></td>
                    <td className="mono">{p.sku}</td>
                    <td className="mono">{p.janCode || '—'}</td>
                    <td><span className="badge">{categoryNameById.get(p.categoryId) ?? '—'}</span></td>
                    <td>
                      <span className={qty <= p.minQuantity ? 'qty-low' : ''}>{qty}</span>
                      <span className="lot-count">（{p.lots.length}ロット）</span>
                    </td>
                    <td>{isMaterial(p) ? <span className="badge" title="資材は売らないので販売定価を持ちません">資材</span> : `¥${p.price.toLocaleString()}`}</td>
                    <td>¥{p.costPrice.toLocaleString()}</td>
                    <td onClick={e => e.stopPropagation()}>
                      <div className="row-actions">
                        <button
                          className="btn-ship"
                          onClick={() => setFefoProductId(p.id)}
                          disabled={qty === 0}
                          title="賞味期限の近いロットから自動で引き当てて出庫します"
                        >FEFO出庫</button>
                        <button className="btn-edit" onClick={() => setEditingProduct(p)}>編集</button>
                        <button className="btn-delete" onClick={async () => {
                          const ok = await confirm({ message: `「${p.name}」を削除しますか？`, confirmLabel: '削除', tone: 'danger' });
                          if (ok) deleteProduct(p.id);
                        }}>削除</button>
                      </div>
                    </td>
                  </tr>
                  {expanded && (
                    <tr className="lot-row-wrapper">
                      <td colSpan={9} className="lot-cell">
                        <div className="lot-section">
                          <div className="lot-header">
                            <span>ロット一覧</span>
                            <button className="btn-add-lot" onClick={() => setEditingLot({ productId: p.id, lot: null })}>+ ロット追加</button>
                          </div>
                          {lots.length === 0
                            ? <p className="lot-empty">ロットがありません。「+ ロット追加」から追加してください。</p>
                            : (
                              <table className="lot-table">
                                <thead>
                                  <tr>
                                    <th>ロットNo</th>
                                    <th>賞味期限</th>
                                    <th>倉庫</th>
                                    <th>在庫数</th>
                                    <th style={{ textAlign: 'right' }}>原価</th>
                                    <th>操作</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {lots.map(l => (
                                    <tr key={l.id} className={lotRowClass(l)}>
                                      <td className="mono">{l.lotNo}</td>
                                      <td><ExpiryBadge expiryDate={l.expiryDate} quantity={l.quantity} /></td>
                                      <td><WarehouseDot warehouse={warehouses.find(w => w.id === l.warehouseId)} /></td>
                                      <td>
                                        <span className={l.quantity === 0 ? 'qty-low' : ''}>{l.quantity}</span>
                                      </td>
                                      <td style={{ textAlign: 'right' }}>¥{lotUnitCost(l, p).toLocaleString()}</td>
                                      <td>
                                        <div className="row-actions">
                                          <button className="btn-receive" onClick={() => setIoLot({ product: p, lot: l, direction: 'in' })}>入庫</button>
                                          <button className="btn-ship" onClick={() => setIoLot({ product: p, lot: l, direction: 'out' })} disabled={l.quantity === 0}>出庫</button>
                                          <button className="btn-move" onClick={() => setMovingLot({ product: p, lot: l })}>移動</button>
                                          <button
                                            className="btn-return"
                                            onClick={() => setReturnLot({ product: p, lot: l })}
                                            disabled={l.quantity === 0}
                                            title="このロットを仕入先へ返品します"
                                          >返品</button>
                                          <button
                                            className="btn-trace"
                                            onClick={() => {
                                              setTraceTarget({ productId: p.id, lotNo: l.lotNo });
                                              setActiveTab('trace');
                                            }}
                                            title="このロットの入荷から出庫までの履歴を表示します"
                                          >追跡</button>
                                          <button className="btn-edit" onClick={() => setEditingLot({ productId: p.id, lot: l })}>編集</button>
                                          <button className="btn-delete" onClick={async () => {
                                            const ok = await confirm({ message: `ロット「${l.lotNo}」を削除しますか？`, confirmLabel: '削除', tone: 'danger' });
                                            if (ok) deleteLot(p.id, l.id);
                                          }}>削除</button>
                                        </div>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )
                          }
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {filtered.length === 0 && <tr><td colSpan={9} className="empty">商品が見つかりません</td></tr>}
          </tbody>
        </table>
      </div>
      </>)}
      </Suspense>

      {editingProduct !== null && (
        <ProductModal
          key={editingProduct === 'new' ? 'new' : editingProduct.id}
          product={editingProduct === 'new' ? null : editingProduct}
          categories={categories}
          products={products}
          onSave={data => editingProduct === 'new' ? addProduct(data) : updateProduct((editingProduct as Product).id, data)}
          onClose={() => setEditingProduct(null)}
        />
      )}
      {editingLot !== null && (
        <LotModal
          key={`${editingLot.productId}:${editingLot.lot?.id ?? 'new'}`}
          lot={editingLot.lot}
          warehouses={warehouses}
          defaultUnitPrice={products.find(p => p.id === editingLot.productId)?.costPrice ?? 0}
          onSave={data => editingLot.lot
            ? updateLot(editingLot.productId, editingLot.lot.id, data)
            : addLot(editingLot.productId, data)
          }
          onClose={() => setEditingLot(null)}
        />
      )}
      {movingLot !== null && (
        <MoveLotModal
          lot={movingLot.lot}
          product={movingLot.product}
          warehouses={warehouses}
          onMove={(targetId, qty) => moveLot(movingLot.product.id, movingLot.lot.id, targetId, qty)}
          onClose={() => setMovingLot(null)}
        />
      )}
      {ioLot !== null && (
        <StockIoModal
          lot={ioLot.lot}
          product={ioLot.product}
          warehouses={warehouses}
          customers={customers}
          direction={ioLot.direction}
          onSubmit={(qty, type, sale) => adjustLotQuantity(ioLot.product.id, ioLot.lot.id, ioLot.direction === 'in' ? qty : -qty, type, sale)}
          onClose={() => setIoLot(null)}
        />
      )}
      {returnLot !== null && (
        <PurchaseReturnModal
          product={returnLot.product}
          lot={returnLot.lot}
          ledger={ledger}
          suppliers={suppliers}
          warehouses={warehouses}
          onSubmit={input => {
            const plan = returnToSupplier(input);
            setReturnLot(null);
            notify(
              plan
                ? `${returnLot.product.name}（ロット ${returnLot.lot.lotNo}）を ${plan.quantity} 個、仕入先へ返品しました。`
                : '返品できませんでした。数量と仕入先を確認してください。',
              '仕入返品',
            );
          }}
          onClose={() => setReturnLot(null)}
        />
      )}
      {fefoTarget !== null && (
        <ShipFefoModal
          product={fefoTarget}
          warehouses={warehouses}
          customers={customers}
          onShip={(qty, options) => {
            const plan = shipFefo(fefoTarget.id, qty, options);
            const lots = plan.allocations.map(a => `${a.lotNo}: ${a.quantity}`).join('、');
            notify(
              `${fefoTarget.name} を ${plan.allocated} 出庫しました（${plan.allocations.length}ロットから引当）。\n${lots}`
              + (plan.shortage > 0 ? `\n\n在庫不足のため ${plan.shortage} は出庫できませんでした。` : ''),
              'FEFO出庫',
            );
          }}
          onClose={() => setFefoProductId(null)}
        />
      )}
      {confirmDialog}
      {notifyDialog}
    </div>
  );
}
