// Termos de uso e política de privacidade do Modula.
// RASCUNHO: o texto precisa de revisão de advogado antes de vender o app.
import { Link } from 'react-router-dom';
import { Frame } from './AuthScreens';

export const TERMOS_VERSAO = '2026-12-21-rascunho';

export function TermosPage() {
  return (
    <Frame title="Termos de uso" intro="Rascunho. Este texto ainda será revisado antes de o app ser vendido.">
      <div className="fin-stack">
        <p>Ao criar uma conta, você concorda com as regras abaixo.</p>
        <h2>1. O que o app faz</h2>
        <p>O Modula ajuda a organizar a sua rotina em módulos, como casa, hábitos e diário. Cada espaço usa os módulos que estiverem liberados no plano.</p>
        <h2>2. Sua conta</h2>
        <p>Você é responsável pelo acesso à sua conta e por quem você convida para o seu espaço. Não compartilhe sua senha.</p>
        <h2>3. Assinatura</h2>
        <p>Você pode usar o app de graça por 7 dias. Depois disso, o uso depende do plano pago de R$ 29,90 por mês. Sem o plano ativo, você continua vendo os seus dados, mas não registra novas informações.</p>
        <h2>4. Seus dados</h2>
        <p>Os seus dados são seus. Você pode pedir a exportação ou a exclusão deles. Veja a <Link to="/privacidade">política de privacidade</Link>.</p>
        <h2>5. Responsabilidade</h2>
        <p>O app ajuda a organizar as informações, mas as decisões são suas.</p>
        <p><Link to="/">Voltar ao app</Link></p>
      </div>
    </Frame>
  );
}

export function PrivacidadePage() {
  return (
    <Frame title="Política de privacidade" intro="Rascunho. Este texto ainda será revisado antes de o app ser vendido.">
      <div className="fin-stack">
        <h2>Quais dados coletamos</h2>
        <p>Nome, e-mail e senha (guardada de forma criptografada) para a conta. As informações que você registra nos módulos do app.</p>
        <h2>Para que usamos</h2>
        <p>Só para o app funcionar: entrar na sua conta, mostrar seus dados e guardar o que você registra. Não vendemos seus dados.</p>
        <h2>Quem trata os dados</h2>
        <p>Os dados ficam guardados no Supabase. Os pagamentos são feitos pelo Mercado Pago, que recebe só o necessário para cobrar.</p>
        <h2>Seus direitos</h2>
        <p>Você pode baixar uma cópia dos seus dados e pedir a exclusão da conta na página <Link to="/meus-dados">Meus dados</Link>.</p>
        <h2>Contato</h2>
        <p>[E-mail de contato ainda não definido]</p>
        <p><Link to="/termos">Ver os termos de uso</Link> · <Link to="/">Voltar ao app</Link></p>
      </div>
    </Frame>
  );
}
