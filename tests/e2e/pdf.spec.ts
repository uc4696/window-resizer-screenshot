import { copyFileSync } from "node:fs"

import type { BrowserContext, Worker } from "@playwright/test"

import { expect, test, type Page } from "./fixtures"
import {
  clickClosingPopup,
  getDownloadRequests,
  readPdf,
  recordDownloadRequests,
  selectImageFormat,
  waitForCaptureBadge,
  waitForCompletedDownload,
  waitForPopupClosed
} from "./helpers"
import {
  CARD,
  LIST_CONTENT_HEIGHT,
  LONG_PAGE_TOTAL_HEIGHT,
  TALL_BOX
} from "./test-server"

async function choosePdf(context: BrowserContext, extensionId: string) {
  const options = await context.newPage()
  await options.goto(`chrome-extension://${extensionId}/options.html`)
  await selectImageFormat(options, "PDF")
  await options.reload()
  await expect(options.getByRole("radio", { name: "PDF", exact: true })).toBeChecked()
  await options.close()
}

/** 保存を待って PDF を読む。PDF_OUT を指定すると、ほかのツールで開いて確かめられるように複製する。 */
async function savedPdf(worker: Worker, popup: Page, target: Page, name: string) {
  expect(await waitForCaptureBadge(worker, popup, target, 60_000)).toBe("OK")
  expect((await getDownloadRequests(worker)).at(-1)).toMatch(
    /^Captures\/screenshot_\d{8}_\d{6}\.pdf$/
  )
  const file = await waitForCompletedDownload(worker)
  if (process.env.PDF_OUT) copyFileSync(file, `${process.env.PDF_OUT}/${name}.pdf`)
  const pages = readPdf(file)
  for (const page of pages) {
    expect(page.ptWidth).toBeCloseTo(page.width * 0.75, 2)
    expect(page.ptHeight).toBeCloseTo(page.height * 0.75, 2)
    expect(page.ptHeight).toBeLessThanOrEqual(14400)
  }
  return pages
}

