// client/src/App.tsx
import { QualityIndicator } from './components/QualityIndicator';
import type { WebRTCStats } from './hooks/useWebRTCStats';

const DEMO_STATS: WebRTCStats = {
  bitrate: 8_000_000,
  latency: 32,
  fps: 60,
  packetLoss: 0,
  quality: 'excellent',
};

/** Placeholder do App. A UI real entra com a component-library. */
export function App() {
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-velt-border px-6 py-4">
        <h1 className="text-2xl font-semibold">Velt</h1>
        <QualityIndicator stats={DEMO_STATS} showDetails />
      </header>
    </div>
  );
}
