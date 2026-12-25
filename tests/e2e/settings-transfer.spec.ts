import { readFileSync } from "node:fs"

import type { Worker } from "@playwright/test"

import { expect, test, type Page } from "./fixtures"

/** 1.1.0 が保存する形（@plasmohq/storage は値を JSON の文字列で持つ）。 */
const STORED_1_1_0 = {
  settings: JSON.stringify({
    captureDirName: "Work",
    storageArea: "local",
    language: "en",
    theme: "dark",
    imageFormat: "jpeg",
    scrollAreaIncludeFrame: true,
    pickPadding: 8,
    keepWindowOnScreen: false,
    customSizeSlots: ["custom-1", "", "", "", ""]
  }),
  "custom-sizes": JSON.stringify([
    { id: "custom-1", label: "Blog", width: 1200, height: 630, mode: "viewport" },
    {
      id: "custom-2",
      label: "Demo",
      width: 900,
      height: 700,
      mode: "window",
      offsetWidth: 14,
      offsetHeight: 7
    }
  ]),
  "preset-offsets": JSON.stringify({
    svga: { window: { offsetWidth: 14, offsetHeight: 7 } }
  }),
  "size-mode": JSON.stringify("viewport"),
  "capture-delay": JSON.stringify(5)
}

const KEYS = Object.keys(STORED_1_1_0)

/** 保存されている値を、JSON を解いた形で読む。 */
async function readStored(serviceWorker: Worker): Promise<Record<string, unknown>> {
  const raw = await serviceWorker.evaluate((keys) => chrome.storage.local.get(keys), KEYS)
  return Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [key, JSON.parse(value as string)])
  )
}

async function openOptions(page: Page, extensionId: string) {
  await page.goto(`chrome-extension://${extensionId}/options.html`)
  await expect(page.locator("#transfer")).toBeVisible()
}

/** ［書き出す］を押し、ファイルの名前と中身を返す。 */
async function exportSettings(options: Page) {
  const [download] = await Promise.all([
    options.waitForEvent("download"),
    options.locator("#transfer").getByRole("button", { name: "Export" }).click()
  ])
  await expect(options.getByText("Exported to your Downloads folder.")).toBeVisible()
  return {
    name: download.suggestedFilename(),
    text: readFileSync(await download.path(), "utf8")
  }
}

async function chooseFile(options: Page, text: string) {
  await options.locator('#transfer input[type="file"]').setInputFiles({
    name: "settings.json",
    mimeType: "application/json",
    buffer: Buffer.from(text)
  })
}

