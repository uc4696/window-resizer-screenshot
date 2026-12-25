import { expect, test, type Page } from "./fixtures"
import {
  clickClosingPopup,
  getDownloadRequests,
  readPngSize,
  recordDownloadRequests,
  waitForCaptureBadge,
  waitForCompletedDownload,
  waitForPopupClosed
} from "./helpers"
import { CARD, CARD_INNER, ELEMENT_HEADER_HEIGHT } from "./test-server"

const BANNER = /^Click the part to capture, or drag to select an area\./

const downloadButton = (target: Page) =>
  target.getByRole("button", { name: "Download", exact: true })

/** popup の［選んで撮る］を押して、選択を始める。 */
async function startPicking(target: Page, popup: Page) {
  await clickClosingPopup(popup.locator(".pick-button"))
  await waitForPopupClosed(popup)
  await target.bringToFront()
  await expect(target.getByText(BANNER)).toBeVisible()
}

/** from から to までドラッグし、離す前の大きさの表示を返す。 */
async function drag(target: Page, from: [number, number], to: [number, number]) {
  await target.mouse.move(...from)
  await target.mouse.down()
  await target.mouse.move(...to, { steps: 5 })
  const label = await target.locator(".label").innerText()
  await target.mouse.up()
  return label
}

/** クリップボードの PNG の大きさと、指定の位置の色（負の値は右・下から）を読む。 */
async function readClipboard(target: Page, points: [number, number][]) {
  return target.evaluate(async (pts) => {
    const items = await navigator.clipboard.read()
    const bitmap = await createImageBitmap(await items[0].getType("image/png"))
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = canvas.getContext("2d")!
    ctx.drawImage(bitmap, 0, 0)
    const colors = pts.map(([x, y]) => {
      const px = x < 0 ? bitmap.width + x : x
      const py = y < 0 ? bitmap.height + y : y
      return Array.from(ctx.getImageData(px, py, 1, 1).data.slice(0, 3))
    })
    return { width: bitmap.width, height: bitmap.height, colors }
  }, points)
}

/** 「ページの一部」のページで、カードの左上の位置（CSS px）。 */
const CARD_POS = { x: 40, y: ELEMENT_HEADER_HEIGHT + 20 }
/** カードの中の小さな箱の左上。 */
const INNER_POS = { x: CARD_POS.x + 20, y: CARD_POS.y + 20 }

