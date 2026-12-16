// Termos de uso e política de privacidade do App Finanças.
// RASCUNHO: o texto precisa de revisão de advogado antes de vender o app.
import { Link } from 'react-router-dom';
import { Frame } from './AuthScreens';

export const TERMOS_VERSAO = '2026-12-16-rascunho';

export function TermosPage() {
  return (
    <Frame title="Termos de uso" intro="Rascunho. Este texto ainda será revisado antes de o app ser vendido.">
      <div className="fin-stack">
        <p>Ao criar uma conta, você concorda com as regras abaixo.</p>
        <h2>1. O que o app faz</h2>
        <p>O App Finanças ajuda a controlar o dinheiro de uma loja e da casa: contas, compras, vendas, estoque e gastos. Ele não emite nota fiscal e não calcula impostos.</p>
        <h2>2. Sua conta</h2>
        <p>Você é responsável pelo acesso à sua conta e por quem você convida para a sua loja. Não compartilhe sua senha.</p>
        <h2>3. Assinatura</h2>
        <p>O uso pode depender de um plano pago. Depois do vencimento, a loja fica em modo somente leitura: você continua vendo os dados, mas não registra novas informações.</p>
        <h2>4. Seus dados</h2>
        <p>Os seus dados são seus. Você pode pedir a exportação ou a exclusão deles. Veja a <Link to="/privacidade">política de privacidade</Link>.</p>
        <h2>5. Responsabilidade</h2>
        <p>O app ajuda a organizar as informações, mas as decisões financeiras são suas.</p>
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
        <p>Nome, e-mail e senha (guardada de forma criptografada) para a conta. Os lançamentos, vendas, compras, contas e produtos que você registra.</p>
        <h2>Para que usamos</h2>
        <p>Só para o app funcionar: entrar na sua conta, mostrar seus dados e guardar o que você registra. Não vendemos seus dados.</p>
        <h2>Quem trata os dados</h2>
        <p>Os dados ficam guardados no Supabase. Pagamentos, quando houver, são feitos pelo Mercado Pago, que recebe só o necessário para cobrar.</p>
        <h2>Seus direitos</h2>
        <p>Você pode pedir a exportação dos seus dados e a exclusão da conta. Para isso, use o contato abaixo.</p>
        <h2>Contato</h2>
        <p>[E-mail de contato ainda não definido]</p>
        <p><Link to="/termos">Ver os termos de uso</Link> · <Link to="/">Voltar ao app</Link></p>
      </div>
    </Frame>
  );
}
