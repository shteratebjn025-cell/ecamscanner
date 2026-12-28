import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement>;
const base = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export const CameraIcon = (p: P) => (<svg {...base} strokeWidth={2} {...p}><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" /><circle cx="12" cy="13" r="3" /></svg>);
export const UploadIcon = (p: P) => (<svg {...base} strokeWidth={2} {...p}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>);
export const DownloadIcon = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>);
export const FileIcon = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>);
export const FileLinesIcon = (p: P) => (<svg {...base} strokeWidth={2} {...p}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></svg>);
export const FileCheckIcon = (p: P) => (<svg {...base} strokeWidth={2} {...p}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><path d="m9 15 2 2 4-4" /></svg>);
export const ShieldIcon = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>);
export const ShieldCheckIcon = (p: P) => (<svg {...base} strokeWidth={2} {...p}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="m9 12 2 2 4-4" /></svg>);
export const BoltIcon = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" /></svg>);
export const LockIcon = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>);
export const CheckIcon = (p: P) => (<svg {...base} strokeWidth={2.5} {...p}><polyline points="20 6 9 17 4 12" /></svg>);
export const ArrowRightIcon = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></svg>);
export const PlayIcon = (p: P) => (<svg {...base} strokeWidth={2} {...p}><polygon points="6 3 20 12 6 21 6 3" /></svg>);
export const ChevronDownIcon = (p: P) => (<svg {...base} strokeWidth={2} {...p}><polyline points="6 9 12 15 18 9" /></svg>);
export const UsersIcon = (p: P) => (<svg {...base} strokeWidth={2} {...p}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>);
export const ViewfinderIcon = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><path d="M4 8V6a2 2 0 0 1 2-2h2" /><path d="M4 16v2a2 2 0 0 0 2 2h2" /><path d="M16 4h2a2 2 0 0 1 2 2v2" /><path d="M16 20h2a2 2 0 0 0 2-2v-2" /><line x1="7" y1="12" x2="17" y2="12" /></svg>);
