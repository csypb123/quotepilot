/**
 * QuotePilot - 报价计算核心模块
 * 所有价格数据、运价、汇率均在此文件定义
 * 金额只能由此模块的 calcQuote 函数计算产出
 */

// ============================================================
// 1. 产品价格表
// ============================================================
const productTable = {
  'HS-2000A': {
    name: 'Heat Shrink Tube HS-2000A',
    nameCn: '热缩套管 HS-2000A',
    hsCode: '3917.39.00',
    tiers: [
      { minQty: 1, maxQty: 199, price: 2.50 },
      { minQty: 200, maxQty: 499, price: 2.35 },
      { minQty: 500, maxQty: Infinity, price: 2.20 },
    ],
    packing: {
      perCarton: 100,
      cartonGrossWeight: 5.5,
      unitWeight: 0.05,
      unitVolume: 0.005,
    },
  },
  'HS-2000B': {
    name: 'Heat Shrink Tube HS-2000B',
    nameCn: '热缩套管 HS-2000B',
    hsCode: '3917.39.00',
    tiers: [
      { minQty: 1, maxQty: 199, price: 3.10 },
      { minQty: 200, maxQty: 499, price: 2.90 },
      { minQty: 500, maxQty: Infinity, price: 2.70 },
    ],
    packing: {
      perCarton: 80,
      cartonGrossWeight: 6.0,
      unitWeight: 0.075,
      unitVolume: 0.006,
    },
  },
  'QP-001': {
    name: 'HS2000-100 Standard Type',
    nameCn: 'HS2000-100 标准型',
    hsCode: '3917.39.00',
    tiers: [
      { minQty: 1, maxQty: 199, price: 1.80 },
      { minQty: 200, maxQty: 499, price: 1.65 },
      { minQty: 500, maxQty: Infinity, price: 1.50 },
    ],
    packing: {
      perCarton: 200,
      cartonGrossWeight: 4.5,
      unitWeight: 0.02,
      unitVolume: 0.002,
    },
  },
  'QP-002': {
    name: 'HS2000-200 Heavy Duty Type',
    nameCn: 'HS2000-200 重型',
    hsCode: '3917.39.00',
    tiers: [
      { minQty: 1, maxQty: 199, price: 2.20 },
      { minQty: 200, maxQty: 499, price: 2.05 },
      { minQty: 500, maxQty: Infinity, price: 1.90 },
    ],
    packing: {
      perCarton: 150,
      cartonGrossWeight: 5.0,
      unitWeight: 0.03,
      unitVolume: 0.003,
    },
  },
  'QP-003': {
    name: 'HS2000-300 High Temp Type',
    nameCn: 'HS2000-300 高温型',
    hsCode: '3917.39.00',
    tiers: [
      { minQty: 1, maxQty: 199, price: 2.80 },
      { minQty: 200, maxQty: 499, price: 2.60 },
      { minQty: 500, maxQty: Infinity, price: 2.40 },
    ],
    packing: {
      perCarton: 120,
      cartonGrossWeight: 5.2,
      unitWeight: 0.04,
      unitVolume: 0.004,
    },
  },
};

// ============================================================
// 2. 运价表（按目的港 + 数量区间）
// ============================================================
const freightTable = {
  Hamburg: [
    { minQty: 1, maxQty: 499, freight: 280 },
    { minQty: 500, maxQty: 999, freight: 380 },
    { minQty: 1000, maxQty: Infinity, freight: 650 },
  ],
  'Los Angeles': [
    { minQty: 1, maxQty: 499, freight: 320 },
    { minQty: 500, maxQty: 999, freight: 450 },
    { minQty: 1000, maxQty: Infinity, freight: 780 },
  ],
  Dubai: [
    { minQty: 1, maxQty: 499, freight: 260 },
    { minQty: 500, maxQty: 999, freight: 360 },
    { minQty: 1000, maxQty: Infinity, freight: 620 },
  ],
  Singapore: [
    { minQty: 1, maxQty: 499, freight: 180 },
    { minQty: 500, maxQty: 999, freight: 250 },
    { minQty: 1000, maxQty: Infinity, freight: 420 },
  ],
  // Santos: 故意不配置 → 触发 FREIGHT_NOT_AVAILABLE
};

