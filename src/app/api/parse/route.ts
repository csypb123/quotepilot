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

// ---- English spelled-out numbers → integer ("five hundred and one" → 501) ----
const NUM_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  hundred: 100, thousand: 1000, million: 1000000,
};

function wordsToNumber(words: string[]): number | null {
  let total = 0;
  let current = 0;
  let touched = false;
  for (const raw of words) {
    const key = raw.toLowerCase().replace(/[^a-z]/g, '');
    if (!key || key === 'and') continue;
    const val = NUM_WORDS[key];
    if (val === undefined) return null;
    touched = true;
    if (val === 100) {
      current = (current || 1) * 100;
    } else if (val >= 1000) {
      total += (current || 1) * val;
      current = 0;
    } else {
      current += val;
    }
  }
  const result = total + current;
  return touched && Number.isFinite(result) && result > 0 ? result : null;
}

const NUM_WORD_ALT = Object.keys(NUM_WORDS).join('|');
// Digit + unit mentions (global, keeps match position for pairing)
const DIGIT_QTY_RE = /(\d[\d,]*)\s*(?:pcs|pieces|units|sets)\b|(\d[\d,]*)\s*件/gi;
// Spelled-out number + unit mentions
const WORD_QTY_RE = new RegExp(
  `\\b((?:${NUM_WORD_ALT}|and)(?:\\s+(?:${NUM_WORD_ALT}|and))+)\\s+(?:pieces|pcs|units|sets)\\b`,
  'gi'
);

interface QtyMatch {
  qty: number;
  index: number;
  end: number;
}

