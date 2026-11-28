// Inline stroke icons (no icon dependency). Decorative: always aria-hidden.
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const svg = (children: React.ReactNode) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" {...P}>
    {children}
  </svg>
);

export const Icon = {
  logo: () => (
    <svg className="brand-mark" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2 21 7v10l-9 5-9-5V7z" fill="#a78bfa" />
      <path d="M12 2v10l9 5M12 12l-9 5" stroke="#17121f" strokeWidth="1.6" fill="none" />
      <path d="M12 12 21 7" stroke="#17121f" strokeWidth="1.6" />
    </svg>
  ),
  upload: () => svg(<><path d="M12 15V4M7 9l5-5 5 5" /><path d="M5 15v4h14v-4" /></>),
  download: () => svg(<><path d="M12 4v11M7 10l5 5 5-5" /><path d="M5 19h14" /></>),
  undo: () => svg(<><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></>),
  check: () => svg(<><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></>),
  rotL: () => svg(<><path d="M4 4v6h6" /><path d="M5.5 15a7 7 0 1 0 1.6-7.3L4 10" /></>),
  rotR: () => svg(<><path d="M20 4v6h-6" /><path d="M18.5 15a7 7 0 1 1-1.6-7.3L20 10" /></>),
  back: () => svg(<><path d="m12 3 9 5-9 5-9-5z" /><path d="M12 21v-6M9 18l3 3 3-3" /></>),
  front: () => svg(<><path d="m12 11 9 5-9 5-9-5z" /><path d="M12 3v6M9 6l3-3 3 3" /></>),
  lock: () => svg(<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>),
  unlock: () => svg(<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 7.5-2" /></>),
  trash: () => svg(<><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></>),
  sliders: () => svg(<><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></>),
  layers: () => svg(<><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></>),
  sparkle: () => svg(<><path d="M12 3v4M12 17v4M3 12h4M17 12h4" /><path d="m12 8 1.5 2.5L16 12l-2.5 1.5L12 16l-1.5-2.5L8 12l2.5-1.5z" /></>),
  plus: () => svg(<path d="M12 5v14M5 12h14" />),
  chevron: () => svg(<path d="m6 9 6 6 6-6" />),
  x: () => svg(<path d="M6 6l12 12M18 6 6 18" />),
};
