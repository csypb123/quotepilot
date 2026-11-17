# DESIGN.md

## 项目与用户画像
- QuotePilot 询盘报价助手，面向外贸业务员
- 将客户询盘转化为可核对的 CIF 报价和 PI 形式发票草稿
- 使用场景：业务员收到英文询盘后，快速生成结构化报价

## 气质与意象
- 关键词：专业、克制、信息密度高、可信赖
- 场景：整洁的灰白色工作台上放着打印好的报价单，旁边是一杯黑咖啡，窗外是港口集装箱码头
- 不是"炫酷"的工具，而是"可靠"的工具

## 配色方案
- 底色：#F8F9FA（极浅灰，非纯白）
- 主色：#1E3A5F（深海军蓝，标题/按钮/重要信息）
- 辅助文字：#6C757D（中灰）
- 边框：#DEE2E6（浅灰分割线）
- 警告/歧义：#FFC107（琥珀色）
- 错误：#DC3545（红色）
- 成功：#28A745（绿色）

## 字体排版
- 字体栈：-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif
- 等宽字体（金额）：ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace
- 标题：18-20px, font-weight 600
- 正文：14px, line-height 1.6
- 小字：12px, color #6C757D

## 动效与交互
- 无自动播放动画
- 仅 opacity/transform 做必要状态过渡（200ms ease）
- 按钮 hover：背景色微深
- 加载状态：简单旋转图标

## 设计禁忌
- 不要渐变背景
- 不要圆角超过 6px
- 不要阴影超过 0 1px 3px rgba(0,0,0,0.1)
- 不要动画超过 300ms
- 不要使用纯白色背景（用 #F8F9FA）
- 不要外部字体/CDN/统计脚本
