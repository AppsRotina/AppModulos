// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { brand, cssVar, radius, size, space, themes, type ThemeKey } from './tokens';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

function block(selector: string): string {
  const start = css.indexOf(selector + ' {');
  expect(start).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('}', start));
}
const decl = (b: string, name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(b)?.[1].trim();

describe('tokens.css espelha tokens.ts', () => {
  it('tema claro (bloco .fin-root)', () => {
    const b = block('.fin-root');
    for (const key of Object.keys(themes.claro) as ThemeKey[]) {
      expect(decl(b, cssVar(key)), key).toBe(themes.claro[key]);
    }
  });
  it('tema escuro (escolhido e do sistema)', () => {
    const forced = block(".fin-root[data-tema='escuro']");
    const system = block('  .fin-root:not([data-tema])');
    const differing = (Object.keys(themes.escuro) as ThemeKey[]).filter((k) => themes.escuro[k] !== themes.claro[k]);
    for (const key of differing) {
      expect(decl(forced, cssVar(key)), 'forçado ' + key).toBe(themes.escuro[key]);
      expect(decl(system, cssVar(key)), 'sistema ' + key).toBe(themes.escuro[key]);
    }
  });
  it('cores da marca', () => {
    const b = block('.fin-root');
    expect(decl(b, '--fin-roxo')).toBe(brand.roxo);
    expect(decl(b, '--fin-destaque')).toBe(brand.destaque);
    expect(decl(b, '--fin-apoio-escuro')).toBe(brand.apoioEscuro);
  });
  it('espaço em múltiplos de 8 (meio passo de 4 só entre ícone e rótulo)', () => {
    for (const [k, v] of Object.entries(space)) {
      if (k === 'meio') expect(v).toBe(4);
      else expect(v % 8, k).toBe(0);
    }
    expect(radius).toEqual({ sm: 8, md: 14, pill: 999 });
    expect(size.toque).toBe(48);
    expect(size.traco).toBe(1.75);
  });
  it('nenhum texto de leitura abaixo de 16px (legenda e selo são os únicos menores)', () => {
    const b = block('.fin-root');
    expect(decl(b, '--fin-fs-corpo')).toBe('1rem');
    expect(decl(b, '--fin-fs-corpo-lg')).toBe('1.125rem');
  });
});
