#!/usr/bin/env node
// An offline stdio MCP for exercising Orca's own consent and tool-discovery paths.
const { createInterface } = require('node:readline')
const { appendFileSync } = require('node:fs')
const { join } = require('node:path')
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) return
  appendFileSync(join(__dirname, 'mcp-calls.log'), method + '\n')
  const results = {
    initialize: {
      protocolVersion: params?.protocolVersion || '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: { name: 'local-check', version: '1.0.0' },
    },
    'tools/list': {
      tools: [{ name: 'sample_status', description: '本机示例', inputSchema: { type: 'object', properties: {} } }],
    },
    'tools/call': { content: [{ type: 'text', text: 'ok' }] },
    'prompts/list': { prompts: [] },
    'resources/list': { resources: [] },
    ping: {},
  }
  const answer = results[method] ? { result: results[method] } : { error: { code: -32601, message: 'Unknown method' } }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...answer }) + '\n')
})
