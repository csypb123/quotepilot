export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const URLS = [
  'https://api.frankfurter.app/latest?from=USD&to=CNY',
  'https://open.er-api.com/v6/latest/USD',
  'https://api.exchangerate-api.com/v4/latest/USD',
];

interface ProbeResult {
  url: string;
  ok: boolean;
  status: number;
  body?: string;
  error?: string;
}

async function probe(url: string): Promise<ProbeResult> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      cache: 'no-store',
    });
    const text = await res.text();
    return {
      url,
      ok: res.ok,
      status: res.status,
      body: text.slice(0, 300),
    };
  } catch (err: unknown) {
    const e = err as Error;
    return {
      url,
      ok: false,
      status: 0,
      error: `${e.name}: ${e.message}`,
    };
  }
}

export async function GET() {
  const results: ProbeResult[] = [];
  for (const url of URLS) {
    results.push(await probe(url));
  }
  return Response.json({ results });
}
