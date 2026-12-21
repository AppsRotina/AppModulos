// Lógica pura do app independente: convite, senha e nome da loja.

/** Lê o token do fragmento da URL (#token=...). O fragmento não vai ao servidor nem aos logs de acesso. */
export function readInviteToken(hash: string): string | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const token = new URLSearchParams(raw).get('token');
  return token && /^[0-9a-f]{64}$/i.test(token) ? token.toLowerCase() : null;
}

export function inviteLink(origin: string, token: string): string {
  return `${origin}/convite#token=${token}`;
}

export function whatsappLink(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

/** Senha: mínimo de 8 caracteres, com letra e número. Devolve a mensagem de ajuda ou null se estiver boa. */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Misture letras e números na senha. Exemplo: modula2026bom.';
  return null;
}

export function emailProblem(email: string): string | null {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim()) ? null : 'Esse e-mail parece incompleto. Confira se tem o @ e o final, como .com.br.';
}

/** "Loja do João!" -> "loja-do-joao-ab12" (o sufixo evita nomes repetidos entre lojas). */
export function storeSlug(name: string, suffix: string): string {
  const base = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
  return `${base || 'loja'}-${suffix}`.slice(0, 40);
}

/** O endereço do banco precisa ser https e terminar no domínio, sem caminho; a chave não pode estar vazia. */
export function configLooksValid(url: string, anonKey: string): boolean {
  if (!anonKey || anonKey.length < 20) return false;
  try {
    const u = new URL(url);
    const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    return (u.protocol === 'https:' || local) && (u.pathname === '/' || u.pathname === '');
  } catch {
    return false;
  }
}

/** Mensagem amigável para um erro do login/cadastro, sem mostrar texto técnico. */
export function authErrorMessage(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('failed to fetch') || m.includes('network')) return 'Não consegui falar com o servidor. Confira sua internet. Se ela estiver boa, o app pode estar sem o endereço do banco: avise quem publicou.';
  if (m.includes('invalid login') || m.includes('invalid credentials')) return 'E-mail ou senha não conferem. Confira os dois e tente de novo.';
  if (m.includes('not confirmed')) return 'Falta confirmar seu e-mail. Abra a mensagem que enviamos e toque no link.';
  if (m.includes('already registered') || m.includes('already been registered')) return 'Esse e-mail já tem conta. Use Entrar, ou Esqueci minha senha.';
  if (m.includes('rate limit') || m.includes('too many')) return 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.';
  if (m.includes('password')) return 'A senha não foi aceita. Use pelo menos 8 caracteres, com letras e números.';
  return 'Algo deu errado. Tente de novo em instantes.';
}

/** Erros do convite (mensagens do banco) para texto amigável. */
export function inviteErrorMessage(message: string): string {
  if (message.includes('invitation_invalid')) return 'Esse convite não vale mais ou foi feito para outro e-mail. Peça um novo link a quem convidou e entre com o e-mail do convite.';
  if (message.includes('already_member')) return 'Você já faz parte desse espaço.';
  if (message.includes('invitation_already_pending')) return 'Já existe um convite pendente para esse e-mail.';
  if (message.includes('forbidden')) return 'Você não tem permissão para convidar pessoas.';
  return 'Algo deu errado e nada foi feito. Tente de novo em instantes.';
}