test.describe("PDF で保存", () => {
  test.beforeEach(async ({ context, extensionId, serviceWorker }) => {
    await choosePdf(context, extensionId)
    await recordDownloadRequests(serviceWorker)
  })

  test("表示部分: 描画エリアと同じ大きさの 1 ページになる", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    const target = await openTarget("/element")
    const popup = await openPopup(target)
    await target.bringToFront()
    await clickClosingPopup(
      popup.getByRole("button", { name: "Download screenshot of visible area" })
    )
    const [page, ...rest] = await savedPdf(serviceWorker, popup, target, "visible")
    expect(rest).toHaveLength(0)
    expect({ width: page.width, height: page.height }).toEqual(
      await target.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    )
    // 固定ヘッダー（#333）・背景・カード（#0a0）の色がそのまま入っている（劣化なし）
    expect(page.colorAt(600, 10)).toEqual([0x33, 0x33, 0x33])
    expect(page.colorAt(10, 100)).toEqual([255, 255, 255])
    expect(page.colorAt(45, 75)).toEqual([0, 0xaa, 0])
  })

  test("ページ全体: つないだ画像が 1 枚の長いページになる", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    const target = await openTarget("/long")
    const popup = await openPopup(target)
    await target.bringToFront()
    await clickClosingPopup(
      popup.getByRole("button", { name: "Download screenshot of full page" })
    )
    const pages = await savedPdf(serviceWorker, popup, target, "full-page")
    expect(pages).toHaveLength(1)
    expect(Math.abs(pages[0].height - LONG_PAGE_TOTAL_HEIGHT)).toBeLessThanOrEqual(2)
  })

  test("上限を超える長いページは、続きの位置で分割される", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    const target = await openTarget("/long")
    const HEIGHT = 20_000
    // 100px ごとに色が変わる帯（赤の値が帯の番号）にして、分かれ目の続き具合を調べる
    await target.evaluate((height) => {
      document.body.innerHTML = ""
      document.body.style.background = "#fff"
      for (let i = 0; i < height / 100; i++) {
        const band = document.createElement("div")
        band.style.cssText = `height:100px;background:rgb(${i},${255 - i},128)`
        document.body.appendChild(band)
      }
    }, HEIGHT)
    const popup = await openPopup(target)
    await target.bringToFront()
    await clickClosingPopup(
      popup.getByRole("button", { name: "Download screenshot of full page" })
    )
    const pages = await savedPdf(serviceWorker, popup, target, "split")
    expect(pages.map((page) => page.height)).toEqual([HEIGHT / 2, HEIGHT / 2])
    expect(pages[0].colorAt(20, 5)[0]).toBe(0)
    expect(pages[0].colorAt(20, HEIGHT / 2 - 5)[0]).toBe(99)
    expect(pages[1].colorAt(20, 5)[0]).toBe(100)
    expect(pages[1].colorAt(20, HEIGHT / 2 - 5)[0]).toBe(199)
  })

  // Chrome の撮影の回数の制限（毎秒 2 回）に当たらないよう、1 回ずつ別のテストにする
  const partCases: {
    name: string
    file: string
    choose: (target: Page) => Promise<void>
    size: { width: number; height: number }
    /** 左下の色。 */
    color: number[]
  }[] = [
    {
      name: "要素",
      file: "element",
      choose: (target) => target.mouse.click(300, 250),
      size: CARD,
      color: [0, 0xaa, 0]
    },
    {
      name: "画面より縦に長い要素",
      file: "tall-element",
      choose: async (target) => {
        await target.mouse.move(300, 400)
        await target.keyboard.press("ArrowUp")
        await target.mouse.click(300, 400)
      },
      size: TALL_BOX,
      color: [0, 0, 0xcc]
    },
    {
      name: "ドラッグした範囲",
      file: "region",
      choose: async (target) => {
        await target.mouse.move(40, 70)
        await target.mouse.down()
        await target.mouse.move(140, 120, { steps: 3 })
        await target.mouse.up()
      },
      size: { width: 100, height: 50 },
      color: [0, 0xaa, 0]
    }
  ]
  for (const { name, file, choose, size, color } of partCases) {
    test(`ページの一部（${name}）: その大きさの 1 ページになる`, async ({
      openTarget,
      openPopup,
      serviceWorker
    }) => {
      const target = await openTarget("/element")
      const popup = await openPopup(target)
      await clickClosingPopup(popup.locator(".pick-button"))
      await waitForPopupClosed(popup)
      await target.bringToFront()
      await expect(target.locator(".banner")).toBeVisible()
      await choose(target)
      await target.getByRole("button", { name: "Download", exact: true }).click()
      const pages = await savedPdf(serviceWorker, popup, target, file)
      expect(pages).toHaveLength(1)
      expect(pages[0].width).toBe(size.width)
      expect(Math.abs(pages[0].height - size.height)).toBeLessThanOrEqual(2)
      expect(pages[0].colorAt(5, pages[0].height - 5)).toEqual(color)
    })
  }

  test("スクロール付きの部分: 中身の全体が 1 ページになる", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    const target = await openTarget("/picker")
    const popup = await openPopup(target)
    await clickClosingPopup(
      popup.getByRole("button", {
        name: "Capture all of a section that scrolls on its own, such as a list"
      })
    )
    await waitForPopupClosed(popup)
    await target.bringToFront()
    const box = (await target.locator(".list").boundingBox())!
    await target.mouse.move(box.x + 50, box.y + 50)
    await target.mouse.click(box.x + 50, box.y + 50)
    await target.getByRole("button", { name: "Download", exact: true }).click()
    const pages = await savedPdf(serviceWorker, popup, target, "scroll-area")
    expect(pages).toHaveLength(1)
    expect(Math.abs(pages[0].height - LIST_CONTENT_HEIGHT)).toBeLessThanOrEqual(4)
  })

  test("タイマーでも PDF で保存され、コピーは PNG のまま", async ({
    context,
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"])
    const target = await openTarget("/")
    let popup = await openPopup(target)
    await popup.bringToFront()
    await popup
      .getByRole("button", { name: "Copy screenshot of visible area to clipboard" })
      .click()
    await waitForPopupClosed(popup)
    await target.bringToFront()
    const types = await target.evaluate(async () =>
      (await navigator.clipboard.read()).flatMap((item) => [...item.types])
    )
    expect(types).toEqual(["image/png"])
    expect(await getDownloadRequests(serviceWorker)).toEqual([])

    popup = await openPopup(target)
    await popup.locator(".delay-select").selectOption("3")
    await target.bringToFront()
    await clickClosingPopup(
      popup.getByRole("button", { name: "Download screenshot of visible area" })
    )
    expect(await savedPdf(serviceWorker, popup, target, "timer")).toHaveLength(1)
  })
})