test.describe("設定の書き出し・読み込み", () => {
  test("1.1.0 の設定を書き出し、初期化したあとに読み込むと、すべて元に戻る", async ({
    context,
    extensionId,
    serviceWorker
  }) => {
    await serviceWorker.evaluate((items) => chrome.storage.local.set(items), STORED_1_1_0)
    const options = await context.newPage()
    const dialogs: string[] = []
    options.on("dialog", (dialog) => {
      dialogs.push(dialog.message())
      void dialog.accept()
    })
    await openOptions(options, extensionId)
    const before = await readStored(serviceWorker)

    const file = await exportSettings(options)
    expect(file.name).toMatch(/^window-viewport-resizer-settings_\d{8}\.json$/)
    expect(file.text).not.toMatch(/reviewPrompt|installedAt|storageArea/)

    await options.getByRole("button", { name: "Reset settings" }).click()
    await expect(options.getByText("Settings have been reset.")).toBeVisible()
    await expect(options.locator("#captureDirName")).toHaveValue("Captures")

    await chooseFile(options, file.text)
    await expect(options.getByText("Settings have been imported.")).toBeVisible()
    expect(dialogs[1]).toContain("settings.json")
    expect(dialogs[1]).toContain("Custom sizes: 0 -> 2")
    expect(dialogs[1]).toContain("Presets with an offset: 0 -> 1")
    expect(await readStored(serviceWorker)).toEqual(before)

    // 画面にもすぐ反映される
    await expect(options.locator("#captureDirName")).toHaveValue("Work")
    await expect(options.locator("#pickPadding")).toHaveValue("8")
    await expect(options.locator("#theme")).toHaveValue("dark")
    await expect(options.locator("html")).toHaveAttribute("data-theme", "dark")
    await expect(
      options
        .locator(".offset-preset-item", { hasText: "SVGA (800×600)" })
        .getByPlaceholder("Width offset")
        .first()
    ).toHaveValue("14")
    await expect(
      options.locator('[data-command="resize-custom-1"] .shortcut-slot-select')
    ).toHaveValue("custom-1")
  })

  test("確認でキャンセルすると、何も変わらない", async ({
    context,
    extensionId,
    serviceWorker
  }) => {
    await serviceWorker.evaluate((items) => chrome.storage.local.set(items), STORED_1_1_0)
    const options = await context.newPage()
    let asked = 0
    options.on("dialog", (dialog) => {
      asked++
      void dialog.dismiss()
    })
    await openOptions(options, extensionId)
    const before = await readStored(serviceWorker)
    const file = JSON.parse((await exportSettings(options)).text)
    file.customSizes = []
    await chooseFile(options, JSON.stringify(file))
    await expect.poll(() => asked).toBe(1)
    await expect(options.locator(".transfer-result")).toHaveCount(0)
    expect(await readStored(serviceWorker)).toEqual(before)
  })

  test("壊れたファイル・知らない版・範囲外の値は、確認を出さずにエラーを出し、今の設定を変えない", async ({
    context,
    extensionId,
    serviceWorker
  }) => {
    await serviceWorker.evaluate((items) => chrome.storage.local.set(items), STORED_1_1_0)
    const options = await context.newPage()
    let asked = 0
    options.on("dialog", (dialog) => {
      asked++
      void dialog.accept()
    })
    await openOptions(options, extensionId)
    const before = await readStored(serviceWorker)
    const { text } = await exportSettings(options)
    const alert = options.locator("#transfer").getByRole("alert")

    await chooseFile(options, text.slice(0, 100))
    await expect(alert).toContainText("not a settings file")
    await chooseFile(options, text.replace('"formatVersion": 1', '"formatVersion": 99'))
    await expect(alert).toContainText("does not support")
    await chooseFile(options, text.replace('"width": 1200', '"width": 10'))
    await expect(alert).toContainText("customSizes[0].width")
    expect(asked).toBe(0)
    expect(await readStored(serviceWorker)).toEqual(before)
  })

  test("sync に入りきらないカスタムサイズは、エラーを出して今の設定を変えない", async ({
    context,
    extensionId,
    serviceWorker
  }) => {
    const settings = JSON.stringify({
      ...JSON.parse(STORED_1_1_0.settings),
      storageArea: "sync"
    })
    await serviceWorker.evaluate(
      async ({ items, sizes }) => {
        await chrome.storage.local.set(items)
        await chrome.storage.sync.set({ "custom-sizes": sizes })
      },
      { items: { ...STORED_1_1_0, settings }, sizes: STORED_1_1_0["custom-sizes"] }
    )
    const options = await context.newPage()
    const dialogs: string[] = []
    options.on("dialog", (dialog) => {
      dialogs.push(dialog.message())
      void dialog.accept()
    })
    await openOptions(options, extensionId)
    const before = await readStored(serviceWorker)
    const file = JSON.parse((await exportSettings(options)).text)
    file.settings.theme = "light"
    file.customSizes = Array.from({ length: 200 }, (_, i) => ({
      id: `many-${i}`,
      label: `Size ${i}`,
      width: 800,
      height: 600,
      mode: "window"
    }))
    await chooseFile(options, JSON.stringify(file))
    await expect(options.locator("#transfer").getByRole("alert")).toContainText(
      "Could not import the settings. Nothing was changed."
    )
    expect(dialogs[0]).toContain("saved to sync")
    expect(await readStored(serviceWorker)).toEqual(before)
    const synced = await serviceWorker.evaluate(() =>
      chrome.storage.sync.get("custom-sizes")
    )
    expect(synced["custom-sizes"]).toBe(STORED_1_1_0["custom-sizes"])
  })

  test("［読み込む］はキーボードでも押せて、ファイルの選択が開く", async ({
    context,
    extensionId
  }) => {
    const options = await context.newPage()
    await openOptions(options, extensionId)
    await options.locator("#transfer").getByRole("button", { name: "Export" }).focus()
    await options.keyboard.press("Tab")
    const [chooser] = await Promise.all([
      options.waitForEvent("filechooser"),
      options.keyboard.press("Enter")
    ])
    expect(chooser.isMultiple()).toBe(false)
  })

  test("オフセットの入力欄の薄い文字が、日英とも右端で切れない", async ({
    context,
    extensionId
  }) => {
    const options = await context.newPage()
    await openOptions(options, extensionId)
    for (const language of ["en", "ja"]) {
      await options.locator("#language").selectOption(language)
      await expect(options.locator("#language")).toHaveValue(language)
      const spare = await options
        .locator(".offset-preset-row .wh-input")
        .evaluateAll((inputs) =>
          (inputs as HTMLInputElement[]).map((input) => {
            const style = getComputedStyle(input)
            const ctx = document.createElement("canvas").getContext("2d")!
            ctx.font = `${style.fontSize} ${style.fontFamily}`
            // number の入力欄は、右に増減のボタンの分（約 16px）を取る
            const room =
              input.clientWidth -
              parseFloat(style.paddingLeft) -
              parseFloat(style.paddingRight) -
              16
            return room - ctx.measureText(input.placeholder).width
          })
        )
      expect(spare.length).toBeGreaterThan(0)
      expect(Math.min(...spare)).toBeGreaterThanOrEqual(0)
    }
  })
})
