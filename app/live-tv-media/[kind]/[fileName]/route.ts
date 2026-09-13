import { NextResponse } from "next/server";
import { stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { findLiveTvMediaFilePath } from "@/lib/live-tv/media-storage";

export async function GET(
  request: Request,
  props: { params: Promise<{ kind: string; fileName: string }> }
) {
  const { kind, fileName } = await props.params;

  if (kind !== "image" && kind !== "video") {
    return new NextResponse("Not Found", { status: 404 });
  }

  const filePath = await findLiveTvMediaFilePath(
    kind as "image" | "video",
    fileName
  );

  if (!filePath) {
    return new NextResponse("Not Found", { status: 404 });
  }

  try {
    const file = await stat(filePath);
    const fileSize = file.size;
    const ext = fileName.split(".").pop()?.toLowerCase();
    const mimeType =
      ext === "webp"
        ? "image/webp"
        : ext === "png"
        ? "image/png"
        : ext === "gif"
        ? "image/gif"
        : ext === "mp4"
        ? "video/mp4"
        : ext === "webm"
        ? "video/webm"
        : "image/jpeg";

    const range = request.headers.get("range");
    if (range) {
      const [startValue, endValue] = range.replace(/^bytes=/, "").split("-");
      const start = Number.parseInt(startValue, 10);
      const end = endValue ? Number.parseInt(endValue, 10) : fileSize - 1;

      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= fileSize || end >= fileSize) {
        return new NextResponse(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${fileSize}` },
        });
      }

      const stream = Readable.toWeb(createReadStream(filePath, { start, end })) as ReadableStream;
      return new NextResponse(stream, {
        status: 206,
        headers: {
          "Content-Type": mimeType,
          "Content-Range": `bytes ${start}-${end}/${fileSize}`,
          "Content-Length": String(end - start + 1),
          "Accept-Ranges": "bytes",
          "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
        },
      });
    }

    const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream;
    return new NextResponse(stream, {
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(fileSize),
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
      },
    });
  } catch {
    return new NextResponse("Not Found", { status: 404 });
  }
}