// ============================================================
// 3. 汇率快照
// ============================================================
const exchangeRates = {
  snapshotTime: '2026-11-14T18:00:00+08:00',
  snapshotTimeDisplay: '2026-11-14 18:00',
  rates: {
    USDCNY: 7.2350,
    EURCNY: 7.8620,
    EURUSD: 0.9185,
    USDEUR: 1.0888,
  },
};

// ============================================================
// 4. 费用参数
// ============================================================
const localChargesConfig = {
  baseFee: 100,
  perUnitFee: 0.25,
};

const insuranceConfig = {
  rate: 0.003,
  coverage: 1.1,
};

const quoteValidityDays = 7;
const priceListVersion = 'V2026-10-A';
const freightUpdate = '2026-11-10';

// ============================================================
// 5. 工具函数
// ============================================================
function round2(num) {
  return Math.round(num * 100) / 100;
}

function formatMoney(amount, currency) {
  const c = currency || 'USD';
  const formatted = amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return c + ' ' + formatted;
}

// ============================================================
// 6. SKU 模糊搜索
// ============================================================
function searchSku(query) {
  if (!query || query.trim().length === 0) return [];
  const q = query.toUpperCase().replace(/[-\s]/g, '');
  const results = [];

  for (const [sku, product] of Object.entries(productTable)) {
    const skuNorm = sku.toUpperCase().replace(/[-\s]/g, '');
    const nameNorm = product.name.toUpperCase().replace(/[-\s]/g, '');

    if (skuNorm === q) {
      results.push({ sku, name: product.name, nameCn: product.nameCn, exact: true });
    } else if (nameNorm.includes(q) && q.length >= 4) {
      results.push({ sku, name: product.name, nameCn: product.nameCn, exact: false });
    }
  }

  return results;
}

