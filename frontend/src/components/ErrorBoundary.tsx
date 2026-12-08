import { Component, type ReactNode } from 'react';

/**
 * Catches a render error in one page or result view so the rest of the window
 * keeps working (before 2026-12-08 any render error blanked the whole app).
 * resetKey: when it changes (another page / tab), the boundary tries again.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string; title: string; hint: string }, { error: Error | null; key?: string }> {
  state: { error: Error | null; key?: string } = { error: null, key: this.props.resetKey };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  static getDerivedStateFromProps(p: { resetKey?: string }, s: { key?: string }) {
    return p.resetKey !== s.key ? { error: null, key: p.resetKey } : null;
  }
  componentDidCatch(error: Error) {
    console.error('[MSI2Function] render error', error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="alert" style={{ margin: '12px 18px' }}>
        <b style={{ color: 'var(--color-err)' }}>{this.props.title}</b>
        <span className="mut">{this.props.hint}</span>
        <span className="log mut">{String(this.state.error.message || this.state.error)}</span>
      </div>
    );
  }
}
