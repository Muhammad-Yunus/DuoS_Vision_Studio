import React from 'react';
import { ArrowSyncRegular, ErrorCircleRegular } from '@fluentui/react-icons';

interface ErrorBoundaryProps {
  name: string;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[ErrorBoundary:${this.props.name}]`, error, info.componentStack);
  }

  handleReloadPanel = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex-1 h-full w-full min-h-[120px] min-w-[200px] bg-slate-50 border border-red-200 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-red-200 rounded-md p-4 space-y-3 shadow-sm">
          <div className="flex items-start gap-2.5">
            <ErrorCircleRegular className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900">
                {this.props.name} encountered an error
              </h3>
              <p className="text-xs font-mono text-red-700 mt-1 break-words">
                {this.state.message}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={this.handleReloadPanel}
            className="h-8 px-3 rounded-md bg-[#107C41] hover:bg-[#0C5E31] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <ArrowSyncRegular className="w-3.5 h-3.5" />
            <span>Reload Panel</span>
          </button>
        </div>
      </div>
    );
  }
}