// Find all quantity mentions (digits or spelled-out words) with positions
function findQuantityMatches(text: string): QtyMatch[] {
  const results: QtyMatch[] = [];
  let m: RegExpExecArray | null;
  DIGIT_QTY_RE.lastIndex = 0;
  while ((m = DIGIT_QTY_RE.exec(text)) !== null) {
    const numStr = m[1] || m[2];
    if (!numStr) continue;
    const n = parseInt(numStr.replace(/,/g, ''), 10);
    if (Number.isFinite(n) && n > 0) {
      results.push({ qty: n, index: m.index, end: m.index + m[0].length });
    }
  }
  WORD_QTY_RE.lastIndex = 0;
  while ((m = WORD_QTY_RE.exec(text)) !== null) {
    const n = wordsToNumber((m[1] || '').trim().split(/\s+/));
    if (n) results.push({ qty: n, index: m.index, end: m.index + m[0].length });
  }
  return results.sort((a, b) => a.index - b.index);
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

  // Extract quantity mentions (digits or spelled-out English words) with positions
  const qtyMatches = findQuantityMatches(text);
  let qty: number | null = null;
  let qtyNote: string | null = null;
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

  // ---- A3: Multi-SKU detection with SKU↔quantity pairing ----
  // Collect every SKU mention with its position
  const multiPatterns = [
    /HS-2000[A-C]\b/gi,
    /HS2000[A-C]\b/gi,
    /QP-00[1-5]\b/gi,
    /CW-?500\b/gi,
    /TB-?900\b/gi,
  ];
  interface SkuMatch { skuCode: string; model: string; index: number; end: number }
  const skuMatches: SkuMatch[] = [];
  for (const pat of multiPatterns) {
    pat.lastIndex = 0;
    let sm: RegExpExecArray | null;
    while ((sm = pat.exec(text)) !== null) {
      const matched = matchSku(sm[0]);
      if (matched.length === 1) {
        skuMatches.push({
          skuCode: matched[0].skuCode,
          model: matched[0].model,
          index: sm.index,
          end: sm.index + sm[0].length,
        });
      }
    }
  }
  skuMatches.sort((a, b) => a.index - b.index);

  // Assign each quantity mention to its nearest SKU mention (keeps model↔quantity correspondence)
  const qtyBySku = new Map<string, number[]>();
  if (skuMatches.length > 0) {
    for (const q of qtyMatches) {
      let best: SkuMatch | null = null;
      let bestDist = Infinity;
      for (const s of skuMatches) {
        const dist = s.index >= q.index ? s.index - q.end : q.index - s.end;
        if (dist >= 0 && dist < bestDist) {
          bestDist = dist;
          best = s;
        }
      }
      if (best) {
        const arr = qtyBySku.get(best.skuCode) || [];
        arr.push(q.qty);
        qtyBySku.set(best.skuCode, arr);
      }
    }
  }

  const qtysForSku = (code: string): number[] =>
    Array.from(new Set(qtyBySku.get(code) || []));

  // Per-SKU detected quantities (order of appearance)
  const skuQtyPairs: Array<{ skuCode: string; model: string; qtys: number[] }> =
    skuMatches.map((s) => ({ skuCode: s.skuCode, model: s.model, qtys: qtysForSku(s.skuCode) }));

  const multiSkus = Array.from(new Set(skuMatches.map((s) => s.skuCode)));
  const isMultiSku = multiSkus.length >= 2;

  // Same SKU with multiple quantity options → require user to pick one for this calculation
  const qtyOptions: number[] | null =
    skuMatches.length >= 1 && !isMultiSku && qtysForSku(skuMatches[0].skuCode).length >= 2
      ? qtysForSku(skuMatches[0].skuCode)
      : null;

  // Main quantity: null when ambiguous (multi options / multi SKU), else first detected mention
  if (qtyMatches.length > 0 && !isMultiSku && !qtyOptions) {
    qty = qtyMatches[0].qty;
  }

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
  if (isMultiSku) {
    ambiguousFields.push('sku_multi');
    if (skuQtyPairs.some((p) => p.qtys.length === 0)) ambiguousFields.push('qty');
  } else if (matchedSkus.length !== 1) {
    ambiguousFields.push('sku');
    if (!qty) ambiguousFields.push('qty');
    if (qtyNote) ambiguousFields.push('qty');
  } else if (qtyOptions) {
    ambiguousFields.push('qty_multi');
  } else {
    if (!qty) ambiguousFields.push('qty');
    if (qtyNote) ambiguousFields.push('qty');
  }
  if (!destPort && !isFob) ambiguousFields.push('destination');

  const isAmbiguous = ambiguousFields.length > 0;

  // Build clarification questions — 缺什么问什么
  const questions: Array<{ id: string; label: string; options: string[] }> = [];

  // A3: Multi-SKU question takes priority (shows detected model×quantity pairs)
  if (isMultiSku) {
    const pairDesc = skuQtyPairs
      .map((p) => `${p.skuCode} ${p.model}${p.qtys.length ? ` × ${p.qtys.join('/')} pcs` : ''}`)
      .join(' ｜ ');
    questions.push({
      id: 'sku_multi',
      label: `检测到 ${multiSkus.length} 个商品组合（${pairDesc}）。本工具一次只计算一项，请选择本次要报价的型号；其余项可分别计算：`,
      options: multiSkus,
    });
  } else if (!skuKeyword) {
    questions.push({
      id: 'sku',
      label: '未识别到产品型号。请确认要报价的型号或名称（候选来自产品库）：',
      options: [],
    });
  } else if (matchedSkus.length === 0) {
    questions.push({
      id: 'sku',
      label: `价格表中未找到「${skuKeyword}」。请核对型号，或从下方候选列表选择：`,
      options: [],
    });
  } else if (matchedSkus.length > 1) {
    questions.push({
      id: 'sku',
      label: `型号「${skuKeyword}」对应 ${matchedSkus.length} 个产品，请确认具体型号：`,
      options: matchedSkus.map((s) => s.skuCode),
    });
  }

  // Quantity questions
  if (qtyOptions) {
    questions.push({
      id: 'qty_choice',
      label: `检测到同一型号的多个数量方案（${qtyOptions.join(' / ')} pcs）。请选择本次计算的数量；其余方案可稍后分别计算：`,
      options: qtyOptions.map(String),
    });
  } else if (isMultiSku && skuQtyPairs.some((p) => p.qtys.length === 0)) {
    questions.push({
      id: 'qty',
      label: '未识别到数量，请确认所选型号的精确数量（影响价格档位）：',
      options: [],
    });
  } else if (!qty && !isMultiSku) {
    questions.push({
      id: 'qty',
      label: '未识别到数量。请确认精确数量（影响价格档位）：',
      options: [],
    });
  } else if (qty && qtyNote && !isMultiSku) {
    questions.push({
      id: 'qty',
      label: `数量识别为约数「约 ${qty} pcs」，请确认精确数量（影响价格档位）：`,
      options: [String(qty), String(Math.max(1, qty - 50)), String(Math.max(1, qty - 100))],
    });
  }

  // Destination port questions (FOB doesn't need destination)
  if (!destPort && !isFob) {
    questions.push({
      id: 'destination',
      label: '未识别到目的港，请确认本次报价的目的港：',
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
    // Detected model↔quantity pairs and multi-quantity options for user confirmation
    skuQtyPairs: skuQtyPairs.length > 0 ? skuQtyPairs : undefined,
    qtyOptions: qtyOptions || undefined,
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
