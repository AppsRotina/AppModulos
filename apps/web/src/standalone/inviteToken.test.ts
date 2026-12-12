import { describe, expect, it } from 'vitest';
import { authErrorMessage, configLooksValid, emailProblem, inviteErrorMessage, inviteLink, passwordProblem, readInviteToken, storeSlug, whatsappLink } from './inviteToken';

const TOKEN = 'a'.repeat(64);

describe('convite', () => {
  it('lê o token do fragmento e recusa lixo', () => {
    expect(readInviteToken(`#token=${TOKEN}`)).toBe(TOKEN);
    expect(readInviteToken(`token=${TOKEN.toUpperCase()}`)).toBe(TOKEN);
    expect(readInviteToken('#token=curto')).toBeNull();
    expect(readInviteToken('')).toBeNull();
    expect(readInviteToken(`#outro=${TOKEN}`)).toBeNull();
  });
  it('o link usa fragmento (não vai para o servidor)', () => {
    expect(inviteLink('https://app.exemplo.com', TOKEN)).toBe(`https://app.exemplo.com/convite#token=${TOKEN}`);
    expect(inviteLink('https://app.exemplo.com', TOKEN)).not.toContain('?');
  });
  it('mensagem do WhatsApp é codificada', () => {
    expect(whatsappLink('Oi! Entre: https://x.com/a#b')).toBe('https://wa.me/?text=Oi!%20Entre%3A%20https%3A%2F%2Fx.com%2Fa%23b');
  });
  it('erros do banco viram texto amigável, sem termo técnico', () => {
    for (const m of ['invitation_invalid', 'already_member', 'invitation_already_pending', 'forbidden', 'xx']) {
      const t = inviteErrorMessage(m);
      expect(t).not.toMatch(/invitation_|_member|forbidden|[—–]/);
    }
  });
});

describe('senha e e-mail', () => {
  it('exige 8 caracteres com letra e número', () => {
    expect(passwordProblem('abc123')).toMatch(/8 caracteres/);
    expect(passwordProblem('somenteletras')).toMatch(/letras e números/);
    expect(passwordProblem('12345678')).toMatch(/letras e números/);
    expect(passwordProblem('loja2026bom')).toBeNull();
  });
  it('confere o formato do e-mail', () => {
    expect(emailProblem('a@b.com')).toBeNull();
    expect(emailProblem(' a@b.com.br ')).toBeNull();
    expect(emailProblem('a@b')).toMatch(/incompleto/);
    expect(emailProblem('sem arroba')).toMatch(/incompleto/);
  });
});

describe('nome da loja e erros de login', () => {
  it('gera um endereço sem acento nem símbolo', () => {
    expect(storeSlug('Loja do João!', 'ab12')).toBe('loja-do-joao-ab12');
    expect(storeSlug('???', 'ab12')).toBe('loja-ab12');
    expect(storeSlug('x'.repeat(80), 'ab12').length).toBeLessThanOrEqual(40);
  });
  it('mensagens de login sem texto técnico e sem travessão', () => {
    expect(authErrorMessage('Invalid login credentials')).toMatch(/não conferem/);
    expect(authErrorMessage('Email not confirmed')).toMatch(/confirmar/);
    expect(authErrorMessage('User already registered')).toMatch(/já tem conta/);
    expect(authErrorMessage('TypeError: Failed to fetch')).toMatch(/falar com o servidor/);
    expect(authErrorMessage('boom')).not.toMatch(/boom/);
  });
});

describe('configuração do banco', () => {
  const KEY = 'k'.repeat(40);
  it('aceita o endereço certo e o local', () => {
    expect(configLooksValid('https://abcd1234.supabase.co', KEY)).toBe(true);
    expect(configLooksValid('https://abcd1234.supabase.co/', KEY)).toBe(true);
    expect(configLooksValid('http://127.0.0.1:55321', KEY)).toBe(true);
  });
  it('recusa endereço vazio, errado ou com caminho, e chave vazia', () => {
    expect(configLooksValid('', KEY)).toBe(false);
    expect(configLooksValid('abcd1234.supabase.co', KEY)).toBe(false);
    expect(configLooksValid('https://abcd1234.supabase.co/rest/v1', KEY)).toBe(false);
    expect(configLooksValid('http://abcd1234.supabase.co', KEY)).toBe(false);
    expect(configLooksValid('https://abcd1234.supabase.co', '')).toBe(false);
  });
});
