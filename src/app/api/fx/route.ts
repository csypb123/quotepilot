export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SOURCES = [
  {
    url: 'https://open.er-api.com/v6/latest/USD',
    extract: (body: Record<string, unknown>) => {
      const rates = body?.rates as Record<string, number> | undefined;
      return rates?.CNY ? { CNY: rates.CNY, EUR: rates.EUR, GBP: rates.GBP } : null;
    },
    updatedAt: (body: Record<string, unknown>) => (body?.time_last_update_utc as string) || '',
  },
  {
    url: 'https://api.exchangerate-api.com/v4/latest/USD',
    extract: (body: Record<string, unknown>) => {
      const rates = body?.rates as Record<string, number> | undefined;
      return rates?.CNY ? { CNY: rates.CNY, EUR: rates.EUR, GBP: rates.GBP } : null;
    },
    updatedAt: (body: Record<string, unknown>) => (body?.date as string) || '',
  },
];

// Locked fixture (fallback)
const LOCKED = {
  rate: 7.18,
  source: 'locked-fixture',
  snapshotAt: '2026-11-14 18:00',
};

function formatShanghai(d: Date): string {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find(p => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

interface Attempt {
  url: string;
  status: number;
  error?: string;
}

export async function GET() {
  const attempts: Attempt[] = [];

  for (const src of SOURCES) {
    const start = Date.now();
    try {
      const res = await fetch(src.url, {
        signal: AbortSignal.timeout(4000),
        cache: 'no-store',
      });
      const latencyMs = Date.now() - start;

      if (!res.ok) {
        attempts.push({ url: src.url, status: res.status });
        continue;
      }

      const body = await res.json();
      const rates = src.extract(body);

      if (!rates) {
        attempts.push({ url: src.url, status: res.status, error: 'rates.CNY not found' });
        continue;
      }

      const host = new URL(src.url).hostname;
      return Response.json({
        ok: true,
        rate: rates.CNY,
        rates: { EUR: rates.EUR, GBP: rates.GBP },
        source: host,
        sourceUrl: src.url,
        fetchedAt: formatShanghai(new Date()),
        providerUpdatedAt: src.updatedAt(body),
        latencyMs,
      });
    } catch (err: unknown) {
      const e = err as Error;
      attempts.push({ url: src.url, status: 0, error: `${e.name}: ${e.message}` });
    }
  }

  // All failed — return locked fixture, still 200
  return Response.json({
    ok: false,
    attempts,
    locked: {
      rate: LOCKED.rate,
      source: LOCKED.source,
      snapshotAt: LOCKED.snapshotAt,
    },
  });
}
