import type { ModuleManifest } from '../types';

/** Módulo financas: contas, lançamentos, estoque e vendas da organização. */
export const manifest: ModuleManifest = {
  id: 'financas',
  name: 'financas.module.name',
  description: 'financas.module.description',
  version: '0.1.0',
  icon: 'wallet',
  route: '/financas',
  navigation: {
    label: 'financas.nav',
    order: 30,
    permission: 'financas.transaction.read',
  },
  permissions: [
    'financas.account.read', 'financas.account.create', 'financas.account.update', 'financas.account.delete',
    'financas.category.read', 'financas.category.create', 'financas.category.update', 'financas.category.delete',
    'financas.transaction.read', 'financas.transaction.create', 'financas.transaction.update', 'financas.transaction.delete',
    'financas.stock.read', 'financas.stock.create', 'financas.stock.update', 'financas.stock.delete',
    'financas.sale.read', 'financas.sale.create', 'financas.sale.update', 'financas.sale.delete',
    'financas.fee.read', 'financas.fee.create', 'financas.fee.update', 'financas.fee.delete',
  ],
  dependencies: [],
  component: () => import('./FinancasPage'),
};
