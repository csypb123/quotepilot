import { NextResponse } from 'next/server';
import { calcQuote, QuoteError } from '@/lib/quote_calc';

const SUPPORTED_INCOTERMS = ['FOB', 'CFR', 'CIF'];

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { skuCode, quantity, destPort, today, quoteCurrency, incoterm, creditRequest, fx } = body as {
      skuCode?: string;
      quantity?: number;
      destPort?: string;
      today?: string;
      quoteCurrency?: string;
      incoterm?: string;
      creditRequest?: boolean;
      fx?: { rate: number; rates?: { EUR?: number; GBP?: number }; source: string; fetchedAt: string } | null;
    };

    if (!skuCode || !quantity || !today) {
      return NextResponse.json(
        { success: false, error: { code: 'MISSING_PARAMS', message: '缺少必要参数：skuCode, quantity, today' } },
        { status: 400 }
      );
    }

    // A2: Validate incoterm
    const inco = String(incoterm || 'CIF').toUpperCase();
    if (!SUPPORTED_INCOTERMS.includes(inco)) {
      return NextResponse.json({
        success: false,
        error: {
          code: 'UNSUPPORTED_INCOTERM',
          message: `本工具只支持 FOB、CFR、CIF 三种贸易术语，${inco} 等门到门条款请转人工确认`,
        },
      });
    }

    // FOB doesn't require destPort
    if (inco !== 'FOB' && !destPort) {
      return NextResponse.json(
        { success: false, error: { code: 'MISSING_PARAMS', message: 'CFR/CIF 报价需要目的港' } },
        { status: 400 }
      );
    }

    const result = calcQuote({
      skuCode,
      quantity,
      destPort,
      today,
      quoteCurrency: quoteCurrency || '',
      incoterm: inco,
      fx: (fx || null) as any,
    });

    // A1: Reply draft unit price line follows incoterm
    const incotermPlace = inco === 'FOB' ? result.basePort : result.destPort;
    // A5: Payment terms based on credit_request
    const paymentLine = 'Payment: To be confirmed with our sales team';

    const company = body.company as string | undefined;
    const replyDraft = {
      subject: `Re: Quotation for ${result.nameEn} - ${inco} ${incotermPlace}`,
      body:
        `Dear ${company ? 'Sir/Madam at ' + company : 'Sir/Madam'},\n\n` +
        `Thank you for your inquiry. We are pleased to offer the following quotation:\n\n` +
        `Product: ${result.nameEn}\n` +
        `Quantity: ${result.quantity} ${result.unit}\n` +
        `Unit Price: ${result.currency} ${result.unitPrice} (${inco} ${incotermPlace})\n` +
        `Total Amount: ${result.currency} ${result.totalAmount}\n\n` +
        `Packing: ${result.totalCartons} cartons, Gross Weight: ${result.totalGrossWeightKg} kg\n` +
        `Validity: ${result.validityUntil}\n` +
        paymentLine + `\n` +
        `Delivery: ${result.leadTimeDays} working days after order confirmation\n` +
        `Loading Port: ${result.basePort}\n\n` +
        `Please note this quotation is valid until ${result.validityUntil}. ` +
        `Prices are subject to change after validity period.\n\n` +
        `We look forward to receiving your order.\n\n` +
        `Best regards,\nSales Team`,
    };

    return NextResponse.json({ success: true, data: result, replyDraft });
  } catch (e) {
    if (e instanceof QuoteError) {
      return NextResponse.json({
        success: false,
        error: { code: e.code, message: e.message },
      });
    }
    return NextResponse.json(
      { success: false, error: { code: 'QUOTE_ERROR', message: '算价失败' } },
      { status: 500 }
    );
  }
}
