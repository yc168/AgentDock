import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronDown,
  CircleCheck,
  Clock3,
  Copy,
  FileDiff,
  GitBranch,
  GitPullRequest,
  Loader2,
  Rocket,
  SearchCode,
  ShieldAlert,
  ShieldCheck,
  SquareTerminal,
  Terminal,
  TriangleAlert,
  XCircle,
} from 'lucide-react'
import { copyToClipboard } from '../clipboard'
import { splitCodeBlocks } from '../live/codeBlocks.mjs'
import {
  parseInlineMarkdown,
  parseMarkdownBlocks,
  type InlineToken,
  type MarkdownBlock,
} from './markdown.mjs'
import type { Approval, TestSummary, ToolSummary } from '../types'

/* ------------------------------- Rich text -------------------------------- */

const HEADING_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const

function MarkdownLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      rel="noopener noreferrer"
      onClick={(event) => {
        // 原生壳 AgentDockApp 让 WebView 的 shouldOverrideUrlLoading 交给系统浏览器；普通浏览器新标签打开。
        if (typeof navigator !== 'undefined' && navigator.userAgent.includes('AgentDockApp')) return
        event.preventDefault()
        window.open(href, '_blank', 'noopener,noreferrer')
      }}
    >
      {children}
    </a>
  )
}

function renderInlineTokens(tokens: InlineToken[]): ReactNode[] {
  return tokens.map((token, index) => {
    switch (token.type) {
      case 'br':
        return <br key={index} />
      case 'code':
        return <code key={index}>{token.value}</code>
      case 'strong':
        return <strong key={index}>{renderInlineTokens(token.children ?? [])}</strong>
      case 'em':
        return <em key={index}>{renderInlineTokens(token.children ?? [])}</em>
      case 'del':
        return <del key={index}>{renderInlineTokens(token.children ?? [])}</del>
      case 'link': {
        const children = renderInlineTokens(token.children ?? [])
        if (!token.href) return <span key={index}>{children}</span>
        return (
          <MarkdownLink key={index} href={token.href}>
            {token.image ? <span className="md-image-link">图片：{children}</span> : children}
          </MarkdownLink>
        )
      }
      default:
        return <span key={index}>{token.value}</span>
    }
  })
}

function renderInline(text: string): ReactNode[] {
  return renderInlineTokens(parseInlineMarkdown(text))
}

