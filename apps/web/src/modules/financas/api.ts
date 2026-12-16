import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { errorMessage } from './texts';
import type { Direction } from './money';
import type { Nature, PaymentMethod } from './financasRules';

export interface Account {
  id: string; name: string; bank: string | null; kind: string;
  initial_balance_cents: number; is_default: boolean; active: boolean;
}
export interface AccountBalance { account_id: string; name: string; kind: string; active: boolean; balance_cents: number }
export interface Category { id: string; name: string; direction: Direction; nature: Nature }
export interface Tx {
  id: string; account_id: string; category_id: string | null; direction: Direction; amount_cents: number;
  occurred_on: string; description: string | null; nature: Nature; payment_method: PaymentMethod | null;
  source: string; sale_id: string | null; stock_item_id: string | null;
}
export interface StockItem {
  id: string; product_id: string | null; name: string; identifier: string | null; cost_cents: number; asking_price_cents: number | null;
  status: 'em_estoque' | 'vendido' | 'trocado'; acquired_via: 'compra' | 'troca'; acquired_on: string; acquired_from: string | null; sold_on: string | null;
}
export interface SaleProfit {
  sale_id: string; sold_on: string; customer: string | null; payment_method: string | null;
  item_name: string; sale_price_cents: number; cost_snapshot_cents: number; profit_cents: number;
  fee_cents: number; installments: number; open_cents: number;
}
export interface FeeRule { id: string; method: 'debito' | 'credito'; installments: number; rate_bp: number }
export interface TradeRow {
  trade_id: string; traded_on: string; customer: string | null; out_names: string | null; in_names: string | null;
  out_cost_cents: number; cash_cents: number; basis_cents: number; realized_cents: number;
  in_in_stock: number; in_total: number; open_cents: number;
}
export interface Installment {
  installment_id: string; receivable_id: string; sale_id: string | null; trade_id: string | null; customer: string | null;
  number: number; total_count: number; due_on: string; amount_cents: number; paid_on: string | null; title: string | null;
}
export interface DailySales { day: string; items_count: number; gross_cents: number; fee_cents: number; profit_cents: number }
export interface ItemResult {
  item_id: string; name: string; identifier: string | null; status: 'em_estoque' | 'vendido' | 'trocado';
  acquired_via: 'compra' | 'troca'; acquired_on: string; cost_cents: number; sold_on: string | null;
  asking_price_cents: number | null; sale_price_cents: number | null; fee_cents: number | null;
  profit_cents: number | null; open_cents: number | null; origin_names: string | null; traded_for_names: string | null;
}

export interface ProductSummary {
  product_id: string; name: string; min_stock: number; asking_price_cents: number | null;
  units_total: number; in_stock: number; stock_cost_cents: number; sold_count: number; traded_count: number;
  revenue_cents: number; profit_cents: number; avg_days_to_sell: number | null; oldest_stock_on: string | null; last_sold_on: string | null;
}

type Result<T> = { data: T; error: null } | { data: null; error: string };

async function run<T>(p: PromiseLike<{ data: T | null; error: { code?: string; message?: string } | null }>): Promise<Result<T>> {
  try {
    const { data, error } = await p;
    if (error || data === null) return { data: null, error: errorMessage(error) };
    return { data, error: null };
  } catch (e) {
    return { data: null, error: errorMessage(e as Error) };
  }
}

