// Exportação dos dados da própria pessoa (LGPD). Gera um arquivo JSON com as lojas
// e casas a que ela tem acesso. Só leitura: nada é alterado no banco.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Frame } from './AuthScreens';
import { useAuth } from '../auth/AuthProvider';
import { useOrg } from '../org/OrgProvider';
import { supabase } from '../lib/supabase';
import { Botao } from '../modules/financas/ui';
import { useEffect } from 'react';

type Pedido = { scheduled_for: string; cancelled_at: string | null } | null;

// tabelas do financeiro que têm organization_id (linhas de venda e troca vêm junto pelo id da venda/troca)
const TABELAS = [
  'financas_accounts', 'financas_categories', 'financas_fee_rules', 'financas_spaces',
  'financas_products', 'financas_stock_items', 'financas_transactions', 'financas_sales',
  'financas_installments', 'financas_receivables', 'financas_trades',
] as const;

const PAGINA = 1000;

async function lerTudo(tabela: string, orgId: string): Promise<unknown[]> {
  const linhas: unknown[] = [];
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await supabase.from(tabela).select('*').eq('organization_id', orgId).range(de, de + PAGINA - 1);
    if (error) throw new Error(`${tabela}: ${error.message}`);
    linhas.push(...(data ?? []));
    if ((data ?? []).length < PAGINA) break;
  }
  return linhas;
}

export function MeusDadosPage() {
  const { user } = useAuth();
  const { memberships } = useOrg();
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [pronto, setPronto] = useState(false);

  const [pedido, setPedido] = useState<Pedido>(null);
  const [confirmarExclusao, setConfirmarExclusao] = useState(false);
  const [msgExclusao, setMsgExclusao] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    supabase.from('conta_exclusoes').select('scheduled_for, cancelled_at').eq('user_id', user.id).maybeSingle()
      .then(({ data }) => setPedido(data as Pedido));
  }, [user]);

  const pedirExclusao = async () => {
    setMsgExclusao(null);
    const { data, error } = await supabase.rpc('solicitar_exclusao_conta');
    if (error) { setMsgExclusao('Não foi possível pedir a exclusão agora. Tente de novo.'); return; }
    setPedido({ scheduled_for: String(data), cancelled_at: null });
    setConfirmarExclusao(false);
  };

  const cancelarExclusao = async () => {
    setMsgExclusao(null);
    const { error } = await supabase.rpc('cancelar_exclusao_conta');
    if (error) { setMsgExclusao('Não foi possível cancelar agora. Tente de novo.'); return; }
    setPedido(null);
  };

  if (!user) {
    return (
      <Frame title="Meus dados" intro="Entre na sua conta para baixar seus dados.">
        <p><Link to="/">Voltar</Link></p>
      </Frame>
    );
  }

  const exportar = async () => {
    setBusy(true); setErro(null); setPronto(false);
    try {
      const lojas: Record<string, Record<string, unknown[]>> = {};
      for (const m of memberships) {
        const porTabela: Record<string, unknown[]> = {};
        for (const t of TABELAS) porTabela[t] = await lerTudo(t, m.organizationId);
        lojas[m.name] = porTabela;
      }
      const arquivo = {
        gerado_em: new Date().toISOString(),
        conta: user.email,
        lojas,
      };
      const blob = new Blob([JSON.stringify(arquivo, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `meus-dados-financas-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setPronto(true);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível gerar o arquivo. Tente de novo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame title="Meus dados" intro="Baixe uma cópia de tudo o que você registrou no app, em um arquivo.">
      <div className="fin-stack">
        <p>O arquivo traz as contas, categorias, lançamentos, vendas, estoque e casas das lojas a que você tem acesso.</p>
        <Botao variant="principal" onClick={exportar} disabled={busy}>
          {busy ? 'Gerando o arquivo...' : 'Baixar meus dados'}
        </Botao>
        {pronto ? <p role="status">Arquivo gerado. Confira a pasta de downloads do aparelho.</p> : null}
        {erro ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{erro}</p> : null}
        <h2>Excluir minha conta</h2>
        {pedido && !pedido.cancelled_at ? (
          <>
            <p role="status">Sua conta será excluída em {new Date(pedido.scheduled_for).toLocaleDateString('pt-BR')}. Até lá, você pode cancelar.</p>
            <Botao onClick={cancelarExclusao}>Cancelar a exclusão</Botao>
          </>
        ) : confirmarExclusao ? (
          <>
            <p>Ao excluir, sua conta sai de todas as lojas e casas. Se a loja tiver outra pessoa, ela continua usando normalmente, e os lançamentos que você criou continuam na loja. Se você for a única pessoa, a loja sai do app. Você tem 7 dias para cancelar.</p>
            <Botao variant="principal" onClick={pedirExclusao}>Sim, pedir a exclusão</Botao>
            <Botao onClick={() => setConfirmarExclusao(false)}>Não, voltar</Botao>
          </>
        ) : (
          <>
            <p>Você pode pedir a exclusão da sua conta. Ela só acontece depois de 7 dias.</p>
            <Botao onClick={() => setConfirmarExclusao(true)}>Quero excluir minha conta</Botao>
          </>
        )}
        {msgExclusao ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{msgExclusao}</p> : null}
        <p><Link to="/termos">Termos de uso</Link> · <Link to="/privacidade">Política de privacidade</Link> · <Link to="/">Voltar ao app</Link></p>
      </div>
    </Frame>
  );
}
