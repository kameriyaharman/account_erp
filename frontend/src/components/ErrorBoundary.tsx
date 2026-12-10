import { Component, type ReactNode } from 'react'

/** Keeps one broken screen from turning the whole app white: shows a short message and a way back. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidUpdate(prev: { resetKey?: string }) { if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null }) }
  componentDidCatch(error: Error) { console.error(error) }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="mx-auto max-w-lg rounded-2xl bg-white p-8 text-center shadow-card ring-1 ring-slate-200">
        <p className="text-lg font-semibold text-slate-900">This page could not open</p>
        <p className="mt-2 text-sm text-slate-500">Your data is safe. Please go back, or reload the page. If it keeps happening, send us a screenshot.</p>
        <p className="mt-3 font-mono text-xs text-slate-400">{this.state.error.message}</p>
        <div className="mt-5 flex justify-center gap-2">
          <button type="button" onClick={() => window.history.back()} className="rounded-xl bg-slate-100 px-4 py-2 text-sm font-medium">Go back</button>
          <button type="button" onClick={() => window.location.reload()} className="rounded-xl bg-brand-700 px-4 py-2 text-sm font-medium text-white">Reload</button>
        </div>
      </div>
    )
  }
}
