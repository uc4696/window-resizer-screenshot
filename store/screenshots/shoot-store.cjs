// ストア用スクリーンショットの素材を撮る（ja / en、2 倍）。
// 使い方: node store/screenshots/shoot-store.cjs <出力フォルダ>
// 出力: picker-<lang>.png（スクロール付きの部分の選択）/ drag-<lang>.png（ドラッグでの範囲の選択）/
//       format-<lang>.png・transfer-<lang>.png（設定画面の保存形式と、書き出し・読み込みの欄）
const path = require("path")
const fs = require("fs")
const { openExtension, eachLang, main } = require("../shoot-common.cjs")
const [OUT] = process.argv.slice(2)

main(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  await eachLang(async (lang) => {
    const app = await openExtension({ lang, deviceScaleFactor: 2 })
    const { target } = app
    /** popup のボタンを押して、ページ上の選択を始める（popup は自分で閉じる）。 */
    const start = async (selector) => {
      const popup = await app.openPopup()
      const closed = popup.waitForEvent("close")
      await popup.locator(selector).click({ noWaitAfter: true }).catch(() => undefined)
      await closed
      await target.bringToFront()
      await target.locator(".banner").waitFor()
    }
    const shot = async (name) => {
      await target.waitForTimeout(400)
      await target.screenshot({ path: path.join(OUT, `${name}-${lang}.png`) })
      await target.keyboard.press("Escape")
    }

    // 1. スクロール付きの部分をクリックで選ぶ（「ページ全体」の行の右端のボタン）
    await start('[data-capture-mode="full-page"] .icon-button:last-child')
    await target.mouse.move(640, 300)
    await target.mouse.click(640, 300)
    await shot("picker")

    // 2. ドラッグで範囲を囲む（数字のカードとグラフの左側。1 つの要素ではない範囲）
    await start(".pick-button")
    await target.mouse.move(214, 130)
    await target.mouse.down()
    await target.mouse.move(806, 472, { steps: 8 })
    await target.mouse.up()
    await shot("drag")

    // 3. 設定画面（PDF を選んだ保存形式の欄と、書き出し・読み込みの欄）
    const options = await app.openOptions()
    const pdf = options.locator('input[name="imageFormat"]').last()
    await pdf.check()
    const section = (loc) => options.locator(".options-section").filter({ has: loc })
    await options.waitForTimeout(300)
    await section(pdf).screenshot({ path: path.join(OUT, `format-${lang}.png`) })
    await section(options.locator('input[type="file"]')).screenshot({
      path: path.join(OUT, `transfer-${lang}.png`)
    })
    await app.close()
  })
})
