import Decimal from 'decimal.js';

const ISO_CURRENCIES = new Set([
  'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'CHF', 'INR', 'SGD', 'SEK', 'NOK', 'DKK', 'NZD', 'MXN', 'BRL',
]);

const SYMBOL_TO_CURRENCY: Record<string, string> = {
  '$': 'USD',
  'US$': 'USD',
  '€': 'EUR',
  '£': 'GBP',
  '¥': 'JPY',
  '₹': 'INR',
  'CHF': 'CHF',
};

const MONTH_MAP: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

export function normalizeDecimalString(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;

  // Strip currency symbols and whitespace
  let cleaned = text.replace(/[$€£¥₹\s]/g, '').replace(/^(USD|EUR|GBP|CAD|AUD|INR|CHF)/i, '').trim();
  if (!cleaned) return null;

  // Handle parentheses negative notation e.g. (120.50)
  let negative = false;
  if (/^\(.+\)$/.test(cleaned)) {
    negative = true;
    cleaned = cleaned.slice(1, -1);
  }

  // European format: 1.250,50 or 250,50
  if (/^\d{1,3}(\.\d{3})*,\d{1,4}$/.test(cleaned) || /^\d+,\d{1,4}$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else {
    // US/standard format: 1,250.50
    cleaned = cleaned.replace(/,/g, '');
  }

  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
    return null;
  }

  try {
    const dec = new Decimal(cleaned);
    const signed = negative ? dec.neg() : dec;
    return signed.toFixed(2);
  } catch {
    return null;
  }
}

export function normalizeQuantityString(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw).trim().replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  try {
    return new Decimal(cleaned).toString();
  } catch {
    return null;
  }
}

export function normalizeIsoDate(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return validateCalendarDate(Number(y), Number(m), Number(d));
  }

  // DD.MM.YYYY (European)
  const euDotMatch = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
  if (euDotMatch) {
    const [, d, m, y] = euDotMatch;
    return validateCalendarDate(Number(y), Number(m), Number(d));
  }

  // MM/DD/YYYY or DD/MM/YYYY (disambiguate when one > 12; default US MM/DD/YYYY when <= 12)
  const slashMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    if (a > 12) {
      return validateCalendarDate(y, b, a);
    }
    return validateCalendarDate(y, a, b);
  }

  // "March 15, 2026" or "15 Mar 2026"
  const wordFirst = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(text);
  if (wordFirst) {
    const month = MONTH_MAP[wordFirst[1].toLowerCase()];
    if (month) {
      return validateCalendarDate(Number(wordFirst[3]), Number(month), Number(wordFirst[2]));
    }
  }

  const dayFirst = /^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})$/.exec(text);
  if (dayFirst) {
    const month = MONTH_MAP[dayFirst[2].toLowerCase()];
    if (month) {
      return validateCalendarDate(Number(dayFirst[3]), Number(month), Number(dayFirst[1]));
    }
  }

  return null;
}

function validateCalendarDate(year: number, month: number, day: number): string | null {
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function normalizeCurrencyCode(raw: unknown, contextText = ''): string | null {
  const candidates = [String(raw ?? '').trim(), contextText];
  for (const cand of candidates) {
    if (!cand) continue;
    const upper = cand.toUpperCase();
    for (const code of ISO_CURRENCIES) {
      if (new RegExp(`\\b${code}\\b`).test(upper)) {
        return code;
      }
    }
    for (const [sym, code] of Object.entries(SYMBOL_TO_CURRENCY)) {
      if (cand.includes(sym)) {
        return code;
      }
    }
  }
  return null;
}

export function isValidIsoCurrency(code: string | null | undefined): boolean {
  return Boolean(code && ISO_CURRENCIES.has(code.toUpperCase()));
}
