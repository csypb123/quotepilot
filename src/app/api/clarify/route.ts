// ============================================================
// 连续追问澄清接口
// 合并本轮确认信息（澄清卡选项 / 一行自然语言回复），保留此前已确认项，
// 只输出仍待确认的问题；信息齐备后由前端自动恢复报价，无需再次粘贴询盘。
// ============================================================
import { NextResponse } from 'next/server';
import { parseInquiryText, SAMPLE_TEXTS, extractFromMessage, PORT_KEYWORDS } from '@/lib/inquiry_parser';
import { matchSku, PRODUCTS } from '@/lib/quote_calc';
import type { ToolEvent } from '@/lib/tool_types';
import { shanghaiNow } from '@/lib/tool_types';

interface Confirmed {
  skuCode?: string;
  skuModel?: string;
  quantity?: number;
  incoterm?: string;
  destPort?: string;
}

interface Question {
  id: string;
  label: string;
  options: string[];
}

type ProductEntry = (typeof PRODUCTS)[keyof typeof PRODUCTS];
const productBySku = (code: string): ProductEntry | undefined =>
  Object.values(PRODUCTS).find((p) => p.skuCode === code);

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const {
      originalText,
      sampleId,
      confirmed = {},
      message,
      answers = {},
      others = {},
    } = body as {
      originalText?: string;
      sampleId?: string;
      confirmed?: Confirmed;
      message?: string;
      answers?: Record<string, string>;
      others?: Record<string, string>;
    };

    const text = sampleId && SAMPLE_TEXTS[sampleId] ? SAMPLE_TEXTS[sampleId] : String(originalText || '');
    const base = parseInquiryText(text);
    if (!base.success) {
      return NextResponse.json({ success: false, error: base.error }, { status: 400 });
    }
    const p = base.parsed;
    const events: ToolEvent[] = [];
    const warnings: string[] = [];
    const at = shanghaiNow();

    // 本单已确认状态：解析结果打底 → 历史已确认项 → 本轮确认
    const state: Confirmed = {
      skuCode: p.skuCode || undefined,
      skuModel: p.skuCode ? (productBySku(p.skuCode)?.model ?? undefined) : undefined,
      quantity: p.quantity && !p.qtyNote ? p.quantity : undefined,
      incoterm: ['FOB', 'CFR', 'CIF'].includes(p.incoterm) ? p.incoterm : undefined,
      destPort: p.destPort || undefined,
      ...Object.fromEntries(Object.entries(confirmed || {}).filter(([, v]) => v !== null && v !== undefined && v !== '')),
    };

    const confirm = (field: keyof Confirmed, value: string | number, via: string) => {
      const labels: Record<string, string> = {
        skuCode: '型号', quantity: '数量', incoterm: '贸易条款', destPort: '目的港', skuModel: '型号',
      };
      const prev = state[field];
      state[field] = value as never;
      events.push({
        phase: 'clarify', tool: 'user_confirm', status: 'ok',
        purpose: `用户确认${labels[field] || field} · ${value}${field === 'skuModel' ? '' : `（此前：${prev ?? '未确认'}）`}`,
        params: `${field} = ${value} · 本轮来源：${via}`,
        source: '澄清对话（用户确认）',
        at,
      });
    };

    // ---- 1. 澄清卡选项合并 ----
    for (const qid of Object.keys(answers)) {
      const value = String(answers[qid] || '').trim();
      if (!value) continue;
      if (qid === 'sku' || qid === 'sku_multi') {
        const direct = productBySku(value);
        const hit = direct ? [{ skuCode: value, model: direct.model }] : matchSku(value);
        if (hit.length === 1) {
          confirm('skuCode', hit[0].skuCode, `澄清卡选择 ${qid}`);
          confirm('skuModel', hit[0].model, `澄清卡选择 ${qid}`);
        } else {
          warnings.push(`型号「${value}」未能在产品目录唯一定位，已忽略`);
        }
      } else if (qid === 'qty' || qid === 'qty_choice') {
        const n = parseInt(value, 10);
        if (Number.isInteger(n) && n > 0) confirm('quantity', n, `澄清卡选择 ${qid}`);
        else warnings.push(`数量「${value}」不是正整数，已忽略`);
      } else if (qid === 'destination') {
        if (Object.values(PORT_KEYWORDS).includes(value)) confirm('destPort', value, '澄清卡选择 destination');
        else warnings.push(`目的港「${value}」不在港口目录，已忽略`);
      } else if (qid === 'incoterm') {
        if (['FOB', 'CFR', 'CIF'].includes(value)) confirm('incoterm', value, '澄清卡选择 incoterm');
        else warnings.push(`条款「${value}」不支持，已忽略`);
      }
    }

    // ---- 2. 「其他」自由输入校验合并 ----
    for (const qid of Object.keys(others)) {
      const value = String(others[qid] || '').trim();
      if (!value) continue;
      if (qid === 'sku') {
        const hit = matchSku(value);
        if (hit.length === 1) {
          confirm('skuCode', hit[0].skuCode, `「其他」输入：${value}`);
          confirm('skuModel', hit[0].model, `「其他」输入：${value}`);
        } else {
          warnings.push(`「其他」型号「${value}」未能在产品目录唯一定位，已忽略`);
        }
      } else if (qid === 'qty' || qid === 'qty_choice') {
        const n = parseInt(value, 10);
        if (Number.isInteger(n) && n > 0) confirm('quantity', n, `「其他」输入：${value}`);
        else warnings.push(`「其他」数量「${value}」不是正整数，已忽略`);
      } else if (qid === 'destination') {
        const ext = extractFromMessage(value);
        if (ext.destPort) confirm('destPort', ext.destPort, `「其他」输入：${value}`);
        else warnings.push(`「其他」目的港「${value}」不在港口目录，已忽略`);
      }
    }

    // ---- 3. 一行自然语言回复合并 ----
    if (message && String(message).trim()) {
      const msg = String(message).trim();
      const ext = extractFromMessage(msg);
      if (ext.skuCode) {
        confirm('skuCode', ext.skuCode, `自然语言回复「${msg}」`);
        if (ext.skuModel) confirm('skuModel', ext.skuModel, `自然语言回复「${msg}」`);
      }
      if (ext.quantity !== undefined) confirm('quantity', ext.quantity, `自然语言回复「${msg}」`);
      if (ext.destPort) confirm('destPort', ext.destPort, `自然语言回复「${msg}」`);
      if (ext.incoterm) confirm('incoterm', ext.incoterm, `自然语言回复「${msg}」`);
      if (!ext.skuCode && !ext.quantity && !ext.destPort && !ext.incoterm) {
        warnings.push(`回复「${msg}」未识别出可确认的字段（型号 / 数量 / 目的港 / 条款）`);
      }
    }

    // ---- 4. 型号↔数量配对补全（不把 A 的数量配给 B） ----
    if (state.skuCode && p.skuQtyPairs) {
      const pair = p.skuQtyPairs.find((x) => x.skuCode === state.skuCode);
      if (pair && pair.qtys.length === 1 && !state.quantity) {
        state.quantity = pair.qtys[0];
        events.push({
          phase: 'clarify', tool: 'rule', status: 'ok',
          purpose: `按型号↔数量配对补全数量 · ${pair.skuCode} → ${pair.qtys[0]} pcs`,
          params: `检测到的对应关系 ${pair.skuCode} ${pair.model} × ${pair.qtys.join('/')} pcs`,
          source: '询盘配对规则',
          at,
        });
      }
    }

    // ---- 5. 计算仍待确认项（只问影响本次报价的问题） ----
    const pending: Array<{ field: string; label: string }> = [];
    const nextQuestions: Question[] = [];
    const baseQ = (id: string) => base.questions.find((q) => q.id === id);

    if (!['FOB', 'CFR', 'CIF'].includes(state.incoterm || '')) {
      pending.push({ field: 'incoterm', label: '贸易条款' });
      nextQuestions.push({
        id: 'incoterm',
        label: '请确认贸易条款（影响是否查运价与保险）：',
        options: ['FOB', 'CFR', 'CIF'],
      });
    }
    const isFob = state.incoterm === 'FOB';
    if (!state.skuCode) {
      pending.push({ field: 'sku', label: '型号' });
      const q = baseQ('sku') || baseQ('sku_multi');
      nextQuestions.push(q || { id: 'sku', label: '请确认要报价的型号（候选来自产品库）：', options: [] });
    }
    if (!state.quantity) {
      pending.push({ field: 'qty', label: '数量' });
      const q = baseQ('qty_choice') || baseQ('qty');
      nextQuestions.push(
        q || { id: 'qty', label: '请确认精确数量（影响价格档位）：', options: [] }
      );
    }
    if (!isFob && !state.destPort) {
      pending.push({ field: 'destination', label: '目的港' });
      const q = baseQ('destination');
      nextQuestions.push(
        q || { id: 'destination', label: '请确认本次报价的目的港：', options: ['HAMBURG', 'ROTTERDAM', 'LOSANGELES'] }
      );
    }

    return NextResponse.json({
      success: true,
      confirmed: state,
      pending,
      questions: nextQuestions,
      events,
      warnings,
      resolved: pending.length === 0,
    });
  } catch {
    return NextResponse.json(
      { success: false, error: { code: 'CLARIFY_ERROR', message: '澄清合并失败，请重试' } },
      { status: 500 }
    );
  }
}
