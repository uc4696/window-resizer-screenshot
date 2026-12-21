import type { Worker } from "@playwright/test"

import { expect, test, type Page } from "./fixtures"
import {
  clickClosingPopup,
  getDownloadRequests,
  recordDownloadRequests,
  waitForPopupClosed
} from "./helpers"

function getBadge(serviceWorker: Worker, target: Page) {
  return serviceWorker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url })
    return chrome.action.getBadgeText({ tabId: tab.id })
  }, target.url())
}

/** バッジの文字が出た順に記録する。 */
async function recordBadges(serviceWorker: Worker) {
  await serviceWorker.evaluate(() => {
    const g = globalThis as unknown as { __badges: string[] }
    g.__badges = []
    const original = chrome.action.setBadgeText.bind(chrome.action)
    chrome.action.setBadgeText = ((details: { text?: string }) => {
      if (details.text) g.__badges.push(details.text)
      return original(details as chrome.action.BadgeTextDetails)
    }) as typeof chrome.action.setBadgeText
  })
}

function getBadges(serviceWorker: Worker) {
  return serviceWorker.evaluate(
    () => (globalThis as unknown as { __badges: string[] }).__badges
  )
}

async function runCommand(serviceWorker: Worker, target: Page, name: string) {
  await target.bringToFront()
  await target.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 200)))
      )
  )
  await serviceWorker.evaluate(
    async ({ name, url }) => {
      const [tab] = await chrome.tabs.query({ url })
      const { __commandListeners } = globalThis as unknown as {
        __commandListeners: ((name: string, tab: chrome.tabs.Tab) => void)[]
      }
      __commandListeners.forEach((listener) => listener(name, tab))
    },
    { name, url: target.url() }
  )
}

test.describe("遅延撮影タイマー", () => {
  test("popup: 3秒を選んで保存すると popup が閉じ、カウントダウンのあとで保存する", async ({
    openTarget,
    openPopup,
    serviceWorker
  }) => {
    const target = await openTarget("/")
    const popup = await openPopup(target)
    await recordDownloadRequests(serviceWorker)
    await recordBadges(serviceWorker)

    await popup.getByRole("radio", { name: "3s" }).click()
    // タイマーではコピーと範囲選択を使えない
    const visible = popup.locator('.capture-row[data-capture-mode="visible"]')
    await expect(visible.getByRole("button", { name: /Copy/ })).toBeDisabled()
    await expect(
      popup.getByRole("button", {
        name: "Capture all of a section that scrolls on its own, such as a list"
      })
    ).toBeDisabled()

    await target.bringToFront()
    await clickClosingPopup(visible.getByRole("button", { name: /Download/ }))
    await waitForPopupClosed(popup)
    await target.bringToFront()

    await expect.poll(() => getBadge(serviceWorker, target)).toMatch(/^[123]$/)
    expect(await getDownloadRequests(serviceWorker)).toEqual([])
    await expect
      .poll(() => getDownloadRequests(serviceWorker), { timeout: 8_000 })
      .toEqual([expect.stringMatching(/^Captures\/screenshot_.*\.png$/)])
    await expect.poll(() => getBadge(serviceWorker, target)).toBe("OK")
    expect(await getBadges(serviceWorker)).toEqual(["3", "2", "1", "...", "OK"])
  })

  test("popup: タイマーの選択は開き直しても残り、なしに戻すまで続く", async ({
    openTarget,
    openPopup
  }) => {
    const target = await openTarget("/")
    let popup = await openPopup(target)
    await expect(popup.getByRole("radio", { name: "Off" })).toBeChecked()
    await popup.getByRole("radio", { name: "10s" }).click()
    await popup.close()

    popup = await openPopup(target)
    await expect(popup.getByRole("radio", { name: "10s" })).toBeChecked()
    await popup.getByRole("radio", { name: "Off" }).click()
    await popup.close()

    popup = await openPopup(target)
    await expect(popup.getByRole("radio", { name: "Off" })).toBeChecked()
  })

  test("ショートカット: 3秒待って表示部分を保存する", async ({
    openTarget,
    serviceWorker
  }) => {
    const target = await openTarget("/")
    await recordDownloadRequests(serviceWorker)
    await runCommand(serviceWorker, target, "capture-visible-delay-3")
    await expect.poll(() => getBadge(serviceWorker, target)).toMatch(/^[123]$/)
    await expect
      .poll(() => getDownloadRequests(serviceWorker), { timeout: 8_000 })
      .toHaveLength(1)
  })

  test("待っている間にタブを切り替えると撮らず、! で知らせる", async ({
    openTarget,
    serviceWorker
  }) => {
    const target = await openTarget("/")
    await recordDownloadRequests(serviceWorker)
    await recordBadges(serviceWorker)
    await runCommand(serviceWorker, target, "capture-visible-delay-3")
    const other = await openTarget("/long")
    await other.bringToFront()

    await expect.poll(() => getBadges(serviceWorker), { timeout: 8_000 }).toContain("!")
    expect(await getDownloadRequests(serviceWorker)).toEqual([])
  })

  test("同じタブでもう一度押すと、前のカウントダウンをやめて1枚だけ撮る", async ({
    openTarget,
    serviceWorker
  }) => {
    const target = await openTarget("/")
    await recordDownloadRequests(serviceWorker)
    await runCommand(serviceWorker, target, "capture-visible-delay-3")
    await runCommand(serviceWorker, target, "capture-visible-delay-3")
    await expect
      .poll(() => getDownloadRequests(serviceWorker), { timeout: 8_000 })
      .toHaveLength(1)
    await target.waitForTimeout(1500)
    expect(await getDownloadRequests(serviceWorker)).toHaveLength(1)
  })
})
