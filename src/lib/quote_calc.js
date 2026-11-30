/**
 * 扣子编程（code.coze.cn）网页应用用的报价内核：与仓库 backend/quote_calc.py 同口径。
 *
 * 为什么单独给一份 JS：
 * 扣子编程生成的是 Next.js 项目，前端/Route Handler 都是 JavaScript/TypeScript，
 * 直接 import 这个文件即可，不需要再让模型"重写一遍算价"，避免数字漂移。
 *
 * 金额一律用「分」做整数运算，只在展示时转成两位小数字符串：
 * priceCents = 250 表示 2.50
 * goodsCents = priceCents * quantity
 * 这样 0.1 + 0.2 这类浮点问题不会进到报价单里。
 *
 * 用法（放在项目 lib/quote_calc.js）：
 * import { calcQuote, QuoteError } from "@/lib/quote_calc";
 * const quote = calcQuote({ skuCode: "QP-001", quantity: 600, destPort: "HAMBURG", today: "2026-11-15" });
 */

export const PRODUCTS = {
  "QP-001": {
    skuCode: "QP-001",
    model: "HS-2000A",
    aliases: ["HS2000", "HS-2000", "2000A"],
    nameEn: "Stainless Steel Hinge HS-2000A",
    nameCn: "不锈钢合页",
    unit: "pcs",
    moq: 100,
    tiers: [
      { minQty: 1, priceCents: 250 },
      { minQty: 501, priceCents: 220 },
      { minQty: 2001, priceCents: 195 },
    ],
    currency: "USD",
    incotermBase: "FOB",
    basePort: "Shanghai",
    leadTimeDays: 35,
    cartonQty: 50,
    grossWeightKg: 12.5,
    validFrom: "2026-10-01",
    validTo: "2027-01-31",
    priceVersion: "V2026-10-A",
    hsCode: "8302.30",
  },
  "QP-002": {
    skuCode: "QP-002",
    model: "HS-2000B",
    aliases: ["HS2000B", "2000B"],
    nameEn: "Hydraulic Damped Hinge HS-2000B",
    nameCn: "液压缓冲合页",
    unit: "pcs",
    moq: 50,
    tiers: [
      { minQty: 1, priceCents: 310 },
      { minQty: 301, priceCents: 285 },
    ],
    currency: "USD",
    incotermBase: "FOB",
    basePort: "Shanghai",
    leadTimeDays: 30,
    cartonQty: 40,
    grossWeightKg: 14,
    validFrom: "2026-10-01",
    validTo: "2027-01-31",
    priceVersion: "V2026-10-A",
    hsCode: "8302.30",
  },
  "QP-003": {
    skuCode: "QP-003",
    model: "HS-2000C",
    aliases: ["HS2000C", "2000C"],
    nameEn: "Concealed Hinge HS-2000C",
    nameCn: "隐藏式合页",
    unit: "pcs",
    moq: 200,
    tiers: [
      { minQty: 1, priceCents: 420 },
      { minQty: 501, priceCents: 395 },
      { minQty: 1001, priceCents: 370 },
    ],
    currency: "USD",
    incotermBase: "FOB",
    basePort: "Shanghai",
    leadTimeDays: 40,
    cartonQty: 60,
    grossWeightKg: 15.2,
    validFrom: "2026-10-01",
    validTo: "2027-01-31",
    priceVersion: "V2026-10-A",
    hsCode: "8302.30",
  },
  "QP-004": {
    skuCode: "QP-004",
    model: "CW-500",
    aliases: ["CW500", "门吸500"],
    nameEn: "Magnetic Door Stopper CW-500",
    nameCn: "磁力门吸",
    unit: "pcs",
    moq: 200,
    tiers: [
      { minQty: 1, priceCents: 95 },
      { minQty: 2001, priceCents: 82 },
    ],
    currency: "USD",
    incotermBase: "FOB",
    basePort: "Shanghai",
    leadTimeDays: 25,
    cartonQty: 200,
    grossWeightKg: 18.6,
    validFrom: "2026-10-01",
    validTo: "2027-01-31",
    priceVersion: "V2026-10-A",
    hsCode: "8302.41",
  },
  "QP-005": {
    skuCode: "QP-005",
    model: "TB-900",
    aliases: ["TB900", "工具包900"],
    nameEn: "Installation Tool Kit TB-900",
    nameCn: "安装工具包",
    unit: "set",
    moq: 50,
    tiers: [
      { minQty: 1, priceCents: 680 },
      { minQty: 101, priceCents: 620 },
    ],
    currency: "USD",
    incotermBase: "FOB",
    basePort: "Shanghai",
    leadTimeDays: 45,
    cartonQty: 20,
    grossWeightKg: 22,
    validFrom: "2026-10-01",
    validTo: "2026-11-20",
    priceVersion: "V2026-10-A",
    hsCode: "8205.59",
  },
};

