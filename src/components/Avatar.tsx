import { memo, useEffect, useState } from 'react';
import { User } from 'lucide-react';

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isOnline?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-8 h-8 text-xs',
  sm: 'w-10 h-10 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-20 h-20 text-xl',
};

const ICON_SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-4 h-4',
  sm: 'w-5 h-5',
  md: 'w-5 h-5',
  lg: 'w-6 h-6',
  xl: 'w-9 h-9',
};

const ONLINE_DOT_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-2.5 h-2.5 ring-2 bottom-0 right-0',
  sm: 'w-2.5 h-2.5 ring-2 bottom-0 right-0',
  md: 'w-3 h-3 ring-2 bottom-0 right-0',
  lg: 'w-3.5 h-3.5 ring-2 bottom-0 right-0',
  xl: 'w-4 h-4 ring-[2.5px] bottom-0.5 right-0.5',
};

export const Avatar = memo(function Avatar({
  src,
  name,
  size = 'md',
  isOnline = false,
  className = '',
}: AvatarProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  const showImage = Boolean(src && !hasError);

  return (
    <div className={`relative shrink-0 ${SIZE_CLASSES[size]} ${className}`}>
      <div className="w-full h-full rounded-full overflow-hidden bg-[#F1F3F5] border border-black/[0.06] flex items-center justify-center font-display font-semibold text-[#6B7280] select-none">
        {showImage ? (
          <img
            src={src!}
            alt={name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setHasError(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <User
            className={ICON_SIZE_CLASSES[size]}
            strokeWidth={1.8}
            aria-hidden="true"
          />
        )}
      </div>

      {isOnline && (
        <span
          aria-label="Online"
          className={`absolute rounded-full bg-emerald-500 ring-white pointer-events-none ${ONLINE_DOT_CLASSES[size]}`}
        />
      )}
    </div>
  );
});
