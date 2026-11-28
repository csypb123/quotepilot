/**
 * 演示视频兜底路由：运行时从磁盘读取 public/demo.mp4 并流式返回。
 * 用途：当静态文件 /demo.mp4 在某些部署形态或 CDN 缓存下不可用时，
 * 前端 <video> 的第二个 <source> 会回退到这里。
 * 支持 Range 请求（206），保证视频可拖动进度条。
 */
import { NextRequest } from "next/server";
import { createReadStream, existsSync, statSync } from "node:fs";
import { Readable } from "node:stream";
import path from "node:path";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const candidates = [
    path.join(process.cwd(), "public", "demo.mp4"),
    path.join(process.cwd(), "assets", "demo.mp4"),
  ];
  const file = candidates.find((p) => existsSync(p));
  if (!file) {
    return new Response(JSON.stringify({ ok: false, error: "DEMO_VIDEO_NOT_FOUND" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }

  const stat = statSync(file);
  const total = stat.size;
  const rangeHeader = request.headers.get("range") || "";
  const baseHeaders: Record<string, string> = {
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=3600",
  };

  // Range 请求：返回 206 + Content-Range，浏览器播放器才能拖动进度
  const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
  if (match) {
    const start = parseInt(match[1], 10);
    const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
    if (start >= total || start > end) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${total}` },
      });
    }
    const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
    return new Response(stream, {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Content-Length": String(end - start + 1),
      },
    });
  }

  const stream = Readable.toWeb(createReadStream(file)) as ReadableStream;
  return new Response(stream, {
    status: 200,
    headers: { ...baseHeaders, "Content-Length": String(total) },
  });
}
