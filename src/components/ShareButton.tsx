import { useRef, useState } from "react"

import { Icon, type IconName } from "~components/Icon"
import { STORE_URL } from "~lib/constants"
import { useI18n } from "~lib/i18n/useI18n"
import { buildShareTargetUrl, SHARE_TARGETS } from "~lib/share"

/**
 * 共有ボタン。押すと、SNS の投稿画面を新規タブで開くボタンの列を上に重ねて出す。
 * もう一度押す・Esc・ほかの場所へのフォーカスの移動で閉じる。
 */
export function ShareMenu() {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const content = {
    message: t("shareText"),
    storeUrl: STORE_URL,
    hashtags: t("shareHashtags")
  }
  return (
    <div
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return
        // popup ごと閉じないように、Esc の既定の動作を止める
        e.preventDefault()
        setOpen(false)
        toggleRef.current?.focus()
      }}
    >
      <button
        ref={toggleRef}
        type="button"
        className="footer-icon-button share-toggle"
        title={t("shareOpen")}
        aria-label={t("shareOpen")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name="share" size={16} />
      </button>
      {open && (
        <div className="share-menu" role="group" aria-label={t("shareOpen")}>
          {SHARE_TARGETS.map(({ id, name }) => {
            const label = t("shareOnTitle", { name })
            return (
              <a
                key={id}
                className="footer-icon-button share-button"
                data-share={id}
                href={buildShareTargetUrl(id, content)}
                target="_blank"
                rel="noopener noreferrer"
                title={label}
                aria-label={label}
              >
                <Icon name={`brand-${id}` as IconName} size={16} />
              </a>
            )
          })}
        </div>
      )}
    </div>
  )
}
