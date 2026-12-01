export type SeoStyle = 'story' | 'viral' | 'clean';

export const DEFAULT_SEO_HASHTAGS = '#reels #reelsfb #alurcerita #dramaseru #clips #fyp #viral';

const STOP_TAIL_WORDS = new Set([
  'dan',
  'yang',
  'di',
  'ke',
  'dari',
  'dengan',
  'untuk',
  'pada',
  'atau',
  'karena',
  'dia',
  'ia',
  'itu',
  'ini',
  'ternyata',
]);

function toTitleCase(input: string): string {
  return input
    .split(/\s+/)
    .filter(Boolean)
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && (lower === 'dan' || lower === 'di' || lower === 'ke' || lower === 'dari' || lower === 'dengan')) {
        return lower;
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

/**
 * Cleans noisy Facebook metadata titles (e.g. "212 rb tayangan · 4 rb tanggapan | Wanita membasmi...")
 * into a concise, punchy SEO base title.
 */
export function extractCleanBaseTitle(rawTitle?: string): string {
  if (!rawTitle || !rawTitle.trim()) {
    return 'Video Reels Pilihan';
  }

  let cleaned = rawTitle.trim();

  // Remove Facebook view/reaction prefix before "|"
  if (cleaned.includes('|')) {
    const parts = cleaned.split('|').map((p) => p.trim()).filter(Boolean);
    const nonStatsPart = parts.find(
      (p) => !/(\btayangan\b|\btanggapan\b|\bviews?\b|\breactions?\b|\bditonton\b|\blikes?\b)/i.test(p)
    );
    if (nonStatsPart) {
      cleaned = nonStatsPart;
    } else if (parts.length > 1) {
      cleaned = parts[parts.length - 1];
    }
  }

  // Strip hashtags, URLs, and extra punctuation
  cleaned = cleaned
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/#\S+/g, '')
    .replace(/[|•·]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // If Facebook truncated the title mid-word (e.g. "istri pembunuh b"), drop trailing 1-2 char fragment
  const words = cleaned.split(' ').filter(Boolean);
  if (words.length > 3) {
    const last = words[words.length - 1];
    if (last.length <= 2 && !/^\d+$/.test(last)) {
      words.pop();
    }
  }

  // Keep a punchy 4-6 word SEO hook (before comma if very long)
  const joined = words.join(' ');
  const beforeComma = joined.split(',')[0].trim();
  let hookWords = (beforeComma.split(' ').length >= 3 ? beforeComma : joined).split(' ').slice(0, 6);

  while (hookWords.length > 2 && STOP_TAIL_WORDS.has(hookWords[hookWords.length - 1].toLowerCase())) {
    hookWords.pop();
  }

  const finalHook = toTitleCase(hookWords.join(' ').replace(/[^\p{L}\p{N}\s-]/gu, '').trim());
  return finalHook || 'Video Reels Pilihan';
}

export function slugifyFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);
  return slug || 'reelskut-video';
}

export interface GeneratedSeoOutput {
  title: string;
  hashtags: string;
  fullText: string;
  filename: string;
}

export function buildSegmentSeoTitle(params: {
  baseTitle: string;
  partIndex: number;
  totalParts: number;
  style: SeoStyle;
  hashtags?: string;
}): GeneratedSeoOutput {
  const cleanBase = params.baseTitle.trim() || 'Video Reels Pilihan';
  const partStr = `Part ${String(params.partIndex).padStart(2, '0')}`;
  const isFinal = params.totalParts > 1 && params.partIndex === params.totalParts;

  let title = `${cleanBase} ${partStr}`;

  if (params.style === 'story') {
    if (isFinal) {
      title = `${cleanBase} ${partStr} (Tamat) — Akhir Cerita Tak Terduga!`;
    } else if (params.partIndex === 1) {
      title = `${cleanBase} ${partStr} — Awal Mula Aksi Seru!`;
    } else if (params.partIndex % 2 === 0) {
      title = `${cleanBase} ${partStr} — Ketegangan Makin Memuncak!`;
    } else {
      title = `${cleanBase} ${partStr} — Kejutan Baru Terungkap!`;
    }
  } else if (params.style === 'viral') {
    if (isFinal) {
      title = `${cleanBase} ${partStr} (Ending) | Tonton Sampai Habis!`;
    } else if (params.partIndex === 1) {
      title = `${cleanBase} ${partStr} | Wajib Nonton Awalnya!`;
    } else {
      title = `${cleanBase} ${partStr} | Bagian Paling Seru!`;
    }
  } else {
    title = isFinal ? `${cleanBase} ${partStr} (Tamat)` : `${cleanBase} ${partStr}`;
  }

  const cleanTags = (params.hashtags ?? DEFAULT_SEO_HASHTAGS).trim();
  const fullText = cleanTags ? `${title}\n\n${cleanTags}` : title;
  const filename = `${slugifyFilename(`${cleanBase} ${partStr}`)}.mp4`;

  return {
    title,
    hashtags: cleanTags,
    fullText,
    filename,
  };
}
