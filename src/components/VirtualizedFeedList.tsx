import React, { memo, useCallback, useEffect, useRef, useState } from 'react';

interface VirtualizedFeedItemProps {
  itemId: string;
  isVirtualizable: boolean;
  onMeasure: (id: string, height: number) => void;
  measuredHeight: number | undefined;
  overscanPx: number;
  children: React.ReactNode;
}

const DEFAULT_OVERSCAN_PX = 2400;

const VirtualizedFeedItem = memo(function VirtualizedFeedItem({
  itemId,
  isVirtualizable,
  onMeasure,
  measuredHeight,
  overscanPx,
  children,
}: VirtualizedFeedItemProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [inWindow, setInWindow] = useState(true);
  const inWindowRef = useRef(inWindow);
  inWindowRef.current = inWindow;

  useEffect(() => {
    const node = wrapperRef.current;
    if (!node || !inWindow) return;

    const measure = () => {
      if (!inWindowRef.current) return;
      const height = node.offsetHeight;
      if (height > 0) {
        onMeasure(itemId, height);
      }
    };

    measure();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(node);
      return () => ro.disconnect();
    }
  }, [itemId, onMeasure, inWindow]);

  useEffect(() => {
    if (!isVirtualizable || !measuredHeight) {
      setInWindow(true);
      return;
    }

    const node = wrapperRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInWindow(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setInWindow(entry.isIntersecting);
        }
      },
      { rootMargin: `${overscanPx}px 0px ${overscanPx}px 0px` }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [isVirtualizable, measuredHeight, overscanPx]);

  const shouldRenderChildren = !isVirtualizable || !measuredHeight || inWindow;

  return (
    <div
      ref={wrapperRef}
      className="[content-visibility:auto] [contain-intrinsic-size:auto_340px]"
      style={
        !shouldRenderChildren && measuredHeight
          ? { height: `${measuredHeight}px` }
          : undefined
      }
    >
      {shouldRenderChildren ? children : null}
    </div>
  );
});

interface VirtualizedFeedListProps<T extends { id: string }> {
  items: T[];
  virtualizeThreshold?: number;
  overscanPx?: number;
  className?: string;
  renderItem: (item: T, index: number) => React.ReactNode;
}

export function VirtualizedFeedList<T extends { id: string }>({
  items,
  virtualizeThreshold = 24,
  overscanPx = DEFAULT_OVERSCAN_PX,
  className = 'space-y-3.5',
  renderItem,
}: VirtualizedFeedListProps<T>) {
  const heightMapRef = useRef<Map<string, number>>(new Map());
  const [, setVersion] = useState(0);
  const isVirtualizable = items.length > virtualizeThreshold;

  const handleMeasure = useCallback((id: string, height: number) => {
    const prev = heightMapRef.current.get(id);
    if (prev !== height) {
      heightMapRef.current.set(id, height);
      if (prev === undefined) {
        setVersion((v) => v + 1);
      }
    }
  }, []);

  return (
    <div className={className}>
      {items.map((item, index) => (
        <VirtualizedFeedItem
          key={item.id}
          itemId={item.id}
          isVirtualizable={isVirtualizable}
          onMeasure={handleMeasure}
          measuredHeight={heightMapRef.current.get(item.id)}
          overscanPx={overscanPx}
        >
          {renderItem(item, index)}
        </VirtualizedFeedItem>
      ))}
    </div>
  );
}
