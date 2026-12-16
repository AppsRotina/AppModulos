# Como colocar o App Finanças no ar (para usar no celular)

Este guia é para publicar o app **só da sua loja**, na Vercel, com os dados no Supabase na nuvem.
Você faz os passos que envolvem **contas e senhas** (só você deve ter essas senhas). Eu faço o resto,
quando você me autorizar por escrito.

> **Antes de começar:** não passe senhas, tokens nem chaves por mensagem. Elas ficam em campos dos
> sites ou em arquivos `.env` (que o git ignora).

## Entenda em 1 minuto
- **Supabase (nuvem):** guarda os dados e os logins. Fica ligado o tempo todo.
- **Vercel:** guarda as telas e dá o endereço (`https://seu-app.vercel.app`). Seu marido abre esse endereço no celular.
- Os dois têm plano gratuito. **Confira os limites atuais nos sites** (projetos parados podem ser pausados no plano gratuito do Supabase, e as cópias de segurança são limitadas).

## Passo 1. Criar a conta e o projeto no Supabase (você)
1. Entre em supabase.com e crie uma conta.
2. Toque em **New project**. Escolha um nome (ex.: `financas-da-loja`), a região **South America (São Paulo)** e crie uma **senha do banco**. Guarde essa senha num gerenciador de senhas. Ela é pedida uma vez no passo 2.
3. Espere uns minutos até o projeto ficar pronto.
4. Em **Project Settings → API**, anote só o **Project URL** e a chave **anon / publishable**. São as únicas que vão para o app. A chave **service_role** é secreta: nunca vai para o app, nem para o GitHub, nem para mensagens.

## Passo 2. Criar as tabelas (você, no navegador: o jeito mais simples)
No painel do seu projeto no Supabase:
1. No menu da esquerda, abra **SQL Editor** e toque em **New query**.
2. Abra o primeiro arquivo da pasta `supabase/cloud` (no seu computador, com o Bloco de Notas, ou no GitHub, no botão **Raw**), copie **tudo** e cole no editor.
3. Toque em **Run** e espere aparecer **Success**. Se o Supabase perguntar sobre "operações destrutivas" (por causa de comandos `DROP ... IF EXISTS`), pode confirmar: o projeto está vazio.
4. Repita com os próximos arquivos, **nesta ordem**, um de cada vez:

| Ordem | Arquivo |
|---|---|
| 1 | `1-base.sql` |
| 2 | `2a-financas-modulo.sql` |
| 3 | `2b-taxas-e-trocas.sql` |
| 4 | `2c-parcelas-e-relatorios.sql` |
| 5 | `2d-telegram.sql` |
| 6 | `3-app.sql` |
| 7 | `4-produtos.sql` |
| 8 | `5-excluir-compra.sql` |
| 9 | `6-data-compra.sql` |
| 10 | `7-espaco-casa.sql` |
| 11 | `8-padaria.sql` |
| 12 | `9-repasse-casa.sql` |

5. **Confira:** rode `select count(*) from public.permissions where module = 'financas';`. O resultado tem que ser **24**.

Se algum arquivo der erro, **pare nele e me mande só a mensagem em vermelho** (sem senhas). Não pule para o próximo. Se um arquivo deu erro, o Supabase desfaz o que ele fez, então dá para rodar o mesmo arquivo de novo depois do ajuste. Só não rode duas vezes um arquivo que já deu **Success**.

Testei esses dez arquivos, na ordem, num banco vazio, sem nenhum erro.

> **Alternativa pelo terminal** (se preferir): `npx supabase login`, `npx supabase link --project-ref SEU_PROJECT_REF` e `npx supabase db push`. Faz o mesmo. Se usar o terminal, não rode os arquivos do SQL Editor.
>
> Os arquivos são gerados por `node scripts/build-cloud-sql.mjs` a partir das migrações. Se algo mudar no banco, eu gero de novo.

### Já criou o projeto antes? Rode só as partes que faltam
A parte 4 (`4-produtos.sql`) traz o **cadastro de produtos, a quantidade, a edição, o aviso de estoque mínimo e o resumo por produto**. Se o seu projeto já tem as partes 1 a 3, abra o **SQL Editor**, cole **só o `4-produtos.sql`** e toque em **Run**. Não rode as outras de novo. Seus dados continuam: os produtos são criados sozinhos a partir dos nomes que você já cadastrou. Depois de rodar, publique o app de novo na Vercel (a tela nova só funciona com a parte 4 aplicada).

A parte 6 (`6-data-compra.sql`) permite mudar a data de uma compra e ajusta o lançamento na conta. Rode-a uma vez, depois da 5.

