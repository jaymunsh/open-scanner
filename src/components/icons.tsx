// 앱 안 아이콘: 24px 격자, 선 굵기 1.8로 통일한 SVG. 글자 라벨과 같이 쓴다.
const P = {
  photo: <><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><circle cx="9" cy="10" r="1.8" /><path d="m21 15.5-4.8-4.8L7 19.5" /></>,
  library: <><path d="M4 8.5V18a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 18V8.5" /><path d="M3 4.5h18v4H3z" /><path d="M10 12.5h4" /></>,
  flash: <path d="M13 2.5 5 13.5h6l-1 8 8-11h-6z" />,
  layers: <><path d="m12 3 9 4.5-9 4.5-9-4.5z" /><path d="m3 12 9 4.5 9-4.5" /><path d="m3 16.5 9 4.5 9-4.5" /></>,
  auto: <><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" /><path d="m9 15 3-7 3 7M10 13h4" /></>,
  crop: <><path d="M6 2.5V16a2 2 0 0 0 2 2h13.5" /><path d="M2.5 6H16a2 2 0 0 1 2 2v13.5" /></>,
  rotate: <><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>,
  filter: <><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5v17" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" /></>,
  left: <path d="m14.5 6-6 6 6 6" />,
  right: <path d="m9.5 6 6 6-6 6" />,
  trash: <><path d="M4 6.5h16M9.5 6.5V4.5h5v2M6 6.5l1 13h10l1-13" /><path d="M10 10.5v5.5M14 10.5v5.5" /></>,
  share: <><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" /><path d="M5 11.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-7.5" /></>,
  download: <><path d="M12 3.5v11.5M7.5 10.5 12 15l4.5-4.5" /><path d="M4 16.5V19a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-2.5" /></>,
  pc: <><rect x="2.5" y="4" width="19" height="12.5" rx="1.5" /><path d="M8.5 20.5h7M12 16.5v4" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></>,
  pencil: <><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17z" /></>,
  doc: <><path d="M6 2.5h8l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V4a1.5 1.5 0 0 1 1-1.5z" /><path d="M14 2.5V7.5h5M8.5 12.5h7M8.5 16h5" /></>,
  book: <><path d="M12 6.5C10 5 7 4.5 3 4.5v13c4 0 7 .5 9 2 2-1.5 5-2 9-2v-13c-4 0-7 .5-9 2z" /><path d="M12 6.5v13" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  merge: <><rect x="3" y="3.5" width="8" height="10" rx="1.2" /><rect x="13" y="3.5" width="8" height="10" rx="1.2" /><path d="M7 16.5 12 20.5l5-4M12 13.5v7" /></>,
  select: <><rect x="3.5" y="3.5" width="17" height="17" rx="3" /><path d="m8 12.3 2.8 2.8L16.3 9.5" /></>,
  down: <path d="m6 9.5 6 6 6-6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  more: <><circle cx="5.5" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="18.5" cy="12" r="1.3" fill="currentColor" stroke="none" /></>,
  folder: <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.4l2 2.5h8.6A1.5 1.5 0 0 1 21 10v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z" />,
  move: <><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.4l2 2.5h8.6A1.5 1.5 0 0 1 21 10v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z" /><path d="M9 14h6m-2.5-2.5L15 14l-2.5 2.5" /></>,
  camera: <><path d="M4.5 7.5h3L9 5h6l1.5 2.5h3A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18V9a1.5 1.5 0 0 1 1.5-1.5z" /><circle cx="12" cy="13.2" r="3.4" /></>,
  settings: <><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></>,
};

export type IconName = keyof typeof P;

export function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {P[name]}
    </svg>
  );
}
