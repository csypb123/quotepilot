import { NextResponse } from 'next/server';
import quoteCalc from '@/lib/quote_calc';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { text, sampleId } = body as { text?: string; sampleId?: string };

    // Sample flow: return pre-built parse result
    if (sampleId && quoteCalc.sampleInquiries[sampleId as keyof typeof quoteCalc.sampleInquiries]) {
      const sample = quoteCalc.sampleInquiries[sampleId as keyof typeof quoteCalc.sampleInquiries];
      return NextResponse.json({
        success: true,
        isSample: true,
        ...sample.parseResult,
      });
    }

    // Free text flow: rule-based parse
    const result = quoteCalc.parseInquiry(text || '');
    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }

    return NextResponse.json({
      success: true,
      isSample: false,
      parsed: result.parsed,
      isAmbiguous: result.isAmbiguous,
      candidates: result.candidates || [],
      questions: result.questions || [],
    });
  } catch {
    return NextResponse.json(
      { success: false, error: { code: 'PARSE_ERROR', message: '解析失败，请检查输入' } },
      { status: 500 }
    );
  }
}
