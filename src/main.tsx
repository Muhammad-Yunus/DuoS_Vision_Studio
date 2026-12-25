import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Wrap ResizeObserver so callbacks triggered during multi-panel flex resizing
// run cleanly on the next animation frame instead of triggering Chromium's
// "ResizeObserver loop completed with undelivered notifications" error.
if (typeof window !== 'undefined' && typeof window.ResizeObserver === 'function') {
  const NativeResizeObserver = window.ResizeObserver;
  window.ResizeObserver = class RafResizeObserver extends NativeResizeObserver {
    private rafId: number | null = null;
    private disconnected = false;
    private pending = new Map<Element, ResizeObserverEntry>();

    constructor(callback: ResizeObserverCallback) {
      super((entries, observer) => {
        if (this.disconnected) return;
        for (const entry of entries) {
          this.pending.set(entry.target, entry);
        }
        if (this.rafId !== null) return;
        this.rafId = window.requestAnimationFrame(() => {
          this.rafId = null;
          if (this.disconnected || this.pending.size === 0) return;
          const batch = Array.from(this.pending.values());
          this.pending.clear();
          callback(batch, observer);
        });
      });
    }

    override observe(target: Element, options?: ResizeObserverOptions): void {
      this.disconnected = false;
      super.observe(target, options);
    }

    override unobserve(target: Element): void {
      this.pending.delete(target);
      super.unobserve(target);
    }

    override disconnect(): void {
      this.disconnected = true;
      this.pending.clear();
      if (this.rafId !== null) {
        window.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      super.disconnect();
    }
  };
}

createRoot(document.getElementById('root')!).render(<App />);
