// ============================================================
// 汇率工具（服务端）
// 实时汇率获取 + 锁定快照有效期校验 + 模拟超时演练降级。
// 采用值（rate / 来源 / 供应商标定时间 / 取数时间 / 币对）在当前报价内锁定，
// 报价明细、回信与 PI 引用同一个结果对象。
// ============================================================
import { FX } from '@/lib/quote_calc';
import type { ToolEvent } from '@/lib/tool_types';
import { shanghaiNow } from '@/lib/tool_types';

/** 锁定快照允许有效期（天）：快照日期 + N 天内的报价日才可进入草稿 */
export const FX_SNAPSHOT_VALIDITY_DAYS = 7;

export interface FxToolResult {
  status: 'live' | 'locked' | 'pending';
  pair: string;
  /** 本单实际采用的汇率（pending 时为 null） */
  rate: number | null;
  source: string;
  /** 供应商标定的更新时间 */
  supplierUpdatedAt: string;
  /** 我方取数时间 */
  fetchedAt: string;
  /** 锁定快照时间（status==='locked' 时有值） */
  snapshotAt: string;
  /** 是否演练（模拟超时） */
  drill: boolean;
  /** 实时调用失败原因（回退/待确认时展示） */
  failureReason: string;
}

interface FxFailure {
  kind: 'timeout' | 'rate_limited' | 'invalid_response' | 'unavailable' | 'no_valid_snapshot';
  reason: string;
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 锁定快照日期（取 FX.snapshotAt 的日期部分） */
const SNAPSHOT_DATE = String(FX.snapshotAt || '').slice(0, 10) || '2026-11-14';

const FX_SOURCES = [
  { url: 'https://open.er-api.com/v6/latest/USD', label: 'open.er-api.com' },
  { url: 'https://api.exchangerate-api.com/v4/latest/USD', label: 'api.exchangerate-api.com' },
];

async function fetchLiveFx(pair: string): Promise<{ ok: true; rate: number; supplierUpdatedAt: string; fetchedAt: string; source: string } | { ok: false; failure: FxFailure }> {
  const [, quote] = pair.split('/');
  const startedAt = Date.now();
  let lastFailure: FxFailure = { kind: 'unavailable', reason: '未尝试任何实时源' };

  for (const src of FX_SOURCES) {
    try {
      const res = await fetch(src.url, {
        signal: AbortSignal.timeout(4000),
        cache: 'no-store',
      });
      if (!res.ok) {
        lastFailure = { kind: res.status === 429 ? 'rate_limited' : 'unavailable', reason: `${src.label} HTTP ${res.status}（${Date.now() - startedAt}ms）` };
        continue;
      }
      const body = (await res.json()) as { result?: string; rates?: Record<string, number>; time_last_update_utc?: string; date?: string };
      const rate = body?.rates ? body.rates[quote] : undefined;
      if ((body?.result && body.result !== 'success') || typeof rate !== 'number') {
        lastFailure = { kind: 'invalid_response', reason: `${src.label} 响应缺少有效 ${quote} 汇率` };
        continue;
      }
      return {
        ok: true,
        rate,
        supplierUpdatedAt: body.time_last_update_utc || body.date || '',
        fetchedAt: shanghaiNow(),
        source: src.label,
      };
    } catch (err: unknown) {
      const e = err as Error;
      const isTimeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      lastFailure = {
        kind: isTimeout ? 'timeout' : 'unavailable',
        reason: isTimeout ? `${src.label} 请求 4s 超时` : `${src.label} ${e?.name || 'Error'}: ${e?.message || e}`,
      };
    }
  }

  return { ok: false, failure: lastFailure };
}

/**
 * 报价用汇率工具：
 * - drill=true 时不发真实请求，直接模拟「实时汇率超时」，走同一降级路径（仅影响本次调用）
 * - 实时成功 → live
 * - 实时失败且锁定快照在允许有效期内 → locked（进入草稿）
 * - 实时失败且快照超期 → pending（待确认汇率，暂停报价）
 */
export async function getFxForQuote(
  pair: string,
  today: string,
  drill: boolean
): Promise<{ result: FxToolResult | null; failure: FxFailure | null; events: ToolEvent[] }> {
  const events: ToolEvent[] = [];
  const at = shanghaiNow();
  const paramsBase = `币对 ${pair} · 报价日 ${today}${drill ? ' · 演练模式' : ''}`;

  // 演练：跳过真实请求，构造超时失败
  const live = drill
    ? ({ ok: false, failure: { kind: 'timeout' as const, reason: '模拟演练：实时汇率请求超时（4s）' } } as const)
    : await fetchLiveFx(pair);

  if (live.ok) {
    const result: FxToolResult = {
      status: 'live',
      pair,
      rate: live.rate,
      source: live.source,
      supplierUpdatedAt: live.supplierUpdatedAt,
      fetchedAt: live.fetchedAt,
      snapshotAt: '',
      drill: false,
      failureReason: '',
    };
    events.push({
      phase: 'quote', tool: 'fx_query', status: 'ok',
      purpose: `实时汇率 ${pair} = ${live.rate}（本单采用）`,
      params: paramsBase,
      source: `${live.source} · 供应商标定 ${live.supplierUpdatedAt || '未知'} · 取数 ${live.fetchedAt}`,
      at,
    });
    return { result, failure: null, events };
  }

  const failure = live.failure;
  const lockedRate = (FX.rates as Record<string, number>)[pair];
  const snapshotValid = !!lockedRate && today <= addDays(SNAPSHOT_DATE, FX_SNAPSHOT_VALIDITY_DAYS);

  if (snapshotValid && lockedRate) {
    const result: FxToolResult = {
      status: 'locked',
      pair,
      rate: lockedRate,
      source: '锁定快照（演示数据）',
      supplierUpdatedAt: FX.snapshotAt,
      fetchedAt: at,
      snapshotAt: FX.snapshotAt,
      drill,
      failureReason: failure.reason,
    };
    events.push({
      phase: 'quote', tool: 'fx_query', status: drill ? 'drill' : 'fallback',
      purpose: `实时汇率${drill ? '超时（模拟演练）' : `获取失败（${failure.kind}：${failure.reason}）`} · 回退锁定快照 ${pair} = ${lockedRate}（本单采用）`,
      params: `${paramsBase} · 快照 ${FX.snapshotAt}`,
      source: `锁定快照（演示数据） · 快照时间 ${FX.snapshotAt} · 取数 ${at}`,
      at,
    });
    return { result, failure, events };
  }

  // 无可用快照 → 待确认汇率
  events.push({
    phase: 'quote', tool: 'fx_query', status: 'error',
    purpose: `实时汇率获取失败（${failure.kind}：${failure.reason}）· 锁定快照 ${SNAPSHOT_DATE} 已超 ${FX_SNAPSHOT_VALIDITY_DAYS} 天有效期 → 待确认汇率，暂停报价`,
    params: paramsBase,
    source: `实时源 open.er-api.com · 锁定快照 ${FX.snapshotAt}`,
    at,
  });
  return {
    result: {
      status: 'pending',
      pair,
      rate: null,
      source: '无可用快照',
      supplierUpdatedAt: FX.snapshotAt,
      fetchedAt: at,
      snapshotAt: FX.snapshotAt,
      drill,
      failureReason: failure.reason,
    },
    failure: { kind: 'no_valid_snapshot', reason: `${failure.reason}；锁定快照 ${SNAPSHOT_DATE} 超出 ${FX_SNAPSHOT_VALIDITY_DAYS} 天有效期` },
    events,
  };
}

/** 转换为 calcQuote 的 fx 参数结构（rate 用于 CNY，rates 用于 EUR/GBP） */
export function toCalcFx(result: FxToolResult): { rate?: number; rates?: { EUR?: number; GBP?: number }; source: string; fetchedAt: string } {
  const [, quote] = result.pair.split('/');
  const rate = result.rate as number;
  if (quote === 'CNY') return { rate, source: result.source, fetchedAt: result.fetchedAt };
  return {
    rates: { EUR: quote === 'EUR' ? rate : undefined, GBP: quote === 'GBP' ? rate : undefined },
    source: result.source,
    fetchedAt: result.fetchedAt,
  };
}
