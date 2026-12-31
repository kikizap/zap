import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Json } from './lines'
import { browserTools, type ToolResult, type ToolSpec } from './toolbox'

/** Claude Code gives up on a request after 60 seconds, but a user may take their time to answer a question. */
const patience = 60 * 60_000

/** Offers Zap's tools to Claude Code over MCP, on this computer only and behind a one-time key. */
export class McpServer {
  private server?: Server
  private readonly key = randomBytes(32).toString('hex')

  constructor(private call: (name: string, input: unknown) => Promise<ToolResult>, private extra: ToolSpec[] = []) {}

  /** Starts listening and returns the configuration Claude Code needs. */
  async start(): Promise<Json> {
    const server = (this.server = createServer(async (request, response) => {
      const given = Buffer.from(request.headers.authorization ?? ''), wanted = Buffer.from(`Bearer ${this.key}`)
      if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return void response.writeHead(403).end()
      if (request.method !== 'POST') return void response.writeHead(405).end()
      try {
        let body = ''
        for await (const chunk of request.setEncoding('utf8')) {
          body += chunk
          if (body.length > 1_000_000) return void response.writeHead(413).end()
        }
        const message = JSON.parse(body)
        if (message.id === undefined) return void response.writeHead(202).end()
        const reply = { jsonrpc: '2.0', id: message.id, ...(await this.answer(message.method, message.params ?? {})) }
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply))
      } catch {
        response.writeHead(400).end()
      }
    }))
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    return { mcpServers: { zap: { type: 'http', timeout: patience, url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: `Bearer ${this.key}` } } } }
  }

  stop() {
    this.server?.close()
    this.server?.closeAllConnections()
    this.server = undefined
  }

  private async answer(method: string, params: Json): Promise<Json> {
    switch (method) {
      case 'initialize':
        return { result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'zap', version: '0.1.0' } } }
      case 'ping': return { result: {} }
      case 'tools/list': return { result: { tools: [...browserTools, ...this.extra] } }
      case 'tools/call': {
        const { ok, text, picture } = await this.call(params.name, params.arguments)
        const image = picture && { type: 'image', mimeType: 'image/jpeg', data: picture.slice(picture.indexOf(',') + 1) }
        return { result: { content: [{ type: 'text', text }, ...(image ? [image] : [])], isError: !ok } }
      }
      default: return { error: { code: -32601, message: 'Not supported' } }
    }
  }
}
