import { FolderGit2, Inbox, MessageSquareText, Radar, UserRound } from 'lucide-react'
import type { TabId } from '../types'

interface NavItem {
  id: TabId
  label: string
  icon: typeof Radar
}

const NAV_ITEMS: NavItem[] = [
  { id: 'home', label: '指挥台', icon: Radar },
  { id: 'projects', label: '项目', icon: FolderGit2 },
  { id: 'chat', label: '对话', icon: MessageSquareText },
  { id: 'inbox', label: '收件箱', icon: Inbox },
  { id: 'me', label: '我的', icon: UserRound },
]

export function BottomNav({
  tab,
  onChange,
  pendingCount,
  unreadNotices,
  chatBusy,
}: {
  tab: TabId
  onChange: (tab: TabId) => void
  pendingCount: number
  unreadNotices: number
  chatBusy: boolean
}) {
  return (
    <nav className="bottom-nav" aria-label="主导航">
      <div className="bottom-nav__inner">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon
          const active = tab === item.id
          const badge = item.id === 'inbox' ? pendingCount : 0
          const dot = item.id === 'inbox' && badge === 0 && unreadNotices > 0
          return (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${active ? 'is-active' : ''}`}
              aria-current={active ? 'page' : undefined}
              aria-label={
                item.id === 'inbox' && badge > 0 ? `${item.label}，${badge} 项待审批` : item.label
              }
              onClick={() => onChange(item.id)}
            >
              <span className="nav-item__icon">
                <Icon size={21} strokeWidth={active ? 2.3 : 1.8} />
                {badge > 0 && <span className="nav-badge">{badge}</span>}
                {dot && <span className="nav-dot" />}
                {item.id === 'chat' && chatBusy && <span className="nav-live" />}
              </span>
              <span className="nav-item__label">{item.label}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
