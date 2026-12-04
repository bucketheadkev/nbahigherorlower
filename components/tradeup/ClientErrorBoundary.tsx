'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  label?: string;
}

interface State {
  error: Error | null;
}

/**
 * Prevents a Realtime/join exception from white-screening the whole app.
 * One-tap reload is enough for lobby recovery after a bad channel remount.
 */
export class ClientErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn('[ClientErrorBoundary]', this.props.label ?? 'app', error, info.componentStack);
  }

  private retry = () => {
    this.setState({ error: null });
    if (typeof window !== 'undefined') {
      window.location.assign('/');
    }
  };

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div
        style={{
          minHeight: '100dvh',
          display: 'grid',
          placeItems: 'center',
          padding: 24,
          background: '#010814',
          color: '#fff',
          fontFamily: 'Avenir Next, Avenir, Segoe UI, sans-serif',
          textAlign: 'center',
          gap: 16,
        }}
      >
        <div>
          <p style={{ letterSpacing: '0.12em', opacity: 0.7, marginBottom: 8 }}>1B RUN</p>
          <h1 style={{ fontSize: 28, margin: '0 0 8px' }}>Connection glitch</h1>
          <p style={{ opacity: 0.85, maxWidth: 320, margin: '0 auto 20px' }}>
            The lobby hit a temporary client error. Reload and join again with a fresh room code.
          </p>
          <button
            type="button"
            onClick={this.retry}
            style={{
              border: 0,
              borderRadius: 999,
              padding: '14px 28px',
              background: '#ff6a00',
              color: '#fff',
              fontWeight: 700,
              fontSize: 16,
            }}
          >
            Reload 1B Run
          </button>
        </div>
      </div>
    );
  }
}
