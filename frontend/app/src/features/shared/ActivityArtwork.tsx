import type { Activity } from '../../api/types';

type PackTheme =
  | 'object-recognition'
  | 'quantity-one-five'
  | 'daily-sequences'
  | 'everyday-communication'
  | 'social-greetings';

export function resolveActivityTheme(activity: Pick<Activity, 'id' | 'type'>): PackTheme {
  if (activity.id === 'quantity-one-five') return 'quantity-one-five';
  if (activity.id === 'daily-sequences' || activity.type === 'ORDER_STEPS') {
    return 'daily-sequences';
  }
  if (activity.id === 'everyday-communication' || activity.id === 'asas-komunikasi-ms') {
    return 'everyday-communication';
  }
  if (activity.id === 'social-greetings') return 'social-greetings';
  return 'object-recognition';
}

/** Theme-matched warm classroom illustrations for the 5 curriculum activity packs. */
export function ActivityCoverSvg({
  activity,
  variant = 'compact',
}: {
  activity: Pick<Activity, 'id' | 'type'>;
  variant?: 'compact' | 'cover';
}) {
  const theme = resolveActivityTheme(activity);
  const isCover = variant === 'cover';
  const width = isCover ? 168 : 48;
  const height = isCover ? 112 : 36;

  return (
    <svg
      className={`activity-theme-svg ${isCover ? 'activity-theme-svg--cover' : 'activity-theme-svg--compact'}`}
      data-activity-theme={theme}
      width={width}
      height={height}
      viewBox="0 0 144 96"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {theme === 'object-recognition' && (
        <>
          <rect x="8" y="8" width="128" height="80" rx="20" fill="#F8ECE0" />
          <circle cx="98" cy="46" r="28" fill="#F1D9C4" />
          {/* Open storybook */}
          <path
            d="M22 36C22 33.8 23.8 32 26 32H47C51 32 54 34 55 37C56 34 59 32 63 32H74C76.2 32 78 33.8 78 36V66C78 68.2 76.2 70 74 70H61C57.5 70 55 72 55 72C55 72 52.5 70 49 70H26C23.8 70 22 68.2 22 66V36Z"
            fill="#FFFBF5"
            stroke="#3D4F5C"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <path d="M55 37V71" stroke="#3D4F5C" strokeWidth="2.2" strokeLinecap="round" />
          <path
            d="M30 43H47M30 51H46M30 59H43"
            stroke="#C47952"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <rect x="61" y="42" width="11" height="10" rx="2.5" fill="#E3B27E" />
          <path d="M61 59H71" stroke="#7A8F9B" strokeWidth="2.4" strokeLinecap="round" />
          {/* Warm terracotta cup */}
          <path
            d="M93 25C93 22 95.5 21 95.5 18M103 25C103 22 105.5 21 105.5 18"
            stroke="#C26543"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path
            d="M84 34H113V56C113 64 106.8 70 98.5 70C90.2 70 84 64 84 56V34Z"
            fill="#C26543"
            stroke="#3D4F5C"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <path
            d="M113 40H118.5C122.6 40 126 43.4 126 47.5C126 51.6 122.6 55 118.5 55H113"
            stroke="#3D4F5C"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path d="M90 42V55" stroke="#F6D5BD" strokeWidth="2.4" strokeLinecap="round" />
          {/* Wooden spoon resting in front */}
          <ellipse
            cx="75"
            cy="77"
            rx="10"
            ry="5.5"
            fill="#E2A464"
            stroke="#3D4F5C"
            strokeWidth="2.2"
          />
          <path d="M85 77H116" stroke="#3D4F5C" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M86 77H115" stroke="#E2A464" strokeWidth="1.4" strokeLinecap="round" />
        </>
      )}

      {theme === 'quantity-one-five' && (
        <>
          <rect x="8" y="8" width="128" height="80" rx="20" fill="#ECF3EC" />
          {/* Wooden number blocks 1, 2, 3 */}
          <rect
            x="22"
            y="24"
            width="28"
            height="32"
            rx="8"
            fill="#C26543"
            stroke="#3D4F5C"
            strokeWidth="2.4"
          />
          <path
            d="M36 33V48M33 36L36 33"
            stroke="#FFFBF5"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="58"
            y="18"
            width="28"
            height="38"
            rx="8"
            fill="#E3A456"
            stroke="#3D4F5C"
            strokeWidth="2.4"
          />
          <path
            d="M67 31C67 28.5 69.2 27 72 27C74.8 27 77 28.6 77 31.2C77 34.4 72 36.2 67 42.5H77.5"
            stroke="#FFFBF5"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="94"
            y="24"
            width="28"
            height="32"
            rx="8"
            fill="#548477"
            stroke="#3D4F5C"
            strokeWidth="2.4"
          />
          <path
            d="M103 33.5C103.8 32 105.7 31 108 31C110.8 31 112.5 32.5 112.5 34.5C112.5 36.5 110.8 37.8 108 38.2C111.1 38.6 113 40.2 113 42.6C113 45.2 110.8 47 107.7 47C105.3 47 103.5 46 102.6 44.6"
            stroke="#FFFBF5"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Tactile abacus row with 5 counting beads */}
          <path d="M24 72H120" stroke="#3D4F5C" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="34" cy="72" r="6" fill="#C26543" stroke="#3D4F5C" strokeWidth="2.2" />
          <circle cx="53" cy="72" r="6" fill="#E3A456" stroke="#3D4F5C" strokeWidth="2.2" />
          <circle cx="72" cy="72" r="6" fill="#548477" stroke="#3D4F5C" strokeWidth="2.2" />
          <circle cx="91" cy="72" r="6" fill="#6A8CA0" stroke="#3D4F5C" strokeWidth="2.2" />
          <circle cx="110" cy="72" r="6" fill="#D57D5A" stroke="#3D4F5C" strokeWidth="2.2" />
        </>
      )}

      {theme === 'daily-sequences' && (
        <>
          <rect x="8" y="8" width="128" height="80" rx="20" fill="#FCF0DE" />
          {/* Warm morning sunrise */}
          <path
            d="M72 15V20M54 20L57.5 23.5M90 20L86.5 23.5M45 33H50M94 33H99"
            stroke="#D78042"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M55 37C55 27.6 62.6 20 72 20C81.4 20 89 27.6 89 37H55Z"
            fill="#E79C50"
            stroke="#3D4F5C"
            strokeWidth="2.3"
            strokeLinejoin="round"
          />
          <path d="M36 37H108" stroke="#3D4F5C" strokeWidth="2.2" strokeLinecap="round" />
          {/* 3 connected step tiles: Wash hands -> Pack bag -> Snack */}
          <rect
            x="18"
            y="47"
            width="28"
            height="30"
            rx="8"
            fill="#FFFBF5"
            stroke="#3D4F5C"
            strokeWidth="2.2"
          />
          <path
            d="M32 54C32 54 26 60.5 26 64.5C26 67.8 28.7 70.5 32 70.5C35.3 70.5 38 67.8 38 64.5C38 60.5 32 54 32 54Z"
            fill="#6FA1B7"
            stroke="#3D4F5C"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M49 62H55M53 59L56 62L53 65"
            stroke="#C26543"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="58"
            y="47"
            width="28"
            height="30"
            rx="8"
            fill="#FFFBF5"
            stroke="#3D4F5C"
            strokeWidth="2.2"
          />
          <rect
            x="65"
            y="55"
            width="14"
            height="15"
            rx="4"
            fill="#C26543"
            stroke="#3D4F5C"
            strokeWidth="2"
          />
          <path
            d="M69 55V53C69 51.8 70 51 72 51C74 51 75 51.8 75 53V55"
            stroke="#3D4F5C"
            strokeWidth="2"
          />
          <path
            d="M89 62H95M93 59L96 62L93 65"
            stroke="#C26543"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="98"
            y="47"
            width="28"
            height="30"
            rx="8"
            fill="#FFFBF5"
            stroke="#3D4F5C"
            strokeWidth="2.2"
          />
          <circle cx="112" cy="64" r="6.5" fill="#73A36B" stroke="#3D4F5C" strokeWidth="2" />
          <path
            d="M112 57.5V54M112 55.5L116 53.5"
            stroke="#3D4F5C"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      )}

      {theme === 'everyday-communication' && (
        <>
          <rect x="8" y="8" width="128" height="80" rx="20" fill="#EBF2F6" />
          {/* Left primary speech bubble with water-drop / need symbol */}
          <path
            d="M22 30C22 23.4 27.4 18 34 18H74C80.6 18 86 23.4 86 30V48C86 54.6 80.6 60 74 60H44L31 70V60H34C27.4 60 22 54.6 22 48V30Z"
            fill="#C26543"
            stroke="#3D4F5C"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <path
            d="M44 30C44 30 37 37.5 37 42.2C37 46 40.1 49 44 49C47.9 49 51 46 51 42.2C51 37.5 44 30 44 30Z"
            fill="#FFFBF5"
          />
          <path d="M58 35H75M58 43H71" stroke="#F9DEC9" strokeWidth="2.8" strokeLinecap="round" />
          {/* Right response speech bubble with warm heart */}
          <path
            d="M66 44C66 37.9 70.9 33 77 33H112C118.1 33 123 37.9 123 44V59C123 65.1 118.1 70 112 70H111V79L99 70H77C70.9 70 66 65.1 66 59V44Z"
            fill="#FFFBF5"
            stroke="#3D4F5C"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <path
            d="M94.5 60C94.5 60 84 53.6 84 47.2C84 44.1 86.4 42 89.2 42C91.5 42 93.4 43.3 94.5 45.2C95.6 43.3 97.5 42 99.8 42C102.6 42 105 44.1 105 47.2C105 53.6 94.5 60 94.5 60Z"
            fill="#548477"
            stroke="#3D4F5C"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </>
      )}

      {theme === 'social-greetings' && (
        <>
          <rect x="8" y="8" width="128" height="80" rx="20" fill="#F9EAE2" />
          {/* Warm greeting arc & heart */}
          <path
            d="M46 27C55 18 89 18 98 27"
            stroke="#D98B5F"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeDasharray="4 5"
          />
          <path
            d="M72 34C72 34 64.5 29.2 64.5 24.8C64.5 22.6 66.2 21 68.2 21C69.8 21 71.1 22 72 23.4C72.9 22 74.2 21 75.8 21C77.8 21 79.5 22.6 79.5 24.8C79.5 29.2 72 34 72 34Z"
            fill="#C26543"
            stroke="#3D4F5C"
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
          {/* Left smiling friend waving */}
          <circle cx="44" cy="45" r="12" fill="#F6D1AE" stroke="#3D4F5C" strokeWidth="2.3" />
          <circle cx="40.5" cy="43.5" r="1.4" fill="#3D4F5C" />
          <circle cx="47.5" cy="43.5" r="1.4" fill="#3D4F5C" />
          <path
            d="M40.5 48.5C42 50.5 46 50.5 47.5 48.5"
            stroke="#3D4F5C"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M27 77C27 65.5 34.5 59 44 59C53.5 59 61 65.5 61 77"
            fill="#548477"
            stroke="#3D4F5C"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          {/* Waving hand */}
          <path d="M57 62L64 51" stroke="#3D4F5C" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="65.5" cy="48.5" r="4.2" fill="#F6D1AE" stroke="#3D4F5C" strokeWidth="2" />
          {/* Right smiling friend waving back */}
          <circle cx="100" cy="45" r="12" fill="#E8B98D" stroke="#3D4F5C" strokeWidth="2.3" />
          <circle cx="96.5" cy="43.5" r="1.4" fill="#3D4F5C" />
          <circle cx="103.5" cy="43.5" r="1.4" fill="#3D4F5C" />
          <path
            d="M96.5 48.5C98 50.5 102 50.5 103.5 48.5"
            stroke="#3D4F5C"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M83 77C83 65.5 90.5 59 100 59C109.5 59 117 65.5 117 77"
            fill="#E3A456"
            stroke="#3D4F5C"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <path d="M87 62L80 51" stroke="#3D4F5C" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="78.5" cy="48.5" r="4.2" fill="#E8B98D" stroke="#3D4F5C" strokeWidth="2" />
        </>
      )}
    </svg>
  );
}
