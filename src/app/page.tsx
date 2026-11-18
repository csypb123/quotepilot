'use client';

import { useState, useCallback, useEffect } from 'react';
import { PIInvoice } from '@/components/pi-invoice';

// ============================================================
// Types
// ============================================================
type Phase = 'idle' | 'parsing' | 'clarify' | 'quoting' | 'success' | 'error';
type Currency = 'USD' | 'EUR';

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
  discount_request?: boolean;
  credit_request?: boolean;
  sample_request?: boolean;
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
  const [escalated, setEscalated] = useState(false);
  const [activeSampleId, setActiveSampleId] = useState<string | null>(null);
  const [fxSnapshot, setFxSnapshot] = useState<FxSnapshot>(LOCKED_FX);
  const [fxLoading, setFxLoading] = useState(false);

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
  const runQuote = useCallback(async (parsed: ParsedData) => {
    if (!parsed.skuCode || !parsed.quantity) return;
    const isFob = (parsed.incoterm || '').toUpperCase() === 'FOB';
    if (!isFob && !parsed.destPort) return;

    setPhase('quoting');
    try {
      const res = await fetch('/api/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          skuCode: parsed.skuCode,
          quantity: parsed.quantity,
          destPort: parsed.destPort,
          today: quoteDate,
          quoteCurrency: currency,
          company: parsed.company,
          incoterm: parsed.incoterm,
          creditRequest: parsed.credit_request || false,
          fx: fxSnapshot.isLive
            ? { rate: fxSnapshot.rate, rates: fxSnapshot.rates, source: fxSnapshot.source, fetchedAt: fxSnapshot.fetchedAt }
            : null,
        }),
      });
      const data = await res.json();

      if (data.success) {
        setQuoteResult(data.data);
        setReplyDraft(data.replyDraft);
        setPhase('success');
        setErrorInfo(null);
      } else {
        setErrorInfo(data.error);
        setPhase('error');
        setQuoteResult(null);
        setReplyDraft(null);
      }
    } catch {
      setErrorInfo({ code: 'NETWORK_ERROR', message: '网络请求失败' });
      setPhase('error');
    }
  }, [currency, quoteDate, fxSnapshot]);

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
    setEscalated(false);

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

      if (data.isAmbiguous) {
        setCandidates(data.candidates || []);
        setQuestions(data.questions || []);
        setPhase('clarify');
      } else {
        await runQuote(data.parsed);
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

  // ---- Clarify submit ----
  const handleClarifySubmit = useCallback(() => {
    if (!parsedData) return;

    const resolved = { ...parsedData };
    resolved.ambiguousFields = [];
    resolved.confidence = 'high';

    for (const q of questions) {
      const answer = clarifyOther[q.id] || clarifyAnswers[q.id];
      if (!answer) continue;

      if (q.id === 'sku' || q.id === 'sku_multi') {
        resolved.skuCode = answer;
        resolved.skuQuery = undefined;
      } else if (q.id === 'qty') {
        resolved.quantity = parseInt(answer, 10);
        resolved.qtyNote = undefined;
      } else if (q.id === 'destination') {
        resolved.destPort = answer;
      }
    }

    setParsedData(resolved);
    runQuote(resolved);
  }, [parsedData, questions, clarifyAnswers, clarifyOther, runQuote]);

  // ---- Copy reply ----
  const handleCopyReply = useCallback(() => {
    if (!replyDraft) return;
    const text = `Subject: ${replyDraft.subject}\n\n${replyDraft.body}`;
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [replyDraft]);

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
    setErrorInfo(null);
    setEscalated(false);
    setActiveSampleId(null);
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
            QuotePilot <span className="font-normal text-sm" style={{ color: '#6C757D' }}>· 询盘报价助手</span>
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: '#6C757D' }}>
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
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 print:p-0 print:max-w-none">

        {/* Value proposition */}
        <p className="text-sm mb-4 print:hidden" style={{ color: '#6C757D' }}>
          粘贴客户询盘，30 秒生成可复核的 CIF 报价与 PI 形式发票。
        </p>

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
          <h2 className="text-base font-semibold mb-3" style={{ color: '#1E3A5F' }}>1. 粘贴客户询盘</h2>

          <textarea
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={`Dear Sales Team,\n\nWe would like to order 600 pcs of HS-2000A, CIF Hamburg.\nPlease send us your best offer.\n\nThank you,\nSarah Johnson\nAtlantic Trading Ltd.`}
            className="w-full border rounded p-3 text-sm resize-y focus:outline-none focus:ring-1"
            style={{ borderColor: '#DEE2E6', fontFamily: 'inherit', color: '#1a1a1a', minHeight: '160px' }}
          />

          {/* Dropdowns */}
          <div className="grid grid-cols-2 gap-3 mt-4 mb-4">
            <div>
              <label className="block text-xs mb-1" style={{ color: '#6C757D' }}>报价币种</label>
              <select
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
              <label className="block text-xs mb-1" style={{ color: '#6C757D' }}>报价日期</label>
              <input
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
              {/* Parsed result card */}
              <div className="border rounded-lg p-5" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
                <h2 className="text-base font-semibold mb-3" style={{ color: '#1E3A5F' }}>2. 抽取结果</h2>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <FieldRow label="型号" value={parsedData.skuQuery || parsedData.skuCode || '-'} warn={parsedData.ambiguousFields.includes('sku')} />
                  <FieldRow label="数量" value={parsedData.qtyNote ? `约 ${parsedData.quantity}` : String(parsedData.quantity)} warn={parsedData.ambiguousFields.includes('qty')} />
                  <FieldRow label="目的港" value={parsedData.destPort || '-'} warn={parsedData.ambiguousFields.includes('destination')} />
                  <FieldRow label="贸易术语" value={parsedData.incoterm} />
                  <FieldRow label="客户公司" value={parsedData.company || '-'} />
                  <FieldRow label="语言" value={parsedData.language === 'en' ? 'English' : parsedData.language} />
                  <FieldRow label="置信度" value={parsedData.confidence === 'high' ? '高' : parsedData.confidence === 'medium' ? '中' : '低'} warn={parsedData.confidence === 'low'} />
                </div>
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
                    <p className="text-xs mb-4" style={{ color: '#856404' }}>
                      以下字段存在歧义或缺失，请逐项确认后提交。候选型号来自产品库检索。
                    </p>

                    {questions.map((q) => (
                      <div key={q.id} className="mb-4">
                        <p className="text-sm font-medium mb-2" style={{ color: '#495057' }}>{q.label}</p>
                        {q.options.length === 0 ? (
                          /* Free text input for questions without options */
                          <input
                            type="text"
                            placeholder="请输入..."
                            value={clarifyOther[q.id] || ''}
                            onChange={(e) => {
                              setClarifyOther((prev) => ({ ...prev, [q.id]: e.target.value }));
                            }}
                            className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-1"
                            style={{ borderColor: '#DEE2E6' }}
                          />
                        ) : (
                          /* Radio options */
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
                                {q.id === 'sku'
                                  ? (() => {
                                      const c = candidates.find((x) => x.skuCode === opt);
                                      return c ? `${opt} - ${c.nameEn}` : opt;
                                    })()
                                  : opt}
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
                      disabled={!allClarifyAnswered}
                      className="px-4 py-2 text-sm font-medium text-white rounded disabled:opacity-40 disabled:cursor-not-allowed"
                      style={{ backgroundColor: '#856404' }}
                    >
                      提交澄清
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Success state */}
          {phase === 'success' && parsedData && quoteResult && (
            <div className="space-y-4">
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
                      <QuoteRow label={`单价 (Unit Price)`} value={fmtAmount(quoteResult.unitPrice, quoteResult.currency)} />
                      <QuoteRow label={`货值 (${quoteResult.quantity} ${quoteResult.unit})`} value={fmtAmount(quoteResult.goodsValue, quoteResult.currency)} />
                      <QuoteRow label="本地费用 (Local Charges)" value={fmtAmount(quoteResult.localCharges, quoteResult.currency)} />
                      <QuoteRow label="FOB" value={fmtAmount(quoteResult.fobValue, quoteResult.currency)} bold />
                      {quoteResult.displayUpTo !== 'FOB' && (
                        <>
                          <QuoteRow label={`海运费 (Freight to ${quoteResult.destPort})`} value={fmtAmount(quoteResult.freightCost, quoteResult.currency)} />
                          <QuoteRow label="CFR" value={fmtAmount(quoteResult.cfrValue, quoteResult.currency)} bold />
                        </>
                      )}
                      {quoteResult.displayUpTo === 'CIF' && (
                        <>
                          <QuoteRow label="保险费 (0.3% x 110%)" value={fmtAmount(quoteResult.insuranceCost, quoteResult.currency)} />
                          <QuoteRow label="CIF" value={fmtAmount(quoteResult.cifValue, quoteResult.currency)} bold highlight />
                        </>
                      )}
                      <QuoteRow label={`总额 (Total ${quoteResult.displayUpTo})`} value={fmtAmount(quoteResult.totalAmount, quoteResult.quoteCurrency)} bold highlight />
                    </tbody>
                  </table>
                </div>

                <div className="mt-4 pt-3 border-t grid grid-cols-2 gap-2 text-xs" style={{ borderColor: '#DEE2E6', color: '#6C757D' }}>
                  <p>箱数: <span className="font-mono" style={{ color: '#1a1a1a' }}>{quoteResult.totalCartons} cartons</span></p>
                  <p>毛重: <span className="font-mono" style={{ color: '#1a1a1a' }}>{quoteResult.totalGrossWeightKg} kg</span></p>
                  <p>有效期: <span className="font-mono" style={{ color: '#1a1a1a' }}>{quoteResult.validityUntil}</span></p>
                  <p>价格表版本: <span style={{ color: '#1a1a1a' }}>{quoteResult.priceVersion}</span></p>
                  <p>交期: <span style={{ color: '#1a1a1a' }}>{quoteResult.leadTimeDays} 工作日</span></p>
                </div>
                <div className="mt-2 text-xs" style={{ color: '#6C757D' }}>
                  {quoteResult.quoteCurrency === 'EUR' ? (
                    <>汇率 USD/EUR {(fxSnapshot.rates?.EUR ?? 0.92).toFixed(6)}（来源 {fxSnapshot.source}，快照 {fxSnapshot.fetchedAt}，随报价有效期至 {quoteResult.validityUntil}）</>
                  ) : (
                    <>汇率 USD/CNY {fxSnapshot.rate.toFixed(4)}（来源 {fxSnapshot.source}，快照 {fxSnapshot.fetchedAt}，随报价有效期至 {quoteResult.validityUntil}）</>
                  )}
                </div>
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
                <PIInvoice quoteData={quoteResult} parsedInfo={{ company: parsedData.company || undefined, incoterm: parsedData.incoterm }} fxInfo={fxSnapshot.isLive ? { rate: fxSnapshot.rate, rates: fxSnapshot.rates, source: fxSnapshot.source, fetchedAt: fxSnapshot.fetchedAt } : undefined} quoteDate={quoteDate} />
              </div>
            </div>
          )}

          {/* Error state */}
          {phase === 'error' && errorInfo && (
            <div className="space-y-4">
              {parsedData && (
                <div className="border rounded-lg p-5" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
                  <h2 className="text-base font-semibold mb-3" style={{ color: '#1E3A5F' }}>2. 抽取结果</h2>
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <FieldRow label="型号" value={parsedData.skuCode || parsedData.skuQuery || '-'} />
                    <FieldRow label="数量" value={String(parsedData.quantity)} />
                    <FieldRow label="目的港" value={parsedData.destPort || '-'} />
                    <FieldRow label="贸易术语" value={parsedData.incoterm} />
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
                      已标记为需人工处理，业务员将收到通知。
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Video placeholder (bottom of page) */}
        <div className="mb-6 print:hidden">
          <h2 className="text-sm font-semibold mb-2" style={{ color: '#1E3A5F' }}>90 秒演示</h2>
          <div className="flex justify-center">
            <div
              className="w-full rounded flex items-center justify-center border"
              style={{ maxWidth: '560px', maxHeight: '315px', aspectRatio: '16/9', backgroundColor: '#E9ECEF', borderColor: '#DEE2E6' }}
            >
              <div className="text-center">
                <div className="text-3xl mb-2" style={{ color: '#ADB5BD' }}>&#9654;</div>
                <p className="text-xs" style={{ color: '#6C757D' }}>视频占位 · 待替换</p>
              </div>
            </div>
          </div>
          <p className="text-xs mt-1 text-center" style={{ color: '#6C757D' }}>
            如果视频或页面打不开，请扫二维码看离线演示
          </p>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t px-4 py-3 mt-8 print:hidden" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
        <p className="text-xs text-center" style={{ color: '#ADB5BD' }}>
          本工具只生成报价草稿；发送、让价、账期必须由业务员人工确认。
        </p>
      </footer>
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