export const api = {
  seed: (org: string) => run(supabase.rpc('financas_seed_organization', { _organization_id: org }).then((r) => ({ data: r.error ? null : true, error: r.error }))),
  accounts: (org: string) => run<Account[]>(supabase.from('financas_accounts').select('*').eq('organization_id', org).order('created_at')),
  balances: (org: string) => run<AccountBalance[]>(supabase.from('financas_v_account_balances').select('account_id,name,kind,active,balance_cents').eq('organization_id', org).order('name')),
  categories: (org: string) => run<Category[]>(supabase.from('financas_categories').select('id,name,direction,nature').eq('organization_id', org).order('name')),
  transactions: (org: string, from: string, toExclusive: string) =>
    run<Tx[]>(supabase.from('financas_transactions').select('*').eq('organization_id', org)
      .gte('occurred_on', from).lt('occurred_on', toExclusive)
      .order('occurred_on', { ascending: false }).order('created_at', { ascending: false }).limit(500)),
  stock: (org: string) => run<StockItem[]>(supabase.from('financas_stock_items').select('*').eq('organization_id', org).order('acquired_on', { ascending: false })),
  products: (org: string) => run<ProductSummary[]>(supabase.from('financas_v_product_summary').select('*').eq('organization_id', org).order('name')),
  sales: (org: string) => run<SaleProfit[]>(supabase.from('financas_v_sales_profit').select('*').eq('organization_id', org).order('sold_on', { ascending: false }).limit(500)),

  fees: (org: string) => run<FeeRule[]>(supabase.from('financas_fee_rules').select('id,method,installments,rate_bp').eq('organization_id', org).order('method').order('installments')),
  installments: (org: string) => run<Installment[]>(supabase.from('financas_v_installments').select('*').eq('organization_id', org).order('due_on').limit(1000)),
  daily: (org: string) => run<DailySales[]>(supabase.from('financas_v_daily_sales').select('day,items_count,gross_cents,fee_cents,profit_cents').eq('organization_id', org).order('day', { ascending: false }).limit(366)),
  itemResults: (org: string) => run<ItemResult[]>(supabase.from('financas_v_item_results').select('*').eq('organization_id', org).order('acquired_on', { ascending: false }).limit(500)),
  trades: (org: string) => run<TradeRow[]>(supabase.from('financas_v_trades').select('*').eq('organization_id', org).order('traded_on', { ascending: false }).limit(500)),

  telegramLinked: (userId: string) => run<{ telegram_user_id: number }[]>(supabase.from('financas_telegram_links').select('telegram_user_id').eq('user_id', userId)),
  createTelegramCode: (org: string) => run(supabase.rpc('financas_create_telegram_code', { _organization_id: org }).then((r) => ({ data: r.error ? null : (r.data as string), error: r.error }))),
  unlinkTelegram: () => run(supabase.rpc('financas_unlink_telegram').then((r) => ({ data: r.error ? null : true, error: r.error }))),

  insertTransaction: (row: Record<string, unknown>) => run(supabase.from('financas_transactions').insert(row).select('id')),
  updateTransaction: (id: string, patch: Record<string, unknown>) => run(supabase.from('financas_transactions').update(patch).eq('id', id).select('id')),
  deleteTransaction: (id: string) => run(supabase.from('financas_transactions').delete().eq('id', id).select('id')),
  insertAccount: (row: Record<string, unknown>) => run(supabase.from('financas_accounts').insert(row).select('id')),
  updateAccount: (id: string, patch: Record<string, unknown>) => run(supabase.from('financas_accounts').update(patch).eq('id', id).select('id')),
  deleteAccount: (id: string) => run(supabase.from('financas_accounts').delete().eq('id', id).select('id')),
  updateCategory: (id: string, patch: Record<string, unknown>) => run(supabase.from('financas_categories').update(patch).eq('id', id).select('id')),
  updateFee: (id: string, patch: Record<string, unknown>) => run(supabase.from('financas_fee_rules').update(patch).eq('id', id).select('id')),
  insertCategory: (row: Record<string, unknown>) => run(supabase.from('financas_categories').insert(row).select('id')),
  deleteCategory: (id: string) => run(supabase.from('financas_categories').delete().eq('id', id).select('id')),
  insertFee: (row: Record<string, unknown>) => run(supabase.from('financas_fee_rules').insert(row).select('id')),
  deleteFee: (id: string) => run(supabase.from('financas_fee_rules').delete().eq('id', id).select('id')),
  deleteStock: (id: string) => run(supabase.from('financas_stock_items').delete().eq('id', id).select('id')),

  addStock: (args: Record<string, unknown>) => run(supabase.rpc('financas_add_stock', args).then((r) => ({ data: r.error ? null : (r.data as string), error: r.error }))),
  addStockMany: (args: Record<string, unknown>) => run(supabase.rpc('financas_add_stock_many', args).then((r) => ({ data: r.error ? null : (r.data as number), error: r.error }))),
  createProduct: (args: Record<string, unknown>) => run(supabase.rpc('financas_create_product', args).then((r) => ({ data: r.error ? null : (r.data as string), error: r.error }))),
  updateProduct: (args: Record<string, unknown>) => run(supabase.rpc('financas_update_product', args).then((r) => ({ data: r.error ? null : true, error: r.error }))),
  deleteProduct: (org: string, id: string) => run(supabase.rpc('financas_delete_product', { _organization_id: org, _product_id: id }).then((r) => ({ data: r.error ? null : true, error: r.error }))),
  updateStock: (id: string, patch: Record<string, unknown>) => run(supabase.from('financas_stock_items').update(patch).eq('id', id).select('id')),
  spaces: () => run<{ organization_id: string; kind: 'loja' | 'casa'; home_share_bp: number }[]>(supabase.from('financas_spaces').select('organization_id,kind,home_share_bp')),
  setHomeShare: (org: string, bp: number) => run(supabase.rpc('financas_set_home_share', { _organization_id: org, _share_bp: bp }).then((r) => ({ data: r.error ? null : true, error: r.error }))),
  createHomeSpace: (name: string) => run(supabase.rpc('financas_create_home_space', { _name: name }).then((r) => ({ data: r.error ? null : (r.data as string), error: r.error }))),
  transferToHome: (args: Record<string, unknown>) => run(supabase.rpc('financas_transfer_to_home', args).then((r) => ({ data: r.error ? null : true, error: r.error }))),
  registerSale: (args: Record<string, unknown>) => run(supabase.rpc('financas_register_sale', args).then((r) => ({ data: r.error ? null : (r.data as string), error: r.error }))),
  registerTrade: (args: Record<string, unknown>) => run(supabase.rpc('financas_register_trade', args).then((r) => ({ data: r.error ? null : (r.data as string), error: r.error }))),
  undoTrade: (org: string, tradeId: string) => run(supabase.rpc('financas_undo_trade', { _organization_id: org, _trade_id: tradeId }).then((r) => ({ data: r.error ? null : true, error: r.error }))),
  receiveInstallment: (org: string, id: string, paidOn: string) => run(supabase.rpc('financas_receive_installment', { _organization_id: org, _installment_id: id, _paid_on: paidOn }).then((r) => ({ data: r.error ? null : true, error: r.error }))),
  unreceiveInstallment: (org: string, id: string) => run(supabase.rpc('financas_unreceive_installment', { _organization_id: org, _installment_id: id }).then((r) => ({ data: r.error ? null : true, error: r.error }))),
  undoSale: (org: string, saleId: string) => run(supabase.rpc('financas_undo_sale', { _organization_id: org, _sale_id: saleId }).then((r) => ({ data: r.error ? null : true, error: r.error }))),
};

/** Carrega dados com estados de carregando, erro e recarga. Ignora respostas antigas. */
export function useLoad<T>(fn: () => Promise<Result<T>>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(() => {
    const mine = ++seq.current;
    setLoading(true);
    fn().then((r) => {
      if (mine !== seq.current) return;
      if (r.error !== null) { setError(r.error); setData(null); } else { setError(null); setData(r.data); }
      setLoading(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { load(); }, [load]);
  return { data, error, loading, reload: load };
}
