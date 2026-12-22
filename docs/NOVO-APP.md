# Como criar um app novo a partir do AppModulos

AppModulos é a base: login, espaço, pessoas e convites, teste grátis de 7 dias,
assinatura mensal no Mercado Pago, cancelamento e exportação de dados (LGPD).
Cada app novo é uma cópia dela, com GitHub, Vercel e Supabase próprios.

## 1. Copiar a base
1. No GitHub, abra AppsRotina/AppModulos e clique em **Use this template → Create a new repository**.
2. Dê o nome do app (ex.: `lar`) e crie.
3. No computador: `git clone https://github.com/AppsRotina/<nome>.git`

## 2. Supabase (um projeto por app)
1. Crie um projeto novo em supabase.com e anote o **Project ref**.
2. Na pasta do app: `npx supabase link --project-ref <ref>` e `npx supabase db push` (cria as tabelas).
3. Publique as funções:
   `npx supabase functions deploy create-subscription sync-subscription cancel-subscription`
   `npx supabase functions deploy webhooks-mercado-pago --no-verify-jwt`
4. Token do Mercado Pago **no Supabase, não na Vercel**:
   ```powershell
   $t = Read-Host "Cole o Access Token"
   npx supabase secrets set MERCADO_PAGO_ACCESS_TOKEN=$t
   npx supabase secrets set APP_URL=https://<endereco-do-app>.vercel.app
   ```
5. Em Authentication → URL Configuration, coloque o endereço do app.

## 3. Vercel
1. Importe o repositório novo (precisa ser público no plano grátis).
2. Variáveis: `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (Supabase → Settings → API).
3. Publique e use o endereço fixo do projeto (`npx vercel projects list`), nunca um link de publicação antiga.

## 4. Personalizar
- Nome do app: `apps/web/public/manifest.webmanifest`, telas de login e termos (`LegalPage.tsx`).
- Preço e descrição: `supabase/functions/create-subscription/index.ts` e `AssinaturaPagina.tsx`.
- Módulos: criar em `apps/web/src/modules/<nome>/` e registrar na lista de módulos.

## 5. Antes de publicar, sempre
```powershell
cd apps/web; npx tsc --noEmit; npm run build
```

## 6. Testar o pagamento
Janela anônima, comprador de teste do Mercado Pago, conta no app **com o mesmo e-mail do comprador**,
cartão de teste com titular `APRO`.

## Armadilhas já conhecidas
- Erro 403 `PA_UNAUTHORIZED_RESULT_FROM_POLICIES` = token ausente ou errado no Supabase.
- Tela branca = abrir F12 → Console; a linha vermelha diz o que falta.
- Nunca editar código com `echo` no PowerShell (corrompe o arquivo).
