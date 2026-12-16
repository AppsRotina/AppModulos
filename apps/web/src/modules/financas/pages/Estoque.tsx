import { useState, type FormEvent } from 'react';
import { ArrowLeftRight, ChevronDown, ChevronUp, Pencil, Plus, ShoppingCart, Tag, Trash2 } from 'lucide-react';
import { api, useLoad, type FeeRule, type ProductSummary, type StockItem } from '../api';
import { daysBetween, formatDateBr, isValidIsoDate, todayIso } from '../dates';
import { addMonthsIso, lowStock, PAYMENT_METHODS, parseQuantity, profitOf, splitInstallments, stalledProducts } from '../financasRules';
import { feeCents, formatBasisPoints, formatCents, formatSignedCents, parseMoneyToCents } from '../money';
import { T } from '../texts';
import { Botao, Campo, Card, Estado, Icon, Sucesso, Valor } from '../ui';
import { TrocaForm } from './TrocaForm';
import type { PageProps } from './types';

type Panel =
  | { kind: 'buy' }
  | { kind: 'product'; edit: ProductSummary }
  | { kind: 'editItem'; item: StockItem }
  | { kind: 'sell'; item?: StockItem }
  | { kind: 'trade'; item?: StockItem }
  | null;

const centsToInput = (c: number) => `${Math.floor(c / 100)},${String(c % 100).padStart(2, '0')}`;
const norm = (s: string) => s.trim().toLowerCase();

