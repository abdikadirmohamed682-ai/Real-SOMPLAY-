export type VerifiedBadgeSize = 'xs' | 'sm' | 'md';

interface VerifiedBadgeProps {
  isVerified?: boolean | null;
  size?: VerifiedBadgeSize;
  className?: string;
}

const SIZE_CLASSES: Record<VerifiedBadgeSize, string> = {
  xs: 'w-3.5 h-3.5',
  sm: 'w-4 h-4',
  md: 'w-[18px] h-[18px]',
};

/**
 * Shared Instagram-style blue verified checkmark seal.
 * Renders nothing when the account is not verified.
 */
export function VerifiedBadge({
  isVerified,
  size = 'sm',
  className = '',
}: VerifiedBadgeProps) {
  if (!isVerified) return null;

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      role="img"
      aria-label="Verified account"
      className={`inline-block shrink-0 align-middle ${SIZE_CLASSES[size]} ${className}`.trim()}
    >
      <title>Verified account</title>
      <path
        d="M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.2-2.9-.81-3.91s-2.52-1.27-3.91-.81c-.66-1.31-1.91-2.19-3.34-2.19s-2.67.88-3.33 2.19c-1.4-.46-2.91-.2-3.92.81s-1.26 2.52-.8 3.91c-1.31.67-2.2 1.91-2.2 3.34s.89 2.67 2.2 3.34c-.46 1.39-.21 2.9.8 3.91s2.52 1.26 3.91.81c.67 1.31 1.91 2.19 3.34 2.19s2.68-.88 3.34-2.19c1.39.45 2.9.2 3.91-.81s1.27-2.52.81-3.91c1.31-.67 2.19-1.91 2.19-3.34z"
        fill="#0095F6"
      />
      <path
        d="M10.45 16.05a.85.85 0 0 1-.6-.25l-3.1-3.1a.85.85 0 1 1 1.2-1.2l2.5 2.5 5.6-5.6a.85.85 0 1 1 1.2 1.2l-6.2 6.2a.85.85 0 0 1-.6.25z"
        fill="#FFFFFF"
      />
    </svg>
  );
}
