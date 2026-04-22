/**
 * `designkit login` — device-flow auth.
 *
 *   1. Spin up a tiny localhost HTTP server on a random port.
 *   2. Open the user's browser at
 *        <registry>/cli/auth?port=<port>&state=<random>
 *   3. The browser page (auth-walled by middleware) mints a long-
 *      lived API key on the user's behalf and POSTs it back to
 *        http://127.0.0.1:<port>/cb { apiKey, username, state }.
 *   4. We persist the key to ~/.config/designkit/auth.json (mode 0600)
 *      and respond with a tiny "you can close this tab" page.
 *
 * The local server only accepts one POST then shuts down — no retry
 * loop, no long-lived background process. `state` is a 32-byte hex
 * nonce echoed by the browser so a hostile process on the same
 * machine can't race a forged callback in.
 */

import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http"
import { randomBytes } from "node:crypto"
import { exec, spawn } from "node:child_process"
import chalk from "chalk"
import ora from "ora"
import { writeAuth } from "../auth-store.js"
import { registryOrigin } from "../registry.js"

interface LoginOptions {
  /** Skip opening the browser (useful for SSH sessions). */
  noBrowser?: boolean
  /** Override the listener port. Default: random ephemeral. */
  port?: string
  /** How long to wait before giving up. Default: 5 minutes. */
  timeout?: string
}

interface CallbackPayload {
  apiKey: string
  username?: string
  state: string
}

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000

