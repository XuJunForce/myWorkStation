import React, { useEffect, useState } from 'react'
import { Activity, ChevronDown } from 'lucide-react'

export type MonitorSource = {
  type: 'bash' | 'http' | 'manual' | 'unconfigured'
  command?: string
  workdir?: string
  baseUrl?: string
  path?: string
  method?: string
  headers?: Record<string, string>
  body?: string
  token?: string
  hasToken?: boolean
  clearToken?: boolean
  format?: string
  jsonPath?: string
  intervalSeconds: number
  timeoutSeconds: number
}

// Keep numeric text intact while editing; convert only at an action boundary.
export type MonitorSourceDraft = Omit<MonitorSource, 'intervalSeconds' | 'timeoutSeconds'> & {
  intervalSeconds: number | string
  timeoutSeconds: number | string
}

export function serializeMonitorSource(draft: MonitorSourceDraft): MonitorSource {
  const automatic = draft.type === 'bash' || draft.type === 'http'
  const parse = (value: number | string, label: string, min: number, max: number, fallback: number) => {
    if (!automatic) return fallback
    if (String(value).trim() === '') throw new Error(`请填写${label}`)
    const number = Number(value)
    if (!Number.isInteger(number) || number < min || number > max) {
      throw new Error(`${label}需为 ${min}–${max} 之间的整数`)
    }
    return number
  }
  return {
    ...draft,
    intervalSeconds: parse(draft.intervalSeconds, '采样间隔', 3, 86400, 10),
    timeoutSeconds: parse(draft.timeoutSeconds, '采集超时', 1, 20, 5)
  }
}

export const newMonitorSource = (): MonitorSource => ({
  type: 'bash',
  command: '',
  format: 'number',
  intervalSeconds: 10,
  timeoutSeconds: 5
})

