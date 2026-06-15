import React from "react";

type Props = { children: React.ReactNode };
type State = { error: Error | null };

/**
 * Catches render-time exceptions anywhere in the tree so a single component fault shows a
 * recoverable screen instead of a blank white window. Workspace data lives in the main
 * process, so reloading the renderer is safe and loses nothing unsaved beyond the open draft.
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("Renderer crash caught by ErrorBoundary:", error, info.componentStack);
  }

  handleReload = () => {
    this.setState({ error: null });
    window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash-screen">
        <div className="crash-card">
          <h1>Something went wrong</h1>
          <p>The interface hit an unexpected error. Your saved workspace is safe.</p>
          <pre className="crash-detail">{this.state.error.message}</pre>
          <button className="crash-reload" onClick={this.handleReload}>
            Reload Orbittest_Client
          </button>
        </div>
      </div>
    );
  }
}
