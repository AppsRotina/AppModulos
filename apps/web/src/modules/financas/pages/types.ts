export interface PageProps {
  org: string;
  can: (permission: string) => boolean;
  /** Primeiro dia do mês exibido (AAAA-MM-01). */
  month: string;
  /** Muda quando outra aba gravou algo; as telas recarregam. */
  version: number;
  bump: () => void;
  /** Espaço atual: a loja ou a casa. */
  kind?: "loja" | "casa";
  /** Espaço da casa, se já existe. */
  homeId?: string | null;
  /** Recarrega as lojas; com um id, escolhe esse espaço. */
  reloadOrgs?: (selectOrgId?: string) => void;
  /** Porcentagem (em pontos-base) de cada venda recebida que vai para a casa. */
  homeShare?: number;
}
