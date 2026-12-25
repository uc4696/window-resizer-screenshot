import type { Page, Worker } from "@playwright/test"

import { expect, test } from "./fixtures"

/** ウィンドウ基準のカスタムサイズを n 件登録する（名前は Size 1 から）。 */
async function seedCustomSizes(serviceWorker: Worker, n: number) {
  await serviceWorker.evaluate((count) => {
    const sizes = Array.from({ length: count }, (_, i) => ({
      id: `c${i + 1}`,
      label: `Size ${i + 1}`,
      width: 700 + i * 10,
      height: 500,
      mode: "window"
    }))
    return chrome.storage.local.set({ "custom-sizes": JSON.stringify(sizes) })
  }, n)
}

const shareToggle = (popup: Page) =>
  popup.getByRole("button", { name: "Share this extension", exact: true })

test.describe("ポップアップのUI（アイコンボタン・共有・高さ）", () => {
  test("スクリーンショット欄は「表示部分」「ページ全体」「ページの一部」の3行で、上の2行にダウンロードとコピー、ページ全体の行には範囲選択、ページの一部の行には要素選択のボタンがある", async ({
    openTarget,
    openPopup
  }) => {
    const popup = await openPopup(await openTarget("/"))

    const rows = popup.locator(".capture-row[data-capture-mode]")
    await expect(rows).toHaveCount(3)
    await expect(rows.nth(0)).toContainText("Visible area")
    await expect(rows.nth(1)).toContainText("Full page")
    await expect(rows.nth(2)).toContainText("Part of page")
    // 表示部分: ダウンロード・コピー / ページ全体: ダウンロード・コピー・範囲選択
    await expect(rows.nth(0).locator("button.icon-button")).toHaveCount(2)
    await expect(rows.nth(1).locator("button.icon-button")).toHaveCount(3)
    await expect(rows.nth(2).locator("button.icon-button")).toHaveCount(1)
    for (let i = 0; i < 3; i++) {
      // 範囲アイコン（左）
      await expect(rows.nth(i).locator(".capture-scope svg")).toHaveCount(1)
    }
    // 表示部分の行は右の 1 マスを空けて、ダウンロード・コピーが上下で同じ位置に並ぶ
    const lefts = await rows.evaluateAll((els) =>
      els.map((row) =>
        Array.from(row.querySelectorAll("button.icon-button"))
          .slice(0, 2)
          .map((b) => Math.round(b.getBoundingClientRect().left))
      )
    )
    expect(lefts[0]).toEqual(lefts[1])
    // ボタンはすき間なくつながり、1 マスの幅はそろっている
    const boxes = await rows
      .nth(1)
      .locator("button")
      .evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect()
          return { left: r.left, right: r.right, width: r.width }
        })
      )
    for (const box of boxes) expect(box.width).toBe(36)
    expect(boxes[1].left).toBe(boxes[0].right)
    expect(boxes[2].left).toBe(boxes[1].right)
    // ページの一部は 3 マス分の幅の 1 つのボタンで、文字が入る
    const pick = rows.nth(2).locator("button")
    await expect(pick).toHaveText("Pick & capture")
    const pickBox = await pick.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right }
    })
    expect(pickBox).toEqual({ left: boxes[0].left, right: boxes[2].right })
    // 行のアイコンは縦にそろい、見出しのアイコンから 8px だけ字下げする
    const starts = await popup.evaluate(() =>
      [
        ".capture-section .section-title .ui-icon",
        ...["visible", "full-page", "element"].map(
          (mode) => `[data-capture-mode="${mode}"] .ui-icon`
        )
      ].map((s) => Math.round(document.querySelector(s)!.getBoundingClientRect().left))
    )
    expect(starts.slice(1).map((left) => left - starts[0])).toEqual([8, 8, 8])
  })

  test("すべてのアイコンボタン・共有ボタンに title と aria-label があり、色は currentColor で指定される", async ({
    openTarget,
    openPopup
  }) => {
    const popup = await openPopup(await openTarget("/"))
    await shareToggle(popup).click()

    const targets = popup.locator("button.icon-button, a.share-button")
    // 描画完了を待ってから数える（アイコンボタン6つ + 共有ボタン7つ）
    await expect(targets).toHaveCount(13)
    for (const el of await targets.all()) {
      const title = await el.getAttribute("title")
      const label = await el.getAttribute("aria-label")
      expect(title).toBeTruthy()
      expect(label).toBeTruthy()
    }

    // SVG はインライン展開され、stroke は currentColor（CSS の color で着色）
    await expect(popup.locator(".capture-row[data-capture-mode] svg")).toHaveCount(9)
    const strokes = await popup
      .locator(".capture-row[data-capture-mode] svg")
      .evaluateAll((svgs) => svgs.map((s) => s.getAttribute("stroke")))
    expect(strokes.length).toBe(9)
    expect(new Set(strokes)).toEqual(new Set(["currentColor"]))
  })

  test("Xで共有ボタン: 共有であると分かる表示で、投稿画面（intent）のURLに本文が含まれる", async ({
    openTarget,
    openPopup
  }) => {
    const popup = await openPopup(await openTarget("/"))
    await shareToggle(popup).click()
    const share = popup.locator('a.share-button[data-share="x"]')

    await expect(share).toHaveAttribute("title", /X/)
    await expect(share).toHaveAttribute("target", "_blank")
    await expect(share).toHaveAttribute("rel", /noopener/)

    const href = (await share.getAttribute("href")) ?? ""
    const url = new URL(href)
    expect(url.origin + url.pathname).toBe("https://x.com/intent/post")
    const text = url.searchParams.get("text") ?? ""
    expect(text).toContain("Window & Viewport Resizer")
    expect(text).toContain(
      "https://chromewebstore.google.com/detail/kaikockbajglbkgoeepfbamdknadhiji"
    )
    expect(text).toContain("#ChromeExtension")
  })

  test("共有先: 共有ボタンを押すと 7 つの SNS が 1 行で出て、新規タブで開き、ツールチップに名前がある", async ({
    openTarget,
    openPopup
  }) => {
    const popup = await openPopup(await openTarget("/"))
    const links = popup.locator(".share-menu a.share-button")
    await expect(links).toHaveCount(0)
    const heightBefore = await popup
      .locator(".popup-root")
      .evaluate((el) => el.scrollHeight)
    await shareToggle(popup).click()
    await expect(links).toHaveCount(7)
    const info = await links.evaluateAll((els) =>
      els.map((el) => ({
        id: el.getAttribute("data-share"),
        host: new URL((el as HTMLAnchorElement).href).host,
        target: el.getAttribute("target"),
        rel: el.getAttribute("rel"),
        title: el.getAttribute("title"),
        svg: el.querySelectorAll("svg").length,
        top: Math.round(el.getBoundingClientRect().top)
      }))
    )
    expect(info.map((i) => i.host)).toEqual([
      "x.com",
      "www.facebook.com",
      "social-plugins.line.me",
      "www.threads.com",
      "bsky.app",
      "www.linkedin.com",
      "www.reddit.com"
    ])
    for (const item of info) {
      expect(item.target).toBe("_blank")
      expect(item.rel).toContain("noopener")
      expect(item.svg).toBe(1)
      expect(item.top).toBe(info[0].top)
    }
    expect(info[2].title).toContain("LINE")
    // 重ねて出すので popup の高さは変わらず、枠からはみ出さない
    const root = await popup.locator(".popup-root").evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      left: el.getBoundingClientRect().left
    }))
    expect(root.scrollHeight).toBe(heightBefore)
    const menu = (await popup.locator(".share-menu").boundingBox())!
    expect(menu.x).toBeGreaterThanOrEqual(root.left)

    await shareToggle(popup).click()
    await expect(links).toHaveCount(0)
  })

  test("カスタムサイズのラベルにもアイコンがある", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    await serviceWorker.evaluate(() =>
      chrome.storage.local.set({
        "custom-sizes": JSON.stringify([
          { id: "c1", label: "Mine", width: 900, height: 650, mode: "window" }
        ])
      })
    )
    const popup = await openPopup(await openTarget("/"))
    await popup.getByRole("button", { name: "Window-based" }).click()
    await expect(popup.locator(".custom-size-section .section-title svg")).toHaveCount(1)
  })

  test("一番下の 1 行に、寄付・共有・設定が左から並び、説明はツールチップにある", async ({
    openTarget,
    openPopup
  }) => {
    const popup = await openPopup(await openTarget("/"))
    const footer = popup.locator(".popup-footer-row")
    await expect(footer.locator("a.support-link")).toHaveAttribute("title", /support/)
    await expect(footer.locator(".share-toggle")).toHaveAttribute("title", /Share/)
    await expect(footer.locator(".options-link")).toHaveAttribute("title", /settings/)

    const rects = await footer.evaluate((el) =>
      [".support-link", ".share-toggle", ".options-link"].map((s) => {
        const r = el.querySelector(s)!.getBoundingClientRect()
        return { left: r.left, right: r.right, middle: (r.top + r.bottom) / 2 }
      })
    )
    expect(rects[1].left).toBeGreaterThan(rects[0].right)
    expect(rects[2].left).toBeGreaterThanOrEqual(rects[1].right)
    for (const r of rects) expect(Math.abs(r.middle - rects[0].middle)).toBeLessThan(2)
  })

  test("白い枠は 2 つで、地と色が違う（ライト・ダーク）", async ({
    openTarget,
    openPopup
  }) => {
    const popup = await openPopup(await openTarget("/"))
    await expect(popup.locator(".popup-box")).toHaveCount(2)
    for (const colorScheme of ["light", "dark"] as const) {
      await popup.emulateMedia({ colorScheme })
      const colors = await popup.evaluate(() =>
        [".popup-root", ".resize-section", ".capture-section"].map(
          (s) => getComputedStyle(document.querySelector(s)!).backgroundColor
        )
      )
      expect(colors[1]).toBe(colors[2])
      expect(colors[0]).not.toBe(colors[1])
    }
  })

  test("カスタムサイズ: 4 件まで 2 列で出し、5 件目からは「ほか N 件」で開閉する", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    await seedCustomSizes(serviceWorker, 6)
    const popup = await openPopup(await openTarget("/"))
    const sizes = popup.locator(".custom-size-apply")
    await expect(sizes).toHaveText(["Size 1", "Size 2", "Size 3", "Size 4"])
    await expect(sizes.first()).toHaveAttribute("title", /700 x 500/)
    const boxes = await sizes.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect()
        return { x: r.left, y: r.top }
      })
    )
    expect(boxes[0].y).toBe(boxes[1].y)
    expect(boxes[1].x).toBeGreaterThan(boxes[0].x)
    expect(boxes[2].x).toBe(boxes[0].x)

    // キーボードで開いて閉じる
    const more = popup.getByRole("button", { name: "Show 2 more" })
    await expect(more).toHaveAttribute("aria-expanded", "false")
    await more.focus()
    await popup.keyboard.press("Enter")
    await expect(sizes).toHaveCount(6)
    const less = popup.getByRole("button", { name: "Show less" })
    await expect(less).toBeFocused()
    await popup.keyboard.press("Space")
    await expect(sizes).toHaveCount(4)
  })

  test("カスタムサイズ: 4 件なら「ほか N 件」は出ず、5 件目を足すと隠れずに見える", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    await seedCustomSizes(serviceWorker, 4)
    const popup = await openPopup(await openTarget("/"))
    await expect(popup.locator(".custom-size-apply")).toHaveCount(4)
    await expect(popup.locator(".custom-size-more")).toHaveCount(0)

    await popup.getByRole("button", { name: "Add a custom size" }).click()
    await popup.getByPlaceholder("Name (optional)").fill("Fifth")
    await popup.getByPlaceholder("Width", { exact: true }).fill("640")
    await popup.getByPlaceholder("Height", { exact: true }).fill("400")
    await popup.getByRole("button", { name: "Add", exact: true }).click()
    await expect(popup.locator(".custom-size-apply", { hasText: "Fifth" })).toBeVisible()
    await popup.getByRole("button", { name: "Show less" }).click()
    await expect(popup.getByRole("button", { name: "Show 1 more" })).toBeVisible()
  })

  test("キーボード: タイマーと共有を操作でき、Esc で共有だけが閉じる", async ({
    openTarget,
    openPopup
  }) => {
    const popup = await openPopup(await openTarget("/"))
    const timer = popup.getByRole("combobox", { name: /Timer/ })
    await timer.focus()
    await popup.keyboard.type("5")
    await expect(timer).toHaveValue("5")
    await expect(popup.getByRole("button", { name: /Copy .* visible/ })).toBeDisabled()

    await shareToggle(popup).focus()
    await popup.keyboard.press("Enter")
    await expect(shareToggle(popup)).toHaveAttribute("aria-expanded", "true")
    await popup.keyboard.press("Tab")
    await expect(popup.locator('.share-button[data-share="x"]')).toBeFocused()
    await popup.keyboard.press("Escape")
    await expect(popup.locator(".share-menu")).toHaveCount(0)
    await expect(shareToggle(popup)).toBeFocused()

    // フォーカスが外へ出ても閉じる
    await popup.keyboard.press("Enter")
    await popup.locator(".options-link").focus()
    await expect(popup.locator(".share-menu")).toHaveCount(0)
  })

  test("今のサイズと同じプリセットとカスタムサイズを強調する", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    await serviceWorker.evaluate(() =>
      chrome.storage.local.set({
        "custom-sizes": JSON.stringify([
          { id: "c1", label: "Same", width: 800, height: 600, mode: "window" },
          { id: "c2", label: "Other", width: 900, height: 600, mode: "window" }
        ])
      })
    )
    const popup = await openPopup(await openTarget("/"))
    await popup.getByRole("button", { name: "Window-based" }).click()
    await popup.locator('button.preset-button[data-size="800x600"]').click()
    const current = popup.locator('button.preset-button[aria-current="true"]')
    await expect(current).toHaveCount(1)
    await expect(current).toHaveAttribute("data-size", "800x600")
    await expect(popup.locator('.custom-size-apply[aria-current="true"]')).toHaveText(
      /Same/
    )
  })

  test("リサイズの成功はメッセージを見せないが、エラーは見せる", async ({
    openTarget,
    openPopup
  }) => {
    const popup = await openPopup(await openTarget("/"))
    const status = popup.locator(".status-text")
    await popup.getByRole("button", { name: "Window-based" }).click()
    await popup.locator('button.preset-button[data-size="800x600"]').click()
    await expect(status).toHaveText("Resized to 800 x 600.")
    await expect(status).toHaveClass(/is-quiet/)
    const box = await status.boundingBox()
    expect(box?.height).toBeLessThanOrEqual(1)
  })

  test("見た目: プリセットは同じ大きさ、角なし、タイマーは撮影の見出しの右", async ({
    openTarget,
    openPopup
  }) => {
    const popup = await openPopup(await openTarget("/"))
    const sizes = await popup.locator("button.preset-button").evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect()
        return `${Math.round(r.width)}x${Math.round(r.height)}`
      })
    )
    expect(sizes).toHaveLength(8)
    expect(new Set(sizes).size).toBe(1)

    const radius = await popup
      .locator("button, select, input, .popup-box")
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopLeftRadius))
    expect(new Set(radius)).toEqual(new Set(["0px"]))

    // 比率の見出しは 4 つのボタンと同じ行にある
    await expect(popup.locator(".preset-group-label")).toHaveText(["16:9", "4:3"])
    const groups = await popup.locator(".preset-group").evaluateAll((els) =>
      els.map((el) =>
        Array.from(el.querySelectorAll(".preset-group-label, .preset-button")).map(
          (c) => {
            const r = c.getBoundingClientRect()
            return Math.round((r.top + r.bottom) / 2)
          }
        )
      )
    )
    for (const middles of groups) {
      expect(middles).toHaveLength(5)
      expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(1)
    }

    await expect(
      popup.locator(".capture-section .section-header .delay-select")
    ).toHaveCount(1)
    await expect(popup.locator(".delay-select option")).toHaveText([
      "Off",
      "3s",
      "5s",
      "10s"
    ])
    await expect(popup.locator(".capture-row")).toHaveCount(3)
  })

  test("フォントは Noto Sans JP が先頭で、ボタン・入力欄・メニューもすべて同じ指定になる", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    await seedCustomSizes(serviceWorker, 6)
    const popup = await openPopup(await openTarget("/"))
    await popup.locator(".custom-size-manage").click()
    await popup.locator(".custom-size-edit").first().click()
    const fonts = await popup.evaluate(() => ({
      body: getComputedStyle(document.body).fontFamily,
      parts: Array.from(
        document.querySelectorAll("button, input, select, .preset-screen text")
      ).map((el) => getComputedStyle(el).fontFamily)
    }))
    expect(fonts.body).toMatch(/^"Noto Sans JP"/)
    expect(fonts.parts.length).toBeGreaterThan(20)
    expect(new Set(fonts.parts)).toEqual(new Set([fonts.body]))
  })

  test("プリセットは短い名前の SVG で、詳しいサイズはツールチップにある。今のサイズは基準のボタンの 2 行目にある", async ({
    openTarget,
    openPopup
  }) => {
    const popup = await openPopup(await openTarget("/"))
    const hd = popup.locator('button.preset-button[data-size="1280x720"]')
    await expect(hd.locator("svg text")).toHaveText("720p")
    await expect(hd).toHaveAttribute("title", "HD (1280×720)")
    await expect(
      popup.locator('button.preset-button[data-size="640x480"] svg text')
    ).toHaveText("VGA")

    const values = popup.locator(".mode-button .size-value")
    await expect(values).toHaveCount(2)
    await expect(values.first()).toHaveText(/^\d+×\d+$/)
    const below = await popup
      .locator(".mode-button")
      .evaluateAll((els) =>
        els.map(
          (el) =>
            el.querySelector(".size-value")!.getBoundingClientRect().top >=
            el.querySelector(".mode-name")!.getBoundingClientRect().bottom - 1
        )
      )
    expect(below).toEqual([true, true])
  })

  test("アイコンは枠からはみ出さず、SVGに viewBox がある（縮小されて枠に収まる）", async ({
    openTarget,
    openPopup
  }) => {
    const popup = await openPopup(await openTarget("/"))
    await shareToggle(popup).click()
    // 基準2 + カスタムの見出しと＋2 + 撮影の見出し1 + タイマー1 + 行頭アイコン3
    // + ダウンロード/コピー4 + 範囲選択1 + 要素選択1 + 共有ボタン1 + 共有先7 + 設定1
    await expect(popup.locator(".ui-icon")).toHaveCount(24)

    const results = await popup.locator(".ui-icon").evaluateAll((icons) =>
      icons.map((icon) => {
        const svg = icon.querySelector("svg") as SVGSVGElement
        const svgRect = svg.getBoundingClientRect()
        const iconRect = icon.getBoundingClientRect()
        // 親ボタン（なければ行頭アイコンのラッパー）の枠
        const frame = (
          icon.closest("button, a, .capture-scope, .capture-delay, .section-title") ??
          icon
        ).getBoundingClientRect()
        const tolerance = 0.5
        return {
          hasViewBox: svg.getAttribute("viewBox") === "0 0 24 24",
          sizeMatches:
            Math.abs(svgRect.width - iconRect.width) <= tolerance &&
            Math.abs(svgRect.height - iconRect.height) <= tolerance,
          insideFrame:
            svgRect.left >= frame.left - tolerance &&
            svgRect.top >= frame.top - tolerance &&
            svgRect.right <= frame.right + tolerance &&
            svgRect.bottom <= frame.bottom + tolerance
        }
      })
    )
    for (const r of results) {
      expect(r.hasViewBox).toBe(true)
      expect(r.sizeMatches).toBe(true)
      expect(r.insideFrame).toBe(true)
    }
  })

  test("最後に選択したサイズ基準（Viewport-based）がポップアップを開き直しても維持される", async ({
    openTarget,
    openPopup
  }) => {
    const target = await openTarget("/")
    const first = await openPopup(target)
    await first.locator(".mode-button", { hasText: "Viewport" }).click()
    await expect(first.locator(".mode-button.active")).toContainText("Viewport")
    await first.close()

    const second = await openPopup(target)
    await expect(second.locator(".mode-button.active")).toContainText("Viewport")
  })

  test("言語を日本語にすると、共有の投稿文が日本語のハッシュタグ付きになる", async ({
    context,
    extensionId,
    openTarget,
    openPopup
  }) => {
    const options = await context.newPage()
    await options.goto(`chrome-extension://${extensionId}/options.html`)
    await options.locator("#language").selectOption("ja")
    await expect(options.getByText("設定を保存しました。")).toBeVisible()

    const popup = await openPopup(await openTarget("/"))
    await popup.locator(".share-toggle").click()
    const href =
      (await popup.locator('a.share-button[data-share="x"]').getAttribute("href")) ?? ""
    const text = new URL(href).searchParams.get("text") ?? ""
    expect(text).toContain("#Chrome拡張機能 #Web制作")
    expect(text).toContain("このサイズだとどう見える")
  })

  for (const count of [0, 6]) {
    test(`日本語表示でも、カスタムサイズ ${count} 件（閉じた状態）でスクロールが出ない`, async ({
      context,
      extensionId,
      openTarget,
      openPopup,
      serviceWorker
    }) => {
      await seedCustomSizes(serviceWorker, count)
      const options = await context.newPage()
      await options.goto(`chrome-extension://${extensionId}/options.html`)
      await options.locator("#language").selectOption("ja")
      await expect(options.getByText("設定を保存しました。")).toBeVisible()

      const popup = await openPopup(await openTarget("/"))
      await popup.setViewportSize({ width: 320, height: 600 })
      await expect(popup.locator(".mode-button").first()).toContainText("ウィンドウ")
      await expect(popup.locator(".custom-size-apply")).toHaveCount(Math.min(count, 4))

      const metrics = await popup.locator(".popup-root").evaluate((el) => ({
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight
      }))
      expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight)
    })
  }

  test("初期状態ではスクロールなしで全体が表示される（スクロール自体は無効化していない）", async ({
    openTarget,
    openPopup
  }) => {
    const popup = await openPopup(await openTarget("/"))
    // Chrome のポップアップと同じ幅・高さ上限（幅は拡張機能側の300px、高さ上限600px）
    await popup.setViewportSize({ width: 320, height: 600 })

    const metrics = await popup.locator(".popup-root").evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      overflowY: getComputedStyle(el).overflowY
    }))
    expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight)
    expect(metrics.clientHeight).toBeLessThanOrEqual(600)
    // 狭い環境・高さが足りない環境でスクロールできるよう、overflow は auto のまま
    expect(metrics.overflowY).toBe("auto")
  })
})
