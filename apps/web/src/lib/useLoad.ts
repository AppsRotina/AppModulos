import { useCallback, useEffect, useState, type DependencyList } from 'react';

type Result<T> = { data: T | null; error: string | null };

/** Carrega dados ao abrir a tela e quando as dependências mudam; `reload` busca de novo. */
export function useLoad<T>(load: () => Promise<Result<T>>, deps: DependencyList) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    load()
      .then((r) => { if (!cancelled) setState({ data: r.data, error: r.error, loading: false }); })
      .catch(() => { if (!cancelled) setState({ data: null, error: 'Algo deu errado. Tente de novo.', loading: false }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { ...state, reload };
}
