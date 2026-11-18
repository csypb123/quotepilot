import { NextResponse } from 'next/server';
import { searchSku, matchSku, PRODUCTS } from '@/lib/quote_calc';

// ---- Sample inquiry texts ----
const SAMPLE_TEXTS: Record<string, string> = {
  A: 'Dear Sir/Madam,\n\nWe are interested in your HS2000 series products. We would like to order approximately 300 pieces for our German market. Could you please quote us CIF basis?\n\nBest regards,\nHans Mueller\nMueller GmbH',
  B: 'Dear Sales Team,\n\nWe would like to order 600 pcs of HS-2000A, CIF Hamburg. Please send us your best offer.\n\nThank you,\nSarah Johnson\nAtlantic Trading Ltd.',
  C: 'Hello,\n\nWe need 800 pcs of HS-2000A, CIF Santos, Brazil. Looking forward to your quotation.\n\nRegards,\nCarlos Silva\nBrasil Importacao S.A.',
};

// ---- Language detection ----
function detectLanguage(text: string): string {
  const zhChars = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const enChars = (text.match(/[a-zA-Z]/g) || []).length;
  if (zhChars > 0 && enChars > 0) return 'mixed';
  if (zhChars > 0) return 'zh';
  return 'en';
}

// ---- Rule-based inquiry parser ----
function parseInquiryText(text: string) {
  if (!text || text.trim().length === 0) {
    return { success: false, error: { code: 'EMPTY_INPUT', message: '请输入询盘内容' } };
  }

  const upper = text.toUpperCase();

  // Extract Incoterm
  let incoterm: string | null = null;
  const ALL_INCOTERMS = ['EXW','FCA','CPT','CIP','DPU','DAP','DDP','FAS','FOB','CFR','CIF'];
  for (const term of ALL_INCOTERMS) {
    if (new RegExp('\\b' + term + '\\b', 'i').test(text)) {
      incoterm = term;
      break;
    }
  }

  // Extract quantity - prioritize numbers followed by quantity words
  let qty: number | null = null;
  let qtyNote: string | null = null;
  // First try: number followed by pcs/pieces/units/sets
  const qtyWithUnit = text.match(/(\d[\d,]*)\s*(?:pcs|pieces|units|sets)\b|(\d[\d,]*)\s*件/i);
  if (qtyWithUnit) {
    const numStr = qtyWithUnit[1] || qtyWithUnit[2];
    qty = parseInt(numStr.replace(/,/g, ''), 10);
  } else {
    // Fallback: standalone number not part of a product code
    const qtyStandalone = text.match(/(?:order|need|require|want|approximately|about|around)\s+(\d[\d,]*)/i);
    if (qtyStandalone) {
      qty = parseInt(qtyStandalone[1].replace(/,/g, ''), 10);
    }
  }
  if (/\b(?:about|approximately|around|approx\.?)\b/i.test(text) || /大概|左右|约/.test(text)) {
    qtyNote = '约数';
  }

  // Extract destination port
  const portKeywords: Record<string, string> = {
    HAMBURG: 'HAMBURG',
    'LOS ANGELES': 'LOSANGELES',
    ROTTERDAM: 'ROTTERDAM',
    FELIXSTOWE: 'FELIXSTOWE',
    SANTOS: 'SANTOS',
    '汉堡': 'HAMBURG',
    '鹿特丹': 'ROTTERDAM',
    '洛杉矶': 'LOSANGELES',
    '桑托斯': 'SANTOS',
  };
  let destPort: string | null = null;
  for (const [keyword, portCode] of Object.entries(portKeywords)) {
    const isCJK = /[\u4e00-\u9fff]/.test(keyword);
    const matched = isCJK
      ? text.includes(keyword)
      : new RegExp('\\b' + keyword + '\\b', 'i').test(text);
    if (matched) {
      destPort = portCode;
      break;
    }
  }

  // Country → port fallback
  if (!destPort) {
    const countryMap: Record<string, string> = {
      GERMANY: 'HAMBURG',
      BRAZIL: 'SANTOS',
      USA: 'LOSANGELES',
      'UNITED STATES': 'LOSANGELES',
      NETHERLANDS: 'ROTTERDAM',
      '德国': 'HAMBURG',
      '巴西': 'SANTOS',
      '美国': 'LOSANGELES',
      '荷兰': 'ROTTERDAM',
    };
    for (const [country, port] of Object.entries(countryMap)) {
      const isCJK = /[\u4e00-\u9fff]/.test(country);
      const matched = isCJK
        ? text.includes(country)
        : new RegExp('\\b' + country + '\\b', 'i').test(text);
      if (matched) {
        destPort = port;
        break;
      }
    }
  }

  // Extract company name (last non-greeting line)
  let company: string | null = null;
  const lines = text.split('\n').filter((l: string) => l.trim().length > 0);
  const lastLine = lines[lines.length - 1]?.trim();
  if (lastLine && !/^(regards|thanks|best|sincerely|dear)/i.test(lastLine)) {
    const companyMatch = lastLine.match(/([A-Z][A-Za-z\s.&]+(?:Ltd|GmbH|S\.A\.|Inc|Corp|Co|Trading|Import|Export)[A-Za-z\s.&]*)/);
    if (companyMatch) company = companyMatch[1].trim();
  }

  // ---- A3: Multi-SKU detection ----
  const multiSkuSet = new Set<string>();
  const multiPatterns = [
    /HS-2000[A-C]\b/gi,
    /HS2000[A-C]\b/gi,
    /QP-00[1-5]\b/gi,
    /CW-?500\b/gi,
    /TB-?900\b/gi,
  ];
  for (const pat of multiPatterns) {
    const matches = text.match(pat) || [];
    for (const m of matches) {
      const matched = matchSku(m);
      if (matched.length === 1) multiSkuSet.add(matched[0].skuCode);
    }
  }
  const multiSkus = Array.from(multiSkuSet);
  const isMultiSku = multiSkus.length >= 2;

  // Extract SKU keyword
  let skuKeyword: string | null = null;
  let skuIsSeries = false;
  // Try specific patterns first (exact model match)
  const specificPatterns = [
    /HS-2000[A-C]\b/i,
    /HS2000[A-C]\b/i,
    /QP-00[1-5]\b/i,
    /CW-?500\b/i,
    /TB-?900\b/i,
  ];
  for (const pat of specificPatterns) {
    const m = text.match(pat);
    if (m) {
      skuKeyword = m[0];
      break;
    }
  }
  // Fallback: generic HS2000 series mention (ambiguous)
  if (!skuKeyword) {
    const genericMatch = text.match(/HS\s*2000\s*(series|type)/i);
    if (genericMatch) {
      skuKeyword = 'HS2000';
      skuIsSeries = true;
    } else {
      const hs2000Bare = text.match(/\bHS\s*2000\b/i);
      if (hs2000Bare) {
        skuKeyword = 'HS2000';
        skuIsSeries = true;
      }
    }
  }

  // Use searchSku / matchSku to find candidates
  let matchedSkus: Array<{ skuCode: string; model: string; nameEn: string; nameCn: string }> = [];
  if (skuKeyword) {
    if (skuIsSeries) {
      // Series mention → use searchSku for prefix matching (multiple candidates)
      const searchResults = searchSku(skuKeyword);
      matchedSkus = searchResults.map((p: { skuCode: string; model: string; nameEn: string; nameCn: string }) => ({
        skuCode: p.skuCode,
        model: p.model,
        nameEn: p.nameEn,
        nameCn: p.nameCn,
      }));
    } else {
      // Specific model → use matchSku for exact match
      const exactMatches = matchSku(skuKeyword);
      if (exactMatches.length === 1) {
        matchedSkus = exactMatches.map((p: { skuCode: string; model: string; nameEn: string; nameCn: string }) => ({
          skuCode: p.skuCode,
          model: p.model,
          nameEn: p.nameEn,
          nameCn: p.nameCn,
        }));
      } else if (exactMatches.length > 1) {
        matchedSkus = exactMatches.map((p: { skuCode: string; model: string; nameEn: string; nameCn: string }) => ({
          skuCode: p.skuCode,
          model: p.model,
          nameEn: p.nameEn,
          nameCn: p.nameCn,
        }));
      } else {
        // Fallback to searchSku
        const searchResults = searchSku(skuKeyword);
        matchedSkus = searchResults.map((p: { skuCode: string; model: string; nameEn: string; nameCn: string }) => ({
          skuCode: p.skuCode,
          model: p.model,
          nameEn: p.nameEn,
          nameCn: p.nameCn,
        }));
      }
    }
  }

  // Determine ambiguity
  const isFob = incoterm === 'FOB';
  const ambiguousFields: string[] = [];
  if (isMultiSku) ambiguousFields.push('sku_multi');
  else if (matchedSkus.length !== 1) ambiguousFields.push('sku');
  if (!qty) ambiguousFields.push('qty');
  if (qtyNote) ambiguousFields.push('qty');
  if (!destPort && !isFob) ambiguousFields.push('destination');

  const isAmbiguous = ambiguousFields.length > 0;

  // Build clarification questions — 缺什么问什么
  const questions: Array<{ id: string; label: string; options: string[] }> = [];

  // A3: Multi-SKU question takes priority
  if (isMultiSku) {
    questions.push({
      id: 'sku_multi',
      label: '检测到多个型号，本工具一次只报一个，请选择要报价的型号：',
      options: multiSkus,
    });
  } else if (!skuKeyword) {
    questions.push({
      id: 'sku',
      label: '请提供您要的产品型号或名称：',
      options: [],
    });
  } else if (matchedSkus.length === 0) {
    questions.push({
      id: 'sku',
      label: '价格表未找到该型号，请确认或转人工：',
      options: [],
    });
  } else if (matchedSkus.length > 1) {
    questions.push({
      id: 'sku',
      label: '客户提到的型号对应多个产品，请确认具体型号：',
      options: matchedSkus.map((s) => s.skuCode),
    });
  }

  // Quantity questions
  if (!qty) {
    questions.push({
      id: 'qty',
      label: '请确认精确数量（影响价格档位）：',
      options: [],
    });
  } else if (qtyNote) {
    questions.push({
      id: 'qty',
      label: '数量为约数，请确认精确数量（影响价格档位）：',
      options: [String(qty), String(Math.max(1, qty - 50)), String(Math.max(1, qty - 100))],
    });
  }

  // Destination port questions (FOB doesn't need destination)
  if (!destPort && !isFob) {
    questions.push({
      id: 'destination',
      label: '未识别到目的港，请确认：',
      options: ['HAMBURG', 'ROTTERDAM', 'LOSANGELES'],
    });
  }

  // A5: Detect discount/credit/sample requests
  const discountRequest = /\b(?:discount|rebate|allowance)\b|让价|优惠|降价|便宜点|折让|\b(?:better|lower|best)\s+price\b|\bprice\s+(?:reduction|negotiable)\b/i.test(text);
  const creditRequest = /\b(?:credit\s+terms?|open\s+account|O\/?A)\b|\b\d+\s+days?\s+credit\b|\bnet\s*\d+\s*days?\b|\bpayment\s+within\s+\d+\s*days?\b|\bdeferred\s+payment\b|\bT\/?T\s+\d+\s*days?\b|账期|赊销|月结|延期付款|货到付款|\bD\/?A\b/i.test(text);
  const sampleRequest = /\b(?:free\s+)?samples?\b|样品|免费样品/i.test(text);

  // Build parsed result
  const parsed = {
    skuCode: isMultiSku ? null : (matchedSkus.length === 1 ? matchedSkus[0].skuCode : null),
    skuQuery: skuKeyword,
    quantity: qty,
    qtyNote,
    destPort,
    incoterm: incoterm || 'UNKNOWN',
    company,
    language: detectLanguage(text),
    confidence: ambiguousFields.length === 0 ? 'high' : ambiguousFields.length <= 1 ? 'medium' : 'low',
    ambiguousFields,
    discount_request: discountRequest,
    credit_request: creditRequest,
    sample_request: sampleRequest,
  };

  return {
    success: true,
    parsed,
    isAmbiguous,
    candidates: matchedSkus.length > 1 ? matchedSkus : [],
    questions,
  };
}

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