function renderMarkdownBlocks(blocks: MarkdownBlock[]): ReactNode[] {
  return blocks.map((block, index) => {
    switch (block.type) {
      case 'heading': {
        const Tag = HEADING_TAGS[Math.min(5, Math.max(0, block.level - 1))]
        return <Tag key={index}>{renderInline(block.text)}</Tag>
      }
      case 'paragraph':
        return <p key={index}>{renderInline(block.text)}</p>
      case 'hr':
        return <hr key={index} />
      case 'blockquote':
        return <blockquote key={index}>{renderMarkdownBlocks(block.blocks)}</blockquote>
      case 'list': {
        const items = block.items.map((item, itemIndex) => (
          <li key={itemIndex} className={item.checked !== null ? 'md-task-item' : undefined}>
            {item.checked !== null && (
              <span
                className={`md-check ${item.checked ? 'is-done' : ''}`}
                role="img"
                aria-label={item.checked ? '已完成' : '未完成'}
              >
                {item.checked ? '✓' : ''}
              </span>
            )}
            <div className="md-li-body">{renderMarkdownBlocks(item.blocks)}</div>
          </li>
        ))
        return block.ordered ? (
          <ol key={index} start={block.start}>
            {items}
          </ol>
        ) : (
          <ul key={index}>{items}</ul>
        )
      }
      case 'table':
        return (
          <div className="md-table-wrap" key={index}>
            <table>
              <thead>
                <tr>
                  {block.headers.map((cell, cellIndex) => (
                    <th key={cellIndex} style={block.aligns[cellIndex] ? { textAlign: block.aligns[cellIndex]! } : undefined}>
                      {renderInline(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              {block.rows.length > 0 && (
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {block.headers.map((_, cellIndex) => (
                        <td
                          key={cellIndex}
                          style={block.aligns[cellIndex] ? { textAlign: block.aligns[cellIndex]! } : undefined}
                        >
                          {renderInline(row[cellIndex] ?? '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              )}
            </table>
          </div>
        )
      default:
        return null
    }
  })
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'fail'>('idle')
  const timerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    [],
  )

  const onCopy = async () => {
    const ok = await copyToClipboard(code)
    setState(ok ? 'done' : 'fail')
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setState('idle'), 1600)
  }

  return (
    <div className="code-block">
      <div className="code-block__head">
        <span className="code-block__lang">{lang || 'code'}</span>
        <button
          type="button"
          className={`code-block__copy ${state === 'done' ? 'is-done' : ''}`}
          aria-label="复制代码"
          onClick={() => void onCopy()}
        >
          {state === 'done' ? <Check size={12} strokeWidth={2.6} /> : <Copy size={12} strokeWidth={2.2} />}
          {state === 'done' ? '已复制' : state === 'fail' ? '复制失败' : '复制代码'}
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  )
}

export function RichText({ text }: { text: string }) {
  const parts = splitCodeBlocks(text)
  const onlyProse = parts.every((part) => part.type === 'text')
  if (onlyProse) {
    return <div className="rich-text">{renderMarkdownBlocks(parseMarkdownBlocks(text))}</div>
  }
  return (
    <div className="rich-text rich-text--blocks">
      {parts.map((part, index) =>
        part.type === 'code' ? (
          <CodeBlock key={index} code={part.content} lang={part.lang ?? ''} />
        ) : (
          <div className="rich-text__prose" key={index}>
            {renderMarkdownBlocks(parseMarkdownBlocks(part.content))}
          </div>
        ),
      )}
    </div>
  )
}

/* -------------------------------- Tool card -------------------------------- */

function iconForTool(name: string): ComponentType<{ size?: number; strokeWidth?: number; className?: string }> {
  if (name.includes('探索')) return SearchCode
  if (name.includes('编辑')) return FileDiff
  if (name.includes('Pull Request')) return GitPullRequest
  if (name.includes('部署')) return Rocket
  if (name.includes('推送')) return GitBranch
  if (name.includes('执行')) return SquareTerminal
  return Terminal
}

export function ToolCard({
  tool,
  onOpenDiff,
}: {
  tool: ToolSummary
  onOpenDiff: (diffId: string) => void
}) {
  const [open, setOpen] = useState(false)
  const Icon = iconForTool(tool.name)
  const hasDiff = Boolean(tool.diffId && tool.files && tool.files.length > 0)
  const toggle = Boolean(tool.expandable) && !hasDiff
  const showDetail = Boolean(tool.detail) && !hasDiff && (!toggle || open)

  return (
    <div className={`tool-card ${hasDiff ? 'tool-card--diff' : ''}`}>
      <button
        type="button"
        className={`tool-card__head ${toggle ? 'is-toggle' : ''}`}
        onClick={() => toggle && setOpen((value) => !value)}
        aria-expanded={toggle ? open : undefined}
      >
        <span className="tool-card__icon">
          <Icon size={16} strokeWidth={2} />
        </span>
        <span className="tool-card__titles">
          <span className="tool-card__name">{tool.name}</span>
          <span className="tool-card__summary">{tool.summary}</span>
        </span>
        {tool.status === 'running' ? (
          <Loader2 size={16} className="spin" />
        ) : tool.isError ? (
          <TriangleAlert size={16} className="tool-card__error" />
        ) : toggle ? (
          <ChevronDown size={16} className={`tool-card__chevron ${open ? 'is-open' : ''}`} />
        ) : (
          <Check size={16} className="tool-card__ok" />
        )}
      </button>

      {hasDiff && tool.files && tool.diffId && (
        <div className="tool-card__files">
          {tool.files.map((file) => (
            <div className="file-row" key={file.path}>
              <span className={`fstat fstat--${file.status}`}>{file.status}</span>
              <span className="file-row__path">{file.path}</span>
              <span className="delta-add">+{file.additions}</span>
              <span className="delta-del">−{file.deletions}</span>
            </div>
          ))}
          <button type="button" className="tool-card__diffbtn" onClick={() => onOpenDiff(tool.diffId as string)}>
            <FileDiff size={14} strokeWidth={2} />
            查看 Diff
            <ArrowUpRight size={14} strokeWidth={2.2} />
          </button>
        </div>
      )}

      {showDetail && <pre className="tool-card__detail">{tool.detail}</pre>}
    </div>
  )
}

/* -------------------------------- Tests card ------------------------------- */

export function TestsCard({ tests }: { tests: TestSummary }) {
  const pass = tests.passed === tests.total
  const pct = tests.total > 0 ? Math.round((tests.passed / tests.total) * 100) : 0
  return (
    <div className={`tests-card ${pass ? 'is-pass' : 'is-fail'}`}>
      <div className="tests-card__head">
        <span className="tests-card__icon">
          {pass ? <CircleCheck size={18} strokeWidth={2.1} /> : <TriangleAlert size={18} strokeWidth={2.1} />}
        </span>
        <span className="tests-card__title">
          回归测试
          <small>{pass ? '全部通过' : `${tests.total - tests.passed} 项失败`}</small>
        </span>
        <span className="tests-card__time">
          <Clock3 size={12} strokeWidth={2} />
          {tests.duration}
        </span>
      </div>

      <div className="tests-card__score">
        <span className="tests-card__fraction">
          <b>{tests.passed}</b>
          <i>/{tests.total}</i>
        </span>
        <div className="tests-card__meterwrap">
          <div className="meter" aria-hidden="true">
            <span style={{ width: `${pct}%` }} />
          </div>
          <div className="tests-card__meta">
            <span>通过率 {pct}%</span>
            {tests.coverage && <span>覆盖率 {tests.coverage}</span>}
          </div>
        </div>
      </div>

      {tests.failed && (
        <div className="tests-card__fail">
          <div className="tests-card__failname">
            <XCircle size={14} strokeWidth={2.2} />
            <span>{tests.failed.name}</span>
          </div>
          <div className="tests-card__expect">
            <span>
              期望 <code>{tests.failed.expected}</code>
            </span>
            <span>
              实际 <code>{tests.failed.actual}</code>
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

/* ------------------------------ Approval card ------------------------------ */

const RISK_LABEL: Record<Approval['risk'], string> = {
  low: '低风险',
  medium: '中等风险',
  high: '高风险',
}

export function ApprovalCard({
  approval,
  onResolve,
}: {
  approval: Approval
  onResolve: (approvalId: string, decision: 'approve' | 'reject') => void
}) {
  const pending = approval.state === 'pending'
  const approved = approval.state === 'approved'

  return (
    <div className={`approval-card approval-card--${approval.state}`}>
      <div className="approval-card__head">
        <span className="approval-card__icon">
          {pending ? (
            <ShieldAlert size={18} strokeWidth={2.1} />
          ) : approved ? (
            <CheckCheck size={18} strokeWidth={2.1} />
          ) : (
            <XCircle size={18} strokeWidth={2.1} />
          )}
        </span>
        <div className="approval-card__heading">
          <span className="approval-card__kicker">{pending ? '需要你的授权' : approved ? '已允许执行' : '已拒绝执行'}</span>
          <h4>{approval.title}</h4>
        </div>
        {!pending && (
          <span className={`approval-stamp approval-stamp--${approval.state}`}>
            {approved ? 'APPROVED' : 'REJECTED'}
          </span>
        )}
      </div>

      <div className="approval-card__meta">
        <span className="branch-chip branch-chip--xs">
          <GitBranch size={11} strokeWidth={2.2} />
          {approval.branch ?? '当前分支'}
        </span>
        <span className={`risk-chip risk-chip--${approval.risk}`}>{RISK_LABEL[approval.risk]}</span>
        {pending && <span className="approval-card__time">{approval.requestedAt}</span>}
      </div>

      <pre className="approval-card__cmd">
        <span>$</span> {approval.command}
      </pre>

      <p className="approval-card__reason">{approval.reason}</p>
      {approval.note && (
        <p className="approval-card__note">
          <ShieldCheck size={14} strokeWidth={2} />
          <span>{approval.note}</span>
        </p>
      )}

      {pending ? (
        <div className="approval-card__actions">
          <button type="button" className="btn btn--outline btn--sm" onClick={() => onResolve(approval.id, 'reject')}>
            拒绝
          </button>
          <button type="button" className="btn btn--alert btn--sm" onClick={() => onResolve(approval.id, 'approve')}>
            <Check size={16} strokeWidth={2.6} />
            允许一次
          </button>
        </div>
      ) : (
        <div className="approval-card__resolved">
          {approved ? '已授权一次，CodeBuddy 可以继续执行。' : '已拒绝，CodeBuddy 不会执行这条命令。'}
        </div>
      )}
    </div>
  )
}
