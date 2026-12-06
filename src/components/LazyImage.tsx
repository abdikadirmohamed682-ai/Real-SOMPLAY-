import { useEffect, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';

const loadedImageUrls = new Set<string>();

interface LazyImageProps {
  src: string;
  fallbackSrc?: string;
  alt: string;
  eager?: boolean;
  rootMargin?: string;
  className?: string;
  containerClassName?: string;
  width?: number;
  height?: number;
  errorLabel?: string;
  onFatalError?: () => void;
}

export function LazyImage({
  src,
  fallbackSrc,
  alt,
  eager = false,
  rootMargin = '450px 0px',
  className = 'w-full h-full object-cover block',
  containerClassName = 'relative w-full h-full overflow-hidden bg-[#F3F4F6]',
  width,
  height,
  errorLabel = 'Image unavailable',
  onFatalError,
}: LazyImageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const initialSrc = src.trim();
  const resolvedFallback =
    fallbackSrc && fallbackSrc.trim() && fallbackSrc.trim() !== initialSrc
      ? fallbackSrc.trim()
      : null;

  const [activeSrc, setActiveSrc] = useState(initialSrc);
  const [shouldLoad, setShouldLoad] = useState(
    () => eager || loadedImageUrls.has(initialSrc)
  );
  const [loaded, setLoaded] = useState(() => loadedImageUrls.has(initialSrc));
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    const nextSrc = src.trim();
    setActiveSrc(nextSrc);
    setHasError(false);
    const alreadyCached = loadedImageUrls.has(nextSrc);
    setLoaded(alreadyCached);
    if (eager || alreadyCached) {
      setShouldLoad(true);
    } else {
      setShouldLoad(false);
    }
  }, [src, eager]);

  useEffect(() => {
    if (shouldLoad) return;
    const node = containerRef.current;
    if (!node) return;

    if (typeof IntersectionObserver === 'undefined') {
      setShouldLoad(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setShouldLoad(true);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [shouldLoad, rootMargin]);

  const handleLoad = () => {
    loadedImageUrls.add(activeSrc);
    setLoaded(true);
  };

  const handleError = () => {
    if (resolvedFallback && activeSrc !== resolvedFallback) {
      setActiveSrc(resolvedFallback);
      setLoaded(loadedImageUrls.has(resolvedFallback));
      return;
    }
    setHasError(true);
    setLoaded(true);
    onFatalError?.();
  };

  return (
    <div ref={containerRef} className={containerClassName}>
      {!loaded && !hasError && (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[#ECEEF1] animate-pulse"
        />
      )}

      {hasError ? (
        <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-[#6B7280]">
          <ImageOff className="w-6 h-6" />
          <span className="text-xs">{errorLabel}</span>
        </div>
      ) : (
        shouldLoad && (
          <img
            src={activeSrc}
            alt={alt}
            width={width}
            height={height}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={eager ? 'high' : 'auto'}
            referrerPolicy="no-referrer"
            onLoad={handleLoad}
            onError={handleError}
            className={`${className} transition-opacity duration-200 ${
              loaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )
      )}
    </div>
  );
}
