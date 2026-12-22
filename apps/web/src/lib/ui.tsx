import { useId, type ComponentType, type ReactNode } from 'react';

/** Botão padrão do app */
export function Botao({
  children,
  onClick,
  disabled,
  type = 'button',
  className = '',
  variant = 'secundario',
  icon,
  iconOnly = false,
}: {
  children: ReactNode;
  onClick?: () => void | Promise<void>;
  disabled?: boolean;
  type?: 'button' | 'submit';
  className?: string;
  variant?: string;
  icon?: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;
  iconOnly?: boolean;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      aria-label={iconOnly && typeof children === 'string' ? children : undefined}
      title={iconOnly && typeof children === 'string' ? children : undefined}
      className={`btn fin-btn fin-btn--${variant} ${className}`}
    >
      {icon ? <Icon icon={icon} size={20} /> : null}
      {iconOnly ? null : <span>{children}</span>}
    </button>
  );
}

/** Componente de estado/mensagem */
export function Estado({
  kind,
  children,
  action,
}: {
  kind: 'carregando' | 'erro' | 'vazio' | 'sucesso';
  children: ReactNode;
  action?: ReactNode;
}) {
  const styles = {
    carregando: 'estado--carregando',
    erro: 'estado--erro',
    vazio: 'estado--vazio',
    sucesso: 'estado--sucesso',
  };

  return <div className={`estado ${styles[kind]}`}>{children}{action ? <div>{action}</div> : null}</div>;
}

/** Ícone do lucide-react com tamanho padrão */
export function Icon({ icon: IconComponent, size = 20 }: { icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>; size?: number }) {
  return <IconComponent size={size} aria-hidden />;
}

/** Container padrão */
export function Container({ children }: { children: ReactNode }) {
  return <div className="container">{children}</div>;
}

/** Card padrão */
export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`card ${className}`}>{children}</div>;
}

/** Mensagem de sucesso */
export function Sucesso({ children }: { children: ReactNode }) {
  return <p className="estado estado--sucesso">{children}</p>;
}

/** Campo de formulário */
export function Campo({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: (props: { id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-dica` : undefined;
  const errorId = error ? `${id}-erro` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className="fin-campo">
      <label className="fin-campo__label" htmlFor={id}>{label}</label>
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy })}
      {hint && <p id={hintId} className="fin-campo__hint">{hint}</p>}
      {error && <p id={errorId} className="fin-campo__msg fin-campo__msg--erro" role="alert">{error}</p>}
    </div>
  );
}