export const FREIGHT = [
  { port: "HAMBURG", mode: "LCL", fromKg: 0, toKg: 99.999, containerType: "", priceCents: 30000, currency: "USD", updatedOn: "2026-11-10" },
  { port: "HAMBURG", mode: "LCL", fromKg: 100, toKg: 299.999, containerType: "", priceCents: 38000, currency: "USD", updatedOn: "2026-11-10" },
  { port: "HAMBURG", mode: "LCL", fromKg: 300, toKg: 499.999, containerType: "", priceCents: 52000, currency: "USD", updatedOn: "2026-11-10" },
  { port: "HAMBURG", mode: "LCL", fromKg: 500, toKg: 999999, containerType: "", priceCents: 70000, currency: "USD", updatedOn: "2026-11-10" },
  { port: "HAMBURG", mode: "FCL", fromKg: 0, toKg: 999999, containerType: "20GP", priceCents: 185000, currency: "USD", updatedOn: "2026-11-10" },
  { port: "LOSANGELES", mode: "LCL", fromKg: 0, toKg: 999999, containerType: "", priceCents: 42000, currency: "USD", updatedOn: "2026-11-08" },
  { port: "ROTTERDAM", mode: "LCL", fromKg: 0, toKg: 999999, containerType: "", priceCents: 41000, currency: "USD", updatedOn: "2026-11-09" },
  { port: "FELIXSTOWE", mode: "LCL", fromKg: 0, toKg: 999999, containerType: "", priceCents: 39500, currency: "USD", updatedOn: "2026-11-09" },
];

export const FX = {
  snapshotAt: "2026-11-14T18:00:00+08:00",
  source: "fixture-manual",
  rates: { "USD/CNY": 7.18, "USD/EUR": 0.92, "EUR/USD": 1.087, "USD/GBP": 0.79 },
};

export const POLICY = {
  insuranceRate: 0.003,
  insuranceMarkup: 1.1,
  fxBufferRatio: 0.015,
  maxValidityDays: 7,
};

const DEFAULT_LOCAL_CHARGES = { truckingCents: 8000, customsCents: 5000, portChargesCents: 12000 };

export class QuoteError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "QuoteError";
    this.code = code;
  }
}

const fmt = (cents) => (cents / 100).toFixed(2);

/** 运价表版本（取最新更新日期，随 FREIGHT 数据滚动） */
export const FREIGHT_TABLE_VERSION = "FR-2026-11-10";

/**
 * 运价查询（工具层与算价内核共用同一份数据和匹配规则）。
 * 返回 found=false 时附 reason：NO_DEST_PORT / NO_COVERAGE。
 */
export function lookupFreight(destPort, grossWeightKg, wantedMode = "LCL", wantedContainer = "") {
  const dest = String(destPort || "").trim().toUpperCase();
  if (!dest) return { found: false, entry: null, reason: "NO_DEST_PORT" };
  const candidates = FREIGHT.filter(
    (r) =>
      r.port === dest &&
      r.mode === String(wantedMode).toUpperCase() &&
      (!wantedContainer || r.containerType === String(wantedContainer).toUpperCase()) &&
      grossWeightKg >= r.fromKg &&
      grossWeightKg <= r.toKg
  );
  if (!candidates.length) return { found: false, entry: null, reason: "NO_COVERAGE" };
  const entry = candidates.sort((a, b) => a.toKg - a.fromKg - (b.toKg - b.fromKg))[0];
  return { found: true, entry };
}

/** 包装计算（箱数 / 毛重），报价编排与前端待人工核价摘要共用同一套规则 */
export function computePacking(skuCode, quantity) {
  const product = PRODUCTS[String(skuCode || "").trim().toUpperCase()];
  if (!product) return null;
  const cartons = Math.ceil(Number(quantity) / product.cartonQty);
  const grossWeightKg = Math.round(cartons * product.grossWeightKg * 1000) / 1000;
  return {
    skuCode: product.skuCode,
    model: product.model,
    nameEn: product.nameEn,
    unit: product.unit,
    cartons,
    grossWeightKg,
  };
}

