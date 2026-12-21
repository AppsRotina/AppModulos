import { ReactNode } from 'react';

/** Botão padrão do app */
export function Botao({
  children,
  onClick,
  disabled,
  type = 'button',
  className = '',
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  type?: 'button' | 'submit';
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`btn ${className}`}
    >
      {children}
    </button>
  );
}

/** Componente de estado/mensagem */
export function Estado({
  kind,
  children,
}: {
  kind: 'carregando' | 'erro' | 'vazio' | 'sucesso';
  children: ReactNode;
}) {
  const styles = {
    carregando: 'estado--carregando',
    erro: 'estado--erro',
    vazio: 'estado--vazio',
    sucesso: 'estado--sucesso',
  };

  return <div className={`estado ${styles[kind]}`}>{children}</div>;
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
  children: (props: any) => ReactNode;
}) {
  return (
    <div className="fin-campo">
      <label className="fin-campo__label">{label}</label>
      {children({})}
      {hint && <p className="fin-campo__hint">{hint}</p>}
      {error && <p className="fin-campo__msg fin-campo__msg--erro">{error}</p>}
    </div>
  );
}
