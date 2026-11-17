'use client';

import { useState, useCallback } from 'react';
import { PIInvoice } from '@/components/pi-invoice';

// ============================================================
// Types
// ============================================================
type Phase = 'idle' | 'parsing' | 'clarify' | 'quoting' | 'success' | 'error';
type Currency = 'USD' | 'EUR';

interface ParsedData {
  sku?: string;
  skuQuery?: string;
  qty: number;
  qtyNote?: string;
  destination?: string;
  destinationNote?: string;
  incoterm: string;
  company?: string;
  language: string;
  confidence: string;
  ambiguousFields: string[];
}

interface Candidate {
  sku: string;
  name: string;
  nameCn: string;
}

interface Question {
  id: string;
  label: string;
  options: string[];
}

interface QuoteData {
  sku: string;
  productName: string;
  productNameCn: string;
  hsCode: string;
  qty: number;
  unitPrice: number;
  goodsValue: number;
  localCharges: number;
  fob: number;
  freight: number;
  cfr: number;
  insuranceRate: number;
  insuranceCoverage: number;
  insurance: number;
  cif: number;
  totalAmount: number;
  currency: string;
  cartons: number;
  grossWeight: number;
  validity: string;
  quoteDate: string;
  exchangeRate: { snapshotTimeDisplay: string; appliedRate: number };
  priceListVersion: string;
  freightUpdate: string;
  incoterm: string;
  destination: string;
}

interface ReplyDraft {
  subject: string;
  body: string;
}

interface ErrorInfo {
  code: string;
  message: string;
  suggestion: string;
}