A parte 5 (`5-excluir-compra.sql`) faz com que **excluir uma compra do estoque também tire o gasto da conta**. Rode-a depois da parte 4, uma vez só.

## Passo 3. Ajustar o login (você, no painel do Supabase)
Em **Authentication**:
1. **URL Configuration → Site URL:** o endereço que a Vercel vai dar (passo 4). Se ainda não tem, volte aqui depois.
2. **URL Configuration → Redirect URLs:** o mesmo endereço (com `https://` e sem `/` no final).
3. **Providers → Email:** deixe ligado. Decida sobre **Confirm email**:
   - **Ligado (mais seguro):** quem se cadastra confirma o e-mail antes de entrar. O e-mail padrão do Supabase tem limite de poucos envios por hora, o que serve para duas pessoas.
   - **Desligado:** entra direto, sem confirmar. Mais simples, porém qualquer e-mail digitado vira conta.
4. Em **Sign In / Providers**, deixe **Allow new users to sign up** ligado só até você e seu marido criarem as contas. Depois desligue: assim ninguém mais consegue criar conta.

## Passo 4. Publicar na Vercel (você)
1. Entre em vercel.com e crie uma conta (pode entrar com o GitHub).
2. **Add New → Project** e escolha o repositório `financas` (já está no seu GitHub).
3. Em **Root Directory**, escolha `apps/web`. O restante a Vercel detecta sozinha.
4. Em **Environment Variables**, crie estas três:
   | Nome | Valor |
   |---|---|
   | `VITE_SUPABASE_URL` | o Project URL do passo 1 |
   | `VITE_SUPABASE_ANON_KEY` | a chave anon / publishable do passo 1 |
   | `VITE_PRODUCT_ID` | `base-projetos` |
5. **Deploy.** Quando terminar, copie o endereço e volte ao passo 3 para colocá-lo no Supabase.

Daí em diante, cada vez que o código novo for enviado ao GitHub (`push`), a Vercel publica a versão nova sozinha.

### Se a Vercel não mostra o repositório `financas` para publicar
Isso é comum e quase sempre é **permissão do GitHub**, não defeito do app. O repositório é **privado**, então a Vercel só enxerga se você der acesso a ele:
1. Na Vercel, **Add New → Project**. Em **Import Git Repository**, confira que a conta do GitHub mostrada é `cursorotinaplanejada-ai` (a dona do repositório). Se for outra conta, troque pela certa.
2. Se a lista estiver vazia, toque em **Adjust GitHub App Permissions** (ou **Configure GitHub App**). O GitHub abre.
3. Em **Repository access**, escolha **Only select repositories**, marque `financas` e toque em **Save**.
4. Volte à Vercel e atualize a página. O repositório aparece com o botão **Import**.
5. Em **Root Directory**, escolha `apps/web` e preencha as três variáveis, como acima.

Se ainda assim não aparecer, tente: **Vercel → Account Settings → Authentication** (ou **Git Integrations**) e confirme que o GitHub certo está conectado. Como último recurso, dá para publicar sem o GitHub, pelo terminal: dentro da pasta `apps/web`, rode `npx vercel`, entre na conta quando o navegador abrir e responda às perguntas. Depois, para a versão final, `npx vercel --prod`.

## Passo 5. Primeiro uso
1. Abra o endereço no celular. Toque em **Criar minha conta**.
2. Crie **a sua loja** (nome da loja). O app prepara a conta principal e as categorias.
3. Vá em **Pessoas**, digite o e-mail do seu marido e toque em **Gerar link e convidar para a loja**. Mande o link pelo WhatsApp.
4. Seu marido abre o link, cria a conta **com o mesmo e-mail do convite** e aceita. Pronto: vocês dois veem os mesmos dados.
5. No celular, use **Adicionar à tela inicial** (menu do navegador) para ter um ícone do app.

Papéis do convite: **Membro** registra e edita (não exclui), **Leitor** só consulta, **Administrador** faz tudo, menos apagar a loja.

## Bot do Telegram com áudio (para registrar falando)
Com o bot, seu marido manda uma mensagem de texto **ou um áudio** ("vendi iPhone 11 por 2500 no pix"), o bot mostra um resumo, ele toca em **Confirmar e gravar** e o registro entra no app. Nada é gravado sem a confirmação.

**O que precisa (tudo seu, nada vai para o GitHub):**
| Peça | Para que serve | Custo |
|---|---|---|
| Bot do Telegram (BotFather) | O "contato" que recebe as mensagens | Grátis |
| **Chave da OpenAI** (uma só) | Transformar o áudio em texto **e** entender o que a frase quer dizer | Pago por uso, centavos por mensagem. **Confira os preços no site.** |