// ============================================================
// 7. 核心算价函数
// ============================================================
function calcQuote(params) {
  const { sku, qty, destination, incoterm, currency, quoteDate } = params;

  // 7.1 查找产品
  const product = productTable[sku];
  if (!product) {
    return {
      success: false,
      error: {
        code: 'SKU_NOT_FOUND',
        message: '\u672a\u627e\u5230\u578b\u53f7 ' + sku,
        suggestion: '\u8bf7\u786e\u8ba4\u578b\u53f7\u540e\u91cd\u8bd5',
      },
    };
  }

  // 7.2 查找价格档
  const tier = product.tiers.find(function (t) {
    return qty >= t.minQty && qty <= t.maxQty;
  });
  if (!tier) {
    return {
      success: false,
      error: {
        code: 'PRICE_TIER_NOT_FOUND',
        message: '\u6570\u91cf ' + qty + ' \u65e0\u5339\u914d\u4ef7\u683c\u6863',
        suggestion: '\u8bf7\u786e\u8ba4\u6570\u91cf',
      },
    };
  }

  // 7.3 计算货值
  var unitPrice = tier.price;
  var goodsValue = round2(unitPrice * qty);

  // 7.4 本地费用
  var localCharges = round2(localChargesConfig.baseFee + qty * localChargesConfig.perUnitFee);

  // 7.5 FOB
  var fob = round2(goodsValue + localCharges);

  // 7.6 查找运价
  var destFreight = freightTable[destination];
  if (!destFreight) {
    return {
      success: false,
      error: {
        code: 'FREIGHT_NOT_AVAILABLE',
        message: '\u76ee\u7684\u6e2f ' + destination + ' \u6682\u65e0\u8fd0\u4ef7\u6570\u636e',
        suggestion: '\u8fd0\u4ef7\u7f3a\u5931\uff0c\u8bf7\u4eba\u5de5\u586b\u5199\u8fd0\u4ef7\u540e\u91cd\u8bd5',
      },
    };
  }

  var freightEntry = destFreight.find(function (f) {
    return qty >= f.minQty && qty <= f.maxQty;
  });
  if (!freightEntry) {
    return {
      success: false,
      error: {
        code: 'FREIGHT_NOT_AVAILABLE',
        message: '\u76ee\u7684\u6e2f ' + destination + ' \u6570\u91cf ' + qty + ' \u65e0\u5339\u914d\u8fd0\u4ef7',
        suggestion: '\u8fd0\u4ef7\u7f3a\u5931\uff0c\u8bf7\u4eba\u5de5\u586b\u5199\u8fd0\u4ef7\u540e\u91cd\u8bd5',
      },
    };
  }

  var freight = freightEntry.freight;

  // 7.7 CFR
  var cfr = round2(fob + freight);

  // 7.8 保险费 & CIF
  var insurance = 0;
  var cif = cfr;

  if (incoterm === 'CIF') {
    cif = round2(cfr / (1 - insuranceConfig.rate * insuranceConfig.coverage));
    insurance = round2(cif - cfr);
  }

  // 7.9 总额
  var totalAmount = incoterm === 'CIF' ? cif : incoterm === 'CFR' ? cfr : fob;

  // 7.10 包装
  var cartons = Math.ceil(qty / product.packing.perCarton);
  var grossWeight = round2(cartons * product.packing.cartonGrossWeight);

  // 7.11 有效期
  var d = new Date(quoteDate + 'T12:00:00');
  d.setDate(d.getDate() + quoteValidityDays);
  var vYear = d.getFullYear();
  var vMonth = String(d.getMonth() + 1).padStart(2, '0');
  var vDay = String(d.getDate()).padStart(2, '0');
  var validity = vYear + '-' + vMonth + '-' + vDay;

  // 7.12 币种换算
  var finalCurrency = currency || 'USD';
  var conversionRate = 1;
  if (finalCurrency === 'EUR') {
    conversionRate = exchangeRates.rates.USDEUR;
  }

  var convert = function (amount) {
    return round2(amount * conversionRate);
  };

  return {
    success: true,
    data: {
      sku: sku,
      productName: product.name,
      productNameCn: product.nameCn,
      hsCode: product.hsCode,
      qty: qty,
      unitPrice: convert(unitPrice),
      goodsValue: convert(goodsValue),
      localCharges: convert(localCharges),
      fob: convert(fob),
      freight: convert(freight),
      cfr: convert(cfr),
      insuranceRate: insuranceConfig.rate,
      insuranceCoverage: insuranceConfig.coverage,
      insurance: convert(insurance),
      cif: convert(cif),
      totalAmount: convert(totalAmount),
      currency: finalCurrency,
      cartons: cartons,
      grossWeight: grossWeight,
      validity: validity,
      quoteDate: quoteDate,
      exchangeRate: {
        snapshotTimeDisplay: exchangeRates.snapshotTimeDisplay,
        appliedRate: conversionRate,
      },
      priceListVersion: priceListVersion,
      freightUpdate: freightUpdate,
      incoterm: incoterm,
      destination: destination,
    },
  };
}

