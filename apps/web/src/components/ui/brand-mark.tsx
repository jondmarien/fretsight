/** Three strings and a fretting finger. */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="var(--now)" />
      <path d="M7 8.5h18M7 16h18M7 23.5h18" stroke="var(--on-now)" strokeWidth="1.6" />
      <circle cx="13" cy="16" r="4.6" fill="var(--on-now)" />
    </svg>
  );
}
