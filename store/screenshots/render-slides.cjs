// ストア用スクリーンショット（1280×800、5枚、日英）を書き出す。
// <作業フォルダ> には shoot-store.cjs の出力と、LP の図解（wvr-diagram-window.png / wvr-diagram-viewport.png）を置いておく。
// 使い方: node store/screenshots/render-slides.cjs <作業フォルダ> <出力フォルダ>
// 出力: screenshot-<番号>.<lang>.png（確認用の @2x は <作業フォルダ> に出す）
const path = require("path")
const fs = require("fs")
const { pathToFileURL } = require("url")
const { ROOT, launchBrowser, eachLang, main } = require("../shoot-common.cjs")
const [WORK, OUT] = process.argv.slice(2)

main(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  fs.copyFileSync(path.join(__dirname, "slides.html"), path.join(WORK, "slides.html"))
  fs.copyFileSync(path.join(ROOT, "assets/icon128.png"), path.join(WORK, "icon128.png"))
  for (const name of ["wvr-step-2.png", "wvr-step-2-en.png"]) {
    fs.copyFileSync(path.join(ROOT, "store/lp/images", name), path.join(WORK, name))
  }
  const b = await launchBrowser()
  await eachLang(async (lang) => {
    for (let n = 1; n <= 5; n++) {
      for (const dsf of [1, 2]) {
        const p = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: dsf })
        await p.goto(pathToFileURL(path.join(WORK, "slides.html")).href + `?n=${n}&lang=${lang}`)
        await p.waitForTimeout(500)
        const name = `screenshot-${n}.${lang}.png`
        await p.screenshot({ path: dsf === 1 ? path.join(OUT, name) : path.join(WORK, `@2x-${name}`) })
        await p.close()
      }
    }
  })
  await b.close()
})
