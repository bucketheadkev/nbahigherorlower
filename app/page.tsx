import { ClientErrorBoundary } from '@/components/tradeup/ClientErrorBoundary';
import { TradeUpApp } from '@/components/tradeup/TradeUpApp';

export default function HomePage() {
  return (
    <ClientErrorBoundary label="home">
      <TradeUpApp />
    </ClientErrorBoundary>
  );
}
