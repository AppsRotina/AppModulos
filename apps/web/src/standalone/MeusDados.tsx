// Exportação dos dados da própria pessoa (LGPD). Gera um arquivo JSON com a conta e os
// espaços a que ela tem acesso. Só leitura: nada é alterado no banco.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Frame } from './AuthScreens';
import { useAuth } from '../auth/AuthProvider';
import { useOrg } from '../org/OrgProvider';
import { supabase } from '../lib/supabase';
import { Botao } from '../lib/ui';

type Pedido = { scheduled_for: string; cancelled_at: string | null } | null;

// Cada módulo acrescenta aqui as suas tabelas que têm organization_id, para entrarem na exportação.
const TABELAS: readonly string[] = [];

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
      const espacos = [];
      for (const m of memberships) {
        const registros: Record<string, unknown[]> = {};
        for (const t of TABELAS) registros[t] = await lerTudo(t, m.organizationId);
        espacos.push({
          nome: m.name,
          tipo: m.type,
          seu_papel: m.roleName,
          plano: m.plan_type ?? null,
          situacao_assinatura: m.subscription_status ?? null,
          teste_termina_em: m.trial_ends_at ?? null,
          proxima_cobranca: m.next_billing_date ?? null,
          registros,
        });
      }
      const arquivo = {
        gerado_em: new Date().toISOString(),
        conta: { email: user.email, criada_em: user.created_at },
        espacos,
      };
      const blob = new Blob([JSON.stringify(arquivo, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `meus-dados-modula-${new Date().toISOString().slice(0, 10)}.json`;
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
        <p>O arquivo traz a sua conta e os espaços a que você tem acesso, com tudo o que foi registrado neles.</p>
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
            <p>Ao excluir, sua conta sai de todos os espaços. Se o espaço tiver outra pessoa, ela continua usando normalmente, e o que você registrou continua no espaço. Se você for a única pessoa, o espaço sai do app. Você tem 7 dias para cancelar.</p>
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
