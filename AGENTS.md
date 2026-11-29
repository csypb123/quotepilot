# AGENTS.md

## 项目概览
QuotePilot · 询盘速算（跨境询盘报价助手）- 面向外贸业务员的询盘报价工具，将客户询盘转化为可核对的 CIF 报价和 PI 形式发票草稿。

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
│   │   ├── parse/route.ts    # 询盘解析 API
│   │   └── quote/route.ts    # 报价计算 API
│   ├── globals.css            # 全局样式 + 打印样式
│   ├── layout.tsx             # 根布局
│   └── page.tsx               # 主页面（单页应用）
├── components/
│   ├── pi-invoice.tsx         # PI 形式发票组件
│   └── ui/                    # shadcn/ui 组件库
└── lib/
    ├── quote_calc.js          # 核心数据：产品价格表、运价表、汇率快照、算价函数
    └── utils.ts               # 工具函数 (cn)
```

## 核心模块
- `src/lib/quote_calc.js`：所有价格数据、运价、汇率均在此文件。导出 `calcQuote()`、`parseInquiry()`、`searchSku()`、`sampleInquiries` 等。
- `src/app/api/parse/route.ts`：解析询盘文本，返回结构化字段。样例走预置结果，自由输入走规则引擎。
- `src/app/api/quote/route.ts`：接收解析结果，调用 `calcQuote()` 计算报价。
- `src/app/page.tsx`：单页应用主页面，包含输入区、结果区、澄清流程、PI 发票。
- `src/components/pi-invoice.tsx`：PI 形式发票组件，支持打印和 HTML 导出。

## 开发规范
- 金额只能由 `calcQuote()` 计算，禁止前端硬编码金额
- 使用系统字体栈，不引入外部字体/CDN
- 所有金额展示格式：`USD 1,956.46`（千分位 + 两位小数）
- 移动端 375px 宽度不横向滚动
- 打印样式只输出 PI 区域（A4）

## 验收样例
- 样例 B：600 pcs HS-2000A, CIF Hamburg, 2026-11-15 → CIF 1956.46, 有效期 2026-11-22
- 样例 A：HS2000 系列 → 需要澄清，候选 QP-001/002/003
- 样例 C：CIF Santos → FREIGHT_NOT_AVAILABLE
