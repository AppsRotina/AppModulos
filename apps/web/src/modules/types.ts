import type { ComponentType } from 'react';

/**
 * Contrato único de módulo. Cada pasta em src/modules/<id>/ exporta `manifest`
 * com este formato (ver docs/CREATE_NEW_MODULE.md).
 *
 * O que NÃO está aqui de propósito:
 * - "ativo": quem decide é o banco (produto + plano + organização, em has_permission).
 *   O manifest só descreve o módulo; não diz se ele está ligado.
 * - "settings": sem uso ainda. Entra quando um módulo precisar de configuração própria.
 */
export interface ModuleManifest {
  /** Identificador único. Igual à chave em product_modules / organization_modules. */
  id: string;
  /** Chave de tradução do nome exibido. */
  name: string;
  /** Chave de tradução da descrição. */
  description: string;
  /** Versão do módulo (semver). */
  version: string;
  /** Nome de ícone curto usado pela interface (ex.: 'check'). */
  icon: string;
  /** Rota de acesso (ex.: '/tarefas'). Deve ser única entre os módulos. */
  route: string;
  /** Como aparece no menu. A permissão de leitura decide se o item aparece. */
  navigation: {
    /** Chave de tradução do rótulo do menu. */
    label: string;
    /** Ordem no menu (menor primeiro). */
    order: number;
    /** Permissão de leitura: sem ela, o módulo não aparece nem abre. */
    permission: string;
  };
  /** Todas as permissões que o módulo usa (o registro as consulta no banco). */
  permissions: string[];
  /** Módulos que precisam estar disponíveis para este funcionar. */
  dependencies: string[];
  /** Tela do módulo, carregada sob demanda. */
  component: () => Promise<{ default: ComponentType }>;
}
