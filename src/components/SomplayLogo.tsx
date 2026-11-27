interface SomplayLogoProps {
  compact?: boolean;
}

export function SomplayLogo({ compact = false }: SomplayLogoProps) {
  return (
    <div className="inline-flex items-center gap-2 select-none whitespace-nowrap shrink-0">
      <svg
        width="28"
        height="28"
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <path
          d="M12.5 5H31L27.5 11.5H15.5L13.5 15.2H25.5C28.4 15.2 29.8 17.8 28.4 20.5L24.5 27.8C23.5 29.7 21.5 31 19.3 31H5L8.5 24.5H20.3L22.3 20.8H10.5C7.6 20.8 6.2 18.2 7.6 15.5L11.5 8.2C12 7.2 12.2 6.1 12.5 5Z"
          fill="#D90429"
        />
      </svg>
      {!compact && (
        <span className="font-display text-[20px] font-extrabold italic tracking-tight leading-none">
          <span className="text-[#111827]">SOM</span>
          <span className="text-[#D90429]">PLAY</span>
        </span>
      )}
    </div>
  );
}
