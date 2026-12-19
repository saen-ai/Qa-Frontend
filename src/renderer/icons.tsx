const paths = {
  back: 'M10 3 5 8l5 5', forward: 'm6 3 5 5-5 5', close: 'm4.5 4.5 7 7m0-7-7 7', add: 'M8 3v10M3 8h10',
  reload: 'M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5'
}
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  )
}
