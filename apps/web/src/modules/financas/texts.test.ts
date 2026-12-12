import { describe, expect, it } from 'vitest';
import { T, errorMessage } from './texts';

function collect(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => collect(x, out));
  return out;
}

describe('voz e escrita', () => {
  const all = collect(T);
  it('sem travessão em nenhum texto', () => {
    for (const s of all) expect(s, s).not.toMatch(/[—–]/);
  });
  it('sem a fórmula "não é sobre X, é sobre Y" nem palavras de texto de IA', () => {
    for (const s of all) {
      expect(s, s).not.toMatch(/não é sobre/i);
      expect(s, s).not.toMatch(/mergulh|desbloque/i);
    }
  });
  it('botões principais têm verbo mais benefício, nunca rótulo genérico', () => {
    const buttons = [T.inicio.cta, T.lanc.save, T.lanc.saveEdit, T.estoque.save, T.estoque.sellSave, T.contas.accSave, T.contas.catSave, T.taxas.save, T.troca.save];
    for (const b of buttons) {
      expect(b.split(' ').length, b).toBeGreaterThanOrEqual(4);
      expect(b).not.toMatch(/^(Enviar|Saiba mais|Salvar|Ok)$/i);
    }
  });
  it('erro de troca já desfeita explica o motivo', () => {
    expect(errorMessage({ message: 'item recebido já saiu do estoque' })).toBe(T.troca.receivedLocked);
  });
  it('mensagens de erro não vazam detalhe técnico', () => {
    expect(errorMessage({ code: '42501', message: 'new row violates row-level security policy for table "x"' })).toBe(T.common.noPermission);
    expect(errorMessage({ message: 'TypeError: Failed to fetch' })).toBe(T.common.offline);
    expect(errorMessage({ code: 'XX000', message: 'relation "financas_x" does not exist' })).toBe(T.common.generic);
    expect(errorMessage(null)).toBe(T.common.generic);
  });
});
