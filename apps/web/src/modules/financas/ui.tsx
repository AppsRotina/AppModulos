import { useId, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowUpRight, Lightbulb, type LucideIcon } from 'lucide-react';
import { formatSignedCents, type Direction } from './money';
import { T } from './texts';

export const ICON_STROKE = 1.75;

export function Icon({ icon: I, size = 24 }: { icon: LucideIcon; size?: number }) {
  return <I size={size} strokeWidth={ICON_STROKE} aria-hidden="true" focusable="false" />;
}

/** Botão do design system. Principal: cor de destaque cheia (um por tela). Secundário: só contorno. */
export function Botao({
  variant = 'secundario', icon, iconOnly, children, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'principal' | 'secundario'; icon?: LucideIcon; iconOnly?: boolean }) {
  // só ícone: o texto vira nome acessível e dica (quem usa leitor de tela ou segura o dedo vê o nome)
  if (iconOnly && icon) {
    const label = typeof children === 'string' ? children : undefined;
    return (
      <button type="button" aria-label={label} title={label} {...rest} className={`fin-btn fin-btn--${variant} fin-btn--icone ${rest.className ?? ''}`}>
        <Icon icon={icon} size={20} />
      </button>
    );
  }
  return (
    <button type="button" {...rest} className={`fin-btn fin-btn--${variant} ${rest.className ?? ''}`}>
      {icon ? <Icon icon={icon} size={20} /> : null}
      <span>{children}</span>
    </button>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`fin-card ${className}`}>{children}</section>;
}

export function Pill({ children }: { children: ReactNode }) {
  return <span className="fin-pill">{children}</span>;
}

export function Dica({ children }: { children: ReactNode }) {
  return (
    <aside className="fin-dica">
      <span className="fin-dica__ponto" aria-hidden="true" />
      <div>
        <strong>{T.inicio.tip}</strong>
        <p>{children}</p>
      </div>
    </aside>
  );
}

/** Campo com rótulo sempre visível acima, dica e mensagem de erro ligadas ao controle. */
export function Campo({
  label, error, hint, children,
}: { label: string; error?: string; hint?: string; children: (p: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode }) {
  const id = useId();
  const descId = error || hint ? `${id}-desc` : undefined;
  return (
    <div className={`fin-campo ${error ? 'fin-campo--erro' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': descId, 'aria-invalid': error ? true : undefined })}
      {error ? <p id={descId} className="fin-campo__msg fin-campo__msg--erro" role="alert">{error}</p>
        : hint ? <p id={descId} className="fin-campo__msg">{hint}</p> : null}
    </div>
  );
}

/** Valor em dinheiro. Entrada e saída se distinguem por sinal e ícone, além da cor. */
export function Valor({ direction, cents, withIcon = true }: { direction: Direction; cents: number; withIcon?: boolean }) {
  const income = direction === 'entrada';
  return (
    <span className={`fin-valor ${income ? 'fin-valor--entrada' : 'fin-valor--saida'}`}>
      {withIcon ? <Icon icon={income ? ArrowDownLeft : ArrowUpRight} size={20} /> : null}
      <span className="fin-sr">{income ? T.lanc.in : T.lanc.out}: </span>
      <span>{formatSignedCents(direction, cents)}</span>
    </span>
  );
}

export function Estado({ kind, title, children, action }: {
  kind: 'carregando' | 'vazio' | 'erro'; title?: string; children?: ReactNode; action?: ReactNode;
}) {
  return (
    <div className={`fin-estado fin-estado--${kind}`} role={kind === 'erro' ? 'alert' : 'status'}>
      {title ? <strong>{title}</strong> : null}
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}

export function Sucesso({ children }: { children: ReactNode }) {
  return <p className="fin-sucesso" role="status">{children}</p>;
}

export { Lightbulb };