// ============================================================
// Helpers
// ============================================================
function formatMoney(amount: number, currency: string): string {
  const formatted = amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currency} ${formatted}`;
}

// ============================================================
// Main Component
// ============================================================
export default function Page() {
  const [inputText, setInputText] = useState('');
  const [currency, setCurrency] = useState<Currency>('USD');
  const [quoteDate, setQuoteDate] = useState('2026-11-15');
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

  // ---- Core flow ----
  const runQuote = useCallback(async (parsed: ParsedData) => {
    if (!parsed.sku || !parsed.destination) return;

    setPhase('quoting');
    try {
      const res = await fetch('/api/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sku: parsed.sku,
          qty: parsed.qty,
          destination: parsed.destination,
          incoterm: parsed.incoterm || 'CIF',
          currency,
          quoteDate,
          company: parsed.company,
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
      setErrorInfo({ code: 'NETWORK_ERROR', message: '网络请求失败', suggestion: '请检查网络后重试' });
      setPhase('error');
    }
  }, [currency, quoteDate]);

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
        setErrorInfo(data.error || { code: 'UNKNOWN', message: '解析失败', suggestion: '请重试' });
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
      setErrorInfo({ code: 'NETWORK_ERROR', message: '网络请求失败', suggestion: '请检查网络后重试' });
      setPhase('error');
    }
  }, [runQuote]);

  // ---- Sample buttons ----
  const handleSampleClick = useCallback((sampleId: string) => {
    const samples: Record<string, string> = {
      A: 'Dear Sir/Madam,\n\nWe are interested in your HS2000 series products. We would like to order approximately 300 pieces for our German market. Could you please quote us CIF basis?\n\nBest regards,\nHans Mueller\nMueller GmbH',
      B: 'Dear Sales Team,\n\nWe would like to order 600 pcs of HS-2000A, CIF Hamburg. Please send us your best offer.\n\nThank you,\nSarah Johnson\nAtlantic Trading Ltd.',
      C: 'Hello,\n\nWe need 800 pcs of HS-2000A, CIF Santos, Brazil. Looking forward to your quotation.\n\nRegards,\nCarlos Silva\nBrasil Importacao S.A.',
    };
    setInputText(samples[sampleId] || '');
    setActiveSampleId(sampleId);
    handleParse(samples[sampleId], sampleId);
  }, [handleParse]);

  // ---- Submit free text ----
  const handleSubmit = useCallback(() => {
    if (!inputText.trim()) return;
    setActiveSampleId(null);
    handleParse(inputText);
  }, [inputText, handleParse]);

  // ---- Clarify submit ----
  const handleClarifySubmit = useCallback(() => {
    if (!parsedData) return;

    const resolved = { ...parsedData };
    resolved.ambiguousFields = [];
    resolved.confidence = 'high';

    for (const q of questions) {
      const answer = clarifyOther[q.id] || clarifyAnswers[q.id];
      if (!answer) continue;

      if (q.id === 'sku') {
        resolved.sku = answer;
        resolved.skuQuery = undefined;
      } else if (q.id === 'qty') {
        resolved.qty = parseInt(answer, 10);
        resolved.qtyNote = undefined;
      } else if (q.id === 'destination') {
        resolved.destination = answer;
        resolved.destinationNote = undefined;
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
          <p className="text-xs" style={{ color: '#6C757D' }}>
            价格表 V2026-10-A ｜ 汇率快照 2026-11-14 18:00 ｜ 运价更新 2026-11-10
          </p>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 print:p-0 print:max-w-none">
        {/* Video placeholder */}
        <div className="mb-6 print:hidden">
          <h2 className="text-sm font-semibold mb-2" style={{ color: '#1E3A5F' }}>90 秒演示</h2>
          <div
            className="w-full rounded flex items-center justify-center border"
            style={{ aspectRatio: '16/9', backgroundColor: '#E9ECEF', borderColor: '#DEE2E6', maxWidth: '640px' }}
          >
            <div className="text-center">
              <div className="text-3xl mb-2" style={{ color: '#ADB5BD' }}>&#9654;</div>
              <p className="text-xs" style={{ color: '#6C757D' }}>视频占位 · 待替换</p>
            </div>
          </div>
          <p className="text-xs mt-1" style={{ color: '#6C757D' }}>
            如果视频或页面打不开，请扫二维码看离线演示
          </p>
        </div>

        {/* Main grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 print:block">
          {/* Left: Input */}
          <div className="print:hidden">
            <div className="border rounded-lg p-5" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
              <h2 className="text-base font-semibold mb-3" style={{ color: '#1E3A5F' }}>1. 粘贴客户询盘</h2>

              <textarea
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={`Dear Sales Team,\n\nWe would like to order 600 pcs of HS-2000A, CIF Hamburg.\nPlease send us your best offer.\n\nThank you,\nSarah Johnson\nAtlantic Trading Ltd.`}
                className="w-full h-40 border rounded p-3 text-sm resize-y focus:outline-none focus:ring-1"
                style={{ borderColor: '#DEE2E6', fontFamily: 'inherit', color: '#1a1a1a' }}
              />

              {/* Sample buttons */}
              <div className="mt-3 mb-4">
                <p className="text-xs mb-2" style={{ color: '#6C757D' }}>试用样例：</p>
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: 'A', label: 'A. 型号歧义' },
                    { id: 'B', label: 'B. 数量跨档' },
                    { id: 'C', label: 'C. 目的港无运价' },
                  ].map((s) => (
                    <button
                      key={s.id}
                      onClick={() => handleSampleClick(s.id)}
                      className="px-3 py-1.5 text-xs border rounded transition-colors"
                      style={{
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

              {/* Dropdowns */}
              <div className="grid grid-cols-2 gap-3 mb-4">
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
          </div>

          {/* Right: Results */}
          <div>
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
                  className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin mx-auto mb-3"
                  style={{ borderColor: '#DEE2E6', borderTopColor: 'transparent', borderLeftColor: '#1E3A5F', borderBottomColor: '#1E3A5F', borderRightColor: '#1E3A5F' }}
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
                    <FieldRow label="型号" value={parsedData.skuQuery || parsedData.sku || '-'} warn={parsedData.ambiguousFields.includes('sku')} />
                    <FieldRow label="数量" value={parsedData.qtyNote ? `约 ${parsedData.qty}` : String(parsedData.qty)} warn={parsedData.ambiguousFields.includes('qty')} />
                    <FieldRow label="目的港" value={parsedData.destination || '-'} warn={parsedData.ambiguousFields.includes('destination')} />
                    <FieldRow label="贸易术语" value={parsedData.incoterm} />
                    <FieldRow label="客户公司" value={parsedData.company || '-'} />
                    <FieldRow label="语言" value={parsedData.language === 'en' ? 'English' : parsedData.language} />
                    <FieldRow label="置信度" value={parsedData.confidence === 'high' ? '高' : parsedData.confidence === 'medium' ? '中' : '低'} warn={parsedData.confidence === 'low'} />
                  </div>
                </div>

                {/* Clarification card */}
                <div className="border rounded-lg p-5" style={{ borderColor: '#FFC107', backgroundColor: '#FFFDF0' }}>
                  <h2 className="text-base font-semibold mb-3" style={{ color: '#856404' }}>需要澄清</h2>
                  <p className="text-xs mb-4" style={{ color: '#856404' }}>
                    以下字段存在歧义或缺失，请逐项确认后提交。候选型号来自产品库检索。
                  </p>

                  {questions.map((q) => (
                    <div key={q.id} className="mb-4">
                      <p className="text-sm font-medium mb-2" style={{ color: '#495057' }}>{q.label}</p>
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
                                  const c = candidates.find((x) => x.sku === opt);
                                  return c ? `${opt} - ${c.nameCn}` : opt;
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
                    </div>
                  ))}

                  <button
                    onClick={handleClarifySubmit}
                    className="px-4 py-2 text-sm font-medium text-white rounded"
                    style={{ backgroundColor: '#856404' }}
                  >
                    提交澄清
                  </button>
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
                    <FieldRow label="型号" value={parsedData.sku || quoteResult.sku} />
                    <FieldRow label="数量" value={`${parsedData.qty} pcs`} />
                    <FieldRow label="目的港" value={parsedData.destination || quoteResult.destination} />
                    <FieldRow label="贸易术语" value={parsedData.incoterm} />
                    <FieldRow label="客户公司" value={parsedData.company || '-'} />
                    <FieldRow label="置信度" value="高" />
                  </div>
                </div>

                {/* Quote detail */}
                <div className="border rounded-lg p-5" style={{ borderColor: '#DEE2E6', backgroundColor: '#fff' }}>
                  <h2 className="text-base font-semibold mb-3" style={{ color: '#1E3A5F' }}>3. 报价明细</h2>
                  <div className="overflow-x-auto -mx-1">
                    <table className="w-full text-sm min-w-[320px]">
                      <tbody>
                        <QuoteRow label="单价 (Unit Price)" value={formatMoney(quoteResult.unitPrice, quoteResult.currency)} />
                        <QuoteRow label={`货值 (${quoteResult.qty} pcs)`} value={formatMoney(quoteResult.goodsValue, quoteResult.currency)} />
                        <QuoteRow label="本地费用 (Local Charges)" value={formatMoney(quoteResult.localCharges, quoteResult.currency)} />
                        <QuoteRow label="FOB" value={formatMoney(quoteResult.fob, quoteResult.currency)} bold />
                        <QuoteRow label={`海运费 (Freight to ${quoteResult.destination})`} value={formatMoney(quoteResult.freight, quoteResult.currency)} />
                        <QuoteRow label="CFR" value={formatMoney(quoteResult.cfr, quoteResult.currency)} bold />
                        <QuoteRow label={`保险费 (${(quoteResult.insuranceRate * 100).toFixed(1)}% x ${quoteResult.insuranceCoverage * 100}%)`} value={formatMoney(quoteResult.insurance, quoteResult.currency)} />
                        <QuoteRow label="CIF" value={formatMoney(quoteResult.cif, quoteResult.currency)} bold highlight />
                        <QuoteRow label="总额 (Total)" value={formatMoney(quoteResult.totalAmount, quoteResult.currency)} bold highlight />
                      </tbody>
                    </table>
                  </div>

                  <div className="mt-4 pt-3 border-t grid grid-cols-2 gap-2 text-xs" style={{ borderColor: '#DEE2E6', color: '#6C757D' }}>
                    <p>箱数: <span className="font-mono" style={{ color: '#1a1a1a' }}>{quoteResult.cartons} cartons</span></p>
                    <p>毛重: <span className="font-mono" style={{ color: '#1a1a1a' }}>{quoteResult.grossWeight} kg</span></p>
                    <p>有效期: <span className="font-mono" style={{ color: '#1a1a1a' }}>{quoteResult.validity}</span></p>
                    <p>汇率快照: <span style={{ color: '#1a1a1a' }}>{quoteResult.exchangeRate.snapshotTimeDisplay}</span></p>
                    <p>价格表版本: <span style={{ color: '#1a1a1a' }}>{quoteResult.priceListVersion}</span></p>
                    <p>运价更新: <span style={{ color: '#1a1a1a' }}>{quoteResult.freightUpdate}</span></p>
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
                  <PIInvoice quoteData={quoteResult} parsedInfo={{ company: parsedData.company }} />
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
                      <FieldRow label="型号" value={parsedData.sku || parsedData.skuQuery || '-'} />
                      <FieldRow label="数量" value={String(parsedData.qty)} />
                      <FieldRow label="目的港" value={parsedData.destination || '-'} />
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
                    <p>
                      <span className="font-medium" style={{ color: '#6C757D' }}>建议: </span>
                      <span style={{ color: '#495057' }}>{errorInfo.suggestion}</span>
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