// ============================================================
// 8. 预置样例解析结果
// ============================================================
var sampleInquiries = {
  A: {
    text:
      'Dear Sir/Madam,\n\nWe are interested in your HS2000 series products. We would like to order approximately 300 pieces for our German market. Could you please quote us CIF basis?\n\nBest regards,\nHans Mueller\nMueller GmbH',
    parseResult: {
      parsed: {
        skuQuery: 'HS2000',
        qty: 300,
        qtyNote: '\u7ea6\u6570',
        destination: 'Germany',
        destinationNote: '\u56fd\u5bb6\u975e\u6e2f\u53e3',
        incoterm: 'CIF',
        company: 'Mueller GmbH',
        language: 'en',
        confidence: 'low',
        ambiguousFields: ['sku', 'qty', 'destination'],
      },
      isAmbiguous: true,
      candidates: [
        { sku: 'QP-001', name: 'HS2000-100 Standard Type', nameCn: 'HS2000-100 \u6807\u51c6\u578b' },
        { sku: 'QP-002', name: 'HS2000-200 Heavy Duty Type', nameCn: 'HS2000-200 \u91cd\u578b' },
        { sku: 'QP-003', name: 'HS2000-300 High Temp Type', nameCn: 'HS2000-300 \u9ad8\u6e29\u578b' },
      ],
      questions: [
        {
          id: 'sku',
          label: '\u5ba2\u6237\u63d0\u5230\u7684 "HS2000 \u7cfb\u5217" \u5bf9\u5e94\u591a\u4e2a\u578b\u53f7\uff0c\u8bf7\u786e\u8ba4\u5177\u4f53\u578b\u53f7\uff1a',
          options: ['QP-001', 'QP-002', 'QP-003'],
        },
        {
          id: 'qty',
          label: '"\u7ea6 300 \u4ef6" \u662f\u7ea6\u6570\uff0c\u8bf7\u786e\u8ba4\u7cbe\u786e\u6570\u91cf\uff08\u5f71\u54cd\u4ef7\u683c\u6863\u4f4d\uff09\uff1a',
          options: ['300', '250', '200'],
        },
        {
          id: 'destination',
          label: '\u5ba2\u6237\u8bf4 "\u53d1\u5fb7\u56fd"\uff0c\u8bf7\u786e\u8ba4\u76ee\u7684\u6e2f\uff1a',
          options: ['Hamburg', 'Bremerhaven'],
        },
      ],
    },
  },
  B: {
    text:
      'Dear Sales Team,\n\nWe would like to order 600 pcs of HS-2000A, CIF Hamburg. Please send us your best offer.\n\nThank you,\nSarah Johnson\nAtlantic Trading Ltd.',
    parseResult: {
      parsed: {
        sku: 'HS-2000A',
        qty: 600,
        destination: 'Hamburg',
        incoterm: 'CIF',
        company: 'Atlantic Trading Ltd.',
        language: 'en',
        confidence: 'high',
        ambiguousFields: [],
      },
      isAmbiguous: false,
    },
  },
  C: {
    text:
      'Hello,\n\nWe need 800 pcs of HS-2000A, CIF Santos, Brazil. Looking forward to your quotation.\n\nRegards,\nCarlos Silva\nBrasil Importacao S.A.',
    parseResult: {
      parsed: {
        sku: 'HS-2000A',
        qty: 800,
        destination: 'Santos',
        incoterm: 'CIF',
        company: 'Brasil Importacao S.A.',
        language: 'en',
        confidence: 'high',
        ambiguousFields: [],
      },
      isAmbiguous: false,
    },
  },
};

