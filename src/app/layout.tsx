import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'QuotePilot - 询盘报价助手',
  description: '外贸询盘报价工具，将客户询盘转化为可核对的 CIF 报价和 PI 形式发票草稿',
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
