import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // Suppress once running as an installed standalone app
  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          compact
            ? 'inline-action-btn inline-action-btn--install inline-action-btn--compact'
            : 'inline-action-btn inline-action-btn--install'
        }
        aria-label="Install Coastal Mist Weather app"
        title="Install Coastal Mist Weather for instant launch and offline forecast support"
      >
        <Download size={14} aria-hidden="true" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            compact
              ? 'inline-action-btn inline-action-btn--install inline-action-btn--compact'
              : 'inline-action-btn inline-action-btn--install'
          }
          aria-label="Install Coastal Mist Weather on iPhone or iPad"
          title="Add Coastal Mist Weather to your iOS Home Screen"
        >
          <Download size={14} aria-hidden="true" />
          <span>Install App</span>
        </button>

        {showIOSGuide && (
          <div
            className="pwa-ios-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-ios-title"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="pwa-ios-modal"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="pwa-ios-modal-header">
                <h3 id="pwa-ios-title" className="pwa-ios-modal-title">
                  Install Coastal Mist on iOS
                </h3>
                <button
                  type="button"
                  className="pwa-ios-close-btn"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close install instructions"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              <ol className="pwa-ios-steps">
                <li>
                  Tap the{' '}
                  <span className="pwa-ios-inline-icon">
                    <Share size={13} aria-hidden="true" />
                    <strong>Share</strong>
                  </span>{' '}
                  button in Safari&apos;s toolbar.
                </li>
                <li>
                  Scroll down and tap <strong>Add to Home Screen</strong>.
                </li>
              </ol>
              <button
                type="button"
                className="pwa-ios-done-btn"
                onClick={() => setShowIOSGuide(false)}
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
