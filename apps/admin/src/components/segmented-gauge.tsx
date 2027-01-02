export function SegmentedGauge({ share, caption }: { share?: number; caption: string }) {
  return <div className="ns-gauge" aria-live="polite">
    <svg viewBox="0 0 220 112" aria-hidden="true">
      {Array.from({ length: 51 }, (_, i) => <line key={i} x1="110" x2="110" y1="5" y2="25" transform={'rotate(' + (i * 3.6 - 90) + ' 110 110)'}
        data-lit={i < Math.round((share ?? 0) * 51)} style={{ transitionDelay: i * 4 + 'ms', animationDelay: i * 7 + 'ms' }} />)}
    </svg>
    <strong>{share === undefined ? '—' : Math.round(share * 100) + '%'}</strong>
    <span>{caption}</span>
  </div>;
}
