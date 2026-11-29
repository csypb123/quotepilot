'use client';

import { useCallback } from 'react';

interface QuoteData {
  skuCode: string;
  model: string;
  nameEn: string;
  unit: string;
  quantity: number;
  unitPrice: string;
  goodsValue: string;
  localCharges: string;
  fobValue: string;
  freightCost: string;
  cfrValue: string;
  insuranceCost: string;
  totalAmount: string;
  currency: string;
  quoteCurrency: string;
  totalCartons: number;
  totalGrossWeightKg: string;
  validityUntil: string;
  priceVersion: string;
  destPort: string;
  leadTimeDays: number;
  hsCode: string;
  basePort: string;
  displayUpTo: string;
  piItems: Array<{
    no: number;
    model: string;
    description: string;
    hsCode: string;
    qty: number;
    unit: string;
    unitPrice: string;
    amount: string;
  }>;
}

interface ParsedInfo {
  company?: string;
  incoterm?: string;
}

interface FxInfo {
  rate: number;
  rates?: { EUR?: number; GBP?: number };
  source: string;
  fetchedAt: string;
}

interface PIInvoiceProps {
  quoteData: QuoteData;
  parsedInfo: ParsedInfo;
  fxInfo?: FxInfo;
  quoteDate?: string;
  isSample?: boolean;
}

function fmtAmount(amount: string, currency: string): string {
  return `${currency} ${amount}`;
}

function numberToWords(num: number): string {
  const ones = ['', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE',
    'TEN', 'ELEVEN', 'TWELVE', 'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN',
    'SEVENTEEN', 'EIGHTEEN', 'NINETEEN'];
  const tensArr = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY', 'SIXTY', 'SEVENTY', 'EIGHTY', 'NINETY'];

  function convert(n: number): string {
    if (n < 20) return ones[n];
    if (n < 100) return tensArr[Math.floor(n / 10)] + (n % 10 ? '-' + ones[n % 10] : '');
    if (n < 1000) return ones[Math.floor(n / 100)] + ' HUNDRED' + (n % 100 ? ' AND ' + convert(n % 100) : '');
    if (n < 1000000) return convert(Math.floor(n / 1000)) + ' THOUSAND' + (n % 1000 ? ' ' + convert(n % 1000) : '');
    return '';
  }

  const whole = Math.floor(num);
  const cents = Math.round((num - whole) * 100);
  let result = convert(whole);
  if (cents > 0) {
    result += ' AND CENTS ' + convert(cents);
  }
  return result;
}