// ============================================================
// 9. 自由文本解析（规则引擎，不调用模型）
// ============================================================
function parseInquiry(text) {
  if (!text || text.trim().length === 0) {
    return { success: false, error: { code: 'EMPTY_INPUT', message: '\u8bf7\u8f93\u5165\u8be2\u76d8\u5185\u5bb9' } };
  }

  var upper = text.toUpperCase();
  var result = {
    sku: null,
    skuQuery: null,
    qty: null,
    qtyNote: null,
    destination: null,
    destinationNote: null,
    incoterm: null,
    company: null,
    language: 'en',
    confidence: 'medium',
    ambiguousFields: [],
  };

  // 提取 Incoterm
  if (/\bCIF\b/i.test(text)) {
    result.incoterm = 'CIF';
  } else if (/\bCFR\b/i.test(text)) {
    result.incoterm = 'CFR';
  } else if (/\bFOB\b/i.test(text)) {
    result.incoterm = 'FOB';
  }

  // 提取数量
  var qtyMatch = text.match(/(\d[\d,]*)\s*(?:pcs|pieces|units|sets)?/i);
  if (qtyMatch) {
    result.qty = parseInt(qtyMatch[1].replace(/,/g, ''), 10);
  }
  if (/\b(?:about|approximately|around|approx\.?)\b/i.test(text)) {
    result.qtyNote = '\u7ea6\u6570';
  }

  // 提取型号
  var skuPatterns = [
    /HS-2000A\b/i,
    /HS-2000B\b/i,
    /HS2000A\b/i,
    /HS2000B\b/i,
    /QP-00[123]\b/i,
    /QP00[123]\b/i,
  ];
  var skuFound = null;
  for (var i = 0; i < skuPatterns.length; i++) {
    var m = text.match(skuPatterns[i]);
    if (m) {
      skuFound = m[0].toUpperCase().replace(/[-\s]/g, '');
      // Normalize to canonical form
      if (skuFound === 'HS2000A') skuFound = 'HS-2000A';
      else if (skuFound === 'HS2000B') skuFound = 'HS-2000B';
      else if (skuFound === 'QP001') skuFound = 'QP-001';
      else if (skuFound === 'QP002') skuFound = 'QP-002';
      else if (skuFound === 'QP003') skuFound = 'QP-003';
      result.sku = skuFound;
      break;
    }
  }

  // 如果没有精确型号，尝试模糊匹配
  if (!result.sku) {
    var hs2000Match = text.match(/HS\s*2000\s*(?:series|type)?/i);
    if (hs2000Match) {
      result.skuQuery = 'HS2000';
      result.ambiguousFields.push('sku');
    }
  }

  // 提取目的港
  var ports = ['Hamburg', 'Los Angeles', 'Dubai', 'Singapore', 'Santos', 'Rotterdam', 'Shanghai', 'Bremerhaven'];
  for (var j = 0; j < ports.length; j++) {
    if (new RegExp('\\b' + ports[j] + '\\b', 'i').test(text)) {
      result.destination = ports[j];
      break;
    }
  }

  // 如果没有找到港口，检查国家
  if (!result.destination) {
    var countryPortMap = {
      germany: 'Hamburg',
      brazil: 'Santos',
      usa: 'Los Angeles',
      'united states': 'Los Angeles',
      uae: 'Dubai',
      singapore: 'Singapore',
    };
    for (var country in countryPortMap) {
      if (new RegExp('\\b' + country + '\\b', 'i').test(text)) {
        result.destination = countryPortMap[country];
        result.destinationNote = '\u7531\u56fd\u5bb6\u540d\u79f0\u63a8\u7b97';
        break;
      }
    }
  }

  // 提取公司名（签名行）
  var lines = text.split('\n').filter(function (l) { return l.trim().length > 0; });
  var lastLine = lines[lines.length - 1];
  if (lastLine && !/^(regards|thanks|best|sincerely|dear)/i.test(lastLine.trim())) {
    var companyMatch = lastLine.match(/(?:^|,\s*)([A-Z][A-Za-z\s.&]+(?:Ltd|GmbH|S\.A\.|Inc|Corp|Co|Trading|Import|Export)[A-Za-z\s.&]*)/);
    if (companyMatch) {
      result.company = companyMatch[1].trim();
    }
  }

  // 判断置信度
  if (!result.sku && !result.skuQuery) {
    result.confidence = 'low';
    result.ambiguousFields.push('sku');
  }
  if (!result.qty) {
    result.confidence = 'low';
    result.ambiguousFields.push('qty');
  }
  if (!result.destination) {
    result.confidence = 'low';
    result.ambiguousFields.push('destination');
  }
  if (result.qtyNote) {
    result.ambiguousFields.push('qty');
  }

  // 判断是否需要澄清
  var isAmbiguous = result.ambiguousFields.length > 0;

  // 如果有模糊 SKU，搜索候选
  var candidates = [];
  var questions = [];
  if (result.skuQuery) {
    var searchResults = searchSku(result.skuQuery);
    candidates = searchResults.map(function (r) {
      return { sku: r.sku, name: r.name, nameCn: r.nameCn };
    });

    if (candidates.length > 0) {
      questions.push({
        id: 'sku',
        label: '\u5ba2\u6237\u63d0\u5230\u7684\u578b\u53f7\u5bf9\u5e94\u591a\u4e2a\u4ea7\u54c1\uff0c\u8bf7\u786e\u8ba4\u5177\u4f53\u578b\u53f7\uff1a',
        options: candidates.map(function (c) { return c.sku; }),
      });
    }

    // 如果型号歧义，清除 sku 字段
    result.sku = null;
  }

  if (result.qtyNote && result.qty) {
    questions.push({
      id: 'qty',
      label: '\u6570\u91cf\u4e3a\u7ea6\u6570\uff0c\u8bf7\u786e\u8ba4\u7cbe\u786e\u6570\u91cf\uff08\u5f71\u54cd\u4ef7\u683c\u6863\u4f4d\uff09\uff1a',
      options: [String(result.qty), String(Math.max(1, result.qty - 50)), String(Math.max(1, result.qty - 100))],
    });
  }

  if (result.destinationNote) {
    questions.push({
      id: 'destination',
      label: '\u76ee\u7684\u5730\u7531\u56fd\u5bb6\u540d\u79f0\u63a8\u7b97\uff0c\u8bf7\u786e\u8ba4\u76ee\u7684\u6e2f\uff1a',
      options: [result.destination],
    });
  }

  return {
    success: true,
    parsed: result,
    isAmbiguous: isAmbiguous,
    candidates: candidates,
    questions: questions,
  };
}

