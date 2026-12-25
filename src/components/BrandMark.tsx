interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className = 'w-9 h-9' }: BrandMarkProps) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-label="شعار alfaprosys" role="img">
      <defs>
        <linearGradient id="apBlueCyan" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#0284C7" />
          <stop offset="60%" stopColor="#0EA5E9" />
          <stop offset="100%" stopColor="#2DD4BF" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill="#102A43" />
      <path
        d="M14 44 L26 17 C27.2 14.5 30.8 14.5 32 17 L36.5 26 H44 C50.5 26 53 31 53 36 C53 41.5 49 46 42.5 46 H38.5 L35.5 41 H42 C45.2 41 47.2 38.8 47.2 36 C47.2 33.2 45.2 31.2 42 31.2 H32.8 L29.2 23.2 L20.4 44 Z"
        fill="url(#apBlueCyan)"
      />
      <rect x="27" y="34" width="12" height="5" rx="2.5" fill="#38BDF8" />
      <rect x="30" y="45" width="4" height="4" rx="1" fill="#0EA5E9" />
      <rect x="35" y="42" width="4" height="4" rx="1" fill="#2DD4BF" />
      <rect x="35" y="48" width="4" height="4" rx="1" fill="#0284C7" />
    </svg>
  );
}
