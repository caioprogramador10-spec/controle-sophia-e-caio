// Ícones de traço único, 24x24, desenhados na cor do texto.
const PATHS = {
  gauge: 'M4 20a9 9 0 1 1 16 0M12 14l4-5M4 20h16', receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  income: 'M12 4v13M6 11l6 6 6-6M5 21h14', expense: 'M12 20V7M6 13l6-6 6 6M5 3h14', bank: 'M3 9l9-5 9 5M5 9v9M10 9v9M14 9v9M19 9v9M3 20h18',
  card: 'M3 6h18v12H3zM3 10h18M7 15h4', contract: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h6M9 17h4', repeat: 'M17 2l4 4-4 4M3 12V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 12v3a3 3 0 0 1-3 3H3',
  calendar: 'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4', chart: 'M4 20h16M7 16v-5M12 16V6M17 16v-8', bell: 'M6 17V11a6 6 0 1 1 12 0v6l2 2H4zM10 21h4',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0', sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5',
  moon: 'M20 14A8.5 8.5 0 0 1 10 4a8.5 8.5 0 1 0 10 10z', plus: 'M12 5v14M5 12h14', check: 'M5 12.5l4.5 4.5L19 7.5', x: 'M6 6l12 12M18 6L6 18',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2', alert: 'M12 4l9 16H3zM12 10v4M12 17v.5', ban: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM6 6l12 12',
  left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1', undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l5 5',
  swap: 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4', cash: 'M3 7h18v10H3zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6 10v4M18 10v4', wallet: 'M4 6h14v3M4 6v13h16V9H4M16 14h1',
  phone: 'M7 2h10v20H7zM11 18h2', piggy: 'M5 11a6 6 0 0 1 6-5h3l3-2v4l3 3v3l-3 1-1 4h-3v-2h-3v2H7l-1-4a5 5 0 0 1-1-4zM15 11v.5', pix: 'M12 3l9 9-9 9-9-9zM8 12h8',
  menu: 'M4 7h16M4 12h16M4 17h16', logout: 'M14 4H5v16h9M10 12h11M17 8l4 4-4 4', download: 'M12 4v11M7 11l5 5 5-5M4 20h16', pause: 'M8 5v14M16 5v14', play: 'M7 4l13 8-13 8z',
  archive: 'M3 5h18v4H3zM5 9v11h14V9M10 13h4', tag: 'M3 12V4h8l10 10-8 8zM8 8.5v.5', droplet: 'M12 3s7 7 7 12a7 7 0 0 1-14 0c0-5 7-12 7-12z', zap: 'M13 2L4 14h7l-1 8 9-12h-7z',
  wifi: 'M2 9a15 15 0 0 1 20 0M5.5 13a10 10 0 0 1 13 0M9 16.500a5 5 0 0 1 6 0M12 20v.5', home: 'M3 11l9-8 9 8M5 10v11h14V10M10 21v-6h4v6', building: 'M5 21V3h14v18M3 21h18M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2',
  flame: 'M12 2c1 5 6 7 6 12a6 6 0 0 1-12 0c0-3 2-4 3-7 1 1 2 2 2 3 1-2 1-5 1-8z', book: 'M4 4h7a2 2 0 0 1 1 2 2 2 0 0 1 1-2h7v15h-7l-1 1-1-1H4zM12 6v13', shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
  landmark: 'M3 9l9-5 9 5zM6 12v6M12 12v6M18 12v6M3 21h18', utensils: 'M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-3 1-4 5-4 9h4', car: 'M3 16v-4l3-6h12l3 6v4zM3 12h18M6 16v3M18 16v3', heart: 'M12 20S3 14 3 8.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 9 1.500C21 14 12 20 12 20z',
  smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 14a5 5 0 0 0 8 0M9 9v.5M15 9v.5', bag: 'M5 8h14l1 13H4zM9 8V6a3 3 0 0 1 6 0v2', briefcase: 'M3 8h18v12H3zM9 8V5h6v3M3 13h18', 'trending-up': 'M3 17l6-6 4 4 8-9M15 6h6v6',
  gear: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM8 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',
};
export const CATEGORY_ICONS = ['tag', 'home', 'building', 'droplet', 'zap', 'flame', 'wifi', 'phone', 'repeat', 'book', 'shield', 'landmark', 'utensils', 'bag', 'car', 'heart', 'smile', 'contract', 'wallet', 'briefcase', 'trending-up', 'piggy', 'cash'];
export const iconSvg = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[name] || PATHS.tag}"/></svg>`;
