// ============================================================
// 运价查询工具（服务端）
// 目前复用现有运价表做实际查询（与算价内核 lookupFreight 同一份数据和匹配规则）。
// 项目暂无可用的运价供应商授权，接入外部费率接口待授权后扩展。
// ============================================================
import { lookupFreight, FREIGHT_TABLE_VERSION } from '@/lib/quote_calc';
import type { ToolEvent } from '@/lib/tool_types';
import { shanghaiNow } from '@/lib/tool_types';

export interface FreightToolResult {
  found: boolean;
  reason?: 'NO_COVERAGE' | 'NO_DEST_PORT';
  port: string;
  mode: string;
  /** 查询用的计费毛重 kg */
  weightKg?: number;
  /** 匹配的重量区间（人读），如 "100–299.999 kg" 或 "全部重量段" */
  weightBracket: string;
  priceCents?: number;
  currency?: string;
  /** 该区间单票运价（人读，如 "380.00"） */
  ratePerShipment?: string;
  /** 来源：运价表 + 版本 */
  source: string;
  tableVersion?: string;
  /** 该区间运价的更新日期 */
  updatedOn: string;
  /** 有效期说明 */
  validity: string;
}

function bracketLabel(fromKg: number, toKg: number): string {
  if (fromKg <= 0 && toKg >= 999999) return '全部重量段';
  return `${fromKg}–${toKg} kg`;
}

/** 查询运价：返回结果对象 + 工具调用事件（来源/港口/方式/重量区间/币种/有效期） */
export function queryFreight(
  destPort: string,
  grossWeightKg: number,
  mode = 'LCL'
): { result: FreightToolResult; event: ToolEvent } {
  const at = shanghaiNow();
  const source = `运价表 ${FREIGHT_TABLE_VERSION}`;
  const lk = lookupFreight(destPort, grossWeightKg, mode, '');

  if (!lk.found || !lk.entry) {
    const reason = lk.reason === 'NO_DEST_PORT' ? '目的港为空' : '运价表中无该目的港/毛重段运价';
    return {
      result: {
        found: false,
        reason: lk.reason === 'NO_DEST_PORT' ? 'NO_DEST_PORT' : 'NO_COVERAGE',
        port: String(destPort || '').toUpperCase(),
        mode,
        weightBracket: `${grossWeightKg} kg`,
        source,
        updatedOn: '',
        validity: '-',
      },
      event: {
        phase: 'quote', tool: 'freight_query', status: 'error',
        purpose: `查${String(destPort || '(空)').toUpperCase()}运价 · 无覆盖 → 待人工核价`,
        params: `目的港 ${destPort || '(空)'} · 方式 ${mode} · 计费毛重 ${grossWeightKg} kg · 原因 ${reason}`,
        source,
        at,
      },
    };
  }

  const entry = lk.entry;
  const result: FreightToolResult = {
    found: true,
    port: entry.port,
    mode: entry.mode,
    weightKg: grossWeightKg,
    weightBracket: bracketLabel(entry.fromKg, entry.toKg),
    priceCents: entry.priceCents,
    ratePerShipment: (entry.priceCents / 100).toFixed(2),
    currency: entry.currency,
    source,
    tableVersion: FREIGHT_TABLE_VERSION,
    updatedOn: entry.updatedOn || '',
    validity: `自 ${entry.updatedOn || '未知'} 更新起有效，至下期运价表更新`,
  };
  const event: ToolEvent = {
    phase: 'quote', tool: 'freight_query', status: 'ok',
    purpose: `查${entry.port}拼箱运价 · ${grossWeightKg} kg · 命中运价表（区间 ${result.weightBracket}，${entry.currency} ${(entry.priceCents / 100).toFixed(2)}）`,
    params: `目的港 ${entry.port} · 方式 ${entry.mode} · 计费毛重 ${grossWeightKg} kg · 区间 ${result.weightBracket}`,
    source: `${source} · 更新 ${entry.updatedOn || '未知'}`,
    at,
  };
  return { result, event };
}
