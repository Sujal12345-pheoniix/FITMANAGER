'use client';

import { parseCardToken } from '@fitmanager/shared';
import jsQR from 'jsqr';
import { CameraOff, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

type CameraState = { kind: 'starting' } | { kind: 'scanning' } | { kind: 'error'; message: string };

function cameraError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera access was blocked. Allow the camera for this site in the browser’s address bar, then try again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device.';
  if (name === 'NotReadableError') return 'The camera is in use by another app.';
  return 'The camera could not be started.';
}

/**
 * Live camera view that reads FitManager check-in cards. Calls onCard once per new card; other
 * QR codes are ignored with a hint. The camera stops when the component unmounts.
 */
export function QrScanner({ onCard, paused }: { onCard: (token: string) => void; paused: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<CameraState>({ kind: 'starting' });
  const [hint, setHint] = useState<string | null>(null);
  const onCardRef = useRef(onCard);
  const pausedRef = useRef(paused);
  onCardRef.current = onCard;
  pausedRef.current = paused;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    let last = '';
    let lastAt = 0;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const tick = () => {
      const video = videoRef.current;
      if (cancelled || !video || !ctx) return;
      if (!pausedRef.current && video.readyState >= video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
        // Read a downscaled frame: plenty for a printed card and far cheaper.
        const scale = Math.min(1, 640 / video.videoWidth);
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' });
        const text = code?.data.trim();
        if (text) {
          const now = Date.now();
          // The same card held in view is reported once every few seconds, not every frame.
          if (text !== last || now - lastAt > 4000) {
            last = text;
            lastAt = now;
            if (parseCardToken(text)) {
              setHint(null);
              onCardRef.current(text);
            } else {
              setHint('That QR code is not a FitManager check-in card.');
            }
          }
        }
      }
      timer = setTimeout(tick, 150);
    };

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setState({ kind: 'error', message: 'This browser cannot use the camera here. Use search instead.' });
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play();
        setState({ kind: 'scanning' });
        tick();
      } catch (err) {
        if (!cancelled) setState({ kind: 'error', message: cameraError(err) });
      }
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div>
      <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-graphite-950">
        <video ref={videoRef} className="size-full object-cover" muted playsInline aria-label="Camera view" />
        {state.kind === 'scanning' && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden>
            <div className="size-[58%] rounded-2xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
          </div>
        )}
        {state.kind === 'starting' && (
          <div className="absolute inset-0 grid place-items-center text-sm text-white/80">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Starting camera…
            </span>
          </div>
        )}
        {state.kind === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-sm text-white/90" role="alert">
            <CameraOff className="size-6" aria-hidden />
            {state.message}
          </div>
        )}
      </div>
      <p className="mt-2 min-h-5 text-center text-sm text-ink-muted" aria-live="polite">
        {hint ?? (state.kind === 'scanning' ? (paused ? 'Paused' : 'Hold the member’s card inside the frame') : '')}
      </p>
    </div>
  );
}
