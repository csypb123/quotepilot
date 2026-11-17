import { NextResponse } from 'next/server';
import quoteCalc from '@/lib/quote_calc';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { sku, qty, destination, incoterm, currency, quoteDate } = body as {
      sku?: string;
      qty?: number;
      destination?: string;
      incoterm?: string;
      currency?: string;
      quoteDate?: string;
    };

    if (!sku || !qty || !destination || !incoterm) {
      return NextResponse.json(
        { success: false, error: { code: 'MISSING_PARAMS', message: '缺少必要参数' } },
        { status: 400 }
      );
    }

    const result = quoteCalc.calcQuote({
      sku,
      qty,
      destination,
      incoterm: incoterm || 'CIF',
      currency: currency || 'USD',
      quoteDate: quoteDate || new Date().toISOString().split('T')[0],
    });

    if (!result.success) {
      return NextResponse.json(result, { status: 200 });
    }

    // Generate reply draft
    const parsed = { company: body.company };
    const replyDraft = quoteCalc.generateReplyDraft(parsed, result.data);

    return NextResponse.json({
      ...result,
      replyDraft,
    });
  } catch {
    return NextResponse.json(
      { success: false, error: { code: 'QUOTE_ERROR', message: '算价失败' } },
      { status: 500 }
    );
  }
}
