import { NextResponse } from 'next/server';
import { parseInquiryText, SAMPLE_TEXTS } from '@/lib/inquiry_parser';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { text, sampleId } = body as { text?: string; sampleId?: string };

    // Sample flow
    if (sampleId && SAMPLE_TEXTS[sampleId]) {
      const result = parseInquiryText(SAMPLE_TEXTS[sampleId]);
      if (!result.success) {
        return NextResponse.json({ success: false, error: result.error }, { status: 400 });
      }
      return NextResponse.json({ ...result, isSample: true });
    }

    // Free text flow
    const result = parseInquiryText(text || '');
    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }

    return NextResponse.json({ ...result, isSample: false });
  } catch {
    return NextResponse.json(
      { success: false, error: { code: 'PARSE_ERROR', message: '解析失败，请检查输入' } },
      { status: 500 }
    );
  }
}
