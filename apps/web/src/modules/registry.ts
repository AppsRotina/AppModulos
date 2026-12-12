import type { ModuleManifest } from './types';

/**
 * Registro central de módulos.
 *
 * Descobre as pastas src/modules/<id>/manifest.ts em tempo de build. Um módulo
 * que não está na pasta simplesmente não existe para o app: nenhum import
 * quebrado. Um manifest inválido é descartado com aviso no console.
 *
 * Disponível = habilitado para a organização ativa (vem do banco) E com a
 * permissão de leitura E com todas as dependências disponíveis.
 */

type ManifestModule = { manifest?: ModuleManifest };

/** Todos os manifests encontrados nas pastas de módulos (sem checar se estão ativos). */
export function discoverManifests(modules: Record<string, ManifestModule>): ModuleManifest[] {
  const found: ModuleManifest[] = [];
  for (const [path, mod] of Object.entries(modules)) {
    if (mod.manifest) {
      found.push(mod.manifest);
    } else {
      console.error(`[modules] ${path} não exporta "manifest" e foi ignorado.`);
    }
  }
  return validateManifests(found);
}

/** Remove manifests inválidos: id/rota repetidos, rota ausente, dependências inexistentes. */
export function validateManifests(list: ModuleManifest[]): ModuleManifest[] {
  const ids = new Set<string>();
  const routes = new Set<string>();
  const valid: ModuleManifest[] = [];

  for (const m of list) {
    if (!m.id || !m.route.startsWith('/')) {
      console.error(`[modules] manifest inválido (id ou rota): ${m.id ?? '(sem id)'}`);
      continue;
    }
    if (ids.has(m.id) || routes.has(m.route)) {
      console.error(`[modules] id ou rota repetida: ${m.id} ${m.route}`);
      continue;
    }
    if (!m.permissions.includes(m.navigation.permission)) {
      console.error(`[modules] ${m.id}: a permissão do menu não está em "permissions".`);
      continue;
    }
    ids.add(m.id);
    routes.add(m.route);
    valid.push(m);
  }

  // Dependências precisam existir entre os módulos válidos; senão o dependente cai junto.
  let changed = true;
  let result = valid;
  while (changed) {
    changed = false;
    const present = new Set(result.map((m) => m.id));
    const next = result.filter((m) => {
      const missing = m.dependencies.filter((d) => !present.has(d));
      if (missing.length > 0) {
        console.error(`[modules] ${m.id} depende de módulo ausente: ${missing.join(', ')}`);
        return false;
      }
      return true;
    });
    if (next.length !== result.length) {
      changed = true;
      result = next;
    }
  }
  return result;
}

/**
 * Módulos disponíveis para a organização ativa, na ordem do menu.
 * `enabled`: ids liberados pelo banco (produto + plano + organização).
 * `can`: consulta de permissão já carregada.
 */
export function resolveModules(
  all: ModuleManifest[],
  enabled: ReadonlySet<string>,
  can: (permission: string) => boolean,
): ModuleManifest[] {
  const byId = new Map(all.map((m) => [m.id, m]));
  const available = new Set<string>();

  const isAvailable = (m: ModuleManifest, visiting: Set<string>): boolean => {
    if (available.has(m.id)) return true;
    if (visiting.has(m.id)) return false; // dependência circular: não libera
    if (!enabled.has(m.id) || !can(m.navigation.permission)) return false;
    visiting.add(m.id);
    const deps = m.dependencies.map((d) => byId.get(d));
    const ok = deps.every((d) => d !== undefined && isAvailable(d, visiting));
    visiting.delete(m.id);
    if (ok) available.add(m.id);
    return ok;
  };

  return all
    .filter((m) => isAvailable(m, new Set()))
    .sort((a, b) => a.navigation.order - b.navigation.order);
}

/** Módulos descobertos no build (pastas src/modules/<id>/manifest.ts). */
export const MODULE_MANIFESTS: ModuleManifest[] = discoverManifests(
  import.meta.glob('./*/manifest.ts', { eager: true }) as Record<string, ManifestModule>,
);