Só a OpenAI é necessária: uma conta, um cartão, um limite de gasto. O Claude (Anthropic) é **opcional**: se um dia quiser usá-lo para entender as frases, é só acrescentar a chave dele (`ANTHROPIC_API_KEY`), e o bot passa a preferi-lo. Mas o áudio sempre usa a OpenAI, porque o Claude não ouve áudio.

No site da OpenAI, defina um **limite mensal de gasto** (por exemplo, R$ 20) para nunca ter surpresa. O bot também limita cada pessoa a 30 áudios por hora, e áudios com mais de 60 segundos são recusados.

### Passo A. Criar o bot (você, no Telegram)
1. Fale com **@BotFather** e mande `/newbot`. Escolha um nome e um username que termine em `bot`.
2. Ele manda um **token**. É uma senha do bot: **não passe por mensagem**. Guarde num lugar seguro.

### Passo B. Criar a chave da OpenAI (você, no site)
Em platform.openai.com → **API keys** → criar chave (e colocar saldo e o limite de gasto). Guarde a chave: ela só aparece uma vez.

### Passo C. Guardar os segredos num arquivo local (você)
Na pasta do projeto, crie o arquivo `supabase/functions/.env.producao` (o git ignora arquivos que começam com `.env`) com **três linhas**:

```
TELEGRAM_BOT_TOKEN=o token do BotFather
TELEGRAM_WEBHOOK_SECRET=uma sequência longa de letras e números inventada por você
OPENAI_API_KEY=a chave da OpenAI
```

Para gerar o `TELEGRAM_WEBHOOK_SECRET`, no PowerShell: `-join ((48..57)+(97..122) | Get-Random -Count 40 | % {[char]$_})`

### Passo D. Publicar o bot (você, no terminal, na pasta do projeto)
```powershell
npx supabase login
npx supabase link --project-ref SEU_PROJECT_REF
npx supabase secrets set --env-file supabase/functions/.env.producao
npx supabase functions deploy telegram-bot --no-verify-jwt
```

Depois de publicado, **apague** o arquivo `.env.producao` do computador (ou guarde num gerenciador de senhas).

### Passo E. Ligar o Telegram ao bot publicado (você, no PowerShell)
Troque os dois textos em maiúsculas pelos seus valores (token do BotFather e o mesmo segredo do passo C):

```powershell
Invoke-RestMethod "https://api.telegram.org/botTOKEN_DO_BOTFATHER/setWebhook" -Method Post -Body @{ url = "https://SEU_PROJECT_REF.supabase.co/functions/v1/telegram-bot"; secret_token = "SEGREDO_DO_PASSO_C" }
```

A resposta deve conter `ok  True`.

### Passo F. Conectar cada pessoa (no app)
1. No app, vá em **Contas → Telegram → Conectar Telegram**. Aparece um código.
2. Abra o seu bot no Telegram e envie `/start CODIGO`.
3. **Cada pessoa conecta o próprio Telegram.** Seu marido faz o mesmo com o login dele, no celular dele. Quem não conectou não consegue usar o bot.
4. Teste: mande `/saldo`, depois um áudio falando "gastei 45 de almoço".

Segurança: o bot só obedece a quem conectou, e cada pessoa tem **as mesmas permissões** que tem no app (um Leitor não grava nada pelo bot). O bot nunca grava sem o botão de confirmar.

## Cópia de segurança
No plano gratuito, as cópias automáticas são limitadas. Para guardar uma cópia de todos os dados da loja:

```powershell
$env:SUPABASE_URL = "https://SEU-PROJETO.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "cole a chave service_role aqui, só nesta janela"
node scripts/export-financas.mjs ID_DA_LOJA
```

Isso cria `backup-financas-AAAA-MM-DD.json` (ignorado pelo git). Guarde-o em lugar seguro: ele tem todos os seus dados financeiros. O `ID_DA_LOJA` aparece na tabela `organizations` do Supabase. Dá para pedir que eu faça isso por você.

## O que eu não faço sem você
Criar contas, receber senhas, publicar na nuvem e mexer em Supabase ou Vercel. Quando você quiser que eu rode o passo 2 ou revise o que foi publicado, me diga por escrito, por exemplo: "Autorizo aplicar as migrações no projeto Supabase da loja."

## Se algo der errado
- **Tela em branco ou "Carregando" para sempre:** confira as três variáveis da Vercel (sem espaço no fim) e faça **Redeploy**.
- **"Invalid login credentials" logo depois de criar a conta:** se "Confirm email" está ligado, falta confirmar o e-mail.
- **E-mail de confirmação não chega:** olhe o spam e espere alguns minutos. O envio padrão tem limite por hora.
- **Convite não funciona:** o e-mail da conta precisa ser **igual** ao do convite, e o link vale uma vez.
