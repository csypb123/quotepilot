import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'QuotePilot · 询盘速算',
  description: '跨境询盘报价助手 — 粘贴客户询盘，30 秒生成可复核的 CIF 报价与 PI 形式发票草稿',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
