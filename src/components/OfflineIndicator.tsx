import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface OfflineIndicatorProps {
  cachedCityName?: string;
  savedAtUtc?: string | null;
}

function formatSavedClock(isoUtc: string | null | undefined): string | null {
  if (!isoUtc) return null;
  const parsed = Date.parse(isoUtc);
  if (Number.isNaN(parsed)) return null;
  try {
    return new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(parsed));
  } catch {
    return null;
  }
}

export function OfflineIndicator({
  cachedCityName,
  savedAtUtc,
}: OfflineIndicatorProps) {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  const savedClock = formatSavedClock(savedAtUtc);

  return (
    <div
      className="offline-indicator weather-reveal"
      role="status"
      aria-live="polite"
    >
      <WifiOff size={15} aria-hidden="true" />
      <span>
        Offline Mode — Showing last saved forecast
        {cachedCityName ? ` for ${cachedCityName}` : ''}
        {savedClock ? ` (${savedClock})` : ''}.
      </span>
    </div>
  );
}
