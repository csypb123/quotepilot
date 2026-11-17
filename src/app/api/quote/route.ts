import { NextResponse } from 'next/server';
import { calcQuote, QuoteError } from '@/lib/quote_calc';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { skuCode, quantity, destPort, today, quoteCurrency } = body as {
      skuCode?: string;
      quantity?: number;
      destPort?: string;
      today?: string;
      quoteCurrency?: string;
    };

    if (!skuCode || !quantity || !destPort || !today) {
      return NextResponse.json(
        { success: false, error: { code: 'MISSING_PARAMS', message: '缺少必要参数：skuCode, quantity, destPort, today' } },
        { status: 400 }
      );
    }

    const result = calcQuote({
      skuCode,
      quantity,
      destPort,
      today,
      quoteCurrency: quoteCurrency || '',
    });

    // Generate reply draft
    const company = body.company as string | undefined;
    const replyDraft = {
      subject: `Re: Quotation for ${result.nameEn} - ${result.destPort}`,
      body:
        `Dear ${company ? 'Sir/Madam at ' + company : 'Sir/Madam'},\n\n` +
        `Thank you for your inquiry. We are pleased to offer the following quotation:\n\n` +
        `Product: ${result.nameEn}\n` +
        `Quantity: ${result.quantity} ${result.unit}\n` +
        `Unit Price: ${result.currency} ${result.unitPrice} (CIF ${result.destPort})\n` +
        `Total Amount: ${result.currency} ${result.totalAmount}\n\n` +
        `Packing: ${result.totalCartons} cartons, Gross Weight: ${result.totalGrossWeightKg} kg\n` +
        `Validity: ${result.validityUntil}\n` +
        `Payment Terms: T/T 30% advance, 70% before shipment\n` +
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
