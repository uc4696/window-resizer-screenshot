import type { BrowserContext } from "@playwright/test"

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
import { CARD, CARD_INNER, FRAME, LIST_CONTENT_HEIGHT, TALL_BOX } from "./test-server"

const PICK_ELEMENT =
  "Click a part of the page (a box, card, table and so on) or drag over an area to capture just that part"
const BANNER =
  "Click the part to capture, or drag to select an area. ↑ / ↓ for outer / inner (Esc to cancel)"

/** popup の「ページの一部」の［選択］を押して、要素選択を始める。 */
async function startPicking(target: Page, popup: Page) {
  await clickClosingPopup(popup.getByRole("button", { name: PICK_ELEMENT }))
  await waitForPopupClosed(popup)
  await target.bringToFront()
  await expect(target.getByText(BANNER)).toBeVisible()
}

/** 要素の中央にカーソルを置く（keys を押してから）クリックし、メニューを出す。 */
async function clickElement(target: Page, selector: string, keys: string[] = []) {
  const box = (await target.locator(selector).boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + Math.min(box.height / 2, 100)
  await target.mouse.move(x, y)
  for (const key of keys) await target.keyboard.press(key)
  await target.mouse.click(x, y)
  await expect(
    target.getByRole("button", { name: "Download", exact: true })
  ).toBeVisible()
}

/** クリップボードの PNG の大きさと、指定の位置の色（[r, g, b]）を読む。 */
async function readClipboard(target: Page, points: [number, number][]) {
  return target.evaluate(async (pts) => {
    const items = await navigator.clipboard.read()
    const bitmap = await createImageBitmap(await items[0].getType("image/png"))
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = canvas.getContext("2d")!
    ctx.drawImage(bitmap, 0, 0)
    const colors = pts.map(([x, y]) => {
      const px = Math.min(bitmap.width - 1, Math.max(0, x < 0 ? bitmap.width + x : x))
      const py = Math.min(bitmap.height - 1, Math.max(0, y < 0 ? bitmap.height + y : y))
      return Array.from(ctx.getImageData(px, py, 1, 1).data.slice(0, 3))
    })
    return { width: bitmap.width, height: bitmap.height, colors }
  }, points)
}

/** 色がほぼ同じか（圧縮・縮小のにじみを許す）。 */
function expectColor(actual: number[], expected: [number, number, number]) {
  actual.forEach((value, i) =>
    expect(Math.abs(value - expected[i])).toBeLessThanOrEqual(8)
  )
}

test.describe("ページの一部（要素）を選んで撮影", () => {
  test("カードを選んでダウンロードすると、カードの大きさの画像になり、選択 UI と目印は残らず、クリックはページに届かない", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    const target = await openTarget("/element")
    const popup = await openPopup(target)
    await target.bringToFront()
    await recordDownloadRequests(serviceWorker)

    await startPicking(target, popup)
    await clickElement(target, "#link")
    // リンクの上でクリックしても、まずはリンク（a）が選ばれるので ↑ で外側のカードにする
    await target.keyboard.press("ArrowUp")
    await target.getByRole("button", { name: "Download", exact: true }).click()
    expect(await waitForCaptureBadge(serviceWorker, popup, target, 60_000)).toBe("OK")

    const size = readPngSize(await waitForCompletedDownload(serviceWorker))
    expect(size).toEqual(CARD)
    expect(await getDownloadRequests(serviceWorker)).toHaveLength(1)
    expect(new URL(target.url()).hash).toBe("")
    await expect(target.getByText(BANNER)).toHaveCount(0)
    expect(
      await target.evaluate(() => ({
        marked: document.querySelectorAll("[data-wvr-element-target]").length,
        hidden: document.querySelectorAll("[data-wvr-hidden-fixed]").length
      }))
    ).toEqual({ marked: 0, hidden: 0 })
  })

  test("中の小さな箱にカーソルを置いて ↑ を押すと、外側のカードが撮れる。↓ で戻すと箱が撮れる", async ({
    context,
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"])
    const target = await openTarget("/element")

    let popup = await openPopup(target)
    await target.bringToFront()
    await startPicking(target, popup)
    await clickElement(target, ".inner", ["ArrowUp"])
    await target.getByRole("button", { name: "Copy", exact: true }).click()
    expect(await waitForCaptureBadge(serviceWorker, popup, target, 60_000)).toBe("OK")
    let clip = await readClipboard(target, [[2, 2]])
    expect({ width: clip.width, height: clip.height }).toEqual(CARD)
    expectColor(clip.colors[0], [0, 170, 0])

    popup = await openPopup(target)
    await target.bringToFront()
    await startPicking(target, popup)
    await clickElement(target, ".inner", ["ArrowUp", "ArrowDown"])
    await target.getByRole("button", { name: "Copy", exact: true }).click()
    expect(await waitForCaptureBadge(serviceWorker, popup, target, 60_000)).toBe("OK")
    clip = await readClipboard(target, [[2, 2]])
    expect({ width: clip.width, height: clip.height }).toEqual(CARD_INNER)
    expectColor(clip.colors[0], [255, 255, 0])
  })

  test("画面より縦に長い要素は、スクロールしてつなぎ、固定ヘッダーを写さずに最後まで撮って、元の位置に戻す", async ({
    context,
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"])
    const target = await openTarget("/element")
    const before = await target.evaluate(() => window.scrollY)
    expect(TALL_BOX.height).toBeGreaterThan(
      await target.evaluate(() => window.innerHeight)
    )

    const popup = await openPopup(target)
    await target.bringToFront()
    await startPicking(target, popup)
    await clickElement(target, ".tall .top", ["ArrowUp"])
    await target.getByRole("button", { name: "Copy", exact: true }).click()
    expect(await waitForCaptureBadge(serviceWorker, popup, target, 60_000)).toBe("OK")

    const half = TALL_BOX.height / 2
    const clip = await readClipboard(target, [
      [10, 2],
      [10, half - 4],
      [10, half + 4],
      [10, -2]
    ])
    expect(clip.width).toBe(TALL_BOX.width)
    expect(Math.abs(clip.height - TALL_BOX.height)).toBeLessThanOrEqual(2)
    // 上端に固定ヘッダー（#333）が写らず、つなぎ目の上下で色が切り替わり、下端まで撮れている
    expectColor(clip.colors[0], [204, 0, 0])
    expectColor(clip.colors[1], [204, 0, 0])
    expectColor(clip.colors[2], [0, 0, 204])
    expectColor(clip.colors[3], [0, 0, 204])
    expect(await target.evaluate(() => window.scrollY)).toBe(before)
  })

  test("iframe は丸ごと 1 つの要素として選べ、中身ごと撮れる", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    const target = await openTarget("/element")
    await target.locator("iframe").scrollIntoViewIfNeeded()
    const popup = await openPopup(target)
    await target.bringToFront()
    await startPicking(target, popup)
    await clickElement(target, "iframe")
    await target.getByRole("button", { name: "Download", exact: true }).click()
    expect(await waitForCaptureBadge(serviceWorker, popup, target, 60_000)).toBe("OK")
    expect(readPngSize(await waitForCompletedDownload(serviceWorker))).toEqual(FRAME)
  })

  test("Esc で中止すると、撮影せずに選択 UI が消える", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    const target = await openTarget("/element")
    const popup = await openPopup(target)
    await target.bringToFront()
    await recordDownloadRequests(serviceWorker)
    await startPicking(target, popup)
    await clickElement(target, ".card")
    await target.keyboard.press("Escape")
    await expect(target.getByText(BANNER)).toHaveCount(0)
    expect(await getDownloadRequests(serviceWorker)).toEqual([])
  })

  test("タイマーを選んでいる間は［選択］を押せない", async ({
    openTarget,
    openPopup
  }) => {
    const popup = await openPopup(await openTarget("/element"))
    const button = popup.getByRole("button", { name: PICK_ELEMENT })
    await expect(button).toBeEnabled()
    await popup.locator(".delay-select").selectOption("3")
    await expect(button).toBeDisabled()
    await popup.locator(".delay-select").selectOption("0")
  })
})