test.describe("ドラッグで範囲を選んで撮影", () => {
  test("小さな箱ちょうどを囲むと、余白の設定があっても、箱だけが同じ大きさで撮れる", async ({
    context,
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"])
    await serviceWorker.evaluate(() =>
      chrome.storage.local.set({ settings: JSON.stringify({ pickPadding: 10 }) })
    )
    const target = await openTarget("/element")
    const popup = await openPopup(target)
    await startPicking(target, popup)
    // 右下から左上へ囲む
    const label = await drag(
      target,
      [INNER_POS.x + CARD_INNER.width, INNER_POS.y + CARD_INNER.height],
      [INNER_POS.x, INNER_POS.y]
    )
    expect(label).toBe(`${CARD_INNER.width}×${CARD_INNER.height}`)
    await target.getByRole("button", { name: "Copy", exact: true }).click()
    expect(await waitForCaptureBadge(serviceWorker, popup, target)).toBe("OK")
    const clip = await readClipboard(target, [
      [0, 0],
      [-1, 0],
      [0, -1],
      [-1, -1]
    ])
    expect({ width: clip.width, height: clip.height }).toEqual(CARD_INNER)
    for (const color of clip.colors) expect(color).toEqual([255, 255, 0])
  })

  test("固定ヘッダーも見えているとおりに写り、ダウンロードでき、UI は写らず残らない", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    const target = await openTarget("/element")
    const popup = await openPopup(target)
    await recordDownloadRequests(serviceWorker)
    await startPicking(target, popup)
    await drag(target, [10, 10], [410, 210])
    await expect(target.getByText(BANNER)).toBeHidden()
    await downloadButton(target).click()
    expect(await waitForCaptureBadge(serviceWorker, popup, target)).toBe("OK")
    expect(readPngSize(await waitForCompletedDownload(serviceWorker))).toEqual({
      width: 400,
      height: 200
    })
    expect(await getDownloadRequests(serviceWorker)).toHaveLength(1)
    await expect(target.locator(".shield")).toHaveCount(0)
    // ドラッグでページの文字が選択されたり、リンクへ移ったりしない
    expect(
      await target.evaluate(() => [String(window.getSelection()), location.hash])
    ).toEqual(["", ""])
  })

  test("数 px 動いただけのクリックは、今までどおり要素を選ぶ", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    const target = await openTarget("/element")
    const popup = await openPopup(target)
    await startPicking(target, popup)
    const x = CARD_POS.x + 200
    const y = CARD_POS.y + 150
    // 横だけ大きく動いても、高さがなければクリックとして扱う
    for (const [dx, dy] of [
      [4, 5],
      [60, 3]
    ]) {
      expect(await drag(target, [x, y], [x + dx, y + dy])).toMatch(/^div\.card/)
      await expect(downloadButton(target)).toBeVisible()
      await expect(target.locator(".label")).toHaveText(/^div\.card/)
    }
    await downloadButton(target).click()
    expect(await waitForCaptureBadge(serviceWorker, popup, target)).toBe("OK")
    expect(readPngSize(await waitForCompletedDownload(serviceWorker))).toEqual(CARD)
  })

  test("要素と範囲は、メニューを出したあとでも互いに選び直せる", async ({
    openTarget,
    openPopup
  }) => {
    const target = await openTarget("/element")
    await startPicking(target, await openPopup(target))
    const label = target.locator(".label")
    await target.mouse.click(CARD_POS.x + 200, CARD_POS.y + 150)
    await expect(label).toHaveText(/^div\.card/)
    await drag(target, [500, 300], [600, 380])
    await expect(label).toHaveText("100×80")
    // 範囲を選んだあとは、カーソルを動かしても ↑ を押しても変わらない
    await target.mouse.move(100, 100)
    await target.keyboard.press("ArrowUp")
    await expect(label).toHaveText("100×80")
    await target.mouse.click(CARD_POS.x + 200, CARD_POS.y + 150)
    await expect(label).toHaveText(/^div\.card/)
    await expect(downloadButton(target)).toBeVisible()
  })

  test("ドラッグの途中でも、囲んだあとでも、Esc で撮影せずにやめられる", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    const target = await openTarget("/element")
    await recordDownloadRequests(serviceWorker)
    await startPicking(target, await openPopup(target))
    await target.mouse.move(100, 100)
    await target.mouse.down()
    await target.mouse.move(300, 300)
    await target.keyboard.press("Escape")
    await expect(target.locator(".shield")).toHaveCount(0)
    await target.mouse.up()

    await startPicking(target, await openPopup(target))
    await drag(target, [100, 100], [300, 300])
    await target.keyboard.press("Escape")
    await expect(target.locator(".shield")).toHaveCount(0)
    expect(await getDownloadRequests(serviceWorker)).toEqual([])
  })

  test("画面の外まで引っぱると端で止まり、画面の大きさが変わると選び直しになる", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    const target = await openTarget("/element")
    await startPicking(target, await openPopup(target))
    const view = await target.evaluate(() => ({
      width: document.documentElement.clientWidth,
      height: window.innerHeight
    }))
    const label = await drag(
      target,
      [view.width - 200, view.height - 100],
      [view.width + 300, view.height + 300]
    )
    expect(label).toBe("200×100")
    await expect(downloadButton(target)).toBeVisible()
    await serviceWorker.evaluate(async () => {
      const win = await chrome.windows.getLastFocused()
      await chrome.windows.update(win.id as number, { width: 700, state: "normal" })
    })
    await expect(downloadButton(target)).toBeHidden()
    await expect(target.getByText(BANNER)).toBeVisible()
  })
})

for (const displayScale of [1, 1.25, 1.5]) {
  test.describe(`ドラッグで範囲を選んで撮影（表示スケール ${displayScale * 100}%）`, () => {
    test.use({ displayScale })
    for (const zoom of [1, 1.5, 0.8]) {
      test(`拡大率 ${zoom * 100}%: 表示した大きさの画像になり、囲んだ場所が撮れる`, async ({
        context,
        openTarget,
        openPopup,
        serviceWorker
      }) => {
        await context.grantPermissions(["clipboard-read", "clipboard-write"])
        const target = await openTarget("/element")
        await serviceWorker.evaluate(async (z) => {
          const [tab] = await chrome.tabs.query({
            active: true,
            lastFocusedWindow: true
          })
          await chrome.tabs.setZoom(tab.id as number, z)
        }, zoom)
        const popup = await openPopup(target)
        await startPicking(target, popup)
        const label = await drag(
          target,
          [INNER_POS.x, INNER_POS.y],
          [INNER_POS.x + CARD_INNER.width, INNER_POS.y + CARD_INNER.height]
        )
        await target.getByRole("button", { name: "Copy", exact: true }).click()
        expect(await waitForCaptureBadge(serviceWorker, popup, target)).toBe("OK")
        const clip = await readClipboard(target, [
          [1, 1],
          [-2, 1],
          [1, -2],
          [-2, -2]
        ])
        expect(label).toBe(`${clip.width}×${clip.height}`)
        expect(Math.abs(clip.width - CARD_INNER.width * zoom)).toBeLessThanOrEqual(1)
        expect(Math.abs(clip.height - CARD_INNER.height * zoom)).toBeLessThanOrEqual(1)
        for (const [r, g, b] of clip.colors) {
          expect(r).toBeGreaterThan(247)
          expect(g).toBeGreaterThan(247)
          expect(b).toBeLessThan(8)
        }
      })
    }
  })
}
