import { ELEMENT_ATTR } from "./screenshot"

/** 要素選択 UI に表示する文言（ページに注入する関数へ引数で渡す）。 */
export interface ElementPickerStrings {
  banner: string
  save: string
  copy: string
  cancel: string
}

/**
 * ページに注入して実行する要素選択の本体。chrome.scripting.executeScript で
 * 関数ごと送るため、外部の変数・関数を参照せず、この中だけで完結させる。
 *
 * - 画面全体を透明な面（shield）で覆い、カーソル下のいちばん手前の要素を強調する。
 *   面で覆うので、ページのホバーやクリックは起きず、iframe の上でも選べる（iframe は丸ごと 1 つの要素）
 * - ↑ で外側（親）、↓ で内側（元の要素の方）へ選び直す。ホイールはカーソル下のスクロールできる要素か、
 *   ページをスクロールする（面がホイールを受けるので、代わりに動かす）
 * - クリックで選び、その位置に［ダウンロード］［コピー］［キャンセル］を出す。Esc でいつでも中止
 * - 押されたら UI を消して要素に目印を付け、background に `mode: "element"` で撮影を依頼する
 */
function elementPicker(elementAttr: string, strings: ElementPickerStrings): boolean {
  /** これより小さい要素は、強調しても見えないので親に寄せる（CSS px）。 */
  const MIN_SIZE = 4

  // 二重に開始された場合は前の UI を片付けてからやり直す（isolated world の window に保持）
  const state = window as unknown as { __wvrElementPickerCleanup?: () => void }
  state.__wvrElementPickerCleanup?.()

  const host = document.createElement("div")
  host.style.cssText =
    "position:fixed;inset:0;z-index:2147483647;pointer-events:none;margin:0;padding:0;border:0"
  const root = host.attachShadow({ mode: "open" })
  root.innerHTML = `
    <style>
      * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
      .shield { position: fixed; inset: 0; pointer-events: auto; cursor: crosshair; background: transparent; }
      .box { position: fixed; display: none; pointer-events: none; border: 2px solid rgba(79, 70, 229, 0.9);
        background: rgba(79, 70, 229, 0.15); }
      .box.selected { border-width: 3px; background: rgba(79, 70, 229, 0.22); }
      .label { position: fixed; display: none; pointer-events: none; max-width: 90vw; overflow: hidden;
        text-overflow: ellipsis; padding: 2px 6px; font-size: 12px; line-height: 1.4; color: #fff;
        background: #4f46e5; border-radius: 4px; white-space: nowrap; }
      .banner { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); padding: 6px 14px;
        pointer-events: none; font-size: 13px; line-height: 1.4; color: #fff; background: #111827;
        border-radius: 999px; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3); white-space: nowrap; }
      .menu { position: fixed; display: none; gap: 6px; padding: 6px; background: #fff;
        border: 1px solid #e5e7eb; border-radius: 8px; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
        pointer-events: auto; }
      .menu button { padding: 4px 12px; font-size: 13px; line-height: 1.4; color: #4f46e5; background: #fff;
        border: 1px solid #4f46e5; border-radius: 6px; cursor: pointer; }
      .menu button.primary { color: #fff; background: #4f46e5; }
      .menu button:hover { opacity: 0.85; }
    </style>
    <div class="shield"></div>
    <div class="box"></div>
    <div class="label"></div>
    <div class="banner"></div>
    <div class="menu" role="menu"></div>
  `
  const shieldEl = root.querySelector(".shield") as HTMLDivElement
  const boxEl = root.querySelector(".box") as HTMLDivElement
  const labelEl = root.querySelector(".label") as HTMLDivElement
  const bannerEl = root.querySelector(".banner") as HTMLDivElement
  const menuEl = root.querySelector(".menu") as HTMLDivElement
  bannerEl.textContent = strings.banner

  /** カーソル下のいちばん手前の要素（選択 UI 自身と html / body は除く）。 */
  let base: Element | null = null
  /** base から何段外側（親）を選んでいるか。 */
  let level = 0
  let selected: Element | null = null
  let pointer = { x: -1, y: -1 }

  const isPageRoot = (el: Element) =>
    el === document.documentElement || el === document.body

  const elementAt = (x: number, y: number): Element | null => {
    for (const el of document.elementsFromPoint(x, y)) {
      if (el === host || isPageRoot(el)) continue
      return el
    }
    return null
  }

  /** base から level 段外側の要素。小さすぎる要素は親に寄せ、body より外には出ない。 */
  const resolve = (): Element | null => {
    let el = base
    while (el && el.parentElement && !isPageRoot(el.parentElement)) {
      const rect = el.getBoundingClientRect()
      if (rect.width >= MIN_SIZE && rect.height >= MIN_SIZE) break
      el = el.parentElement
    }
    for (let i = 0; i < level && el; i++) {
      const parent = el.parentElement
      if (!parent || isPageRoot(parent)) {
        level = i
        break
      }
      el = parent
    }
    return el
  }

  const describe = (el: Element, rect: DOMRect): string => {
    let name = el.tagName.toLowerCase()
    if (el.id) name += `#${el.id}`
    const classes = Array.from(el.classList).slice(0, 2)
    if (classes.length > 0) name += `.${classes.join(".")}`
    return `${name}  ${Math.round(rect.width)}×${Math.round(rect.height)}`
  }

  /** スクロール・リサイズで位置が変わるため、枠は毎回 getBoundingClientRect から描き直す。 */
  const render = () => {
    const target = selected ?? resolve()
    if (!target) {
      boxEl.style.display = "none"
      labelEl.style.display = "none"
      return
    }
    const rect = target.getBoundingClientRect()
    boxEl.style.display = "block"
    boxEl.style.left = `${rect.left}px`
    boxEl.style.top = `${rect.top}px`
    boxEl.style.width = `${rect.width}px`
    boxEl.style.height = `${rect.height}px`
    boxEl.classList.toggle("selected", !!selected)
    labelEl.textContent = describe(target, rect)
    labelEl.style.display = "block"
    labelEl.style.left = `${Math.max(0, rect.left)}px`
    labelEl.style.top = `${rect.top >= 22 ? rect.top - 22 : Math.max(0, rect.top)}px`
  }

  const hideMenu = () => {
    menuEl.style.display = "none"
  }

  const showMenu = (x: number, y: number) => {
    menuEl.textContent = ""
    const addButton = (text: string, primary: boolean, onClick: () => void) => {
      const button = document.createElement("button")
      button.type = "button"
      button.textContent = text
      if (primary) button.className = "primary"
      button.addEventListener("click", onClick)
      menuEl.appendChild(button)
    }
    addButton(strings.save, true, () => run("download"))
    // http のページ等ではクリップボード API が使えないため、コピーは出さない
    if (
      window.isSecureContext &&
      navigator.clipboard &&
      typeof ClipboardItem !== "undefined"
    ) {
      addButton(strings.copy, false, () => run("copy"))
    }
    addButton(strings.cancel, false, cleanup)
    menuEl.style.display = "flex"
    // 画面外にはみ出さないよう位置を調整する
    const width = menuEl.offsetWidth
    const height = menuEl.offsetHeight
    menuEl.style.left = `${Math.min(Math.max(8, x), window.innerWidth - width - 8)}px`
    menuEl.style.top = `${Math.min(Math.max(8, y + 12), window.innerHeight - height - 8)}px`
  }

  const onMove = (event: MouseEvent) => {
    pointer = { x: event.clientX, y: event.clientY }
    if (selected) return
    const next = elementAt(event.clientX, event.clientY)
    if (next !== base) {
      base = next
      level = 0
    }
    render()
  }

  const onClick = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    // ↑↓ で選び直した段は、同じ要素の上でクリックしたときは保つ
    const next = elementAt(event.clientX, event.clientY)
    if (next !== base) {
      base = next
      level = 0
    }
    selected = null
    selected = resolve()
    render()
    if (selected) showMenu(event.clientX, event.clientY)
    else hideMenu()
  }

  /** 面がホイールを受けるので、カーソル下でスクロールできる要素（なければページ）を代わりに動かす。 */
  const onWheel = (event: WheelEvent) => {
    event.preventDefault()
    const factor =
      event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1
    const dx = event.deltaX * factor
    const dy = event.deltaY * factor
    const canScroll = (el: Element) => {
      const style = window.getComputedStyle(el)
      const y =
        dy !== 0 &&
        /(auto|scroll|overlay)/.test(style.overflowY) &&
        (dy > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0)
      const x =
        dx !== 0 &&
        /(auto|scroll|overlay)/.test(style.overflowX) &&
        (dx > 0 ? el.scrollLeft + el.clientWidth < el.scrollWidth - 1 : el.scrollLeft > 0)
      return x || y
    }
    let el = elementAt(event.clientX, event.clientY)
    while (el && !isPageRoot(el)) {
      if (canScroll(el)) {
        el.scrollBy({ left: dx, top: dy, behavior: "instant" })
        return
      }
      el = el.parentElement
    }
    window.scrollBy({ left: dx, top: dy, behavior: "instant" })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopImmediatePropagation()
      cleanup()
      return
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!base) return
    level = Math.max(0, level + (event.key === "ArrowUp" ? 1 : -1))
    if (selected) {
      selected = null
      selected = resolve()
      if (selected) {
        const rect = selected.getBoundingClientRect()
        showMenu(Math.max(0, rect.left), Math.max(0, rect.top))
      }
    }
    render()
  }

  let frame = 0
  const onViewportChange = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      // スクロールで別の要素がカーソルの下に来たら追う
      if (!selected && pointer.x >= 0) {
        const next = elementAt(pointer.x, pointer.y)
        if (next !== base) {
          base = next
          level = 0
        }
      }
      render()
    })
  }

  function cleanup() {
    shieldEl.removeEventListener("mousemove", onMove)
    shieldEl.removeEventListener("click", onClick)
    shieldEl.removeEventListener("wheel", onWheel)
    window.removeEventListener("keydown", onKeyDown, true)
    window.removeEventListener("scroll", onViewportChange, true)
    window.removeEventListener("resize", onViewportChange, true)
    cancelAnimationFrame(frame)
    host.remove()
    if (state.__wvrElementPickerCleanup === cleanup)
      delete state.__wvrElementPickerCleanup
  }

  /** 選んだ要素に目印を付け、UI を消してから background に撮影を依頼する（UI を写さないため）。 */
  function run(action: "download" | "copy") {
    const target = selected
    cleanup()
    if (!target) return
    document.querySelectorAll(`[${elementAttr}]`).forEach((el) => {
      el.removeAttribute(elementAttr)
    })
    target.setAttribute(elementAttr, "1")
    const request = { type: "capture-screenshot", mode: "element", action }
    if (action === "download") {
      void chrome.runtime.sendMessage(request)
      return
    }
    // クリック直後に書き込みを始め、画像は Promise で渡す（撮影に時間がかかっても操作の有効期限が切れない）
    const blob = chrome.runtime
      .sendMessage(request)
      .then((response: { ok: boolean; error?: string; dataUrl?: string }) => {
        if (!response?.ok || !response.dataUrl) {
          throw new Error(response?.error ?? "capture failed")
        }
        const binary = atob(response.dataUrl.split(",")[1] ?? "")
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        return new Blob([bytes], { type: "image/png" })
      })
    navigator.clipboard
      .write([new ClipboardItem({ "image/png": blob })])
      .then(
        () => chrome.runtime.sendMessage({ type: "capture-badge", kind: "ok" }),
        (error) => {
          console.error("[window-resizer-screenshot]", error)
          return chrome.runtime.sendMessage({ type: "capture-badge", kind: "error" })
        }
      )
      .catch(() => undefined)
  }

  shieldEl.addEventListener("mousemove", onMove)
  shieldEl.addEventListener("click", onClick)
  shieldEl.addEventListener("wheel", onWheel, { passive: false })
  window.addEventListener("keydown", onKeyDown, true)
  window.addEventListener("scroll", onViewportChange, true)
  window.addEventListener("resize", onViewportChange, true)
  state.__wvrElementPickerCleanup = cleanup

  document.documentElement.appendChild(host)
  return true
}

/** 選択 UI の文言を、今の言語の辞書から集める。 */
export function elementPickerStrings(
  translate: (
    key: "elementPickerBanner" | "pickerSave" | "pickerCopy" | "pickerCancel"
  ) => string
): ElementPickerStrings {
  return {
    banner: translate("elementPickerBanner"),
    save: translate("pickerSave"),
    copy: translate("pickerCopy"),
    cancel: translate("pickerCancel")
  }
}

/** 対象タブにスクリプトを注入できるか（chrome:// 等では false）。要素選択のボタンの有効/無効に使う。 */
export async function canPickElement(tabId: number): Promise<boolean> {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => !!document.body
    })
    return result === true
  } catch {
    return false
  }
}

/** 対象タブで要素選択の UI を開始する。 */
export async function startElementPicker(
  tabId: number,
  strings: ElementPickerStrings
): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: elementPicker,
    args: [ELEMENT_ATTR, strings]
  })
}
