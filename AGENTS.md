# AGENTS.md

## 项目概览
QuotePilot · 询盘速算（跨境询盘报价助手）- 面向外贸业务员的询盘报价工具，将客户询盘转化为可核对的 CIF 报价和 PI 形式发票草稿。服务端工具编排：按询盘条款/币种决定工具调用（产品检索、运价查询、汇率查询），支持多轮澄清与异常降级（待人工核价 / 待确认汇率）。

## 技术栈
- Next.js 16 (App Router)
- React 19 + TypeScript 5
- Tailwind CSS 4 + shadcn/ui
- pnpm 包管理

## 构建与运行
```bash
pnpm install        # 安装依赖
pnpm run dev        # 开发环境
pnpm run build      # 构建生产版本
pnpm run start      # 生产环境启动
pnpm ts-check       # TypeScript 类型检查
pnpm lint           # ESLint 检查
```

## 目录结构
```
src/
├── app/
│   ├── api/
│   │   ├── parse/route.ts      # 询盘解析 API（薄封装 → inquiry_parser）
│   │   ├── clarify/route.ts    # 多轮澄清合并 API（澄清卡 + 一行自然语言回复）
│   │   ├── quote/route.ts      # 报价编排 API（工具调用 → calcQuote）
│   │   └── fx/route.ts         # 独立实时汇率查询 API（双源 + 锁定兜底）
│   ├── globals.css             # 全局样式 + 打印样式
│   ├── layout.tsx              # 根布局
│   └── page.tsx                # 主页面（单页应用）
├── components/
│   ├── pi-invoice.tsx          # PI 形式发票组件
│   └── ui/                     # shadcn/ui 组件库
└── lib/
    ├── quote_calc.js           # 核心数据 + 算价内核（产品/运价/汇率快照/POLICY）
    ├── inquiry_parser.ts       # 规则解析器：结构化字段 + 原文片段 + 多商品方案
    ├── fx_service.ts           # 汇率工具：实时双源 → 锁定快照有效期 → pending
    ├── freight_service.ts      # 运价工具：与算价内核共用 lookupFreight
    ├── tool_types.ts           # ToolEvent 统一结构 + 上海时区 shanghaiNow()
    └── utils.ts                # 工具函数 (cn)
```

## 核心模块
- `src/lib/quote_calc.js`（ESM）：价格数据/运价表/汇率快照均在此。导出 `calcQuote()`、`searchSku()`、`matchSku()`、`lookupFreight()`、`computePacking()`、`PRODUCTS/FREIGHT/FX/POLICY/FREIGHT_TABLE_VERSION`。**金额只能由 `calcQuote()` 计算**。
- `src/lib/inquiry_parser.ts`：`parseInquiryText()`（结构化字段 + evidence 原文片段 + parse 阶段 ToolEvent + 澄清问题）、`extractFromMessage()`（一行自然语言回复只提取可确定字段）、`SAMPLE_TEXTS/PORT_KEYWORDS/COUNTRY_PORT_MAP`。parse 与 clarify 路由共用。
- `src/lib/fx_service.ts`：`getFxForQuote(pair, today, drill)` → live（双源各 4s 超时）/ locked（快照 2026-11-14 + 7 天有效期内）/ pending（FX_PENDING 暂停报价）。drill=true 模拟实时超时走同一条降级路径。`toCalcFx()` 转换为 calcQuote 的 fx 参数。
- `src/lib/freight_service.ts`：`queryFreight()` 返回结果对象（来源/港口/方式/重量区间/币种/有效期）+ ToolEvent；未命中 → NO_COVERAGE/NO_DEST_PORT（待人工核价）。
- `src/lib/tool_types.ts`：`ToolEvent { phase, tool, status, purpose, params, source, at }`，status ∈ ok/skipped/fallback/drill/error。
- `src/app/api/parse/route.ts`：薄封装 `parseInquiryText`，样例走预置文本。
- `src/app/api/clarify/route.ts`：服务端合并澄清（解析打底 → 历史已确认 → 本轮 answers/others/message），校验「其他」输入，输出仍待确认项；`resolved=true` 前端自动恢复报价。
- `src/app/api/quote/route.ts`：编排器。产品检索 → 条款校验 → 运价（FOB 按规则跳过；CFR/CIF 按 computePacking 毛重查）→ 汇率（同币种记「本单未换汇」跳过；异币种调 fx_service）→ `calcQuote()`。响应带 `toolLog` + `fxResult` + `freightResult`，报价明细/回信/PI 引用同一结果对象。
- `src/app/page.tsx`：单页主页面。澄清卡 + 已确认/待确认 chips + 一行自然语言回复、`ToolLogPanel`（澄清区/成功卡/错误卡三处）、演练开关「模拟汇率超时」、成功卡运价/汇率来源行、FX_PENDING 琥珀面板。
- `src/components/pi-invoice.tsx`：PI 形式发票，fxInfo 由 fxResult 构建（来源/标定时间/取数时间/币对/采用值）。

## 开发规范
- 金额只能由 `calcQuote()` 计算，禁止前端硬编码金额
- `PRODUCTS` 是以 skuCode 为键的对象索引，TS 中取值必须用 `Object.values(PRODUCTS).find(...)`（禁止 `PRODUCTS[sku]` 索引，触发 TS7053）
- 服务端工具失败必须走真实降级路径（live→locked→pending / NO_COVERAGE→待人工核价），禁止 mock 成功响应
- 使用系统字体栈，不引入外部字体/CDN
- 所有金额展示格式：`USD 1,956.46`（千分位 + 两位小数）
- 移动端 375px 宽度不横向滚动
- 打印样式只输出 PI 区域（A4）

## 验收样例（已验证）
- 样例 B：600 pcs HS-2000A, CIF Hamburg, 2026-11-15 → CIF 1956.46, 单价 2.20, quoteDate 2026-11-15, 有效期 2026-11-22，回信含【评审样例 · 仅供演示】
- 样例 A：HS2000 系列 → 澄清 [sku, qty, destination]；「300 件」→ 剩 [sku, destination]；「HS-2000A，汉堡港」→ resolved → CIF USD 1,304.30（75kg 命中 0–99.999 kg 区间 $300）
- 样例 C：CIF Santos → FREIGHT_NOT_AVAILABLE（NO_COVERAGE，查询毛重 200 kg）+ fx 按规则跳过
- 501 pcs CIF Hamburg → 1737.94（tier 2.20, 137.5kg 命中 100–299.999 kg $380）
- EUR drill 2026-11-15 → locked 0.92 回退；EUR drill 2027-03-05 → FX_PENDING；USD FOB 1200 pcs QP-002 → 3670.00（freight+fx 双跳过）；超价格表日期 → PRICE_TABLE_EXPIRED
