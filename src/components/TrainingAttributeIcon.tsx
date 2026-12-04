import type { TrainingIconKey } from '../types/database';

interface TrainingAttributeIconProps {
  iconKey: TrainingIconKey;
  className?: string;
}

export function TrainingAttributeIcon({
  iconKey,
  className = 'w-7 h-7',
}: TrainingAttributeIconProps) {
  switch (iconKey) {
    case 'shooting':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <circle
            cx="12"
            cy="12"
            r="7.4"
            stroke="currentColor"
            strokeWidth="2"
          />
          <circle
            cx="12"
            cy="12"
            r="2.4"
            stroke="currentColor"
            strokeWidth="1.9"
          />
          <path
            d="M12 2.2v4.6M12 17.2v4.6M2.2 12h4.6M17.2 12h4.6"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'passing':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <circle
            cx="12"
            cy="12"
            r="8.8"
            stroke="currentColor"
            strokeWidth="1.8"
          />
          <polygon
            points="12,8.1 15.6,10.7 14.2,14.9 9.8,14.9 8.4,10.7"
            fill="currentColor"
          />
          <path
            d="M12 3.3v4.8M20.2 9.4l-4.6 1.3M17.2 19l-3-4.1M6.8 19l3-4.1M3.8 9.4l4.6 1.3"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <polygon points="12,3.1 14.3,4.3 9.7,4.3" fill="currentColor" />
          <polygon points="20.6,9.3 19.6,11.9 18.2,7.8" fill="currentColor" />
          <polygon points="3.4,9.3 5.8,7.8 4.4,11.9" fill="currentColor" />
          <polygon points="17.5,19.2 14.8,19.8 18.6,16.8" fill="currentColor" />
          <polygon points="6.5,19.2 5.4,16.8 9.2,19.8" fill="currentColor" />
        </svg>
      );

    case 'dribbling':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <path
            d="M11.35 4.4a.75.75 0 0 1 1.3 0l7.75 13.8a.75.75 0 0 1-.65 1.12H4.25a.75.75 0 0 1-.65-1.12l7.75-13.8Z"
            fill="currentColor"
          />
        </svg>
      );

    case 'dexterity':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <path
            d="M5.5 18.6 17.6 13.7 6.2 10.1 17.9 5.7"
            stroke="currentColor"
            strokeWidth="2.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M14.1 4.1 18.8 5.4 16.4 9.5"
            stroke="currentColor"
            strokeWidth="2.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'lower_body':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <path
            d="M1.5 15.5C1.5 14.5 2.2 14.2 3.4 14.3C4.5 14.4 5.3 14 6.3 13.3L7.4 12.6L6.4 11.9L7.3 11.1L8.6 11.9L9 11.5L7.9 10.6L8.9 9.8L10.2 10.6L10.6 10.2L9.4 9.2L10.4 8.4L11.7 9.2L12.1 8.8L11 7.8L12 7L13.3 7.7C13.7 6.2 14.3 4.8 15.2 4.8C16.1 4.8 16.4 5.8 16.5 6.9C16.6 8 17.2 8.3 18 8.3C18.8 8.3 19.3 7.3 19.7 6.3C20 5.8 20.6 5.8 21.1 6.4C21.9 7.5 22.5 9.6 22.4 11.6C22.3 12.7 21.6 13.2 20.5 13.5C17.8 14.2 14.8 15.1 11.8 16.2C8.8 17.1 4.8 17.2 2.2 16.5C1.7 16.3 1.5 15.9 1.5 15.5Z"
            fill="currentColor"
          />
          <path
            d="M2.6 17.1C5.4 17.6 8.8 17.5 11.8 16.7C14.8 15.7 17.8 14.7 21.1 13.9L21.2 14.4L20.7 14.5L20.4 15.4C20.2 15.7 19.6 15.7 19.4 15.4L19.2 14.8L18.4 15L18.1 16C17.9 16.3 17.3 16.3 17.1 16L16.8 15.5C15.1 16 13.5 16.7 12 17.2L11.8 18.4C11.6 18.8 10.9 18.8 10.7 18.4L10.4 17.5L9 17.8L8.6 18.9C8.4 19.3 7.6 19.3 7.4 18.9L7 17.9L5.4 17.9L5 18.9C4.8 19.3 4 19.3 3.8 18.9L3.4 17.7L2.6 17.1Z"
            fill="currentColor"
          />
        </svg>
      );

    case 'aerial':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <path
            d="M5.2 11.4 12 4.9l6.8 6.5"
            stroke="currentColor"
            strokeWidth="2.7"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          <path
            d="M5.2 18.4 12 11.9l6.8 6.5"
            stroke="currentColor"
            strokeWidth="2.7"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
        </svg>
      );

    case 'defending':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <path
            d="M12 3.3 5 6.1v5.6c0 4.6 2.9 8 7 9.1 4.1-1.1 7-4.5 7-9.1V6.1L12 3.3Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M12 3.3 19 6.1v5.6c0 4.6-2.9 8-7 9.1V3.3Z"
            fill="currentColor"
          />
        </svg>
      );

    case 'gk1':
    case 'gk2':
    case 'gk3': {
      const label = iconKey === 'gk1' ? '1' : iconKey === 'gk2' ? '2' : '3';
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <path
            d="M6.4 12.7c-.7-.3-1.4.2-1.4 1 0 1.4.8 3.2 2.2 4.3.7.5 1.3 1.2 1.3 2v.8c0 .4.3.7.7.7h5.9c.4 0 .7-.3.7-.7v-.8c0-.9.5-1.7 1.2-2.4 1-.9 1.6-2.4 1.6-4.1V8.1c0-.6-.5-1.1-1-1.1-.6 0-1 .5-1 1.1v3.2h-.7V5.4c0-.6-.4-1.1-1-1.1-.6 0-1 .5-1 1.1v5.7h-.7V4.3c0-.6-.5-1.1-1-1.1-.6 0-1 .5-1 1.1v6.8h-.7V5.5c0-.6-.5-1.1-1-1.1-.6 0-1 .5-1 1.1v6.8l-1.9-.6c-.5-.2-.9-.1-1.2 1Z"
            fill="currentColor"
          />
          <text
            x="12.1"
            y="17.8"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="6.7"
            fontWeight="800"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            {label}
          </text>
        </svg>
      );
    }
  }
}
