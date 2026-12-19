interface SomplayLogoProps {
  compact?: boolean;
}

export function SomplayLogo({ compact = false }: SomplayLogoProps) {
  return (
    <div className="inline-flex items-center gap-2 select-none whitespace-nowrap shrink-0">
      <img
        src="/somplay-logo-mark.png"
        alt={compact ? 'SOMPLAY' : ''}
        aria-hidden={compact ? undefined : true}
        width={28}
        height={28}
        decoding="async"
        draggable={false}
        className="w-7 h-7 object-contain shrink-0 mix-blend-multiply"
      />
      {!compact && (
        <span className="font-display text-[20px] font-extrabold italic tracking-tight leading-none">
          <span className="text-[#111827]">SOM</span>
          <span className="text-[#D90429]">PLAY</span>
        </span>
      )}
    </div>
  );
}