export function PIInvoice({ quoteData, parsedInfo, fxInfo, quoteDate, isSample }: PIInvoiceProps) {
  const fm = useCallback((amount: string) => fmtAmount(amount, quoteData.quoteCurrency), [quoteData.quoteCurrency]);
  // PI 日期用报价日期，且不得晚于有效期
  const requestedDate = quoteDate || quoteData.validityUntil;
  const piDate = requestedDate > quoteData.validityUntil ? quoteData.validityUntil : requestedDate;
  const piNo = `PI-${piDate.replace(/-/g, '')}-001`;
  const inco = (parsedInfo.incoterm || 'CIF').toUpperCase();
  // A1: Incoterms place follows the term type
  const incotermPlace = inco === 'FOB' ? quoteData.basePort : quoteData.destPort;
  // 统一金额标签：最终金额按已确认的贸易条款单列，例如 CIF HAMBURG TOTAL
  const totalLabel = `${inco} ${incotermPlace.toUpperCase()} TOTAL`;
  // 商品单价统一标签：Goods unit price: USD 2.20 per pc
  const unitSingular = (u: string) => (u === 'pcs' ? 'pc' : u.replace(/s$/, ''));

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadHTML = () => {
    const piEl = document.getElementById('pi-invoice-content');
    if (!piEl) return;

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${piNo}</title>
<style>
body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; padding: 40px; color: #1a1a1a; }
table { width: 100%; border-collapse: collapse; margin: 12px 0; }
th, td { border: 1px solid #ccc; padding: 8px 12px; text-align: left; font-size: 13px; }
th { background: #f5f5f5; }
.amount { text-align: right; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
h1 { font-size: 20px; margin: 0 0 4px; }
h2 { font-size: 16px; margin: 16px 0 8px; border-bottom: 1px solid #ddd; padding-bottom: 4px; }
.meta { font-size: 12px; color: #666; }
.total-words { font-weight: 600; margin: 8px 0; }
.sig-area { margin-top: 40px; display: flex; justify-content: space-between; }
.sig-box { width: 45%; border-top: 1px solid #333; padding-top: 8px; font-size: 12px; }
</style>
</head>
<body>${piEl.innerHTML}</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${piNo}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totalNum = parseFloat(quoteData.totalAmount);

  return (
    <div>
      <div className="flex gap-3 mb-4 print:hidden">
        <button
          onClick={handlePrint}
          className="px-4 py-2 text-sm font-medium text-white rounded"
          style={{ backgroundColor: '#1E3A5F' }}
        >
          打印 / 另存为 PDF
        </button>
        <button
          onClick={handleDownloadHTML}
          className="px-4 py-2 text-sm font-medium border rounded"
          style={{ borderColor: '#1E3A5F', color: '#1E3A5F' }}
        >
          下载 HTML
        </button>
      </div>

      <div id="pi-invoice-content" className="pi-content bg-white border rounded p-6 text-sm" style={{ borderColor: '#DEE2E6' }}>
        {isSample && (
          <div className="inline-flex items-center px-2 py-1 rounded text-xs mb-3" style={{ backgroundColor: '#FFF3CD', color: '#856404', border: '1px solid #FFC107' }}>
            评审样例 · 仅供演示 Review Sample · For Demo Only — Not For Sending
          </div>
        )}
        <div className="flex justify-between items-start mb-4">
          <div>
            <h1 className="text-lg font-semibold" style={{ color: '#1E3A5F' }}>PROFORMA INVOICE</h1>
            <p className="text-xs" style={{ color: '#6C757D' }}>形式发票</p>
          </div>
          <div className="text-right text-xs" style={{ color: '#6C757D' }}>
            <p><strong>PI No.:</strong> {piNo}</p>
            <p><strong>Date:</strong> {piDate}</p>
            <p><strong>Valid Until:</strong> {quoteData.validityUntil}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 mb-4">
          <div className="border rounded p-3" style={{ borderColor: '#DEE2E6' }}>
            <p className="font-semibold text-xs mb-1" style={{ color: '#6C757D' }}>SELLER</p>
            <p className="font-medium">[Company Name]</p>
            <p className="text-xs" style={{ color: '#6C757D' }}>[Address]</p>
            <p className="text-xs" style={{ color: '#6C757D' }}>Tel: [Phone] | Email: [Email]</p>
          </div>
          <div className="border rounded p-3" style={{ borderColor: '#DEE2E6' }}>
            <p className="font-semibold text-xs mb-1" style={{ color: '#6C757D' }}>BUYER</p>
            <p className="font-medium">{parsedInfo.company || '[Buyer Name]'}</p>
            <p className="text-xs" style={{ color: '#6C757D' }}>[Address]</p>
            <p className="text-xs" style={{ color: '#6C757D' }}>Contact: [Name]</p>
          </div>
        </div>

        <div className="overflow-x-auto mb-4">
          <table className="w-full min-w-[560px]">
            <thead>
              <tr style={{ backgroundColor: '#F8F9FA' }}>
                <th className="border px-3 py-2 text-left text-xs font-semibold" style={{ borderColor: '#DEE2E6' }}>No.</th>
                <th className="border px-3 py-2 text-left text-xs font-semibold" style={{ borderColor: '#DEE2E6' }}>Description</th>
                <th className="border px-3 py-2 text-left text-xs font-semibold" style={{ borderColor: '#DEE2E6' }}>HS Code</th>
                <th className="border px-3 py-2 text-right text-xs font-semibold" style={{ borderColor: '#DEE2E6' }}>Qty</th>
                <th className="border px-3 py-2 text-right text-xs font-semibold" style={{ borderColor: '#DEE2E6' }}>Goods Unit Price</th>
                <th className="border px-3 py-2 text-right text-xs font-semibold" style={{ borderColor: '#DEE2E6' }}>Goods Value</th>
              </tr>
            </thead>
            <tbody>
              {quoteData.piItems.map((item) => (
                <tr key={item.no}>
                  <td className="border px-3 py-2 text-xs" style={{ borderColor: '#DEE2E6' }}>{item.no}</td>
                  <td className="border px-3 py-2 text-xs" style={{ borderColor: '#DEE2E6' }}>
                    {item.description}
                    <br />
                    <span style={{ color: '#6C757D' }}>Model: {item.model}</span>
                  </td>
                  <td className="border px-3 py-2 text-xs" style={{ borderColor: '#DEE2E6' }}>{item.hsCode}</td>
                  <td className="border px-3 py-2 text-xs text-right" style={{ borderColor: '#DEE2E6' }}>{item.qty} {item.unit}</td>
                  <td className="border px-3 py-2 text-xs text-right font-mono" style={{ borderColor: '#DEE2E6' }}>
                    {fmtAmount(item.unitPrice, quoteData.currency)} per {unitSingular(item.unit)}
                  </td>
                  <td className="border px-3 py-2 text-xs text-right font-mono" style={{ borderColor: '#DEE2E6' }}>{fmtAmount(item.amount, quoteData.currency)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr style={{ backgroundColor: '#F8F9FA' }}>
                <td colSpan={5} className="border px-3 py-2 text-xs font-semibold text-right" style={{ borderColor: '#DEE2E6' }}>
                  {totalLabel}
                </td>
                <td className="border px-3 py-2 text-xs text-right font-mono font-semibold" style={{ borderColor: '#DEE2E6' }}>
                  {fm(quoteData.totalAmount)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="text-xs mb-2 space-y-0.5">
          <p>Goods unit price: {fmtAmount(quoteData.unitPrice, quoteData.currency)} per {unitSingular(quoteData.unit)}</p>
          <p>Goods value: {fmtAmount(quoteData.goodsValue, quoteData.currency)}</p>
          <p>Local charges: {fmtAmount(quoteData.localCharges, quoteData.currency)}</p>
          <p>FOB {quoteData.basePort} subtotal: {fmtAmount(quoteData.fobValue, quoteData.currency)}</p>
          {quoteData.displayUpTo !== 'FOB' && (
            <>
              <p>Freight to {quoteData.destPort}: {fmtAmount(quoteData.freightCost, quoteData.currency)}</p>
              <p>CFR {quoteData.destPort} subtotal: {fmtAmount(quoteData.cfrValue, quoteData.currency)}</p>
            </>
          )}
          {quoteData.displayUpTo === 'CIF' && (
            <p>Insurance (0.3% x 110%): {fmtAmount(quoteData.insuranceCost, quoteData.currency)}</p>
          )}
        </div>

        <p className="total-words text-xs mb-4">
          SAY US DOLLARS: {numberToWords(totalNum)} ONLY.
        </p>

        <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs mb-6">
          <p><strong>Incoterms:</strong> {inco} 2020 - {incotermPlace}</p>
          <p><strong>Payment:</strong> To be confirmed with our sales team</p>
          <p><strong>Delivery:</strong> {quoteData.leadTimeDays} working days after order confirmation</p>
          <p><strong>Loading Port:</strong> {quoteData.basePort}</p>
          <p><strong>Destination Port:</strong> {quoteData.destPort}</p>
          <p><strong>Packing:</strong> {quoteData.totalCartons} cartons, GW: {quoteData.totalGrossWeightKg} kg</p>
        </div>

        <div className="border-t pt-3 mb-6" style={{ borderColor: '#DEE2E6' }}>
          <p className="text-xs font-semibold mb-1" style={{ color: '#6C757D' }}>REMARKS</p>
          <ul className="text-xs list-disc pl-4" style={{ color: '#6C757D' }}>
            <li>Price list version: {quoteData.priceVersion}</li>
            <li>This PI is a draft for confirmation. Final terms subject to mutual agreement.</li>
            <li>Insurance covered at 110% of invoice value against All Risks (0.3% rate).</li>
            {!fxInfo && (
              <li>本单未换汇 No FX conversion — quote currency equals goods currency ({quoteData.currency}).</li>
            )}
            {fxInfo && quoteData.quoteCurrency === 'EUR' && fxInfo.rates?.EUR && (
              <li>Exchange rate USD/EUR {fxInfo.rates.EUR.toFixed(6)} as of {fxInfo.fetchedAt} CST (source: {fxInfo.source}). Rate locked at quotation and valid until {quoteData.validityUntil}.</li>
            )}
            {fxInfo && quoteData.quoteCurrency !== 'EUR' && (
              <li>Exchange rate USD/CNY {fxInfo.rate.toFixed(4)} as of {fxInfo.fetchedAt} CST (source: {fxInfo.source}). Rate locked at quotation and valid until {quoteData.validityUntil}.</li>
            )}
          </ul>
        </div>

        <div className="flex justify-between mt-8 pt-6 border-t" style={{ borderColor: '#DEE2E6' }}>
          <div className="text-xs" style={{ width: '45%' }}>
            <p className="border-t border-black mb-1" style={{ width: '100%' }}>&nbsp;</p>
            <p style={{ color: '#6C757D' }}>SELLER SIGNATURE & STAMP</p>
          </div>
          <div className="text-xs" style={{ width: '45%' }}>
            <p className="border-t border-black mb-1" style={{ width: '100%' }}>&nbsp;</p>
            <p style={{ color: '#6C757D' }}>BUYER SIGNATURE & STAMP</p>
          </div>
        </div>
      </div>
    </div>
  );
}
