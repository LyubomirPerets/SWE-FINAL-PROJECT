import type { ReactNode } from 'react';
import { Link } from 'react-router';

export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="auth-shell">
      <header className="auth-header">
        <Link className="auth-brand" to="/" aria-label="Lyra home">
          <img src="/lyra.svg" width="28" height="28" alt="" /> Lyra
        </Link>
        <Link to="/">Back to home</Link>
      </header>
      <main className="auth-main">
        <section className="auth-card" aria-labelledby="auth-title">
          <h1 id="auth-title">{title}</h1>
          {children}
        </section>
      </main>
    </div>
  );
}
