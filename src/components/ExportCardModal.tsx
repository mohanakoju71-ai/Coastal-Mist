import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Moon,
  RectangleHorizontal,
  Share2,
  Smartphone,
  Square,
  Sun,
  X,
} from 'lucide-react';
import {
  renderShareCardToCanvas,
  type ShareCardFormat,
  type ShareCardPayload,
  type ShareCardTheme,
} from '../utils/shareCardCanvas';

interface ExportCardModalProps {
  payload: ShareCardPayload | null;
  onClose: () => void;
}

const FORMAT_OPTIONS: Array<{
  id: ShareCardFormat;
  label: string;
}> = [
  { id: 'landscape', label: '16:9 Landscape' },
  { id: 'square', label: '1:1 Square' },
  { id: 'story', label: '9:16 Story' },
];

export function ExportCardModal({ payload, onClose }: ExportCardModalProps) {
  const [format, setFormat] = useState<ShareCardFormat>('landscape');
  const [theme, setTheme] = useState<ShareCardTheme>('light');
  const [downloadDone, setDownloadDone] = useState(false);
  const [copyStatus, setCopyStatus] = useState<
    'idle' | 'copied' | 'unsupported'
  >('idle');
  const [shareNote, setShareNote] = useState<string | null>(null);

  const rendered = useMemo(() => {
    if (!payload) return null;
    try {
      return renderShareCardToCanvas(payload, { format, theme });
    } catch {
      return null;
    }
  }, [payload, format, theme]);

  useEffect(() => {
    setDownloadDone(false);
    setCopyStatus('idle');
    setShareNote(null);
  }, [payload, format, theme]);

  useEffect(() => {
    if (!payload) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [payload, onClose]);

  if (!payload || !rendered) {
    return null;
  }

  function getPngBlob(): Promise<Blob | null> {
    return new Promise((resolve) => {
      rendered!.canvas.toBlob((blob) => resolve(blob), 'image/png');
    });
  }

  function handleDownload() {
    const link = document.createElement('a');
    link.href = rendered!.dataUrl;
    link.download = rendered!.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setDownloadDone(true);
    window.setTimeout(() => setDownloadDone(false), 2400);
  }

  async function handleCopyImage() {
    setShareNote(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.clipboard ||
      typeof ClipboardItem === 'undefined'
    ) {
      setCopyStatus('unsupported');
      setShareNote(
        'Clipboard image copy is unavailable in this browser — use Download PNG.'
      );
      return;
    }

    try {
      const blob = await getPngBlob();
      if (!blob) throw new Error('Blob generation failed');
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': blob }),
      ]);
      setCopyStatus('copied');
      window.setTimeout(() => setCopyStatus('idle'), 2400);
    } catch {
      setCopyStatus('unsupported');
      setShareNote(
        'Image clipboard copy was blocked by browser permissions — Download PNG works everywhere.'
      );
    }
  }

  async function handleNativeShare() {
    setShareNote(null);
    try {
      const blob = await getPngBlob();
      if (!blob) return;
      const file = new File([blob], rendered!.filename, { type: 'image/png' });
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        (!navigator.canShare || navigator.canShare({ files: [file] }))
      ) {
        await navigator.share({
          title: rendered!.title,
          text: `${rendered!.title} — Coastal Mist Weather`,
          files: [file],
        });
      } else {
        handleDownload();
      }
    } catch {
      // User cancelled native share sheet
    }
  }

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <div
      className="export-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="export-modal-panel">
        <div className="export-modal-header">
          <div>
            <h2 id="export-modal-title" className="export-modal-title">
              {rendered.title}
            </h2>
            <p className="export-modal-subtitle">
              {rendered.width} × {rendered.height} px · {rendered.subtitle}
            </p>
          </div>
          <button
            type="button"
            className="export-modal-close"
            onClick={onClose}
            aria-label="Close card preview"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="export-controls-row">
          <div
            className="export-segmented"
            role="group"
            aria-label="Card aspect ratio"
          >
            {FORMAT_OPTIONS.map((opt) => {
              const active = format === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  className={
                    active
                      ? 'export-seg-btn export-seg-btn--active'
                      : 'export-seg-btn'
                  }
                  onClick={() => setFormat(opt.id)}
                >
                  {opt.id === 'landscape' ? (
                    <RectangleHorizontal size={14} aria-hidden="true" />
                  ) : opt.id === 'square' ? (
                    <Square size={13} aria-hidden="true" />
                  ) : (
                    <Smartphone size={14} aria-hidden="true" />
                  )}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <div className="export-segmented" role="group" aria-label="Card theme">
            <button
              type="button"
              aria-pressed={theme === 'light'}
              className={
                theme === 'light'
                  ? 'export-seg-btn export-seg-btn--active'
                  : 'export-seg-btn'
              }
              onClick={() => setTheme('light')}
            >
              <Sun size={14} aria-hidden="true" />
              <span>Coastal Light</span>
            </button>
            <button
              type="button"
              aria-pressed={theme === 'dark'}
              className={
                theme === 'dark'
                  ? 'export-seg-btn export-seg-btn--active'
                  : 'export-seg-btn'
              }
              onClick={() => setTheme('dark')}
            >
              <Moon size={14} aria-hidden="true" />
              <span>Deep Ocean Dark</span>
            </button>
          </div>
        </div>

        <div
          className={`export-modal-preview export-modal-preview--${format}`}
        >
          <img
            src={rendered.dataUrl}
            alt={`Preview of ${rendered.title}`}
            className="export-modal-image"
          />
        </div>

        {shareNote && <p className="export-modal-note">{shareNote}</p>}

        <div className="export-modal-actions">
          <button
            type="button"
            className="export-action-primary"
            onClick={handleDownload}
          >
            {downloadDone ? (
              <Check size={15} aria-hidden="true" />
            ) : (
              <Download size={15} aria-hidden="true" />
            )}
            <span>{downloadDone ? 'PNG Downloaded' : 'Download PNG'}</span>
          </button>

          <button
            type="button"
            className="export-action-secondary"
            onClick={() => void handleCopyImage()}
          >
            {copyStatus === 'copied' ? (
              <Check size={15} aria-hidden="true" />
            ) : (
              <Copy size={15} aria-hidden="true" />
            )}
            <span>
              {copyStatus === 'copied' ? 'Image Copied' : 'Copy Image'}
            </span>
          </button>

          {canNativeShare && (
            <button
              type="button"
              className="export-action-secondary"
              onClick={() => void handleNativeShare()}
            >
              <Share2 size={15} aria-hidden="true" />
              <span>Share</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
