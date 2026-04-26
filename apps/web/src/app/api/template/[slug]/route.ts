/**
 * GET /api/template/<slug> — serve the raw template source so someone
 * can `curl | tee foo.canvakit.html` to install a template into their
 * repo without cloning the registry.
 */

import { NextResponse } from "next/server"
import { getGalleryEntry } from "@/lib/gallery"

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params
  const entry = await getGalleryEntry(slug)
  if (!entry) {
    return new NextResponse("template not found", { status: 404 })
  }
  return new NextResponse(entry.raw, {
    status: 200,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": `attachment; filename="${entry.filename}"`,
    },
  })
}
