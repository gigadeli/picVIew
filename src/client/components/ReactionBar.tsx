import { EMOJIS, type Emoji } from '../../shared/constants'
import { useToggleReaction } from '../lib/queries'
import type { Post } from '../../shared/types'

export default function ReactionBar({ post }: { post: Post }) {
  const toggle = useToggleReaction(post.id)

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {EMOJIS.map((emoji: Emoji) => {
        const count = post.reactions[emoji] ?? 0
        const mine = post.myReactions.includes(emoji)

        // 誰も押していない絵文字は控えめに（押すと出てくる）
        return (
          <button
            key={emoji}
            type="button"
            onClick={() => toggle.mutate({ emoji, active: !mine })}
            aria-pressed={mine}
            className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-sm transition ${
              mine
                ? 'border-accent/40 bg-accent/10 text-accent'
                : 'border-ink-200 bg-white text-ink-600 hover:border-ink-400 dark:border-ink-800 dark:bg-ink-800 dark:text-ink-400'
            } ${count === 0 && !mine ? 'opacity-55 hover:opacity-100' : ''}`}
          >
            <span aria-hidden>{emoji}</span>
            {count > 0 && <span className="tabular-nums text-xs font-medium">{count}</span>}
          </button>
        )
      })}
    </div>
  )
}