/** 設定画面で「選んだ部分の周りの余白」を入れる（入力欄を離れたときに保存される）。 */
async function setPickPadding(context: BrowserContext, extensionId: string, px: number) {
  const options = await context.newPage()
  await options.goto(`chrome-extension://${extensionId}/options.html`)
  const input = options.locator("#pickPadding")
  await input.fill(String(px))
  await input.blur()
  await expect(options.getByText("Settings saved.")).toBeVisible()
  await expect(input).toHaveValue(String(px))
  await options.close()
}

test.describe("選んだ部分の周りの余白", () => {
  test("余白 10px でカードを撮ると、上下左右に 10px 広がり、外側はページの背景・内側はカードの色になる", async ({
    context,
    extensionId,
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"])
    await setPickPadding(context, extensionId, 10)
    const target = await openTarget("/element")
    const popup = await openPopup(target)
    await target.bringToFront()
    await startPicking(target, popup)
    await clickElement(target, ".inner", ["ArrowUp"])
    await target.getByRole("button", { name: "Copy", exact: true }).click()
    expect(await waitForCaptureBadge(serviceWorker, popup, target, 60_000)).toBe("OK")
    const clip = await readClipboard(target, [
      [2, 2],
      [12, 12],
      [-2, -2]
    ])
    expect({ width: clip.width, height: clip.height }).toEqual({
      width: CARD.width + 20,
      height: CARD.height + 20
    })
    expectColor(clip.colors[0], [255, 255, 255])
    expectColor(clip.colors[1], [0, 170, 0])
    expectColor(clip.colors[2], [255, 255, 255])
  })

  test("余白の上限は 50px で、ページの端を越えるときは端で止まる。縦に長い要素も余白込みでつなぐ", async ({
    context,
    extensionId,
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    // 上限（50px）を超える値は、入力欄を離れたときに 50 にそろえる
    const options = await context.newPage()
    await options.goto(`chrome-extension://${extensionId}/options.html`)
    await options.locator("#pickPadding").fill("999")
    await options.locator("#pickPadding").blur()
    await expect(options.locator("#pickPadding")).toHaveValue("50")
    await expect(options.getByText("Settings saved.")).toBeVisible()
    await options.close()

    const target = await openTarget("/element")
    let popup = await openPopup(target)
    await target.bringToFront()
    await startPicking(target, popup)
    await clickElement(target, ".inner", ["ArrowUp"])
    await target.getByRole("button", { name: "Download", exact: true }).click()
    expect(await waitForCaptureBadge(serviceWorker, popup, target, 60_000)).toBe("OK")
    // カードはページの左から 40px にあるので、左の余白は 40px で止まる（上は 70px あるので 50px 広がる）
    expect(readPngSize(await waitForCompletedDownload(serviceWorker))).toEqual({
      width: 40 + CARD.width + 50,
      height: 50 + CARD.height + 50
    })

    await setPickPadding(context, extensionId, 15)
    popup = await openPopup(target)
    await target.bringToFront()
    await startPicking(target, popup)
    await clickElement(target, ".tall .top", ["ArrowUp"])
    await target.getByRole("button", { name: "Download", exact: true }).click()
    expect(await waitForCaptureBadge(serviceWorker, popup, target, 60_000)).toBe("OK")
    const size = readPngSize(await waitForCompletedDownload(serviceWorker))
    expect(size.width).toBe(TALL_BOX.width + 30)
    expect(Math.abs(size.height - (TALL_BOX.height + 30))).toBeLessThanOrEqual(2)
  })

  test("スクロール付きの部分を選んだときも、余白の分だけ広げて中身を最後までつなぐ", async ({
    context,
    extensionId,
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    await setPickPadding(context, extensionId, 10)
    const target = await openTarget("/picker")
    const listWidth = await target.evaluate(
      () => document.querySelector<HTMLElement>(".list")!.clientWidth
    )
    const popup = await openPopup(target)
    await target.bringToFront()
    await popup
      .getByRole("button", {
        name: "Capture all of a section that scrolls on its own, such as a list"
      })
      .click()
    await waitForPopupClosed(popup)
    await target.bringToFront()
    const box = (await target.locator(".list").boundingBox())!
    await target.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await target.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await target.getByRole("button", { name: "Download", exact: true }).click()
    expect(await waitForCaptureBadge(serviceWorker, popup, target, 60_000)).toBe("OK")
    const size = readPngSize(await waitForCompletedDownload(serviceWorker))
    expect(size.width).toBe(listWidth + 20)
    expect(Math.abs(size.height - (LIST_CONTENT_HEIGHT + 20))).toBeLessThanOrEqual(4)
  })
})