const addDays = (isoDate, days) => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const normalize = (s) =>
  String(s || "")
    .toUpperCase()
    .replace(/系列|合页|铰链|门吸|工具包/g, "")
    .replace(/[\s\-_/]/g, "");

/** 型号/别名 → SKU，只做精确匹配（供已知型号时使用）。 */
export function matchSku(keyword) {
  const key = normalize(keyword);
  if (!key) return [];
  return Object.values(PRODUCTS).filter((p) =>
    [p.skuCode, p.model, ...p.aliases].some((x) => normalize(x) === key)
  );
}

/**
 * 型号召回：精确命中优先；没有精确命中时退化为前缀匹配。
 * 返回 0 条 = 价格表没有；1 条 = 可直接报价；多条 = 歧义，必须澄清。
 * 候选只能来自这里，模型无权新增。
 */
export function searchSku(keyword) {
  const key = normalize(keyword);
  if (!key) return [];
  const all = Object.values(PRODUCTS);
  const exact = all.filter((p) =>
    [p.skuCode, p.model, ...p.aliases].some((x) => normalize(x) === key)
  );
  const prefix = all.filter((p) =>
    [p.skuCode, p.model, ...p.aliases].some((x) => {
      const n = normalize(x);
      return n && (n.startsWith(key) || key.startsWith(n));
    })
  );
  const merged = [...exact, ...prefix.filter((p) => !exact.includes(p))];
  return merged;
}