export async function loginCommand(opts: LoginOptions = {}): Promise<number> {
  const port = opts.port ? Number(opts.port) : 0
  if (opts.port && (Number.isNaN(port) || port < 1 || port > 65535)) {
    console.error(chalk.red("✗"), `Invalid --port: ${opts.port}`)
    return 1
  }
  const timeoutMs = opts.timeout
    ? Math.max(10_000, Number(opts.timeout) * 1000)
    : DEFAULT_TIMEOUT_MS

  const state = randomBytes(16).toString("hex")
  const registry = registryOrigin()

  const result = await new Promise<{
    payload?: CallbackPayload
    error?: string
    actualPort?: number
  }>(resolve => {
    let resolved = false
    const finish = (r: {
      payload?: CallbackPayload
      error?: string
      actualPort?: number
    }) => {
      if (resolved) return
      resolved = true
      resolve(r)
    }

    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      // CORS preflight from the browser POST. We're talking to a
      // localhost callback from a public origin — the browser will
      // OPTIONS-probe us first.
      const origin = req.headers.origin ?? "*"
      res.setHeader("Access-Control-Allow-Origin", origin)
      res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
      res.setHeader("Access-Control-Allow-Headers", "Content-Type")
      // Chrome 117+ Private Network Access — an HTTPS page POSTing
      // to 127.0.0.1 sends a preflight with this header and bails
      // unless the listener echoes the allow-equivalent.
      res.setHeader("Access-Control-Allow-Private-Network", "true")
      res.setHeader("Vary", "Origin")

      if (req.method === "OPTIONS") {
        res.writeHead(204)
        res.end()
        return
      }

      if (req.method === "GET" && req.url === "/health") {
        res.writeHead(200, { "Content-Type": "text/plain" })
        res.end("designkit-cli login listener\n")
        return
      }

      if (req.method !== "POST" || !req.url?.startsWith("/cb")) {
        res.writeHead(404, { "Content-Type": "text/plain" })
        res.end("Not found\n")
        return
      }

      let body = ""
      req.on("data", chunk => {
        body += chunk
        // Cap body size — anything >16KB is hostile.
        if (body.length > 16_384) {
          res.writeHead(413, { "Content-Type": "text/plain" })
          res.end("Payload too large\n")
          req.destroy()
        }
      })
      req.on("end", () => {
        let parsed: Partial<CallbackPayload>
        try {
          parsed = JSON.parse(body) as Partial<CallbackPayload>
        } catch {
          res.writeHead(400, { "Content-Type": "text/plain" })
          res.end("Invalid JSON\n")
          return
        }
        if (
          typeof parsed.apiKey !== "string" ||
          !parsed.apiKey.startsWith("dk_") ||
          parsed.state !== state
        ) {
          res.writeHead(400, { "Content-Type": "text/plain" })
          res.end("Invalid payload\n")
          return
        }
        res.writeHead(200, { "Content-Type": "text/html" })
        res.end(
          "<!doctype html><meta charset=utf-8><title>designkit-cli</title>" +
            "<style>body{font-family:system-ui;background:#0b0b10;color:#eaeaef;" +
            "display:flex;align-items:center;justify-content:center;height:100vh;margin:0}" +
            "div{text-align:center}h1{font-weight:500;font-size:24px;margin:0 0 8px}" +
            "p{color:#9ea0aa;margin:0;font-size:14px}</style>" +
            "<div><h1>You're signed in.</h1><p>You can close this tab and head back to your terminal.</p></div>"
        )
        finish({
          payload: {
            apiKey: parsed.apiKey,
            username: parsed.username,
            state,
          },
        })
        // Defer close so the response actually flushes.
        setTimeout(() => server.close(), 100)
      })
      req.on("error", err => {
        finish({ error: err.message })
      })
    })

    server.on("error", err => {
      finish({ error: `Local listener failed: ${err.message}` })
    })

    server.listen(port, "127.0.0.1", () => {
      const addr = server.address()
      if (!addr || typeof addr === "string") {
        finish({ error: "Could not determine listener port" })
        server.close()
        return
      }
      const actualPort = addr.port
      const authUrl = `${registry}/cli/auth?port=${actualPort}&state=${state}`

      console.log()
      console.log(chalk.dim("  designkit-cli login"))
      console.log()
      console.log("  Opening:")
      console.log("    " + chalk.cyan(authUrl))
      console.log()
      console.log(
        chalk.dim("  Waiting for the browser to send your API key back…")
      )
      console.log(chalk.dim(`  (Press Ctrl+C to cancel.)`))

      if (!opts.noBrowser) {
        openBrowser(authUrl).catch(() => {
          // Non-fatal — user can paste the URL manually.
        })
      }

      const timer = setTimeout(() => {
        finish({ error: `Timed out after ${Math.round(timeoutMs / 1000)}s` })
        server.close()
      }, timeoutMs)
      server.on("close", () => clearTimeout(timer))
    })
  })

  if (result.error) {
    console.error(chalk.red("✗"), result.error)
    return 1
  }
  if (!result.payload) {
    console.error(chalk.red("✗"), "Login failed — no payload received.")
    return 1
  }

  const spinner = ora("Saving credentials…").start()
  try {
    const record = writeAuth({
      registry,
      apiKey: result.payload.apiKey,
      username: result.payload.username,
    })
    spinner.succeed(
      result.payload.username
        ? `Logged in as ${chalk.bold("@" + result.payload.username)}.`
        : `Logged in.`
    )
    console.log(chalk.dim("  Credentials saved to " + record.savedAt + "."))
    return 0
  } catch (err) {
    spinner.fail(
      `Couldn't save credentials: ${err instanceof Error ? err.message : err}`
    )
    return 1
  }
}

/** Cross-platform "open this URL in the default browser". */
function openBrowser(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const platform = process.platform
    let cmd: string
    let args: string[]
    if (platform === "darwin") {
      cmd = "open"
      args = [url]
    } else if (platform === "win32") {
      cmd = "cmd"
      args = ["/c", "start", "", url]
    } else {
      cmd = "xdg-open"
      args = [url]
    }
    try {
      const child = spawn(cmd, args, {
        stdio: "ignore",
        detached: true,
      })
      child.on("error", reject)
      child.unref()
      resolve()
    } catch (err) {
      // Last-ditch fallback for unusual environments.
      exec(`${cmd} "${url.replace(/"/g, '\\"')}"`, e => {
        if (e) reject(e)
        else resolve()
      })
    }
  })
}
