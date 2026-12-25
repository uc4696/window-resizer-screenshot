// プロモタイル用のポップアップを撮る（ja / en、3 倍）。
// 使い方: node store/promo/shoot.cjs <作業フォルダ>
// 出力: popup-<lang>.png
const path = require("path")
const fs = require("fs")
const { openExtension, setSizes, eachLang, main } = require("../shoot-common.cjs")
const [OUT] = process.argv.slice(2)

main(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  await eachLang(async (lang) => {
    const app = await openExtension({ lang, deviceScaleFactor: 3 })
    const p = await app.openPopup()
    await p.locator(".mode-button").nth(1).click()
    await p.mouse.move(0, 0)
    await p.waitForTimeout(300)
    await p.evaluate(setSizes, ["1936x1175", "1920x1080"])
    await p.waitForTimeout(200)
    await p.locator(".popup-root").screenshot({ path: path.join(OUT, `popup-${lang}.png`) })
    await app.close()
  })
})