export function calcQuote({
  skuCode,
  quantity,
  destPort,
  today,
  quoteCurrency = "",
  freightMode = "LCL",
  containerType = "",
  localCharges = DEFAULT_LOCAL_CHARGES,
  incoterm = "CIF",
  fx = null,
}) {
  const product = PRODUCTS[String(skuCode || "").trim().toUpperCase()];
  if (!product) throw new QuoteError("PRODUCT_NOT_FOUND", `价格表里没有 SKU：${skuCode || "(空)"}`);

  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new QuoteError("INVALID_QUANTITY", `数量必须是正整数：${quantity}`);
  }
  if (qty < product.moq) {
    throw new QuoteError("MOQ_NOT_MET", `数量 ${qty} 低于 MOQ ${product.moq}，是否加价接单需人工决定`);
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(today || ""))) {
    throw new QuoteError("BAD_INPUT", `today 必须是 YYYY-MM-DD：${today}`);
  }
  if (today < product.validFrom || today > product.validTo) {
    throw new QuoteError(
      "PRICE_TABLE_EXPIRED",
      `${product.skuCode} 价格表有效期 ${product.validFrom} ~ ${product.validTo}，报价日 ${today}`
    );
  }

  const tiers = [...product.tiers].sort((a, b) => a.minQty - b.minQty);
  const tier = tiers.filter((t) => qty >= t.minQty).pop();
  if (!tier) throw new QuoteError("TIER_NOT_FOUND", `数量 ${qty} 未命中任何阶梯档`);

  const goodsCents = tier.priceCents * qty;
  const localCents =
    (localCharges.truckingCents || 0) + (localCharges.customsCents || 0) + (localCharges.portChargesCents || 0);
  const fobCents = goodsCents + localCents;

  const cartons = Math.ceil(qty / product.cartonQty);
  const grossWeightKg = Math.round(cartons * product.grossWeightKg * 1000) / 1000;

  const dest = String(destPort || "").trim().toUpperCase();
  if (!dest && incoterm !== 'FOB') throw new QuoteError("FREIGHT_NOT_AVAILABLE", "目的港为空，不能猜一个运价");
  const wantedMode = String(freightMode || "LCL").toUpperCase();
  const wantedContainer = String(containerType || "").toUpperCase();
  let freight = { priceCents: 0, currency: product.currency, fromKg: 0, toKg: 0, port: dest, mode: wantedMode, updatedOn: "" };
  if (dest) {
    const lk = lookupFreight(dest, grossWeightKg, wantedMode, wantedContainer);
    if (!lk.found && incoterm !== 'FOB') {
      throw new QuoteError(
        "FREIGHT_NOT_AVAILABLE",
        `未找到运价：目的港=${dest}，方式=${wantedMode}，柜型=${wantedContainer || "-"}，毛重=${grossWeightKg}kg。请人工填写运价`
      );
    }
    if (lk.found) {
      freight = { ...lk.entry, port: dest, mode: wantedMode };
      if (freight.currency !== product.currency) {
        throw new QuoteError("CURRENCY_MISMATCH", `运价币种 ${freight.currency} 与产品币种 ${product.currency} 不一致`);
      }
    }
  }

  const cfrCents = fobCents + freight.priceCents;
  const factor = 1 - POLICY.insuranceRate * POLICY.insuranceMarkup;
  const cifCents = Math.round((fobCents + freight.priceCents) / factor);
  const insuranceCents = cifCents - cfrCents;

  const quoteCcy = String(quoteCurrency || product.currency).toUpperCase();
  let fxPair = "";
  let fxRate = 1;
  // fxSource / fxSnapshot: use live fx if provided, else locked fixture
  const fxSource = fx ? (fx.source || "live") : "locked-fixture";
  const fxSnapshotDisplay = fx ? (fx.fetchedAt || "") : (FX.snapshotAt ? "2026-11-14 18:00" : "");
  // totalAmount follows the requested incoterm
  const baseCents = incoterm === 'FOB' ? fobCents : incoterm === 'CFR' ? cfrCents : cifCents;
  let totalCents = baseCents;
  if (quoteCcy !== product.currency) {
    const direct = `${product.currency}/${quoteCcy}`;
    const inverse = `${quoteCcy}/${product.currency}`;
    // Try live fx first, then locked fixture
    if (fx) {
      if (quoteCcy === "CNY" && fx.rate) {
        fxPair = direct;
        fxRate = fx.rate;
      } else if (quoteCcy === "EUR" && fx.rates && fx.rates.EUR) {
        fxPair = direct;
        fxRate = fx.rates.EUR;
      } else if (quoteCcy === "GBP" && fx.rates && fx.rates.GBP) {
        fxPair = direct;
        fxRate = fx.rates.GBP;
      }
    }
    if (!fxPair && FX.rates[direct]) {
      fxPair = direct;
      fxRate = FX.rates[direct];
    } else if (!fxPair && FX.rates[inverse]) {
      fxPair = direct;
      fxRate = Number((1 / FX.rates[inverse]).toFixed(6));
    }
    if (!fxPair) {
      throw new QuoteError("FX_RATE_NOT_FOUND", `缺少汇率 ${direct}（含反向 ${inverse}）`);
    }
    totalCents = Math.round(baseCents * fxRate * (1 + POLICY.fxBufferRatio));
  }

  const validityUntil = [product.validTo, addDays(today, POLICY.maxValidityDays)].sort()[0];

  return {
    ok: true,
    skuCode: product.skuCode,
    model: product.model,
    nameEn: product.nameEn,
    unit: product.unit,
    quantity: qty,
    tierMinQty: tier.minQty,
    unitPrice: fmt(tier.priceCents),
    goodsValue: fmt(goodsCents),
    localCharges: fmt(localCents),
    fobValue: fmt(fobCents),
    freightCost: fmt(freight.priceCents),
    cfrValue: fmt(cfrCents),
    insuranceCost: fmt(insuranceCents),
    cifValue: fmt(cifCents),
    totalCartons: cartons,
    totalGrossWeightKg: grossWeightKg.toFixed(3),
    currency: product.currency,
    quoteCurrency: quoteCcy,
    fxPair,
    fxRate: String(fxRate),
    fxSnapshotAt: fxPair ? fxSnapshotDisplay : "",
    fxSource,
    totalAmount: fmt(totalCents),
    validityUntil,
    priceVersion: product.priceVersion,
    incotermBase: product.incotermBase,
    basePort: product.basePort,
    destPort: dest,
    leadTimeDays: product.leadTimeDays,
    hsCode: product.hsCode,
    displayUpTo: incoterm,
    piItems: [
      {
        no: 1,
        model: product.model,
        description: product.nameEn,
        hsCode: product.hsCode,
        qty,
        unit: product.unit,
        unitPrice: fmt(tier.priceCents),
        amount: fmt(goodsCents),
      },
    ],
    calcTrace:
      `货值 ${fmt(tier.priceCents)}x${qty}=${fmt(goodsCents)}；` +
      `FOB=${fmt(goodsCents)}+${fmt(localCents)}=${fmt(fobCents)}；` +
      `箱数=ceil(${qty}/${product.cartonQty})=${cartons}，毛重=${grossWeightKg.toFixed(3)}kg；` +
      `运费=${fmt(freight.priceCents)}（${dest} ${freight.fromKg}-${freight.toKg}kg）；` +
      `CFR=${fmt(cfrCents)}；CIF=(${fmt(fobCents)}+${fmt(freight.priceCents)})/(1-0.003x1.10)=${fmt(cifCents)}；` +
      `总额=${fmt(totalCents)} ${quoteCcy}；有效期=${validityUntil}`,
  };
}
