import { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
  name?: string;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ComponentErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error(`ComponentErrorBoundary [${this.props.name || 'unknown'}]:`, error, errorInfo);
  }

  private retry() {
    this.setState({ hasError: false, error: null });
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      const { error } = this.state;
      const label = this.props.name || 'Component';

      return (
        <div style={{
          backgroundColor: 'var(--panel-card)',
          border: '1px solid var(--status-error)',
          borderRadius: 'var(--radius-md)',
          padding: '16px',
          margin: '8px',
          color: 'var(--panel-text)',
          fontSize: '13px',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
            <span style={{
              backgroundColor: 'var(--status-error)',
              color: 'var(--on-status)',
              borderRadius: 'var(--radius-xs)',
              padding: '1px 6px',
              fontSize: '11px',
              fontWeight: 600,
              textTransform: 'uppercase',
            }}>
              Error
            </span>
            <span style={{ color: 'var(--panel-text-2)', fontSize: '12px' }}>{label}</span>
          </div>
          <p style={{ margin: '0 0 12px 0', color: 'var(--panel-text)', wordBreak: 'break-word' }}>
            {error?.message || 'An unexpected error occurred'}
          </p>
          <button
            onClick={() => this.retry()}
            style={{
              backgroundColor: 'var(--panel-border)',
              color: 'var(--panel-text)',
              border: '1px solid var(--panel-border-strong)',
              borderRadius: 'var(--radius-sm)',
              padding: '6px 16px',
              cursor: 'pointer',
              fontSize: '12px',
            }}
          >
            Retry
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
