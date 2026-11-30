'use client';

import { useState, useCallback, useEffect } from 'react';
import { PIInvoice } from '@/components/pi-invoice';
import { PRODUCTS, computePacking } from '@/lib/quote_calc';
import type { ToolEvent } from '@/lib/tool_types';

// ============================================================
// Types
// ============================================================
type Phase = 'idle' | 'parsing' | 'clarify' | 'quoting' | 'success' | 'error';
type Currency = 'USD' | 'EUR';

// 服务端锁定/实时汇率结果（工具调用返回，回信/明细/PI 引用同一对象）
interface FxResult {
  status: 'live' | 'locked' | 'pending';
  pair: string;
  rate: number | null;
  source: string;
  supplierUpdatedAt: string;
  fetchedAt: string;
  snapshotAt?: string;
  drill?: boolean;
  failureReason?: string;
}

// 服务端运价查询结果（工具调用返回）
interface FreightResult {
  found: boolean;
  reason?: 'NO_COVERAGE' | 'NO_DEST_PORT';
  port: string;
  mode: string;
  weightKg?: number;
  weightBracket: string;
  currency?: string;
  ratePerShipment?: string;
  source: string;
  tableVersion?: string;
  updatedOn: string;
  validity: string;
}

interface ParsedData {
  skuCode?: string | null;
  skuQuery?: string | null;
  quantity: number | null;
  qtyNote?: string | null;
  destPort?: string | null;
  incoterm: string;
  company?: string | null;
  language: string;
  confidence: string;
  ambiguousFields: string[];
  skuQtyPairs?: Array<{ skuCode: string; model: string; qtys: number[] }>;
  qtyOptions?: number[];
  discount_request?: boolean;
  credit_request?: boolean;
  sample_request?: boolean;
  evidence?: { sku?: string; quantity?: string; incoterm?: string; destination?: string };
}

interface Candidate {
  skuCode: string;
  model: string;
  nameEn: string;
  nameCn: string;
}

interface Question {
  id: string;
  label: string;
  options: string[];
}

interface QuoteData {
  ok: boolean;
  skuCode: string;
  model: string;
  nameEn: string;
  unit: string;
  quantity: number;
  tierMinQty: number;
  unitPrice: string;
  goodsValue: string;
  localCharges: string;
  fobValue: string;
  freightCost: string;
  cfrValue: string;
  insuranceCost: string;
  cifValue: string;
  totalCartons: number;
  totalGrossWeightKg: string;
  currency: string;
  quoteCurrency: string;
  fxPair: string;
  fxRate: string;
  fxSnapshotAt: string;
  totalAmount: string;
  validityUntil: string;
  quoteDate: string;
  priceVersion: string;
  incotermBase: string;
  basePort: string;
  destPort: string;
  leadTimeDays: number;
  hsCode: string;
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
  calcTrace: string;
}

interface ReplyDraft {
  subject: string;
  body: string;
}

interface ErrorInfo {
  code: string;
  message: string;
}

// ============================================================
// Helpers
// ============================================================
function fmtAmount(amount: string, currency: string): string {
  return `${currency} ${amount}`;
}

// 空字段统一显示「待确认」
function displayVal(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === '') return '待确认';
  return String(v);
}

// ============================================================
// FX Snapshot (locked fixture as initial, live rate fetched on load)
// ============================================================
interface FxSnapshot {
  rate: number;
  rates?: { EUR?: number; GBP?: number };
  source: string;
  fetchedAt: string;
  isLive: boolean;
}

const LOCKED_FX: FxSnapshot = {
  rate: 7.18,
  source: 'locked-fixture',
  fetchedAt: '2026-11-14 18:00',
  isLive: false,
};

// Freight update date (max of FREIGHT.updatedOn, manually maintained)
const FREIGHT_UPDATED = '2026-11-10';

// 服务端锁定汇率快照来源（与 fx_service 保持一致，用于待确认汇率提示）
const FX_SNAPSHOT_SOURCE = '锁定快照（演示数据）';

// 固定演示快照：三个预置样例统一用 2026-11-15 + USD（评审可复现）
const DEMO_SNAPSHOT = { date: '2026-11-15', currency: 'USD' } as const;

function unitSingular(unit: string): string {
  return unit === 'pcs' ? 'pc' : unit.replace(/s$/, '');
}

// 错误码 → 下一步建议
const ERROR_SUGGESTIONS: Record<string, string> = {
  PRICE_TABLE_EXPIRED: '价格表已过期：请在价格有效期内的报价日期重试，或联系业务员更新价格表。Price table expired: retry with a date within validity, or ask sales to update the price list.',
  FREIGHT_NOT_AVAILABLE: '运价缺失：Santos 等港口暂无运价覆盖，请复制核价信息转交业务员人工填价后重试。Freight rate missing: copy the price-request summary and hand it to sales for a manual rate.',
  UNSUPPORTED_INCOTERM: '本工具仅支持 FOB / CFR / CIF，请改用支持术语或转人工确认。Only FOB/CFR/CIF are supported; switch terms or escalate.',
  MOQ_NOT_MET: '数量低于 MOQ：是否加价接单需业务员确认。Quantity below MOQ: sales decision required.',
  PRODUCT_NOT_FOUND: '型号不在价格表中：请核对型号或转人工。Model not in price list: verify or escalate.',
  FX_RATE_NOT_FOUND: '缺少对应汇率：请更换报价币种或转人工。FX rate missing: switch quote currency or escalate.',
  FX_PENDING: '待确认汇率：实时汇率不可用且锁定快照已超有效期，金额暂不生成。FX pending: live rate unavailable and locked snapshot expired — amounts are on hold.',
  CURRENCY_MISMATCH: '运价与产品币种不一致：请转人工确认。Currency mismatch: escalate.',
  INVALID_QUANTITY: '数量必须为正整数。Quantity must be a positive integer.',
  TIER_NOT_FOUND: '数量未命中价格阶梯：请核对数量。No price tier matched: verify quantity.',
  BAD_INPUT: '参数格式有误：请检查输入后重试。Bad input: check and retry.',
  NETWORK_ERROR: '网络请求失败：请重试。Network error: please retry.',
};

// 歧义字段 → 待确认标签
const FIELD_LABELS: Record<string, string> = {
  sku: '型号',
  sku_multi: '型号组合',
  qty: '数量',
  qty_multi: '数量方案',
  destination: '目的港',
  incoterm: '贸易条款',
};

// All 5 SKUs for clarification and info drawer
const ALL_SKUS = [
  { skuCode: 'QP-001', model: 'HS-2000A', nameCn: '不锈钢合页', nameEn: 'Stainless Steel Hinge HS-2000A', series: 'HS-2000 系列' },
  { skuCode: 'QP-002', model: 'HS-2000B', nameCn: '液压缓冲合页', nameEn: 'Hydraulic Damped Hinge HS-2000B', series: 'HS-2000 系列' },
  { skuCode: 'QP-003', model: 'HS-2000C', nameCn: '隐藏式合页', nameEn: 'Concealed Hinge HS-2000C', series: 'HS-2000 系列' },
  { skuCode: 'QP-004', model: 'CW-500', nameCn: '磁力门吸', nameEn: 'Magnetic Door Stopper CW-500', series: '' },
  { skuCode: 'QP-005', model: 'TB-900', nameCn: '安装工具包', nameEn: 'Installation Tool Kit TB-900', series: '' },
];

// All 6 ports for info drawer
const ALL_PORTS = [
  { code: 'HAMBURG', nameCn: '汉堡', nameEn: 'Hamburg', hasFreight: true },
  { code: 'ROTTERDAM', nameCn: '鹿特丹', nameEn: 'Rotterdam', hasFreight: true },
  { code: 'LOS ANGELES', nameCn: '洛杉矶', nameEn: 'Los Angeles', hasFreight: true },
  { code: 'FELIXSTOWE', nameCn: '费利克斯托', nameEn: 'Felixstowe', hasFreight: true },
  { code: 'SHANGHAI', nameCn: '上海', nameEn: 'Shanghai', hasFreight: false, note: '起运港，不计运费' },
  { code: 'JEBEL ALI', nameCn: '杰贝阿里', nameEn: 'Jebel Ali', hasFreight: false },
];

