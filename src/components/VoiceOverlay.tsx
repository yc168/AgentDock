import { useEffect, useState, type CSSProperties } from 'react'
import { ArrowUp, AudioLines, X } from 'lucide-react'
import { voicePhrases } from '../data'

export function VoiceOverlay({
  open,
  contextLabel,
  onClose,
  onSend,
}: {
  open: boolean
  contextLabel: string
  onClose: () => void
  onSend: (text: string) => void
}) {
  const [phraseIndex, setPhraseIndex] = useState(0)
  const [transcript, setTranscript] = useState('')

  useEffect(() => {
    if (open) {
      setPhraseIndex(0)
      setTranscript('')
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const phrase = voicePhrases[phraseIndex % voicePhrases.length]
    let cursor = 0
    let charTimer: number | undefined
    let cycleTimer: number | undefined
    setTranscript('')
    const startTimer = window.setTimeout(() => {
      charTimer = window.setInterval(() => {
        cursor += 1
        setTranscript(phrase.slice(0, cursor))
        if (cursor >= phrase.length) {
          if (charTimer) window.clearInterval(charTimer)
          cycleTimer = window.setTimeout(() => setPhraseIndex((value) => value + 1), 2300)
        }
      }, 58)
    }, 520)
    return () => {
      window.clearTimeout(startTimer)
      if (charTimer) window.clearInterval(charTimer)
      if (cycleTimer) window.clearTimeout(cycleTimer)
    }
  }, [open, phraseIndex])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const currentIndex = phraseIndex % voicePhrases.length
  const canSend = transcript.trim().length > 0

  return (
    <div className="voice-layer" role="dialog" aria-modal="true" aria-label="语音指令">
      <span className="voice-glow voice-glow--a" aria-hidden="true" />
      <span className="voice-glow voice-glow--b" aria-hidden="true" />

      <header className="voice-top">
        <span className="kicker">VOICE COMMAND · 语音指令</span>
        <button type="button" className="icon-btn icon-btn--ghost voice-close" aria-label="取消语音指令" onClick={onClose}>
          <X size={19} strokeWidth={2.2} />
        </button>
      </header>

      <div className="voice-body">
        <div className="voice-status">
          <span className="voice-orb" aria-hidden="true">
            <AudioLines size={22} strokeWidth={2.1} />
          </span>
          <span className="voice-status__text">
            <b>正在聆听</b>
            <small>说一句话，CodeBuddy 立刻照做</small>
          </span>
        </div>

        <div className="voice-wave" aria-hidden="true">
          {Array.from({ length: 34 }).map((_, index) => (
            <i
              key={index}
              style={
                {
                  '--i': index,
                  '--peak': `${16 + ((index * 7 + 3) % 6) * 8}px`,
                } as CSSProperties
              }
            />
          ))}
        </div>

        <div className="voice-transcript">
          <span className="voice-transcript__label">识别结果</span>
          <p>
            {transcript ? (
              <span className="voice-transcript__text">“{transcript}”</span>
            ) : (
              <span className="voice-transcript__placeholder">正在听你说…</span>
            )}
            <span className="voice-caret" aria-hidden="true" />
          </p>
        </div>

        <div className="voice-samples">
          <span>试试说</span>
          {voicePhrases.slice(0, 3).map((phrase, index) => (
            <button
              key={phrase}
              type="button"
              className={index === currentIndex ? 'is-current' : ''}
              onClick={() => {
                if (index !== currentIndex) setPhraseIndex(index)
              }}
            >
              {phrase}
            </button>
          ))}
        </div>
      </div>

      <footer className="voice-foot">
        <button type="button" className="voice-cancel" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="voice-send"
          onClick={() => onSend(transcript.trim())}
          disabled={!canSend}
          aria-label="发送语音指令"
        >
          <ArrowUp size={26} strokeWidth={2.4} />
        </button>
        <span className="voice-target">
          发送到
          <b>{contextLabel}</b>
        </span>
      </footer>

      <p className="voice-demo">原型演示 · 语音识别为模拟输入</p>
    </div>
  )
}