export function MonitorSourceEditor({
  source,
  onChange,
  widgetId
}: {
  source: MonitorSourceDraft
  onChange: (s: MonitorSourceDraft) => void
  widgetId?: string
}) {
  const [headers, setHeaders] = useState(JSON.stringify(source.headers || {}, null, 2))
  const [headerError, setHeaderError] = useState('')
  const [result, setResult] = useState('')
  const [testing, setTesting] = useState(false)

  useEffect(() => {
    setHeaders(JSON.stringify(source.headers || {}, null, 2))
    setResult('')
    setHeaderError('')
  }, [widgetId])

  const update = (patch: Partial<MonitorSourceDraft>) => {
    onChange({ ...source, ...patch })
    setResult('')
  }

  const test = async () => {
    setTesting(true)
    setResult('')
    try {
      const res = await fetch('/api/monitor/sources/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: serializeMonitorSource(source), widgetId })
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '采集失败')
      setResult(`采集成功：${data.value} · ${data.durationMs} ms`)
    } catch (e) {
      setResult((e as Error).message)
    } finally {
      setTesting(false)
    }
  }

  return (
    <section className="monitor-modal-section monitor-source-editor">
      <div className="monitor-modal-section-title">信源与自动采集</div>
      <div className="monitor-modal-group">
        <label className="monitor-field">
          <span className="monitor-field-label">获取方式</span>
          <div className="monitor-select-wrap">
            <select
              aria-label="获取方式"
              value={source.type}
              onChange={e => update({ type: e.target.value as MonitorSource['type'] })}
            >
              <option value="bash">本机 Bash 命令</option>
              <option value="http">HTTP API</option>
              <option value="manual">手动数值</option>
              <option value="unconfigured">待配置</option>
            </select>
            <ChevronDown size={14} className="monitor-select-chevron" />
          </div>
        </label>

        {source.type === 'unconfigured' && (
          <p className="monitor-field-hint">此指标尚无可靠信源，请选择命令或 API 接入真实数据。</p>
        )}

        {source.type === 'bash' && (
          <>
            <label className="monitor-field">
              <span className="monitor-field-label">Bash 命令</span>
              <textarea
                aria-label="Bash 命令"
                required
                rows={4}
                placeholder="例如：sysctl -n vm.loadavg | awk '{print $2}'"
                value={source.command || ''}
                onChange={e => update({ command: e.target.value })}
              />
            </label>
            <label className="monitor-field">
              <span className="monitor-field-label">工作目录（可选）</span>
              <input
                placeholder="绝对路径，留空使用服务工作目录"
                value={source.workdir || ''}
                onChange={e => update({ workdir: e.target.value })}
              />
            </label>
            <p className="monitor-field-hint">
              由运行本服务的机器以当前用户执行 /bin/bash。命令需要输出数值或 JSON；保存后会定时执行，请使用读取数据的命令。依赖工具需要已安装。
            </p>
          </>
        )}

        {source.type === 'http' && (
          <>
            <label className="monitor-field">
              <span className="monitor-field-label">Base URL</span>
              <input
                aria-label="Base URL"
                type="url"
                required
                placeholder="https://api.example.com/v1"
                value={source.baseUrl || ''}
                onChange={e => update({ baseUrl: e.target.value })}
              />
            </label>
            <div className="monitor-field-row">
              <label className="monitor-field">
                <span className="monitor-field-label">API 路径</span>
                <input
                  aria-label="API 路径"
                  placeholder="/metrics?device=1"
                  value={source.path || ''}
                  onChange={e => update({ path: e.target.value })}
                />
              </label>
              <label className="monitor-field">
                <span className="monitor-field-label">请求方法</span>
                <div className="monitor-select-wrap">
                  <select
                    value={source.method || 'GET'}
                    onChange={e => update({ method: e.target.value })}
                  >
                    <option>GET</option>
                    <option>POST</option>
                  </select>
                  <ChevronDown size={14} className="monitor-select-chevron" />
                </div>
              </label>
            </div>
            <label className="monitor-field">
              <span className="monitor-field-label">Bearer Token / API Key</span>
              <input
                type="password"
                autoComplete="new-password"
                aria-label="Bearer Token"
                placeholder={source.hasToken ? '已保存，留空保留' : '可选，自动添加 Authorization: Bearer'}
                value={source.token || ''}
                onChange={e => update({ token: e.target.value, clearToken: false })}
              />
            </label>
            {source.hasToken && (
              <label className="monitor-checkbox-field">
                <input
                  type="checkbox"
                  checked={source.clearToken || false}
                  onChange={e => update({ clearToken: e.target.checked, token: '' })}
                />
                <span>清除已保存 Token</span>
              </label>
            )}
            <label className="monitor-field">
              <span className="monitor-field-label">请求头（JSON）</span>
              <textarea
                aria-label="请求头"
                rows={3}
                value={headers}
                onChange={e => {
                  setHeaders(e.target.value)
                  try {
                    const value = JSON.parse(e.target.value || '{}')
                    if (
                      !value ||
                      Array.isArray(value) ||
                      typeof value !== 'object' ||
                      Object.values(value).some(v => typeof v !== 'string')
                    ) {
                      throw Error()
                    }
                    update({ headers: value })
                    setHeaderError('')
                    e.currentTarget.setCustomValidity('')
                  } catch {
                    setHeaderError('请求头必须是字符串值的 JSON 对象')
                    e.currentTarget.setCustomValidity('请求头必须是字符串值的 JSON 对象')
                  }
                }}
              />
            </label>
            {headerError && <p role="alert" className="monitor-source-error">{headerError}</p>}
            <p className="monitor-field-hint">
              支持 X-API-Key 等自定义请求头。已保存的敏感头值以 •••• 隐藏，保持该值可保留原配置。请求由本机服务发出，无需浏览器跨域授权。
            </p>
            {source.method === 'POST' && (
              <label className="monitor-field">
                <span className="monitor-field-label">请求体</span>
                <textarea
                  rows={3}
                  value={source.body || ''}
                  onChange={e => update({ body: e.target.value })}
                />
              </label>
            )}
          </>
        )}

        {(source.type === 'bash' || source.type === 'http') && (
          <>
            <div className="monitor-field-row">
              <label className="monitor-field">
                <span className="monitor-field-label">输出格式</span>
                <div className="monitor-select-wrap">
                  <select
                    aria-label="输出格式"
                    value={source.format || 'number'}
                    onChange={e => update({ format: e.target.value })}
                  >
                    <option value="number">纯数值</option>
                    <option value="json">JSON 字段</option>
                  </select>
                  <ChevronDown size={14} className="monitor-select-chevron" />
                </div>
              </label>
              {source.format === 'json' && (
                <label className="monitor-field">
                  <span className="monitor-field-label">JSON 字段路径</span>
                  <input
                    aria-label="JSON 字段路径"
                    placeholder="data.balance 或 balance_infos[0].total_balance"
                    value={source.jsonPath || ''}
                    onChange={e => update({ jsonPath: e.target.value })}
                  />
                </label>
              )}
            </div>
            <div className="monitor-field-row">
              <label className="monitor-field">
                <span className="monitor-field-label">采样间隔（秒）</span>
                <input
                  aria-label="采样间隔"
                  type="number"
                  required
                  min={3}
                  max={86400}
                  value={source.intervalSeconds}
                  onChange={e => update({ intervalSeconds: e.target.value })}
                />
              </label>
              <label className="monitor-field">
                <span className="monitor-field-label">超时（秒）</span>
                <input
                  aria-label="采集超时"
                  type="number"
                  required
                  min={1}
                  max={20}
                  value={source.timeoutSeconds}
                  onChange={e => update({ timeoutSeconds: e.target.value })}
                />
              </label>
            </div>
            <div className="monitor-source-test-row">
              <button
                className="monitor-source-test-btn"
                type="button"
                disabled={testing || !!headerError}
                onClick={() => void test()}
              >
                <Activity size={13} />
                <span>{testing ? '正在采集…' : '测试采集'}</span>
              </button>
            </div>
            {result && <output aria-live="polite" className="monitor-source-result">{result}</output>}
          </>
        )}
      </div>
    </section>
  )
}
