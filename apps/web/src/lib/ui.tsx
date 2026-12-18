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