export function Estoque({ org, can, version, bump }: PageProps) {
  const stock = useLoad(() => api.stock(org), [org, version]);
  const products = useLoad(() => api.products(org), [org, version]);
  const accounts = useLoad(() => api.accounts(org), [org, version]);
  const fees = useLoad(() => (can('financas.fee.read') ? api.fees(org) : Promise.resolve({ data: [] as FeeRule[], error: null as null })), [org, version]);
  const [showBuys, setShowBuys] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [showSold, setShowSold] = useState(false);
  const [q, setQ] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<StockItem | null>(null);
  const [confirmDeleteProduct, setConfirmDeleteProduct] = useState<ProductSummary | null>(null);

  // formulário de compra (várias unidades de uma vez)
  const [buy, setBuy] = useState({ productId: '', product: '', box: false, boxName: '', qty: '1', qtyOther: '', identifier: '', cost: '', asking: '', from: '', date: todayIso(), pay: true, account: '' });
  const [buyErr, setBuyErr] = useState<Record<string, string>>({});
  // formulário de produto
  const [prod, setProd] = useState({ name: '', min: '', asking: '' });
  const [prodErr, setProdErr] = useState<Record<string, string>>({});
  // formulário de edição de unidade
  const [ed, setEd] = useState({ name: '', date: '', identifier: '', cost: '', asking: '', from: '' });
  const [edErr, setEdErr] = useState<Record<string, string>>({});
  // formulário de venda
  const [sell, setSell] = useState({
    productId: '', qty: '1', qtyOther: '', price: '', date: todayIso(), customer: '', method: 'pix', account: '', installments: '1',
    term: false, entry: '', termCount: '1', firstDue: addMonthsIso(todayIso(), 1),
  });
  const [sellErr, setSellErr] = useState<Record<string, string>>({});

  if (stock.loading || products.loading || accounts.loading || fees.loading) return <Estado kind="carregando">{T.common.loading}</Estado>;
  const err = stock.error ?? products.error ?? accounts.error ?? fees.error;
  if (err) return <Estado kind="erro" action={<Botao onClick={() => { stock.reload(); products.reload(); accounts.reload(); fees.reload(); }}>{T.common.retry}</Botao>}>{err}</Estado>;

  const activeAccounts = (accounts.data ?? []).filter((a) => a.active);
  const defaultAccount = activeAccounts.find((a) => a.is_default)?.id ?? activeAccounts[0]?.id ?? '';
  const today = todayIso();
  const prodList = products.data ?? [];
  const allItems = stock.data ?? [];
  const low = lowStock(prodList);
  const stalled = stalledProducts(prodList, today);
  const reloadAll = () => { stock.reload(); products.reload(); bump(); };
  const flash = (msg: string) => { setPanel(null); setDone(msg); reloadAll(); };

  // produtos variam a cada compra: some o que já acabou (a menos que peça ou busque) e os mais recentes vêm primeiro
  const lastBuy = new Map<string, string>();
  for (const i of allItems) if (i.product_id && (lastBuy.get(i.product_id) ?? '') < i.acquired_on) lastBuy.set(i.product_id, i.acquired_on);
  const openBuy = (productId = '') => {
    setDone(null); setFormError(null); setBuyErr({});
    setBuy({ productId, product: '', box: productId === '' && prodList.length === 0, boxName: '', qty: '1', qtyOther: '', identifier: '', cost: '', asking: '', from: '', date: todayIso(), pay: true, account: defaultAccount });
    setPanel({ kind: 'buy' });
  };
  const openProduct = (edit: ProductSummary) => {
    setDone(null); setFormError(null); setProdErr({}); setConfirmDeleteProduct(null);
    setProd({ name: edit.name, min: edit.min_stock > 0 ? String(edit.min_stock) : '', asking: edit.asking_price_cents != null ? centsToInput(edit.asking_price_cents) : '' });
    setPanel({ kind: 'product', edit });
  };
  const openEditItem = (item: StockItem) => {
    setDone(null); setFormError(null); setEdErr({});
    setEd({ name: item.name, date: item.acquired_on, identifier: item.identifier ?? '', cost: centsToInput(item.cost_cents), asking: item.asking_price_cents != null ? centsToInput(item.asking_price_cents) : '', from: item.acquired_from ?? '' });
    setPanel({ kind: 'editItem', item });
  };
  const openSell = (item?: StockItem) => {
    setDone(null); setFormError(null); setSellErr({});
    setSell({
      productId: item?.product_id ?? '', qty: '1', qtyOther: '',
      price: item && item.asking_price_cents !== null ? centsToInput(item.asking_price_cents) : '', date: todayIso(), customer: '',
      method: 'pix', account: defaultAccount, installments: '1', term: false, entry: '', termCount: '1', firstDue: addMonthsIso(todayIso(), 1),
    });
    // sempre o formulário completo de venda: o produto vem escolhido, a quantidade e tudo mais continuam disponíveis
    setPanel({ kind: 'sell' });
  };
  const openTrade = (item?: StockItem) => { setDone(null); setFormError(null); setPanel({ kind: 'trade', item }); };

  const chosen = prodList.find((x) => x.product_id === buy.productId);
  const matchProduct = chosen ?? prodList.find((x) => norm(x.name) === norm(buy.product));
  const qty = buy.qty === 'mais' ? parseQuantity(buy.qtyOther) : Number(buy.qty);
  const buyCost = buy.cost.trim() === '' ? 0 : parseMoneyToCents(buy.cost);

  const confirmNewProduct = () => {
    const name = buy.boxName.trim();
    if (name.length < 1 || name.length > 120) { setBuyErr({ ...buyErr, box: T.errors.itemName }); return; }
    const same = prodList.find((x) => norm(x.name) === norm(name));
    setBuyErr({ ...buyErr, box: '', product: '' });
    // nome que já existe: escolhe o produto que já tem, em vez de duplicar
    setBuy(same ? { ...buy, productId: same.product_id, product: '', box: false, boxName: '' } : { ...buy, productId: '', product: name, box: false, boxName: '' });
  };

  const submitBuy = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const name = (chosen ? chosen.name : buy.product).trim();
    if (name.length < 1) errs.product = T.produtos.pickProduct;
    else if (name.length > 120) errs.product = T.errors.itemName;
    if (qty === null) errs.qty = T.produtos.quantityErr;
    if (buyCost === null) errs.cost = T.errors.amount;
    const asking = buy.asking.trim() === '' ? (matchProduct?.asking_price_cents ?? null) : parseMoneyToCents(buy.asking);
    if (buy.asking.trim() !== '' && asking === null) errs.asking = T.errors.amount;
    if (!isValidIsoDate(buy.date)) errs.date = T.errors.date;
    setBuyErr(errs);
    if (Object.keys(errs).length > 0 || qty === null || buyCost === null) return;
    setSaving(true); setFormError(null);
    const res = await api.addStockMany({
      _organization_id: org, _name: name, _quantity: qty, _cost_cents: buyCost,
      _identifier: qty === 1 ? buy.identifier.trim() || null : null,
      _asking_cents: asking, _acquired_on: buy.date, _acquired_from: buy.from.trim() || null,
      _pay: buy.pay && buyCost > 0, _account_id: buy.account || null,
    });
    setSaving(false);
    if (res.error !== null) { setFormError(res.error); return; }
    flash(T.produtos.buySaved);
  };

  const submitProduct = async (e: FormEvent) => {
    e.preventDefault();
    if (panel?.kind !== 'product') return;
    const errs: Record<string, string> = {};
    const name = prod.name.trim();
    if (name.length < 1 || name.length > 120) errs.name = T.errors.itemName;
    const min = prod.min.trim() === '' ? 0 : parseQuantity(prod.min);
    if (min === null) errs.min = T.produtos.quantityErr;
    const asking = prod.asking.trim() === '' ? null : parseMoneyToCents(prod.asking);
    if (prod.asking.trim() !== '' && asking === null) errs.asking = T.errors.amount;
    setProdErr(errs);
    if (Object.keys(errs).length > 0 || min === null) return;
    setSaving(true); setFormError(null);
    const res = await api.updateProduct({ _organization_id: org, _product_id: panel.edit.product_id, _name: name, _min_stock: min, _asking_cents: asking });
    setSaving(false);
    if (res.error !== null) { setFormError(res.error); return; }
    flash(T.produtos.productSaved);
  };

  const doDeleteProduct = async () => {
    if (!confirmDeleteProduct) return;
    setSaving(true);
    const res = await api.deleteProduct(org, confirmDeleteProduct.product_id);
    setSaving(false);
    if (res.error !== null) { setFormError(res.error); return; }
    setConfirmDeleteProduct(null);
    flash(T.produtos.productDeleted);
  };

  const submitEditItem = async (e: FormEvent) => {
    e.preventDefault();
    if (panel?.kind !== 'editItem') return;
    const errs: Record<string, string> = {};
    const newName = ed.name.trim();
    if (newName.length < 1 || newName.length > 120) errs.name = T.errors.itemName;
    if (!isValidIsoDate(ed.date)) errs.date = T.errors.date;
    const cost = ed.cost.trim() === '' ? 0 : parseMoneyToCents(ed.cost);
    if (cost === null) errs.cost = T.errors.amount;
    const asking = ed.asking.trim() === '' ? null : parseMoneyToCents(ed.asking);
    if (ed.asking.trim() !== '' && asking === null) errs.asking = T.errors.amount;
    setEdErr(errs);
    if (Object.keys(errs).length > 0 || cost === null) return;
    setSaving(true); setFormError(null);
    // o nome mora no produto: trocar o nome aqui renomeia todas as unidades dele
    const prod = prodList.find((x) => x.product_id === panel.item.product_id);
    if (prod && newName !== prod.name) {
      const rn = await api.updateProduct({ _organization_id: org, _product_id: prod.product_id, _name: newName, _min_stock: prod.min_stock, _asking_cents: prod.asking_price_cents });
      if (rn.error !== null) { setSaving(false); setFormError(rn.error); return; }
    }
    const res = await api.updateStock(panel.item.id, {
      identifier: ed.identifier.trim() || null, cost_cents: cost, asking_price_cents: asking, acquired_from: ed.from.trim() || null, acquired_on: ed.date,
    });
    setSaving(false);
    if (res.error !== null) { setFormError(res.error); return; }
    if (res.data.length === 0) { setFormError(T.common.noPermission); return; }
    flash(T.produtos.itemSaved);
  };

  // venda: uma unidade escolhida na lista, ou N unidades de um produto (as mais antigas primeiro)
  const sellProduct = prodList.find((x) => x.product_id === sell.productId);
  const sellable = panel?.kind === 'sell' && !panel.item
    ? allItems.filter((i) => i.product_id === sell.productId && i.status === 'em_estoque').sort((a, b) => a.acquired_on.localeCompare(b.acquired_on) || a.id.localeCompare(b.id))
    : [];
  const sellQty = panel?.kind === 'sell' && panel.item ? 1 : sell.qty === 'mais' ? parseQuantity(sell.qtyOther) : Number(sell.qty);
  const unitsToSell: StockItem[] = panel?.kind === 'sell' && panel.item ? [panel.item] : sellQty === null ? [] : sellable.slice(0, sellQty);
  const sellProducts = [...prodList].filter((x) => x.in_stock > 0)
    .sort((a, b) => (lastBuy.get(b.product_id) ?? '').localeCompare(lastBuy.get(a.product_id) ?? '') || a.name.localeCompare(b.name, 'pt-BR'));

  const submitSell = async (e: FormEvent) => {
    e.preventDefault();
    if (panel?.kind !== 'sell') return;
    const errs: Record<string, string> = {};
    const price = parseMoneyToCents(sell.price);
    if (price === null) errs.price = T.errors.price;
    if (!panel.item) {
      if (!sellProduct) errs.product = T.produtos.sellPick;
      else if (sellQty === null) errs.qty = T.produtos.quantityErr;
      else if (sellQty > sellable.length) errs.qty = `${T.produtos.onlyHave} ${sellable.length}.`;
      if (sell.term && sellQty !== null && sellQty > 1) errs.entry = T.produtos.termOneOnly;
    }
    if (!isValidIsoDate(sell.date)) errs.date = T.errors.date;
    const entry = sell.term ? (sell.entry.trim() === '' ? 0 : parseMoneyToCents(sell.entry)) : null;
    if (sell.term) {
      if (entry === null || (price !== null && entry >= price)) errs.entry = T.estoque.termErrEntry;
      if (!isValidIsoDate(sell.firstDue)) errs.firstDue = T.errors.date;
    }
    setSellErr(errs);
    if (Object.keys(errs).length > 0 || price === null || unitsToSell.length === 0) return;
    setSaving(true); setFormError(null);
    let sold = 0;
    for (const unit of unitsToSell) {
      const res = await api.registerSale({
        _organization_id: org, _stock_item_id: unit.id, _price_cents: price, _sold_on: sell.date,
        _customer: sell.customer.trim() || null, _account_id: sell.account || null, _payment_method: sell.method,
        _installments: sell.method === 'credito' ? Number(sell.installments) : 1,
        _entry_cents: sell.term ? entry : null,
        _term_installments: sell.term ? Number(sell.termCount) : 0,
        _first_due_on: sell.term ? sell.firstDue : null,
      });
      if (res.error !== null) {
        setSaving(false);
        setFormError(sold > 0 ? `${sold} de ${unitsToSell.length} ${T.produtos.partialSold} ${res.error}` : res.error);
        if (sold > 0) reloadAll();
        return;
      }
      sold += 1;
    }
    setSaving(false);
    flash(unitsToSell.length > 1 ? `${unitsToSell.length} ${T.produtos.manySold}` : T.estoque.sellSaved);
  };

  const doDelete = async () => {
    if (!confirmDelete) return;
    setSaving(true);
    const res = await api.deleteStock(confirmDelete.id);
    setSaving(false);
    setConfirmDelete(null);
    if (res.error !== null) { setFormError(res.error); return; }
    if (res.data.length === 0) { setFormError(T.common.noPermission); return; }
    setDone(T.estoque.deleted); reloadAll();
  };

  const sellPrice = panel?.kind === 'sell' ? parseMoneyToCents(sell.price) : null;
  const sellEntry = sell.term ? (sell.entry.trim() === '' ? 0 : parseMoneyToCents(sell.entry)) : null;
  // taxa da maquininha incide sobre o que o cliente paga agora no cartão
  const paidNow = sellPrice === null ? null : sell.term ? (sellEntry !== null && sellEntry < sellPrice ? sellEntry : null) : sellPrice;
  const sellInstallments = sell.method === 'credito' ? Number(sell.installments) : 1;
  const feeRule = (fees.data ?? []).find((f) => f.method === sell.method && f.installments === sellInstallments);
  const termParts = sell.term && sellPrice !== null && sellEntry !== null && sellEntry < sellPrice ? splitInstallments(sellPrice - sellEntry, Number(sell.termCount)) : null;

  // compras recentes: unidades da mesma compra (dia, produto e custo) viram uma linha
  const buys = (() => {
    const m = new Map<string, { key: string; date: string; name: string; qty: number; cost: number }>();
    for (const i of allItems.filter((x) => x.acquired_via === 'compra')) {
      const k = `${i.acquired_on}|${norm(i.name)}|${i.cost_cents}`;
      const g = m.get(k);
      if (g) g.qty += 1; else m.set(k, { key: k, date: i.acquired_on, name: i.name, qty: 1, cost: i.cost_cents });
    }
    return [...m.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 40);
  })();

  const query = norm(q);
  const shownProducts = prodList
    .filter((p) => (query ? norm(p.name).includes(query) : showSold || p.in_stock > 0))
    .sort((a, b) => (lastBuy.get(b.product_id) ?? '').localeCompare(lastBuy.get(a.product_id) ?? '') || a.name.localeCompare(b.name, 'pt-BR'));
  const hiddenCount = prodList.length - prodList.filter((p) => showSold || p.in_stock > 0).length;
  const totalUnits = prodList.reduce((s, p) => s + p.in_stock, 0);
  const totalParked = prodList.reduce((s, p) => s + p.stock_cost_cents, 0);

  const buyOptions = [...prodList].sort((a, b) => (lastBuy.get(b.product_id) ?? '').localeCompare(lastBuy.get(a.product_id) ?? '') || a.name.localeCompare(b.name, 'pt-BR'));

  const unitsOf = (p: ProductSummary) => allItems.filter((i) => i.product_id === p.product_id && (showSold || i.status === 'em_estoque'));

  const renderUnit = (i: StockItem) => (
    <li key={i.id} className="fin-item">
      <div className="fin-item__topo">
        <span className="fin-item__nome">{i.identifier ?? formatDateBr(i.acquired_on)}</span>
        <span className="fin-legenda">{i.status === 'vendido' ? T.estoque.sold : i.status === 'trocado' ? T.troca.traded : `${Math.max(0, daysBetween(i.acquired_on, today))} ${T.estoque.daysIn}`}</span>
      </div>
      {i.acquired_via === 'troca' ? <span className="fin-legenda">{T.troca.via}</span> : null}
      <p>{T.estoque.costLabel}: {formatCents(i.cost_cents)}{i.asking_price_cents !== null ? ` · ${T.estoque.askingLabel}: ${formatCents(i.asking_price_cents)}` : ''}</p>
      {confirmDelete?.id === i.id ? (
        <div className="fin-stack" role="alertdialog" aria-label={T.estoque.confirmDelete}>
          <p>{T.estoque.confirmDelete}</p>
          <div className="fin-row">
            <Botao onClick={doDelete} disabled={saving}>{T.estoque.confirmYes}</Botao>
            <Botao onClick={() => setConfirmDelete(null)}>{T.estoque.confirmNo}</Botao>
          </div>
        </div>
      ) : i.status === 'em_estoque' && !panel ? (
        <div className="fin-row">
          {can('financas.sale.create') ? <Botao iconOnly icon={Tag} onClick={() => openSell(i)}>{T.estoque.sell}</Botao> : null}
          {can('financas.sale.create') && can('financas.stock.create') ? <Botao iconOnly icon={ArrowLeftRight} onClick={() => openTrade(i)}>{T.troca.open}</Botao> : null}
          {can('financas.stock.update') ? <Botao iconOnly icon={Pencil} onClick={() => openEditItem(i)}>{T.produtos.editItem}</Botao> : null}
          {can('financas.stock.delete') ? <Botao iconOnly icon={Trash2} onClick={() => { setDone(null); setConfirmDelete(i); }}>{T.estoque.delete}</Botao> : null}
        </div>
      ) : null}
    </li>
  );

  return (
    <div className="fin-stack">
      <h2>{T.estoque.title}</h2>
      {!panel ? (
        <div className="fin-row">
          {can('financas.stock.create') ? <Botao icon={Plus} onClick={() => openBuy()}>{T.produtos.buyTitle}</Botao> : null}
          {can('financas.sale.create') ? <Botao icon={Tag} onClick={() => openSell()}>{T.produtos.sellGeneral}</Botao> : null}
          {can('financas.sale.create') && can('financas.stock.create') ? <Botao icon={ArrowLeftRight} onClick={() => openTrade()}>{T.produtos.tradeGeneral}</Botao> : null}
        </div>
      ) : null}
      {done ? <Sucesso>{done}</Sucesso> : null}
      {formError && !panel ? <Estado kind="erro">{formError}</Estado> : null}

      {panel?.kind === 'buy' ? (
        <Card>
          <form className="fin-stack" onSubmit={submitBuy} noValidate>
            <h2>{T.produtos.buyTitle}</h2>
            <Campo label={T.produtos.buyProduct} hint={buy.box ? undefined : T.produtos.buyProductHint} error={buyErr.product}>
              {(p) => (
                <div className="fin-prodpick">
                  <select {...p} value={buy.productId || (buy.product ? '__novo__' : '')} onChange={(e) => {
                    const v = e.target.value;
                    setBuy(v === '__novo__' ? { ...buy, productId: '' } : { ...buy, productId: v, product: '' });
                  }}>
                    <option value="">{T.produtos.pickOption}</option>
                    {buy.product ? <option value="__novo__">{buy.product} ({T.produtos.newTag})</option> : null}
                    {buyOptions.map((x) => <option key={x.product_id} value={x.product_id}>{x.name} ({x.in_stock} {T.produtos.inStockLabel})</option>)}
                  </select>
                  <button type="button" className="fin-iconbtn" aria-label={T.produtos.addProduct} aria-expanded={buy.box}
                    onClick={() => setBuy({ ...buy, box: !buy.box, boxName: buy.product })}><Icon icon={Plus} /></button>
                </div>
              )}
            </Campo>
            {buy.box ? (
              <div className="fin-subcard">
                <Campo label={T.produtos.productName} hint={T.produtos.productNameHint} error={buyErr.box}>
                  {(p) => <input {...p} maxLength={120} autoComplete="off" autoFocus value={buy.boxName} onChange={(e) => setBuy({ ...buy, boxName: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmNewProduct(); } }} />}
                </Campo>
                <div className="fin-row">
                  <Botao onClick={confirmNewProduct}>{T.produtos.addProductConfirm}</Botao>
                  <Botao onClick={() => setBuy({ ...buy, box: false, boxName: '' })}>{T.produtos.closeBox}</Botao>
                </div>
              </div>
            ) : null}
            <div className="fin-grid2">
              <Campo label={T.produtos.quantity} hint={T.produtos.quantityHint}>
                {(p) => (
                  <select {...p} value={buy.qty} onChange={(e) => setBuy({ ...buy, qty: e.target.value })}>
                    {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={String(n)}>{n}</option>)}
                    <option value="mais">{T.produtos.qtyMore}</option>
                  </select>
                )}
              </Campo>
              {buy.qty === 'mais' ? (
                <Campo label={T.produtos.qtyOther} error={buyErr.qty}>{(p) => <input {...p} inputMode="numeric" autoComplete="off" value={buy.qtyOther} onChange={(e) => setBuy({ ...buy, qtyOther: e.target.value })} />}</Campo>
              ) : null}
              <Campo label={T.produtos.costEach} error={buyErr.cost}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={buy.cost} onChange={(e) => setBuy({ ...buy, cost: e.target.value })} />}</Campo>
              <Campo label={T.estoque.date} error={buyErr.date}>{(p) => <input {...p} type="date" value={buy.date} onChange={(e) => setBuy({ ...buy, date: e.target.value })} />}</Campo>
              <Campo label={T.estoque.asking} error={buyErr.asking}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={buy.asking} onChange={(e) => setBuy({ ...buy, asking: e.target.value })} />}</Campo>
            </div>
            {qty !== null && qty > 1 ? <p className="fin-legenda">{T.produtos.identifierOff}</p> : (
              <Campo label={T.estoque.identifier}>{(p) => <input {...p} maxLength={60} value={buy.identifier} onChange={(e) => setBuy({ ...buy, identifier: e.target.value })} />}</Campo>
            )}
            <Campo label={T.estoque.from}>{(p) => <input {...p} maxLength={120} value={buy.from} onChange={(e) => setBuy({ ...buy, from: e.target.value })} />}</Campo>
            {qty !== null && buyCost !== null && buyCost > 0 ? <p aria-live="polite"><strong>{T.produtos.buyTotal}: </strong>{qty} × {formatCents(buyCost)} = {formatCents(qty * buyCost)}</p> : null}
            {can('financas.transaction.create') ? (
              <>
                <label className="fin-check"><input type="checkbox" checked={buy.pay} onChange={(e) => setBuy({ ...buy, pay: e.target.checked })} /><span>{T.estoque.pay}</span></label>
                {buy.pay ? (
                  <Campo label={T.estoque.account}>
                    {(p) => (
                      <select {...p} value={buy.account} onChange={(e) => setBuy({ ...buy, account: e.target.value })}>
                        {activeAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                    )}
                  </Campo>
                ) : null}
              </>
            ) : null}
            {formError ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{formError}</p> : null}
            <Botao variant="principal" type="submit" disabled={saving}>{T.produtos.buySave}</Botao>
            <Botao onClick={() => setPanel(null)} disabled={saving}>{T.common.cancel}</Botao>
          </form>
        </Card>
      ) : null}

      {panel?.kind === 'product' ? (
        <Card>
          <form className="fin-stack" onSubmit={submitProduct} noValidate>
            <h2>{T.produtos.editProductTitle}</h2>
            <Campo label={T.produtos.productName} hint={T.produtos.renameWarn} error={prodErr.name}>
              {(p) => <input {...p} maxLength={120} value={prod.name} onChange={(e) => setProd({ ...prod, name: e.target.value })} />}
            </Campo>
            <div className="fin-grid2">
              <Campo label={T.produtos.minStock} hint={T.produtos.minStockHint} error={prodErr.min}>{(p) => <input {...p} inputMode="numeric" autoComplete="off" value={prod.min} onChange={(e) => setProd({ ...prod, min: e.target.value })} />}</Campo>
              <Campo label={T.produtos.askingDefault} error={prodErr.asking}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={prod.asking} onChange={(e) => setProd({ ...prod, asking: e.target.value })} />}</Campo>
            </div>
            {formError ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{formError}</p> : null}
            <Botao variant="principal" type="submit" disabled={saving}>{T.produtos.saveProduct}</Botao>
            <Botao onClick={() => setPanel(null)} disabled={saving}>{T.common.cancel}</Botao>
            {panel.edit && panel.edit.units_total === 0 && can('financas.stock.delete') ? (
              confirmDeleteProduct ? (
                <div className="fin-stack" role="alertdialog" aria-label={T.produtos.confirmDeleteProduct}>
                  <p>{T.produtos.confirmDeleteProduct}</p>
                  <div className="fin-row">
                    <Botao onClick={doDeleteProduct} disabled={saving}>{T.estoque.confirmYes}</Botao>
                    <Botao onClick={() => setConfirmDeleteProduct(null)}>{T.estoque.confirmNo}</Botao>
                  </div>
                </div>
              ) : <Botao icon={Trash2} onClick={() => setConfirmDeleteProduct(panel.edit ?? null)}>{T.produtos.deleteProduct}</Botao>
            ) : null}
          </form>
        </Card>
      ) : null}

      {panel?.kind === 'editItem' ? (
        <Card>
          <form className="fin-stack" onSubmit={submitEditItem} noValidate>
            <h2>{T.produtos.editItemTitle}: {panel.item.name}</h2>
            <div className="fin-grid2">
              <Campo label={T.produtos.productName} error={edErr.name}>{(p) => <input {...p} maxLength={120} autoComplete="off" value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} />}</Campo>
              <Campo label={T.estoque.date} error={edErr.date}>{(p) => <input {...p} type="date" value={ed.date} onChange={(e) => setEd({ ...ed, date: e.target.value })} />}</Campo>
              <Campo label={T.estoque.cost} hint={T.produtos.costFixHint} error={edErr.cost}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={ed.cost} onChange={(e) => setEd({ ...ed, cost: e.target.value })} />}</Campo>
              <Campo label={T.estoque.asking} error={edErr.asking}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={ed.asking} onChange={(e) => setEd({ ...ed, asking: e.target.value })} />}</Campo>
              <Campo label={T.estoque.identifier}>{(p) => <input {...p} maxLength={60} value={ed.identifier} onChange={(e) => setEd({ ...ed, identifier: e.target.value })} />}</Campo>
              <Campo label={T.estoque.from}>{(p) => <input {...p} maxLength={120} value={ed.from} onChange={(e) => setEd({ ...ed, from: e.target.value })} />}</Campo>
            </div>
            {formError ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{formError}</p> : null}
            <Botao variant="principal" type="submit" disabled={saving}>{T.produtos.saveItem}</Botao>
            <Botao onClick={() => setPanel(null)} disabled={saving}>{T.common.cancel}</Botao>
          </form>
        </Card>
      ) : null}

      {panel?.kind === 'sell' ? (
        <Card>
          <form className="fin-stack" onSubmit={submitSell} noValidate>
            <h2>{panel.item ? `${T.estoque.sellTitle}: ${panel.item.name}` : T.produtos.sellGeneral}</h2>
            {!panel.item ? (
              sellProducts.length === 0 ? <Estado kind="vazio" title={T.produtos.noStockToSell}>{T.produtos.noStockToSellBody}</Estado> : (
                <>
                  <Campo label={T.produtos.sellProduct} error={sellErr.product}>
                    {(p) => (
                      <select {...p} value={sell.productId} onChange={(e) => {
                        const prod = prodList.find((x) => x.product_id === e.target.value);
                        const first = allItems.find((i) => i.product_id === e.target.value && i.status === 'em_estoque' && i.asking_price_cents !== null);
                        const ask = prod?.asking_price_cents ?? first?.asking_price_cents ?? null;
                        setSell({ ...sell, productId: e.target.value, qty: '1', qtyOther: '', price: ask !== null ? centsToInput(ask) : sell.price });
                      }}>
                        <option value="">{T.produtos.sellPick}</option>
                        {sellProducts.map((x) => <option key={x.product_id} value={x.product_id}>{x.name} ({x.in_stock} {T.produtos.inStockLabel})</option>)}
                      </select>
                    )}
                  </Campo>
                  {sellProduct ? (
                    <Campo label={T.produtos.quantity} hint={sellable.length > 1 ? T.produtos.sellOldest : undefined} error={sellErr.qty}>
                      {(p) => (
                        <select {...p} value={sell.qty} onChange={(e) => setSell({ ...sell, qty: e.target.value })}>
                          {Array.from({ length: Math.min(10, sellable.length) }, (_, i) => i + 1).map((n) => <option key={n} value={String(n)}>{n}</option>)}
                          {sellable.length > 10 ? <option value="mais">{T.produtos.qtyMore}</option> : null}
                        </select>
                      )}
                    </Campo>
                  ) : null}
                  {sell.qty === 'mais' ? <Campo label={T.produtos.qtyOther} error={sellErr.qty}>{(p) => <input {...p} inputMode="numeric" autoComplete="off" value={sell.qtyOther} onChange={(e) => setSell({ ...sell, qtyOther: e.target.value })} />}</Campo> : null}
                </>
              )
            ) : null}
            <div className="fin-grid2">
              <Campo label={unitsToSell.length > 1 ? T.produtos.priceEach : T.estoque.price} error={sellErr.price}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={sell.price} onChange={(e) => setSell({ ...sell, price: e.target.value })} />}</Campo>
              <Campo label={T.estoque.soldOn} error={sellErr.date}>{(p) => <input {...p} type="date" value={sell.date} onChange={(e) => setSell({ ...sell, date: e.target.value })} />}</Campo>
              <Campo label={T.estoque.method}>
                {(p) => (
                  <select {...p} value={sell.method} onChange={(e) => setSell({ ...sell, method: e.target.value })}>
                    {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{T.methods[m]}</option>)}
                  </select>
                )}
              </Campo>
              {sell.method === 'credito' ? (
                <Campo label={T.taxas.installmentsLabel}>
                  {(p) => (
                    <select {...p} value={sell.installments} onChange={(e) => setSell({ ...sell, installments: e.target.value })}>
                      {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === 1 ? T.taxas.avista : `${n}${T.taxas.vezes}`}</option>)}
                    </select>
                  )}
                </Campo>
              ) : null}
              <Campo label={T.estoque.account}>
                {(p) => (
                  <select {...p} value={sell.account} onChange={(e) => setSell({ ...sell, account: e.target.value })}>
                    {activeAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                )}
              </Campo>
            </div>
            <Campo label={T.estoque.customer}>{(p) => <input {...p} maxLength={120} value={sell.customer} onChange={(e) => setSell({ ...sell, customer: e.target.value })} />}</Campo>

            <label className="fin-check"><input type="checkbox" checked={sell.term} onChange={(e) => setSell({ ...sell, term: e.target.checked })} /><span>{T.estoque.term}</span></label>
            {sell.term ? (
              <div className="fin-grid2">
                <Campo label={T.estoque.termEntry} error={sellErr.entry}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={sell.entry} onChange={(e) => setSell({ ...sell, entry: e.target.value })} />}</Campo>
                <Campo label={T.estoque.termCount}>
                  {(p) => <select {...p} value={sell.termCount} onChange={(e) => setSell({ ...sell, termCount: e.target.value })}>{Array.from({ length: 24 }, (_, i) => i + 1).map((k) => <option key={k} value={k}>{k === 1 ? T.estoque.termOnce : `${k}x`}</option>)}</select>}
                </Campo>
                <Campo label={T.estoque.termFirst} error={sellErr.firstDue}>{(p) => <input {...p} type="date" value={sell.firstDue} onChange={(e) => setSell({ ...sell, firstDue: e.target.value })} />}</Campo>
              </div>
            ) : null}
            {termParts ? <p aria-live="polite"><strong>{T.estoque.termPreview}: </strong>{termParts.length}x {formatCents(termParts[0])}</p> : null}

            {paidNow !== null && (sell.method === 'debito' || sell.method === 'credito') ? (
              feeRule
                ? <p aria-live="polite"><strong>{T.taxas.preview} ({formatBasisPoints(feeRule.rate_bp)}): </strong>{formatSignedCents('saida', feeCents(paidNow, feeRule.rate_bp))}</p>
                : <p className="fin-muted">{T.taxas.noRule}</p>
            ) : null}
            {sellPrice !== null ? (() => {
              const fee = feeRule && paidNow !== null ? feeCents(paidNow, feeRule.rate_bp) : 0;
              const n = unitsToSell.length;
              if (n === 0) return null;
              const costSum = unitsToSell.reduce((s, u) => s + u.cost_cents, 0);
              const { profitCents, loss } = profitOf((sellPrice - fee) * n, costSum);
              return (
                <>
                  {n > 1 ? <p aria-live="polite"><strong>{T.produtos.sellTotal}: </strong>{n} × {formatCents(sellPrice)} = {formatCents(sellPrice * n)}</p> : null}
                  <p aria-live="polite"><strong>{loss ? T.vendas.loss : T.estoque.profitPreview}: </strong>{formatSignedCents(loss ? 'saida' : 'entrada', Math.abs(profitCents))}</p>
                </>
              );
            })() : null}
            {formError ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{formError}</p> : null}
            <Botao variant="principal" type="submit" disabled={saving}>{T.estoque.sellSave}</Botao>
            <Botao onClick={() => setPanel(null)} disabled={saving}>{T.common.cancel}</Botao>
          </form>
        </Card>
      ) : null}

      {panel?.kind === 'trade' ? (
        <TrocaForm
          org={org} stock={allItems} accounts={accounts.data ?? []} defaultAccount={defaultAccount} initialOutId={panel.item?.id}
          onDone={() => flash(T.troca.saved)}
          onCancel={() => setPanel(null)}
        />
      ) : null}

      {(
        <>
          {low.length > 0 || stalled.length > 0 ? (
            <Card>
              <h2>{T.produtos.attentionTitle}</h2>
              {low.length > 0 ? (
                <>
                  <p><strong>{T.produtos.lowTitle}</strong></p>
                  <ul className="fin-lista">
                    {low.map((p) => (
                      <li key={p.product_id} className="fin-item">
                        <div className="fin-item__topo">
                          <span className="fin-item__nome">{p.name}</span>
                          <span className="fin-legenda">{p.in_stock === 0 ? T.produtos.noneLeft : `${T.produtos.lowLine} ${p.in_stock}`}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {stalled.length > 0 ? (
                <>
                  <p><strong>{T.produtos.stalledTitle}</strong></p>
                  <ul className="fin-lista">
                    {stalled.map((p) => (
                      <li key={p.product_id} className="fin-item">
                        <div className="fin-item__topo">
                          <span className="fin-item__nome">{p.name} ({p.in_stock})</span>
                          <span className="fin-legenda">{p.daysStuck} {T.produtos.stalledLine}</span>
                        </div>
                        <span className="fin-legenda">{formatCents(p.stock_cost_cents)} {T.produtos.parked}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </Card>
          ) : null}

          {prodList.length > 0 ? (
            <Card>
              <div className="fin-grid2">
                <div><p className="fin-muted">{T.produtos.totalUnits}</p><strong>{totalUnits}</strong></div>
                <div><p className="fin-muted">{T.produtos.totalParked}</p><strong>{formatCents(totalParked)}</strong></div>
              </div>
            </Card>
          ) : null}
          {prodList.length > 4 ? (
            <Campo label={T.produtos.search}>{(p) => <input {...p} type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />}</Campo>
          ) : null}
          <div className="fin-between">
            <label className="fin-check"><input type="checkbox" checked={showSold} onChange={(e) => setShowSold(e.target.checked)} /><span>{T.estoque.showSold}</span></label>
          </div>

          {prodList.length === 0 ? (
            <Estado kind="vazio" title={T.produtos.emptyTitle}>{T.produtos.emptyBody}</Estado>
          ) : shownProducts.length === 0 ? (
            <Estado kind="vazio" title={query ? T.produtos.noMatchTitle : T.estoque.allSoldTitle}>{query ? T.produtos.noMatchBody : T.estoque.allSoldBody}</Estado>
          ) : (
            <div className="fin-cols2">
              {shownProducts.map((p) => {
                const units = unitsOf(p);
                const isOpen = open === p.product_id;
                const profit = p.profit_cents;
                return (
                  <Card key={p.product_id}>
                    <div className="fin-item__topo">
                      <h2>{p.name}</h2>
                      {p.min_stock > 0 && p.in_stock <= p.min_stock ? <span className="fin-legenda">{p.in_stock === 0 ? T.produtos.noneLeft : `${T.produtos.lowLine} ${p.in_stock}`}</span> : null}
                    </div>
                    <p><strong>{p.in_stock}</strong> {T.produtos.inStockLabel} · {formatCents(p.stock_cost_cents)} {T.produtos.parked}</p>
                    <div className="fin-grid2">
                      <div><p className="fin-muted">{T.produtos.boughtLabel}</p><strong>{p.units_total}</strong></div>
                      <div><p className="fin-muted">{T.produtos.soldLabel}</p><strong>{p.sold_count}</strong></div>
                      <div><p className="fin-muted">{T.produtos.revenueLabel}</p><strong>{formatCents(p.revenue_cents)}</strong></div>
                      <div><p className="fin-muted">{profit < 0 ? T.produtos.lossLabel : T.produtos.profitLabel}</p><Valor direction={profit < 0 ? 'saida' : 'entrada'} cents={Math.abs(profit)} /></div>
                    </div>
                    {p.sold_count > 0 ? (() => {
                      const soldCost = allItems.filter((x) => x.product_id === p.product_id && x.status === 'vendido').reduce((s, x) => s + x.cost_cents, 0);
                      const taxas = p.revenue_cents - soldCost - p.profit_cents;
                      return <p className="fin-legenda">{T.produtos.breakSold} {formatCents(p.revenue_cents)}, {T.produtos.breakCost} {formatCents(soldCost)}{taxas > 0 ? `, ${T.produtos.breakFees} ${formatCents(taxas)}` : ''}.</p>;
                    })() : null}
                    {p.avg_days_to_sell !== null ? <p className="fin-legenda">{T.produtos.avgDays} {p.avg_days_to_sell} {T.produtos.days}{p.last_sold_on ? ` · ${T.produtos.lastSold}: ${formatDateBr(p.last_sold_on)}` : ''}</p> : null}
                    {!panel ? (
                      <div className="fin-row">
                        {can('financas.stock.create') ? <Botao iconOnly icon={ShoppingCart} onClick={() => openBuy(p.product_id)}>{T.produtos.buyMore}</Botao> : null}
                        {can('financas.stock.update') ? <Botao iconOnly icon={Pencil} onClick={() => openProduct(p)}>{T.produtos.editItem}</Botao> : null}
                        {units.length > 0 || p.units_total > 0 ? <Botao iconOnly icon={isOpen ? ChevronUp : ChevronDown} onClick={() => setOpen(isOpen ? null : p.product_id)} aria-expanded={isOpen}>{isOpen ? T.produtos.hideUnits : T.produtos.showUnits}</Botao> : null}
                      </div>
                    ) : null}
                    {isOpen ? (units.length === 0 ? <p className="fin-muted">{T.estoque.allSoldBody}</p> : <ul className="fin-lista">{units.map(renderUnit)}</ul>) : null}
                  </Card>
                );
              })}
            </div>
          )}
          {!query && !showSold && hiddenCount > 0 ? <p className="fin-legenda">{hiddenCount} {hiddenCount === 1 ? T.produtos.hiddenOne : T.produtos.hiddenMany}</p> : null}
        </>
      )}

      {buys.length > 0 ? (
        <>
          <Botao onClick={() => setShowBuys(!showBuys)} aria-expanded={showBuys}>{showBuys ? T.produtos.hideBuys : T.produtos.showBuys}</Botao>
          {showBuys ? (
            <Card>
            <h2>{T.produtos.recentBuys}</h2>
            {buys.length === 0 ? <p className="fin-muted">{T.produtos.noBuys}</p> : (
              <ul className="fin-lista">
                {buys.map((b) => (
                  <li key={b.key} className="fin-item">
                    <div className="fin-item__topo">
                      <span className="fin-item__nome">{b.qty}× {b.name}</span>
                      <Valor direction="saida" cents={b.qty * b.cost} withIcon={false} />
                    </div>
                    <span className="fin-legenda">{formatDateBr(b.date)} · {formatCents(b.cost)} {T.produtos.each}</span>
                  </li>
                ))}
              </ul>
            )}
            </Card>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