// ============================================================
// 10. 生成回信草稿
// ============================================================
function generateReplyDraft(parsed, quoteData) {
  if (!quoteData) return null;

  var fm = function (amount) {
    return formatMoney(amount, quoteData.currency);
  };

  var subject = 'Re: Quotation for ' + quoteData.productName + ' - ' + quoteData.incoterm + ' ' + quoteData.destination;

  var body =
    'Dear ' + (parsed.company ? 'Sir/Madam at ' + parsed.company : 'Sir/Madam') + ',\n\n' +
    'Thank you for your inquiry. We are pleased to offer the following quotation:\n\n' +
    'Product: ' + quoteData.productName + '\n' +
    'Quantity: ' + quoteData.qty + ' pcs\n' +
    'Unit Price: ' + fm(quoteData.unitPrice) + ' (' + quoteData.incoterm + ' ' + quoteData.destination + ')\n' +
    'Total Amount: ' + fm(quoteData.totalAmount) + '\n\n' +
    'Packing: ' + quoteData.cartons + ' cartons, Gross Weight: ' + quoteData.grossWeight + ' kg\n' +
    'Validity: ' + quoteData.validity + '\n' +
    'Payment Terms: T/T 30% advance, 70% before shipment\n' +
    'Delivery: 15-20 working days after order confirmation\n' +
    'Loading Port: Shanghai, China\n\n' +
    'Please note this quotation is valid until ' + quoteData.validity + '. ' +
    'Prices are subject to change after validity period.\n\n' +
    'We look forward to receiving your order.\n\n' +
    'Best regards,\n' +
    'Sales Team';

  return { subject: subject, body: body };
}

// ============================================================
// Exports
// ============================================================
module.exports = {
  productTable: productTable,
  freightTable: freightTable,
  exchangeRates: exchangeRates,
  localChargesConfig: localChargesConfig,
  insuranceConfig: insuranceConfig,
  priceListVersion: priceListVersion,
  freightUpdate: freightUpdate,
  quoteValidityDays: quoteValidityDays,
  searchSku: searchSku,
  calcQuote: calcQuote,
  parseInquiry: parseInquiry,
  generateReplyDraft: generateReplyDraft,
  formatMoney: formatMoney,
  sampleInquiries: sampleInquiries,
};
