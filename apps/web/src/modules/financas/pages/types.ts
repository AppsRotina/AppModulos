export interface PageProps {
  org: string;
  can: (permission: string) => boolean;
  /** Primeiro dia do mês exibido (AAAA-MM-01). */
  month: string;
  /** Muda quando outra aba gravou algo; as telas recarregam. */
  version: number;
  bump: () => void;
}
