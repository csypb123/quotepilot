// ============================================================
// 共享工具类型 + 时间格式化（工具调用记录统一结构）
// ============================================================

/** 工具调用记录事件：只包含用于核对的业务信息 */
export interface ToolEvent {
  /** 执行阶段：parse=询盘解析 / clarify=澄清对话 / quote=报价计算 */
  phase: 'parse' | 'clarify' | 'quote';
  /** 工具名：产品目录检索 / 港口目录 / 运价查询 / 汇率查询 / 规则决策 / 用户确认 */
  tool: 'product_lookup' | 'port_lookup' | 'freight_query' | 'fx_query' | 'rule' | 'user_confirm';
  /** 状态：ok=成功 / skipped=按规则跳过 / fallback=回退 / drill=演练回退 / error=失败 */
  status: 'ok' | 'skipped' | 'fallback' | 'drill' | 'error';
  /** 调用目的（人读） */
  purpose: string;
  /** 业务参数（人读） */
  params: string;
  /** 来源（目录 / 运价表版本 / 汇率源 / 规则 / 用户输入） */
  source: string;
  /** 记录时间（上海时区） */
  at: string;
}

/** 上海时区时间字符串 YYYY-MM-DD HH:mm */
export function shanghaiNow(): string {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}
