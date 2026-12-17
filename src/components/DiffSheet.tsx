import { diffMap } from '../data'
import type { DiffFile, DiffLine } from '../types'
import { Sheet, SheetClose } from './ui'

interface NumberedLine {
  line: DiffLine
  oldNo: number | ''
  newNo: number | ''
}

function numberLines(lines: DiffLine[]): NumberedLine[] {
  let oldNo = 0
  let newNo = 0
  return lines.map((line) => {
    if (line.type === 'hunk') {
      const match = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line.text)
      oldNo = match ? Number(match[1]) : 0
      newNo = match ? Number(match[2]) : 0
      return { line, oldNo: '', newNo: '' }
    }
    if (line.type === 'add') {
      const current = newNo
      newNo += 1
      return { line, oldNo: '', newNo: current }
    }
    if (line.type === 'del') {
      const current = oldNo
      oldNo += 1
      return { line, oldNo: current, newNo: '' }
    }
    const oldCurrent = oldNo
    const newCurrent = newNo
    oldNo += 1
    newNo += 1
    return { line, oldNo: oldCurrent, newNo: newCurrent }
  })
}

function DiffFileBlock({ file }: { file: DiffFile }) {
  const numbered = numberLines(file.lines)
  return (
    <section className="diff-file">
      <header className="diff-file__head">
        <span className={`fstat fstat--${file.status}`}>{file.status}</span>
        <span className="diff-file__path">{file.path}</span>
        <span className="diff-file__deltas">
          <b className="delta-add">+{file.additions}</b>
          <b className="delta-del">−{file.deletions}</b>
        </span>
      </header>
      <div className="diff-code" role="region" aria-label={`${file.path} 的代码差异`}>
        <div className="diff-lines">
          {numbered.map((item, index) => {
            if (item.line.type === 'hunk') {
              return (
                <div className="diff-line diff-line--hunk" key={index}>
                  <span className="diff-hunk__text">{item.line.text}</span>
                </div>
              )
            }
            const sign = item.line.type === 'add' ? '+' : item.line.type === 'del' ? '−' : ' '
            return (
              <div className={`diff-line diff-line--${item.line.type}`} key={index}>
                <span className="diff-no">{item.oldNo}</span>
                <span className="diff-no">{item.newNo}</span>
                <span className="diff-sign">{sign}</span>
                <span className="diff-text">{item.line.text || ' '}</span>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}

export function DiffSheet({
  diffId = null,
  files: providedFiles,
  open,
  loading = false,
  error = null,
  truncated = false,
  hint,
  onClose,
}: {
  diffId?: string | null
  files?: DiffFile[] | null
  open?: boolean
  loading?: boolean
  error?: string | null
  truncated?: boolean
  hint?: string
  onClose: () => void
}) {
  const isOpen = open ?? Boolean(diffId)
  const files = providedFiles ?? (diffId ? diffMap[diffId] ?? [] : [])
  const additions = files.reduce((sum, file) => sum + file.additions, 0)
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0)

  return (
    <Sheet open={isOpen} onClose={onClose} title="改动详情" full className="diff-sheet">
      {isOpen && (
        <>
          <div className="sheet__head diff-sheet__head">
            <div>
              <span className="kicker">DIFF REVIEW</span>
              <h3>改动详情</h3>
            </div>
            <SheetClose onClick={onClose} />
          </div>

          <div className="diff-summary">
            <span className="diff-summary__pill">{files.length} 个文件</span>
            <span className="diff-summary__pill delta-add">+{additions}</span>
            <span className="diff-summary__pill delta-del">−{deletions}</span>
            {truncated && <span className="diff-summary__pill">内容已截断</span>}
            <span className="diff-summary__hint">{hint ?? '只读预览 · 由 CodeBuddy 生成'}</span>
          </div>

          <div className="diff-body">
            {loading ? (
              <p className="diff-empty">正在读取工作区改动…</p>
            ) : error ? (
              <p className="diff-empty">{error}</p>
            ) : (
              <>
                {files.map((file, index) => (
                  <DiffFileBlock key={`${file.status}-${file.path}-${index}`} file={file} />
                ))}
                {files.length === 0 && (
                  <p className="diff-empty">{diffId ? '这个改动没有可展示的文件。' : '工作区没有未提交的改动。'}</p>
                )}
                {truncated && files.length > 0 && (
                  <p className="diff-empty">改动过大，仅显示前一部分；完整内容请在电脑端查看。</p>
                )}
              </>
            )}
          </div>
        </>
      )}
    </Sheet>
  )
}