// ============================================================
// Sample data (display texts shown in textarea)
// ============================================================
const SAMPLES = [
  {
    id: 'A',
    label: '示例1 · 型号歧义 300件',
    text: '您好，我们想采购 HS2000 系列合页，数量大概 300 件左右，发到德国，请报个价。',
  },
  {
    id: 'B',
    label: '示例2 · 跨档 600件',
    text: 'Dear Sir, this is Anna from Nordbau GmbH. Please quote 600 pcs of HS-2000A stainless steel hinge, CIF Hamburg. Payment 30% T/T deposit, 70% before shipment.',
  },
  {
    id: 'C',
    label: '示例3 · SANTOS 无运价 800件',
    text: 'Please quote 800 pcs HS-2000A, CIF Santos, shipment in December.',
  },
];

// ============================================================
// Main Component
// ============================================================
export default function Page() {
  const [inputText, setInputText] = useState('');
  const [currency, setCurrency] = useState<Currency>('USD');
  const [quoteDate, setQuoteDate] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [parsedData, setParsedData] = useState<ParsedData | null>(null);
  const [quoteResult, setQuoteResult] = useState<QuoteData | null>(null);
  const [replyDraft, setReplyDraft] = useState<ReplyDraft | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [clarifyAnswers, setClarifyAnswers] = useState<Record<string, string>>({});
  const [clarifyOther, setClarifyOther] = useState<Record<string, string>>({});
  const [errorInfo, setErrorInfo] = useState<ErrorInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedPriceReq, setCopiedPriceReq] = useState(false);
  const [escalated, setEscalated] = useState(false);
  const [activeSampleId, setActiveSampleId] = useState<string | null>(null);
  const [fxSnapshot, setFxSnapshot] = useState<FxSnapshot>(LOCKED_FX);
  const [fxLoading, setFxLoading] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // 工具调用与主动澄清：会话级状态（跨轮保留）
  const [fxDrill, setFxDrill] = useState(false); // 模拟汇率超时演练（仅本会话）
  const [toolLog, setToolLog] = useState<ToolEvent[]>([]); // 工具调用记录（跨轮累积）
  const [dealConfirmed, setDealConfirmed] = useState<Record<string, string | number | undefined>>({});
  const [dealPending, setDealPending] = useState<Array<{ field: string; label: string }>>([]);
  const [fxResult, setFxResult] = useState<FxResult | null>(null);
  const [freightResult, setFreightResult] = useState<FreightResult | null>(null);
  const [clarifyInput, setClarifyInput] = useState('');
  const [clarifyBusy, setClarifyBusy] = useState(false);

  // A4: Default quote date = today (Asia/Shanghai)
  useEffect(() => {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
    setQuoteDate(today);
  }, []);

  // FX: fetch live rate on page load (non-blocking, initial = locked fixture)
  const fetchFx = useCallback(async () => {
    setFxLoading(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch('/api/fx', { signal: controller.signal });
      const data = await res.json();
      if (data.ok) {
        setFxSnapshot({
          rate: data.rate,
          rates: data.rates,
          source: data.source,
          fetchedAt: data.fetchedAt,
          isLive: true,
        });
      }
      // If !data.ok, keep locked fixture (already initial state)
    } catch {
      // Keep locked fixture on network error
    } finally {
      clearTimeout(timeout);
      setFxLoading(false);
    }
  }, []);

  useEffect(() => { fetchFx(); }, [fetchFx]);

  // Freight expiry check
  const freightAge = Math.floor((Date.now() - new Date(FREIGHT_UPDATED + 'T00:00:00Z').getTime()) / 86400000);
  const freightExpired = freightAge > 7;

  // ---- Core flow ----
  const runQuote = useCallback(async (
    parsed: ParsedData,
    fixed?: { date: string; currency: string },
    isSample?: boolean
  ) => {
    if (!parsed.skuCode || !parsed.quantity) return;
    const isFob = (parsed.incoterm || '').toUpperCase() === 'FOB';
    if (!isFob && !parsed.destPort) return;

    const useDate = fixed?.date || quoteDate;
    const useCurrency = fixed?.currency || currency;

    setPhase('quoting');
    try {
      const res = await fetch('/api/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          skuCode: parsed.skuCode,
          quantity: parsed.quantity,
          destPort: parsed.destPort,
          today: useDate,
          quoteCurrency: useCurrency,
          company: parsed.company,
          incoterm: parsed.incoterm,
          creditRequest: parsed.credit_request || false,
          isSample: isSample || false,
          fxDrill, // 评审演练：模拟实时汇率超时，走同一条降级路径
        }),
      });
      const data = await res.json();

      if (data.success) {
        setQuoteResult(data.data);
        setReplyDraft(data.replyDraft);
        setFxResult(data.fxResult || null);
        setFreightResult(data.freightResult || null);
        setToolLog((prev) => [...prev, ...(data.toolLog || [])]);
        setPhase('success');
        setErrorInfo(null);
      } else {
        setErrorInfo(data.error);
        setToolLog((prev) => [...prev, ...(data.toolLog || [])]);
        setFxResult(data.fxResult || null);
        setFreightResult(data.freightResult || null);
        setPhase('error');
        setQuoteResult(null);
        setReplyDraft(null);
      }
    } catch {
      setErrorInfo({ code: 'NETWORK_ERROR', message: '网络请求失败' });
      setPhase('error');
    }
  }, [currency, quoteDate, fxDrill]);

  const handleParse = useCallback(async (text: string, sampleId?: string) => {
    setPhase('parsing');
    setParsedData(null);
    setQuoteResult(null);
    setReplyDraft(null);
    setErrorInfo(null);
    setCandidates([]);
    setQuestions([]);
    setClarifyAnswers({});
    setClarifyOther({});
    setClarifyInput('');
    setEscalated(false);
    setFxResult(null);
    setFreightResult(null);
    setToolLog([]);
    setDealConfirmed({});
    setDealPending([]);

    try {
      const res = await fetch('/api/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, sampleId }),
      });
      const data = await res.json();

      if (!data.success) {
        setErrorInfo(data.error || { code: 'UNKNOWN', message: '解析失败' });
        setPhase('error');
        return;
      }

      setParsedData(data.parsed);
      // 解析阶段工具调用记录（产品目录 / 港口目录检索）
      setToolLog((prev) => [...prev, ...(data.events || [])]);

      if (data.isAmbiguous) {
        setCandidates(data.candidates || []);
        setQuestions(data.questions || []);
        const pending = (data.parsed.ambiguousFields || [])
          .map((f: string) => FIELD_LABELS[f])
          .filter(Boolean)
          .map((label: string) => ({ field: label, label }));
        setDealPending(pending);
        setPhase('clarify');
      } else {
        // 预置样例使用固定演示快照（2026-11-15 + USD），自由输入使用用户选择的报价日
        const fixed = sampleId ? { date: DEMO_SNAPSHOT.date, currency: DEMO_SNAPSHOT.currency } : undefined;
        await runQuote(data.parsed, fixed, !!sampleId);
      }
    } catch {
      setErrorInfo({ code: 'NETWORK_ERROR', message: '网络请求失败' });
      setPhase('error');
    }
  }, [runQuote]);

  // ---- Sample buttons: fill textarea + immediately submit ----
  const handleSampleClick = useCallback((sampleId: string) => {
    const sample = SAMPLES.find((s) => s.id === sampleId);
    if (!sample) return;
    setInputText(sample.text);
    setActiveSampleId(sampleId);
    // 样例使用固定演示快照（2026-11-15 + USD）仅在计算时生效，
    // 不修改用户表单中已选的报价日期和币种
    handleParse(sample.text, sampleId);
  }, [handleParse]);

  // ---- Submit free text ----
  const handleSubmit = useCallback(() => {
    if (!inputText.trim()) return;
    setActiveSampleId(null);
    handleParse(inputText);
  }, [inputText, handleParse]);

  // ---- Clarify validation: all questions must have an answer ----
  const allClarifyAnswered = questions.length > 0 && questions.every((q) => {
    return !!(clarifyOther[q.id] || clarifyAnswers[q.id]);
  });
  // 允许只提交一行自然语言澄清回复（例如「A 款，准确 300 件，汉堡港」）
  const canSubmitClarify = (allClarifyAnswered || clarifyInput.trim().length > 0) && !clarifyBusy;

  // ---- Clarify submit：服务端合并本轮确认，保留此前已确认项，信息齐备自动恢复报价 ----
  const handleClarifySubmit = useCallback(async () => {
    if (!parsedData || clarifyBusy) return;
    setClarifyBusy(true);
    try {
      const res = await fetch('/api/clarify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originalText: inputText,
          sampleId: activeSampleId || undefined,
          confirmed: dealConfirmed,
          answers: clarifyAnswers,
          others: clarifyOther,
          message: clarifyInput.trim() || undefined,
        }),
      });
      const data = await res.json();

      if (!data.success) {
        setErrorInfo(data.error || { code: 'CLARIFY_ERROR', message: '澄清合并失败' });
        setPhase('error');
        return;
      }

      // 用户确认事件计入工具调用记录
      setToolLog((prev) => [...prev, ...(data.events || [])]);
      setDealConfirmed(data.confirmed || {});
      setDealPending(data.pending || []);
      setClarifyAnswers({});
      setClarifyOther({});
      setClarifyInput('');

      if (data.resolved) {
        // 信息齐备：合并已确认项并自动恢复对应工具查询（无需再次粘贴询盘）
        const resolved = { ...parsedData, ambiguousFields: [], confidence: 'high' };
        const c = data.confirmed || {};
        if (c.skuCode) { resolved.skuCode = c.skuCode; resolved.skuQuery = undefined; }
        if (c.quantity) { resolved.quantity = c.quantity; resolved.qtyNote = undefined; }
        if (c.destPort) resolved.destPort = c.destPort;
        if (c.incoterm) resolved.incoterm = c.incoterm;
        setParsedData(resolved);
        // 示例 1 经人工澄清后仍使用固定演示快照
        const fixed = activeSampleId ? { date: DEMO_SNAPSHOT.date, currency: DEMO_SNAPSHOT.currency } : undefined;
        await runQuote(resolved, fixed, !!activeSampleId);
      } else {
        // 只问尚未确认的问题
        setQuestions(data.questions || []);
        setPhase('clarify');
      }
    } catch {
      setErrorInfo({ code: 'NETWORK_ERROR', message: '网络请求失败' });
      setPhase('error');
    } finally {
      setClarifyBusy(false);
    }
  }, [parsedData, clarifyBusy, inputText, activeSampleId, dealConfirmed, clarifyAnswers, clarifyOther, clarifyInput, runQuote]);

  // ---- Copy reply ----
  const handleCopyReply = useCallback(() => {
    if (!replyDraft) return;
    const text = `Subject: ${replyDraft.subject}\n\n${replyDraft.body}`;
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [replyDraft]);

  // ---- Copy price-request summary (freight not available → hand off to sales) ----
  const handleCopyPriceRequest = useCallback(() => {
    if (!parsedData || !parsedData.skuCode || !parsedData.quantity) return;
    const productMap = PRODUCTS as Record<string, { model: string; unit: string; cartonQty: number; grossWeightKg: number }>;
    const product = productMap[parsedData.skuCode];
    if (!product) return;
    const cartons = Math.ceil(parsedData.quantity / product.cartonQty);
    const gwKg = (cartons * product.grossWeightKg).toFixed(3);
    const lines = [
      `【待人工核价 · 手动交接】`,
      `型号 Model: ${parsedData.skuCode} ${product.model}`,
      `件数 Quantity: ${parsedData.quantity} ${product.unit}`,
      `箱数 Cartons: ${cartons}`,
      `毛重 Gross Weight: ${gwKg} kg`,
      `目的港 Destination Port: ${parsedData.destPort || '待确认'}`,
      `运输方式 Transport: Sea freight`,
      `贸易条款 Trade Term: ${parsedData.incoterm || 'CIF'}`,
      `缺价原因 Reason: 运价表中无该目的港/毛重段运价（FREIGHT_NOT_AVAILABLE）`,
    ];
    navigator.clipboard.writeText(lines.join('\n')).then(() => {
      setCopiedPriceReq(true);
      setTimeout(() => setCopiedPriceReq(false), 2000);
    });
  }, [parsedData]);

  // ---- Reset ----
  const handleReset = useCallback(() => {
    setPhase('idle');
    setParsedData(null);
    setQuoteResult(null);
    setReplyDraft(null);
    setCandidates([]);
    setQuestions([]);
    setClarifyAnswers({});
    setClarifyOther({});
    setClarifyInput('');
    setErrorInfo(null);
    setEscalated(false);
    setActiveSampleId(null);
    setToolLog([]);
    setDealConfirmed({});
    setDealPending([]);
    setFxResult(null);
    setFreightResult(null);
  }, []);

  // ============================================================
  // Render
  // ============================================================
  return (
    <div className="min-h-screen" style={{ backgroundColor: '#F8F9FA', fontFamily: '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif' }}>
      {/* Header */}
      <header className="border-b px-4 py-3 print:hidden" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
          <h1 className="text-lg font-semibold" style={{ color: '#1E3A5F' }}>
            QuotePilot <span className="font-normal text-sm" style={{ color: '#6C757D' }}>· 询盘速算</span>
          </h1>
          <p className="text-xs sm:hidden" style={{ color: '#6C757D' }}>跨境询盘报价助手</p>
          {/* Desktop status (≥640px) */}
          <div className="hidden sm:flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: '#6C757D' }}>
            <span>价格表 V2026-10-A</span>
            <span style={{ color: fxSnapshot.isLive ? '#28A745' : '#FFC107' }}>
              {fxSnapshot.isLive
                ? `汇率 USD/CNY ${fxSnapshot.rate.toFixed(4)} ｜ 取自 ${fxSnapshot.source} ｜ ${fxSnapshot.fetchedAt}`
                : `汇率 USD/CNY ${fxSnapshot.rate.toFixed(2)} ｜ 取数失败，使用锁定汇率（${fxSnapshot.fetchedAt}）`}
            </span>
            <button
              onClick={fetchFx}
              disabled={fxLoading}
              className="px-2 py-0.5 border rounded text-xs transition-colors disabled:opacity-50"
              style={{ borderColor: '#DEE2E6', color: '#1E3A5F' }}
            >
              {fxLoading ? '刷新中...' : '刷新汇率'}
            </button>
            <span>
              运价更新 {FREIGHT_UPDATED}
            </span>
            {freightExpired && (
              <span style={{ color: '#FFC107' }}>运价可能已过期，请业务员确认</span>
            )}
          </div>
          {/* Mobile status (<640px): single compact row */}
          <div className="flex sm:hidden items-center gap-x-2 text-[11px] whitespace-nowrap overflow-hidden" style={{ color: '#6C757D' }}>
            <span className="truncate" style={{ color: fxSnapshot.isLive ? '#28A745' : '#FFC107' }}>
              {fxSnapshot.isLive
                ? `汇率 USD/CNY ${fxSnapshot.rate.toFixed(4)} · ${fxSnapshot.source} · ${fxSnapshot.fetchedAt.split(' ')[1] || fxSnapshot.fetchedAt}`
                : `汇率 USD/CNY ${fxSnapshot.rate.toFixed(2)} · 锁定`}
            </span>
            <button
              onClick={fetchFx}
              disabled={fxLoading}
              className="px-1 py-0 border rounded text-[11px] disabled:opacity-50 flex-shrink-0"
              style={{ borderColor: '#DEE2E6', color: '#1E3A5F' }}
            >
              {fxLoading ? '...' : '↻'}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 print:p-0 print:max-w-none">

        {/* Value proposition */}
        <p className="text-sm mb-4 print:hidden" style={{ color: '#6C757D' }}>
          跨境询盘报价助手 — 粘贴客户询盘，30 秒生成可复核的 CIF 报价与 PI 形式发票。Cross-border inquiry quotation assistant.
        </p>

        {/* Scope info bar */}
        <button
          onClick={() => setDrawerOpen(!drawerOpen)}
          className="w-full text-left mb-4 px-3 py-1.5 border rounded text-xs flex items-center justify-between print:hidden transition-colors"
          style={{ borderColor: '#DEE2E6', backgroundColor: '#fff', color: '#6C757D', minHeight: '32px' }}
        >
          <span className="truncate">
            <span className="sm:hidden">5 个型号 · 6 个港口 · FOB/CFR/CIF · 汇率实时 · 运价 {FREIGHT_UPDATED}{freightExpired ? ' · 可能已过期' : ''}</span>
            <span className="hidden sm:inline">5 个型号 · 6 个港口 · FOB/CFR/CIF · 汇率实时 · 运价 {FREIGHT_UPDATED} 更新<span style={{ color: '#ADB5BD' }}> ｜ 5 models · 6 ports · FOB/CFR/CIF · Live FX · Freight updated {FREIGHT_UPDATED}</span></span>
          </span>
          <span className="flex-shrink-0 ml-2 flex items-center gap-1">
            <span className="sm:hidden" style={{ color: '#1E3A5F' }}>点击查看详情</span>
            <span className="hidden sm:inline" style={{ color: '#1E3A5F' }}>点击可查看详情<span style={{ color: '#ADB5BD' }}> · Click for details</span></span>
            <span style={{ transform: drawerOpen ? 'rotate(90deg)' : 'none', transition: 'transform 200ms' }}>&#9654;</span>
          </span>
        </button>

        {/* Sample buttons */}
        <div className="mb-4 print:hidden">
          <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
            {SAMPLES.map((s) => (
              <button
                key={s.id}
                onClick={() => handleSampleClick(s.id)}
                className="px-4 text-sm border rounded transition-colors text-left sm:text-center"
                style={{
                  minHeight: '44px',
                  borderColor: activeSampleId === s.id ? '#1E3A5F' : '#DEE2E6',
                  backgroundColor: activeSampleId === s.id ? '#1E3A5F' : '#fff',
                  color: activeSampleId === s.id ? '#fff' : '#495057',
                }}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Input area */}
        <div className="border rounded-lg p-5 mb-6 print:hidden" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
          <label htmlFor="inquiry-input" className="text-base font-semibold mb-3 block" style={{ color: '#1E3A5F' }}>1. 粘贴客户询盘</label>

          <textarea
            id="inquiry-input"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={`Dear Sales Team,\n\nWe would like to order 600 pcs of HS-2000A, CIF Hamburg.\nPlease send us your best offer.\n\nThank you,\nSarah Johnson\nAtlantic Trading Ltd.`}
            className="w-full border rounded p-3 text-sm resize-y focus:outline-none focus:ring-1 min-h-[120px] sm:min-h-[160px]"
            style={{ borderColor: '#DEE2E6', fontFamily: 'inherit', color: '#1a1a1a' }}
          />

          {/* Dropdowns */}
          <div className="grid grid-cols-2 gap-3 mt-4 mb-4">
            <div>
              <label htmlFor="quote-currency" className="block text-xs mb-1" style={{ color: '#6C757D' }}>报价币种</label>
              <select
                id="quote-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as Currency)}
                className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1"
                style={{ borderColor: '#DEE2E6', color: '#1a1a1a', backgroundColor: '#fff' }}
              >
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
              </select>
            </div>
            <div>
              <label htmlFor="quote-date" className="block text-xs mb-1" style={{ color: '#6C757D' }}>报价日期</label>
              <input
                id="quote-date"
                type="date"
                value={quoteDate}
                onChange={(e) => setQuoteDate(e.target.value)}
                className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1"
                style={{ borderColor: '#DEE2E6', color: '#1a1a1a' }}
              />
            </div>
          </div>

          {/* Submit button */}
          <button
            onClick={handleSubmit}
            disabled={!inputText.trim() || phase === 'parsing' || phase === 'quoting'}
            className="w-full py-2.5 text-sm font-medium text-white rounded transition-colors disabled:opacity-50"
            style={{ backgroundColor: '#1E3A5F' }}
          >
            {phase === 'parsing' ? '解析中...' : phase === 'quoting' ? '计算报价中...' : '解析并报价'}
          </button>

          {/* 评审演练入口：模拟汇率超时（仅作用于本会话） */}
          <div className="mt-2 flex items-center justify-between gap-2">
            <button
              onClick={() => setFxDrill((v) => !v)}
              className="px-3 py-1.5 text-xs font-medium border rounded transition-colors"
              style={{
                borderColor: fxDrill ? '#5B3EA6' : '#DEE2E6',
                color: fxDrill ? '#5B3EA6' : '#6C757D',
                backgroundColor: fxDrill ? '#EFE9FB' : 'transparent',
              }}
              aria-pressed={fxDrill}
            >
              {fxDrill ? '● 模拟汇率超时（演练已开启）' : '模拟汇率超时（评审演练）'}
            </button>
            {fxDrill && (
              <span className="text-[11px]" style={{ color: '#5B3EA6' }}>
                下次报价将模拟实时汇率超时，走同一条降级路径
              </span>
            )}
          </div>

          <p className="text-xs mt-2 text-center" style={{ color: '#ADB5BD' }}>
            预置样例不调用模型，结果固定可复现；自由输入才会调用模型解析。
          </p>

          {phase !== 'idle' && (
            <button
              onClick={handleReset}
              className="w-full mt-2 py-2 text-xs border rounded transition-colors"
              style={{ borderColor: '#DEE2E6', color: '#6C757D' }}
            >
              重置
            </button>
          )}
        </div>

        {/* Results area */}
        <div className="mb-6">
          {/* Idle state */}
          {phase === 'idle' && (
            <div className="border rounded-lg p-5 print:hidden" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
              <h2 className="text-base font-semibold mb-3" style={{ color: '#1E3A5F' }}>工作流程</h2>
              <div className="space-y-2">
                {[
                  '解析询盘字段',
                  '校验与澄清',
                  '匹配产品型号',
                  '查运价 / 汇率',
                  '代码算价',
                  '生成回信草稿',
                  '人工确认',
                ].map((step, i) => (
                  <div key={i} className="flex items-center gap-3 text-sm" style={{ color: '#495057' }}>
                    <span
                      className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-medium text-white flex-shrink-0"
                      style={{ backgroundColor: '#1E3A5F' }}
                    >
                      {i + 1}
                    </span>
                    {step}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Loading state */}
          {(phase === 'parsing' || phase === 'quoting') && (
            <div className="border rounded-lg p-8 text-center print:hidden" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
              <div
                className="w-8 h-8 border-2 rounded-full animate-spin mx-auto mb-3"
                style={{ borderColor: '#DEE2E6', borderLeftColor: '#1E3A5F', borderBottomColor: '#1E3A5F', borderRightColor: '#1E3A5F' }}
              />
              <p className="text-sm" style={{ color: '#6C757D' }}>
                {phase === 'parsing' ? '正在解析询盘...' : '正在计算报价...'}
              </p>
            </div>
          )}

          {/* Clarify state */}
          {phase === 'clarify' && parsedData && (
            <div className="space-y-4">
              {activeSampleId && (
                <div className="inline-flex items-center px-2 py-1 rounded text-xs" style={{ backgroundColor: '#E8F0FE', color: '#1E3A5F', border: '1px solid #B6D4FE' }}>
                  评审样例 · 仅供演示 ｜ 固定演示数据 2026-11-15 | Review sample · fixed demo snapshot
                </div>
              )}
              {/* Parsed result card */}
              <div className="border rounded-lg p-5" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
                <h2 className="text-base font-semibold mb-3" style={{ color: '#1E3A5F' }}>2. 抽取结果</h2>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <FieldRow label="型号" value={displayVal(parsedData.skuQuery || parsedData.skuCode)} warn={parsedData.ambiguousFields.includes('sku')} />
                  <FieldRow
                    label="数量"
                    value={
                      parsedData.qtyOptions
                        ? `${parsedData.qtyOptions.join(' / ')} pcs（多方案待确认）`
                        : parsedData.skuQtyPairs && parsedData.skuQtyPairs.length > 1
                          ? parsedData.skuQtyPairs.map((p) => `${p.model}×${p.qtys.length ? p.qtys.join('/') : '?'}`).join('，')
                          : parsedData.qtyNote && parsedData.quantity
                            ? `约 ${parsedData.quantity}`
                            : displayVal(parsedData.quantity)
                    }
                    warn={parsedData.ambiguousFields.includes('qty') || parsedData.ambiguousFields.includes('qty_multi')}
                  />
                  <FieldRow label="目的港" value={displayVal(parsedData.destPort)} warn={parsedData.ambiguousFields.includes('destination')} />
                  <FieldRow label="贸易术语" value={parsedData.incoterm === 'UNKNOWN' ? '待确认' : parsedData.incoterm} />
                  <FieldRow label="客户公司" value={displayVal(parsedData.company)} />
                  <FieldRow label="语言" value={parsedData.language === 'en' ? 'English' : parsedData.language} />
                  <FieldRow label="置信度" value={parsedData.confidence === 'high' ? '高' : parsedData.confidence === 'medium' ? '中' : '低'} warn={parsedData.confidence === 'low'} />
                </div>
                {parsedData.evidence && Object.values(parsedData.evidence).some(Boolean) && (
                  <p className="mt-2 text-xs break-words" style={{ color: '#6C757D' }}>
                    原文依据：
                    {parsedData.evidence.sku && <span className="font-mono"> 型号「{parsedData.evidence.sku}」 ·</span>}
                    {parsedData.evidence.quantity && <span> 数量「{parsedData.evidence.quantity}」 ·</span>}
                    {parsedData.evidence.incoterm && <span> 条款「{parsedData.evidence.incoterm}」 ·</span>}
                    {parsedData.evidence.destination && <span> 目的地「{parsedData.evidence.destination}」</span>}
                  </p>
                )}
              </div>

              {/* Clarification card */}
              <div className="border rounded-lg p-5" style={{ borderColor: '#FFC107', backgroundColor: '#FFFDF0' }}>
                <h2 className="text-base font-semibold mb-3" style={{ color: '#856404' }}>需要澄清</h2>

                {questions.length === 0 ? (
                  <div className="text-sm" style={{ color: '#856404' }}>
                    <p className="mb-3">信息不足，无法自动生成澄清问题。建议转人工处理。</p>
                    <button
                      onClick={() => setEscalated(true)}
                      className="px-4 py-2 text-sm font-medium border rounded"
                      style={{ borderColor: '#856404', color: '#856404' }}
                    >
                      转人工
                    </button>
                    {escalated && (
                      <p className="text-xs mt-2" style={{ color: '#28A745' }}>已标记为人工处理</p>
                    )}
                  </div>
                ) : (
                  <>
                    <p className="text-xs mb-2" style={{ color: '#856404' }}>
                      以下字段存在歧义或缺失，请逐项确认后提交。候选型号来自产品库检索；已确认项会跨轮保留，只追问仍影响本次报价的字段。
                    </p>
                    <div className="flex flex-wrap gap-1.5 mb-4">
                      {Object.entries(dealConfirmed)
                        .filter(([, v]) => v !== undefined && v !== '' && v !== null)
                        .map(([k, v]) => (
                          <span key={k} className="px-1.5 py-0.5 rounded text-[11px]" style={{ backgroundColor: '#E6F4EA', color: '#1B7A3D' }}>
                            已确认 · {FIELD_LABELS[k] || k}：{String(v)}
                          </span>
                        ))}
                      {dealPending.map((p) => (
                        <span key={p.field} className="px-1.5 py-0.5 rounded text-[11px]" style={{ backgroundColor: '#FFF3CD', color: '#856404' }}>
                          待确认 · {p.label}
                        </span>
                      ))}
                    </div>

                    {questions.map((q) => (
                      <div key={q.id} className="mb-4">
                        <label htmlFor={`clarify-${q.id}`} className="text-sm font-medium mb-2 block" style={{ color: '#495057' }}>{q.label}</label>
                        {q.options.length === 0 ? (
                          /* Free text input for questions without options */
                          <input
                            id={`clarify-${q.id}`}
                            type="text"
                            placeholder="请输入..."
                            value={clarifyOther[q.id] || ''}
                            onChange={(e) => {
                              setClarifyOther((prev) => ({ ...prev, [q.id]: e.target.value }));
                            }}
                            className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1"
                            style={{ borderColor: '#DEE2E6' }}
                          />
                        ) : q.id === 'sku' ? (
                          /* SKU question: show all 5 SKUs as buttons */
                          <div className="space-y-1.5">
                            {ALL_SKUS.map((s) => (
                              <label key={s.skuCode} className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: '#495057' }}>
                                <input
                                  type="radio"
                                  name={`q-${q.id}`}
                                  value={s.skuCode}
                                  checked={clarifyAnswers[q.id] === s.skuCode && !clarifyOther[q.id]}
                                  onChange={() => {
                                    setClarifyAnswers((prev) => ({ ...prev, [q.id]: s.skuCode }));
                                    setClarifyOther((prev) => ({ ...prev, [q.id]: '' }));
                                  }}
                                  className="accent-amber-600"
                                />
                                <span className="font-mono text-xs font-medium" style={{ color: '#1E3A5F' }}>{s.skuCode}</span>
                                <span>{s.model}</span>
                                <span>{s.nameCn}</span>
                                {s.series && (
                                  <span className="px-1 py-0.5 rounded text-[10px]" style={{ backgroundColor: '#E8F0FE', color: '#1E3A5F' }}>{s.series}</span>
                                )}
                              </label>
                            ))}
                            <label className="flex items-center gap-2 text-sm" style={{ color: '#495057' }}>
                              <input
                                type="radio"
                                name={`q-${q.id}`}
                                checked={!!clarifyOther[q.id]}
                                onChange={() => setClarifyAnswers((prev) => ({ ...prev, [q.id]: '' }))}
                                className="accent-amber-600"
                              />
                              其他（自己填）
                            </label>
                            <input
                              id={`clarify-other-${q.id}`}
                              type="text"
                              placeholder="请输入..."
                              value={clarifyOther[q.id] || ''}
                              onChange={(e) => {
                                setClarifyOther((prev) => ({ ...prev, [q.id]: e.target.value }));
                                if (e.target.value) {
                                  setClarifyAnswers((prev) => ({ ...prev, [q.id]: '' }));
                                }
                              }}
                              className="ml-7 w-48 border rounded px-2 py-1 text-xs focus:outline-none focus:ring-1"
                              style={{ borderColor: '#DEE2E6' }}
                            />
                          </div>
                        ) : (
                          /* Radio options for non-SKU questions */
                          <div className="space-y-1.5">
                            {q.options.map((opt) => (
                              <label key={opt} className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: '#495057' }}>
                                <input
                                  type="radio"
                                  name={`q-${q.id}`}
                                  value={opt}
                                  checked={clarifyAnswers[q.id] === opt && !clarifyOther[q.id]}
                                  onChange={() => {
                                    setClarifyAnswers((prev) => ({ ...prev, [q.id]: opt }));
                                    setClarifyOther((prev) => ({ ...prev, [q.id]: '' }));
                                  }}
                                  className="accent-amber-600"
                                />
                                {opt}
                              </label>
                            ))}
                            <label className="flex items-center gap-2 text-sm" style={{ color: '#495057' }}>
                              <input
                                type="radio"
                                name={`q-${q.id}`}
                                checked={!!clarifyOther[q.id]}
                                onChange={() => setClarifyAnswers((prev) => ({ ...prev, [q.id]: '' }))}
                                className="accent-amber-600"
                              />
                              其他（自己填）
                            </label>
                            <input
                              id={`clarify-other-${q.id}`}
                              type="text"
                              placeholder="请输入..."
                              value={clarifyOther[q.id] || ''}
                              onChange={(e) => {
                                setClarifyOther((prev) => ({ ...prev, [q.id]: e.target.value }));
                                if (e.target.value) {
                                  setClarifyAnswers((prev) => ({ ...prev, [q.id]: '' }));
                                }
                              }}
                              className="ml-7 w-48 border rounded px-2 py-1 text-xs focus:outline-none focus:ring-1"
                              style={{ borderColor: '#DEE2E6' }}
                            />
                          </div>
                        )}
                      </div>
                    ))}

                    <button
                      onClick={handleClarifySubmit}
                      disabled={!canSubmitClarify}
                      className="px-4 py-2 text-sm font-medium text-white rounded disabled:opacity-40 disabled:cursor-not-allowed"
                      style={{ backgroundColor: '#856404' }}
                    >
                      {clarifyBusy ? '合并确认中...' : dealPending.length ? '合并本轮确认 · 待确认项清零后自动计算' : '提交澄清'}
                    </button>

                    {/* 一行自然语言澄清回复：与澄清卡选项等效，可只回部分字段 */}
                    <div className="mt-3 pt-3 border-t" style={{ borderColor: '#F0E3B8' }}>
                      <label htmlFor="clarify-reply" className="text-xs font-medium mb-1.5 block" style={{ color: '#856404' }}>
                        或直接用一句话回复（可只回部分字段，本轮未确认项下一轮继续追问）：
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          id="clarify-reply"
                          type="text"
                          placeholder="例如：A 款，准确 300 件，汉堡港"
                          value={clarifyInput}
                          onChange={(e) => setClarifyInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && canSubmitClarify) handleClarifySubmit();
                          }}
                          className="flex-1 min-w-0 border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1"
                          style={{ borderColor: '#E0C97A' }}
                        />
                        <button
                          onClick={handleClarifySubmit}
                          disabled={!canSubmitClarify}
                          className="px-3 py-2 text-xs font-medium border rounded disabled:opacity-40 whitespace-nowrap"
                          style={{ borderColor: '#856404', color: '#856404' }}
                        >
                          回复澄清
                        </button>
                      </div>
                      {dealPending.length > 0 && (
                        <p className="text-[11px] mt-1.5" style={{ color: '#856404' }}>
                          当前待确认：{dealPending.map((p) => p.label).join('、')}
                        </p>
                      )}
                    </div>

                    <ToolLogPanel events={toolLog} />
                  </>
                )}
              </div>
            </div>
          )}

          {/* Success state */}
          {phase === 'success' && parsedData && quoteResult && (
            <div className="space-y-4">
              {activeSampleId && (
                <div className="inline-flex items-center px-2 py-1 rounded text-xs" style={{ backgroundColor: '#E8F0FE', color: '#1E3A5F', border: '1px solid #B6D4FE' }}>
                  评审样例 · 仅供演示 ｜ 固定演示数据 2026-11-15 | Review sample · fixed demo snapshot
                </div>
              )}
              {/* Parsed result */}
              <div className="border rounded-lg p-5" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
                <h2 className="text-base font-semibold mb-3" style={{ color: '#1E3A5F' }}>2. 抽取结果</h2>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <FieldRow label="型号" value={`${quoteResult.skuCode} (${quoteResult.model})`} />
                  <FieldRow label="数量" value={`${quoteResult.quantity} ${quoteResult.unit}`} />
                  <FieldRow label="目的港" value={quoteResult.destPort} />
                  <FieldRow label="贸易术语" value={parsedData.incoterm} />
                  <FieldRow label="客户公司" value={parsedData.company || '-'} />
                  <FieldRow label="置信度" value="高" />
                </div>
              </div>

              {/* A5: Discount/Credit/Sample request banner */}
              {(parsedData.discount_request || parsedData.credit_request || parsedData.sample_request) && (
                <div className="border rounded-lg p-3 flex items-start gap-2" style={{ borderColor: '#FFC107', backgroundColor: '#FFF3CD' }}>
                  <span className="text-sm" style={{ color: '#856404' }}>&#9888;</span>
                  <div className="text-sm" style={{ color: '#856404' }}>
                    <span className="font-medium">客户提出</span>
                    {[
                      parsedData.discount_request && '让价',
                      parsedData.credit_request && '账期',
                      parsedData.sample_request && '样品',
                    ].filter(Boolean).join('、')}
                    <span>需求，需业务员确认。</span>
                  </div>
                </div>
              )}

              {/* Quote detail */}
              <div className="border rounded-lg p-5" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
                <h2 className="text-base font-semibold mb-3" style={{ color: '#1E3A5F' }}>3. 报价明细</h2>
                <div className="overflow-x-auto -mx-1">
                  <table className="w-full text-sm min-w-[320px]">
                    <tbody>
                      <QuoteRow
                        label="商品单价 Goods unit price"
                        value={`${quoteResult.currency} ${quoteResult.unitPrice} per ${unitSingular(quoteResult.unit)}`}
                      />
                      <QuoteRow
                        label={`商品货值 Goods value (${quoteResult.quantity} ${quoteResult.unit})`}
                        value={fmtAmount(quoteResult.goodsValue, quoteResult.currency)}
                      />
                      <QuoteRow label="本地费用 Local charges" value={fmtAmount(quoteResult.localCharges, quoteResult.currency)} />
                      <QuoteRow label={`FOB ${quoteResult.basePort} 小计 subtotal`} value={fmtAmount(quoteResult.fobValue, quoteResult.currency)} bold />
                      {quoteResult.displayUpTo !== 'FOB' && (
                        <>
                          <QuoteRow label={`海运费 Freight to ${quoteResult.destPort}`} value={fmtAmount(quoteResult.freightCost, quoteResult.currency)} />
                          <QuoteRow label={`CFR ${quoteResult.destPort} 小计 subtotal`} value={fmtAmount(quoteResult.cfrValue, quoteResult.currency)} bold />
                        </>
                      )}
                      {quoteResult.displayUpTo === 'CIF' && (
                        <QuoteRow label="保险费 Insurance (0.3% × 110%)" value={fmtAmount(quoteResult.insuranceCost, quoteResult.currency)} />
                      )}
                      <QuoteRow
                        label={`总额 ${quoteResult.displayUpTo} ${quoteResult.displayUpTo === 'FOB' ? quoteResult.basePort : quoteResult.destPort} total`}
                        value={fmtAmount(quoteResult.totalAmount, quoteResult.quoteCurrency)}
                        bold
                        highlight
                      />
                    </tbody>
                  </table>
                </div>

                <div className="mt-4 pt-3 border-t grid grid-cols-2 gap-2 text-xs" style={{ borderColor: '#DEE2E6', color: '#6C757D' }}>
                  <p>报价日期: <span className="font-mono" style={{ color: '#1a1a1a' }}>{quoteResult.quoteDate}</span></p>
                  <p>有效期: <span className="font-mono" style={{ color: '#1a1a1a' }}>{quoteResult.validityUntil}</span></p>
                  <p>箱数: <span className="font-mono" style={{ color: '#1a1a1a' }}>{quoteResult.totalCartons} cartons</span></p>
                  <p>毛重: <span className="font-mono" style={{ color: '#1a1a1a' }}>{quoteResult.totalGrossWeightKg} kg</span></p>
                  <p>价格表版本: <span style={{ color: '#1a1a1a' }}>{quoteResult.priceVersion}</span></p>
                  <p>交期: <span style={{ color: '#1a1a1a' }}>{quoteResult.leadTimeDays} 工作日</span></p>
                </div>
                {freightResult && freightResult.found && (
                  <div className="mt-2 text-xs break-words" style={{ color: '#6C757D' }}>
                    运价 {freightResult.port} · {freightResult.mode} · 计费毛重 {freightResult.weightKg} kg（区间 {freightResult.weightBracket}） · {freightResult.currency} {freightResult.ratePerShipment} · 来源 {freightResult.source} · {freightResult.validity}
                  </div>
                )}
                <div className="mt-2 text-xs break-words" style={{ color: '#6C757D' }}>
                  {!fxResult ? (
                    <>本单未换汇（报价币种与商品币种一致：{quoteResult.quoteCurrency}）。No FX conversion — quote currency equals goods currency.</>
                  ) : fxResult.status === 'live' ? (
                    <>汇率 {fxResult.pair} {Number(fxResult.rate ?? 0).toFixed(6)} · 实时（本单已锁定） · 来源 {fxResult.source} · 供应商更新 {fxResult.supplierUpdatedAt} · 取数 {fxResult.fetchedAt} · 随报价有效期至 {quoteResult.validityUntil}</>
                  ) : fxResult.status === 'locked' ? (
                    <>汇率 {fxResult.pair} {Number(fxResult.rate ?? 0).toFixed(6)} · {fxResult.drill ? '模拟超时回退（演练）' : '实时失败回退'} · 快照来源 {fxResult.source} · 快照时间 {fxResult.snapshotAt} · 取数 {fxResult.fetchedAt}{fxResult.failureReason ? ` · 实时失败原因：${fxResult.failureReason}` : ''} · 随报价有效期至 {quoteResult.validityUntil}</>
                  ) : (
                    <>汇率状态：待确认（实时不可用且无有效快照）。{fxResult.failureReason}</>
                  )}
                </div>
                <ToolLogPanel events={toolLog} />
              </div>

              {/* Reply draft */}
              {replyDraft && (
                <div className="border rounded-lg p-5" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-base font-semibold" style={{ color: '#1E3A5F' }}>4. 回信草稿</h2>
                    <button
                      onClick={handleCopyReply}
                      className="px-3 py-1 text-xs border rounded transition-colors"
                      style={{ borderColor: '#DEE2E6', color: copied ? '#28A745' : '#495057' }}
                    >
                      {copied ? '已复制' : '复制'}
                    </button>
                  </div>
                  <div className="mb-2">
                    <p className="text-xs font-medium" style={{ color: '#6C757D' }}>Subject:</p>
                    <p className="text-sm" style={{ color: '#1a1a1a' }}>{replyDraft.subject}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium" style={{ color: '#6C757D' }}>Body:</p>
                    <pre className="text-sm whitespace-pre-wrap mt-1 p-3 rounded border" style={{ color: '#1a1a1a', borderColor: '#DEE2E6', backgroundColor: '#F8F9FA', fontFamily: 'inherit' }}>
                      {replyDraft.body}
                    </pre>
                  </div>
                </div>
              )}

              {/* PI Invoice */}
              <div className="border rounded-lg p-5" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
                <h2 className="text-base font-semibold mb-3" style={{ color: '#1E3A5F' }}>5. PI 形式发票</h2>
                <PIInvoice
                  quoteData={quoteResult}
                  parsedInfo={{ company: parsedData.company || undefined, incoterm: parsedData.incoterm }}
                  fxInfo={
                    fxResult && fxResult.rate !== null
                      ? {
                          rate: fxResult.pair === 'USD/CNY' ? fxResult.rate : 7.18,
                          rates: { EUR: fxResult.pair === 'USD/EUR' ? fxResult.rate : 0.92 },
                          source: `${fxResult.source}${fxResult.status === 'locked' ? (fxResult.drill ? ' · drill fallback' : ' · fallback') : ''}`,
                          fetchedAt: `${fxResult.status === 'live' ? fxResult.supplierUpdatedAt : fxResult.snapshotAt} · fetched ${fxResult.fetchedAt}`,
                        }
                      : undefined
                  }
                  quoteDate={quoteResult.quoteDate}
                  isSample={!!activeSampleId}
                />
              </div>
            </div>
          )}

          {/* Error state */}
          {phase === 'error' && errorInfo && (
            <div className="space-y-4">
              {activeSampleId && (
                <div className="inline-flex items-center px-2 py-1 rounded text-xs" style={{ backgroundColor: '#E8F0FE', color: '#1E3A5F', border: '1px solid #B6D4FE' }}>
                  评审样例 · 仅供演示 ｜ 固定演示数据 2026-11-15 | Review sample · fixed demo snapshot
                </div>
              )}
              {parsedData && (
                <div className="border rounded-lg p-5" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
                  <h2 className="text-base font-semibold mb-3" style={{ color: '#1E3A5F' }}>2. 抽取结果</h2>
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <FieldRow label="型号" value={displayVal(parsedData.skuCode || parsedData.skuQuery)} />
                    <FieldRow label="数量" value={displayVal(parsedData.quantity)} />
                    <FieldRow label="目的港" value={displayVal(parsedData.destPort)} />
                    <FieldRow label="贸易术语" value={parsedData.incoterm === 'UNKNOWN' ? '待确认' : parsedData.incoterm} />
                  </div>
                </div>
              )}

              <div className="border rounded-lg p-5" style={{ borderColor: '#DC3545', backgroundColor: '#FFF5F5' }}>
                <h2 className="text-base font-semibold mb-2" style={{ color: '#DC3545' }}>算价失败</h2>
                <div className="text-sm space-y-2">
                  <p>
                    <span className="font-medium" style={{ color: '#6C757D' }}>Error Code: </span>
                    <span className="font-mono" style={{ color: '#DC3545' }}>{errorInfo.code}</span>
                  </p>
                  <p>
                    <span className="font-medium" style={{ color: '#6C757D' }}>Message: </span>
                    <span style={{ color: '#495057' }}>{errorInfo.message}</span>
                  </p>
                  {ERROR_SUGGESTIONS[errorInfo.code] && (
                    <p>
                      <span className="font-medium" style={{ color: '#6C757D' }}>下一步建议 Next step: </span>
                      <span style={{ color: '#495057' }}>{ERROR_SUGGESTIONS[errorInfo.code]}</span>
                    </p>
                  )}

                  {/* 缺运价：待人工核价 + 复制核价摘要 */}
                  {errorInfo.code === 'FREIGHT_NOT_AVAILABLE' && parsedData?.skuCode && parsedData?.quantity && (
                    <div className="mt-3 border rounded p-3" style={{ borderColor: '#FFC107', backgroundColor: '#FFFDF0' }}>
                      <p className="text-sm font-medium mb-2" style={{ color: '#856404' }}>
                        待人工核价 — 该目的港暂无运价覆盖，金额、回信与 PI 已关闭，待业务员填入运价后重算。
                      </p>
                      <button
                        onClick={handleCopyPriceRequest}
                        className="px-3 py-1.5 text-xs font-medium border rounded transition-colors"
                        style={{ borderColor: '#856404', color: copiedPriceReq ? '#28A745' : '#856404' }}
                      >
                        {copiedPriceReq ? '已复制核价信息 ✓' : '复制核价信息'}
                      </button>
                      <p className="text-[10px] mt-2" style={{ color: '#ADB5BD' }}>
                        摘要包含型号 / 件数 / 箱数 / 毛重 / 目的港 / 运输方式 / 贸易条款 / 缺价原因，可直接粘贴给业务员。
                      </p>
                    </div>
                  )}

                  {/* 待确认汇率：实时失败 + 无有效锁定快照，金额暂停生成 */}
                  {errorInfo.code === 'FX_PENDING' && (
                    <div className="mt-3 border rounded p-3" style={{ borderColor: '#FFC107', backgroundColor: '#FFFDF0' }}>
                      <p className="text-sm font-medium mb-1.5" style={{ color: '#856404' }}>
                        待确认汇率 FX pending — 实时汇率不可用，且锁定快照超出允许有效期，金额与单据暂不生成。
                      </p>
                      <p className="text-xs" style={{ color: '#856404' }}>
                        实时失败原因：{fxResult?.failureReason || '超时 / 限流 / 无效返回'} ｜ 锁定快照：USD/CNY 7.18 · USD/EUR 0.92 · 快照时间 2026-11-14 18:00 CST（来源 {FX_SNAPSHOT_SOURCE}，仅允许 7 天内使用）
                      </p>
                      <p className="text-xs mt-1" style={{ color: '#856404' }}>
                        建议：改用 USD 报价（无需换汇），或将报价日期改到快照有效期内的日期后重试。
                      </p>
                    </div>
                  )}

                  <ToolLogPanel events={toolLog} />
                </div>

                <div className="mt-4 flex gap-3">
                  {!escalated ? (
                    <button
                      onClick={() => setEscalated(true)}
                      className="px-4 py-2 text-sm font-medium text-white rounded"
                      style={{ backgroundColor: '#DC3545' }}
                    >
                      转人工
                    </button>
                  ) : (
                    <p className="text-sm py-2" style={{ color: '#28A745' }}>
                      已标记为需人工处理，请将上述核价信息手动转交业务员。
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Demo video (bottom of page) */}
        <div className="mb-6 print:hidden">
          <h2 className="text-sm font-semibold mb-2" style={{ color: '#1E3A5F' }}>90 秒演示 · Demo</h2>
          <div className="flex justify-center">
            <video
              controls
              playsInline
              preload="metadata"
              className="w-full rounded border"
              style={{ maxWidth: '560px', maxHeight: '315px', aspectRatio: '16/9', backgroundColor: '#000', borderColor: '#DEE2E6' }}
            >
              <source src="/demo.mp4?v=3" type="video/mp4" />
              <source src="/api/demo-video" type="video/mp4" />
            </video>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t px-4 py-3 mt-8 print:hidden" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
        <p className="text-xs text-center" style={{ color: '#ADB5BD' }}>
          本工具只生成报价草稿；发送、让价、账期必须由业务员人工确认。
        </p>
      </footer>

      {/* Scope drawer overlay */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-16 px-4 print:hidden"
          style={{ backgroundColor: 'rgba(0,0,0,0.35)' }}
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="w-full max-w-lg border rounded-lg p-5 max-h-[80vh] overflow-y-auto"
            style={{ backgroundColor: '#fff', borderColor: '#DEE2E6' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold" style={{ color: '#1E3A5F' }}>支持范围 Supported Scope</h3>
              <button
                onClick={() => setDrawerOpen(false)}
                className="text-xs px-2 py-1 border rounded"
                style={{ borderColor: '#DEE2E6', color: '#6C757D' }}
              >
                关闭 Close
              </button>
            </div>

            {/* Models */}
            <div className="mb-4">
              <p className="text-xs font-semibold mb-2" style={{ color: '#1E3A5F' }}>型号 Models（5 个）</p>
              <div className="space-y-1">
                {ALL_SKUS.map((s) => (
                  <div key={s.skuCode} className="text-xs flex items-center gap-2" style={{ color: '#495057' }}>
                    <span className="font-mono font-medium" style={{ color: '#1E3A5F', minWidth: '52px' }}>{s.skuCode}</span>
                    <span>{s.model}</span>
                    <span>{s.nameCn}</span>
                    {s.series && (
                      <span className="px-1 py-0.5 rounded text-[10px]" style={{ backgroundColor: '#E8F0FE', color: '#1E3A5F' }}>{s.series}</span>
                    )}
                  </div>
                ))}
              </div>
              <p className="text-[10px] mt-1" style={{ color: '#ADB5BD' }}>
                QP-001/002/003 属 HS-2000 系列 · QP-001/002/003 belong to HS-2000 series
              </p>
            </div>

            {/* Ports */}
            <div className="mb-4">
              <p className="text-xs font-semibold mb-2" style={{ color: '#1E3A5F' }}>港口 Ports（6 个）</p>
              <div className="space-y-1">
                {ALL_PORTS.map((p) => (
                  <div key={p.code} className="text-xs flex items-center gap-2" style={{ color: '#495057' }}>
                    <span className="font-mono font-medium" style={{ color: '#1E3A5F', minWidth: '90px' }}>{p.code}</span>
                    <span>{p.nameCn}</span>
                    <span style={{ color: '#ADB5BD' }}>{p.nameEn}</span>
                    {p.note ? (
                      <span className="text-[10px]" style={{ color: '#6C757D' }}>{p.note}</span>
                    ) : p.hasFreight ? (
                      <span className="px-1 py-0.5 rounded text-[10px]" style={{ backgroundColor: '#D4EDDA', color: '#155724' }}>有运价</span>
                    ) : (
                      <span className="px-1 py-0.5 rounded text-[10px]" style={{ backgroundColor: '#F8D7DA', color: '#721C24' }}>无运价</span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Incoterms */}
            <div className="mb-4">
              <p className="text-xs font-semibold mb-2" style={{ color: '#1E3A5F' }}>贸易术语 Incoterms</p>
              <p className="text-xs" style={{ color: '#495057' }}>
                仅支持 <strong>FOB / CFR / CIF</strong>；DDP 等其他术语一律 UNSUPPORTED_INCOTERM 转人工。
                <br />
                <span style={{ color: '#ADB5BD' }}>Only FOB / CFR / CIF supported. Other terms (e.g. DDP) → UNSUPPORTED_INCOTERM.</span>
              </p>
            </div>

            {/* Freight freshness */}
            <div className="mb-4">
              <p className="text-xs font-semibold mb-2" style={{ color: '#1E3A5F' }}>运价时效 Freight Freshness</p>
              <p className="text-xs" style={{ color: '#495057' }}>
                运价最后更新 {FREIGHT_UPDATED}；超过 7 天显示「运价可能已过期，请业务员确认」。
                <br />
                <span style={{ color: '#ADB5BD' }}>Freight rates last updated {FREIGHT_UPDATED}. Amber warning shown if older than 7 days.</span>
              </p>
            </div>

            {/* Design note */}
            <div className="border-t pt-3" style={{ borderColor: '#DEE2E6' }}>
              <p className="text-xs" style={{ color: '#6C757D' }}>
                港口在列表里但运价没有 → 不估价，直接报 FREIGHT_NOT_AVAILABLE 转人工填运价。
                <br />
                <span style={{ color: '#ADB5BD' }}>Port listed but no freight rate → FREIGHT_NOT_AVAILABLE, escalate to manual entry.</span>
              </p>
              <p className="text-[10px] mt-2" style={{ color: '#ADB5BD' }}>价格表 V2026-10-A ｜ Price list V2026-10-A</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// Sub-components
// ============================================================
function FieldRow({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs flex-shrink-0" style={{ color: '#6C757D', minWidth: '60px' }}>{label}:</span>
      <span
        className="text-sm px-1.5 py-0.5 rounded"
        style={{
          color: warn ? '#856404' : '#1a1a1a',
          backgroundColor: warn ? '#FFF3CD' : 'transparent',
        }}
      >
        {value}
      </span>
    </div>
  );
}

// 工具调用记录折叠面板：执行阶段 / 调用目的 / 业务参数 / 来源 / 时间 / 状态
const TOOL_STATUS_STYLE: Record<string, { bg: string; fg: string; label: string }> = {
  ok: { bg: '#E6F4EA', fg: '#1B7A3D', label: '成功' },
  skipped: { bg: '#EDF0F3', fg: '#4A5560', label: '按规则跳过' },
  fallback: { bg: '#FFF6DF', fg: '#8A6D1A', label: '回退' },
  drill: { bg: '#EFE9FB', fg: '#5B3EA6', label: '演练' },
  error: { bg: '#FDECEC', fg: '#B02A37', label: '失败' },
};

function ToolLogPanel({ events, defaultOpen }: { events: ToolEvent[]; defaultOpen?: boolean }) {
  if (!events.length) return null;
  return (
    <details className="mt-3" open={defaultOpen}>
      <summary className="cursor-pointer select-none text-xs font-medium" style={{ color: '#1E3A5F' }}>
        工具调用记录（{events.length}）· Tool call log
      </summary>
      <div className="mt-2 space-y-1.5">
        {events.map((e, i) => {
          const st = TOOL_STATUS_STYLE[e.status] || TOOL_STATUS_STYLE.ok;
          return (
            <div
              key={`${e.at}-${i}`}
              className="rounded border px-2 py-1.5 text-xs leading-relaxed"
              style={{ borderColor: '#DEE2E6', backgroundColor: '#F8F9FA' }}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded px-1.5 py-0.5 text-[11px] flex-shrink-0" style={{ background: st.bg, color: st.fg }}>
                  {st.label}
                </span>
                <span className="rounded px-1.5 py-0.5 text-[11px] flex-shrink-0" style={{ background: '#EDF0F3', color: '#4A5560' }}>
                  {e.phase}
                </span>
                <span className="font-medium" style={{ color: '#1E3A5F' }}>{e.purpose}</span>
              </div>
              <div className="mt-0.5 break-words" style={{ color: '#6C757D' }}>
                参数：{e.params} ｜ 来源：{e.source} ｜ {e.at}
              </div>
            </div>
          );
        })}
      </div>
    </details>
  );
}

function QuoteRow({ label, value, bold, highlight }: { label: string; value: string; bold?: boolean; highlight?: boolean }) {
  return (
    <tr style={{ backgroundColor: highlight ? '#F0F7FF' : 'transparent' }}>
      <td
        className="py-2 pr-4 text-left text-xs"
        style={{
          color: '#495057',
          fontWeight: bold ? 600 : 400,
          borderBottom: '1px solid #F0F0F0',
        }}
      >
        {label}
      </td>
      <td
        className="py-2 text-right text-sm font-mono"
        style={{
          color: highlight ? '#1E3A5F' : '#1a1a1a',
          fontWeight: bold ? 600 : 400,
          borderBottom: '1px solid #F0F0F0',
        }}
      >
        {value}
      </td>
    </tr>
  );
}
