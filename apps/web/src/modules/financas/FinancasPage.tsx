import { useEffect, useState } from 'react';
import { ArrowLeftRight, BarChart3, ChevronLeft, ChevronRight, House, Landmark, Moon, Package, Receipt, Sun, type LucideIcon } from 'lucide-react';
import '@fontsource/sora/400.css';
import '@fontsource/sora/600.css';
import '@fontsource/sora/700.css';
import '@fontsource/sora/800.css';
import './theme/tokens.css';
import './financas.css';
import { useOrg } from '../../org/OrgProvider';
import { api, useLoad } from './api';
import { monthLabel, monthStart, todayIso } from './dates';
import { T } from './texts';
import { Estado, Icon } from './ui';
import { Inicio } from './pages/Inicio';
import { Lancamentos } from './pages/Lancamentos';
import { Estoque } from './pages/Estoque';
import { Vendas } from './pages/Vendas';
import { Contas } from './pages/Contas';
import { Graficos } from './pages/Graficos';

export type TabId = 'inicio' | 'lancamentos' | 'estoque' | 'vendas' | 'graficos' | 'contas';
const TABS: { id: TabId; label: string; icon: LucideIcon; perm: string }[] = [
  { id: 'inicio', label: T.tabs.inicio, icon: House, perm: 'financas.transaction.read' },
  { id: 'lancamentos', label: T.tabs.lancamentos, icon: ArrowLeftRight, perm: 'financas.transaction.read' },
  { id: 'estoque', label: T.tabs.estoque, icon: Package, perm: 'financas.stock.read' },
  { id: 'vendas', label: T.tabs.vendas, icon: Receipt, perm: 'financas.sale.read' },
  { id: 'graficos', label: T.tabs.graficos, icon: BarChart3, perm: 'financas.transaction.read' },
  { id: 'contas', label: T.tabs.contas, icon: Landmark, perm: 'financas.account.read' },
];

function shiftMonth(iso: string, delta: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 + delta;
  const ny = y + Math.floor(m / 12);
  const nm = ((m % 12) + 12) % 12;
  return `${ny}-${String(nm + 1).padStart(2, '0')}-01`;
}

/**
 * Tela do módulo financas. As permissões mostradas aqui são só visuais:
 * quem decide é a RLS do banco (has_permission).
 */
export default function FinancasPage() {
  const { activeOrgId, can, reload: reloadOrgs, writable } = useOrg();
  // a aba fica guardada na sessão: se o celular recarregar a página, a pessoa volta para a mesma tela
  const [tab, setTab] = useState<TabId>(() => {
    try {
      const saved = sessionStorage.getItem('financas.tab');
      return TABS.some((t) => t.id === saved) ? (saved as TabId) : 'inicio';
    } catch { return 'inicio'; }
  });
  useEffect(() => { try { sessionStorage.setItem('financas.tab', tab); } catch { /* sem armazenamento: segue sem guardar */ } }, [tab]);
  const [month, setMonth] = useState(() => monthStart(todayIso()));
  const [tema, setTema] = useState<'claro' | 'escuro' | undefined>(undefined);
  const [openNew, setOpenNew] = useState(false);
  // contador que força recarregar telas depois de gravar em outra aba
  const [version, setVersion] = useState(0);
  const bump = () => setVersion((v) => v + 1);

  const org = activeOrgId ?? '';
  const spaces = useLoad(() => api.spaces(), [org, version]);
  const setup = useLoad(async () => {
    if (!org) return { data: 0, error: null as null };
    const first = await api.accounts(org);
    if (first.error !== null) return first;
    if (first.data.length === 0 && can('financas.account.create') && can('financas.category.create')) {
      const seeded = await api.seed(org);
      if (seeded.error !== null) return seeded;
      const again = await api.accounts(org);
      return again.error !== null ? again : { data: again.data.length, error: null };
    }
    return { data: first.data.length, error: null };
  }, [org]);


  // espaço da casa: só lançamentos e contas (estoque e vendas são da loja)
  const kind: 'loja' | 'casa' = spaces.data?.find((s) => s.organization_id === org)?.kind ?? 'loja';
  const homeId = spaces.data?.find((s) => s.kind === 'casa')?.organization_id ?? null;
  const visibleTabs = TABS.filter((t) => can(t.perm) && !(kind === 'casa' && (t.id === 'estoque' || t.id === 'vendas')));
  const current = visibleTabs.some((t) => t.id === tab) ? tab : visibleTabs[0]?.id;

  const body = (() => {
    if (!org || !current) return <Estado kind="vazio" title={T.setup.title}>{T.common.noPermission}</Estado>;
    if (setup.loading) return <Estado kind="carregando">{T.setup.preparing}</Estado>;
    if (setup.error) return <Estado kind="erro" title={T.setup.title} action={<button type="button" className="fin-btn fin-btn--secundario" onClick={setup.reload}>{T.common.retry}</button>}>{setup.error}</Estado>;
    if (setup.data === 0) return <Estado kind="vazio" title={T.setup.title}>{T.setup.noAccount}</Estado>;
    const homeShare = spaces.data?.find((s) => s.organization_id === org)?.home_share_bp ?? 2500;
    const common = { org, can, month, version, bump, kind, homeId, reloadOrgs, homeShare };
    switch (current) {
      case 'inicio': return <Inicio {...common} goNew={() => { setOpenNew(true); setTab('lancamentos'); }} />;
      case 'lancamentos': return <Lancamentos {...common} startOpen={openNew} onOpened={() => setOpenNew(false)} />;
      case 'estoque': return <Estoque {...common} />;
      case 'vendas': return <Vendas {...common} />;
      case 'contas': return <Contas {...common} />;
      case 'graficos': return <Graficos {...common} />;
    }
  })();

  const showMonth = current === 'inicio' || current === 'lancamentos';

  return (
    <div className="fin-root" data-tema={tema}>
      <div className="fin-wrap">
        <div className="fin-head">
          <h1>{T.module.name}</h1>
          <button type="button" className="fin-iconbtn" aria-label={T.common.theme}
            onClick={() => setTema((cur) => (cur === 'escuro' ? 'claro' : cur === 'claro' ? 'escuro'
              : window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'claro' : 'escuro'))}>
            <Icon icon={tema === 'escuro' ? Sun : Moon} />
          </button>
        </div>
        {!writable ? <p className="fin-campo__msg fin-campo__msg--erro" role="status">{T.somenteLeitura}</p> : null}
        {showMonth && setup.data ? (
          <div className="fin-mes">
            <button type="button" className="fin-iconbtn" aria-label={T.common.prevMonth} onClick={() => setMonth((m) => shiftMonth(m, -1))}><Icon icon={ChevronLeft} /></button>
            <span className="fin-mes__nome" aria-live="polite">{monthLabel(month)}</span>
            <button type="button" className="fin-iconbtn" aria-label={T.common.nextMonth} onClick={() => setMonth((m) => shiftMonth(m, 1))}><Icon icon={ChevronRight} /></button>
          </div>
        ) : null}
        {body}
      </div>
      {visibleTabs.length > 0 ? (
        <nav className="fin-tabs" aria-label={T.module.name}>
          {visibleTabs.map((t) => (
            <button key={t.id} type="button" className="fin-tab" aria-current={current === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
              <Icon icon={t.icon} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      ) : null}
    </div>
  );
}

