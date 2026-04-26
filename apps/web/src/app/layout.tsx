import type { Metadata } from "next"
import Link from "next/link"
import "./globals.css"

export const metadata: Metadata = {
  title: "canvakit.sh — template + data-source standard",
  description:
    "Canvakit is an open standard for templates bound to data sources. One template + one dataSources map + a render engine. Ship UI + data as a single declarative artifact.",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body>
        <header className="border-b border-[var(--border)] px-6 py-4 flex items-center gap-6">
          <Link href="/" className="font-semibold tracking-tight">
            canvakit
            <span className="opacity-60 font-normal">.sh</span>
          </Link>
          <nav className="flex items-center gap-5 text-sm text-[var(--muted)]">
            <Link href="/gallery" className="hover:text-white">
              Gallery
            </Link>
            <Link href="/spec" className="hover:text-white">
              Spec
            </Link>
            <Link href="/playground" className="hover:text-white">
              Playground
            </Link>
            <a
              href="https://github.com/agentik/agentik-studio"
              className="hover:text-white"
              target="_blank"
              rel="noreferrer"
            >
              GitHub
            </a>
          </nav>
        </header>
        <main className="min-h-[calc(100vh-60px)]">{children}</main>
      </body>
    </html>
  )
}
