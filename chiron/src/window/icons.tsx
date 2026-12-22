const PATHS = {
  fold: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  pen: '<path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/><path d="M18.4 2.9a2 2 0 0 1 2.8 2.8L12.5 14.4 9 15l.6-3.5z"/>',
  find: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  guess: '<path d="m12 14 4-4"/><path d="M3.3 19a10 10 0 1 1 17.4 0"/>',
  photo:
    '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="m4 18 5-4 3 2.5 4-4.5 5 5"/>',
  x: '<path d="m7 7 10 10M17 7 7 17"/>',
  bulb: '<path d="M9 18h6M10 21h4M8.5 14.5a6 6 0 1 1 7 0c-.6.5-1 1.2-1 2v.5h-5v-.5c0-.8-.4-1.5-1-2z"/>',
};
export const Icon = ({ of, size = 16 }: { of: keyof typeof PATHS; size?: number }) => (
  <svg
    className="ic"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={size < 16 ? 2.2 : 1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    dangerouslySetInnerHTML={{ __html: PATHS[of] }}
  />
);
