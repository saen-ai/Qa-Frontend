const paths = {
  back: 'M10 3 5 8l5 5', forward: 'm6 3 5 5-5 5', close: 'm4.5 4.5 7 7m0-7-7 7', add: 'M8 3v10M3 8h10',
  reload: 'M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5', check: 'm3 8.5 3.2 3.2L13 5', play: 'M5 3l8 5-8 5z',
  workflow: 'M2 2.5h5v4H2zM9 9.500h5v4H9zM4.500 6.500v5H9', runs: 'M8 2.200A5.800 5.800 0 1 0 13.800 8M8 4.800V8l2.200 1.400',
  suite: 'M2.500 4h7M2.500 8h7M2.500 12h4M10 11.500l1.800 1.800 3-3.600',
  settings: 'M2.500 5H8M12 5h1.500M2.500 11H4M8 11h5.500M10 3v4M6 9v4', aim: 'M8 1.500v4M8 10.500v4M1.500 8h4M10.500 8h4',
  grip: 'M6 4v.01M10 4v.01M6 8v.01M10 8v.01M6 12v.01M10 12v.01', undo: 'M3 6h6.500a3.500 3.500 0 0 1 0 7H6M5.500 3.500 3 6l2.500 2.500', down: 'm4 6 4 4 4-4'
}
export type IconName = keyof typeof paths
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={name === 'grip' ? 2.4 : 1.6} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  )
}
