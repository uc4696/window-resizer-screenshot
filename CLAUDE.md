# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 言語

- コード内コメント、README、コミットメッセージ、PR・Issue の文面はすべて日本語で書く。
- ブランチ名だけは英語（`feature/...` / `fix/...` / `test/...`）。

## Git 運用

- セッション開始時は `git status` と `git log -n 5 --oneline` で現在のブランチと文脈を確認する。
- `main` 上でコード変更を頼まれたら、書き換える前に新しいブランチを作るか確認する。勝手に `main` や無関係なブランチへ切り替えない。
- 変更は PR 経由で `main` にマージする運用。ただし CLAUDE.md などの開発用ドキュメントの整理は、履歴を公開する意味が薄いので `main` で直接行う。

## コマンドと注意点

- Windows + npm 11 以降ではネイティブモジュールのインストールスクリプトがブロックされ、`plasmo build` が `Bindings not found.` で失敗する。`npm install` の後は毎回 `npm rebuild` を実行する。
- 型チェック: `npx tsc --noEmit`（i18n の `messages.ja.ts` は `messages.en.ts` と同じキーを型で必須にしているので、文言の追加漏れもここで検出される）。
- 単体テスト: `npm test`（`tests/unit/*.test.mjs`。node の型除去で `src/` の `.ts` を直接読むので、対象のファイルは `~lib` などの別名を import しない）。
- E2E はふだん `npm run test:e2e:wsl`（WSL2 と xvfb。画面を止めない）。Windows の `npm run test:e2e` はリリース前の確認と Windows 固有の問題を疑うときだけ。引数・必要なもの・ブラウザの取得は [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。
- 整形は Prettier（`printWidth` 90・セミコロンなし・ダブルクォート・末尾カンマなし・2スペース）。全体は `npm run format`。Markdown は README の表を崩さないよう対象外。Lint は `npm run lint`（ESLint flat config: `eslint.config.mjs`）。
- `.plasmo/` と `build/` は生成物なので編集しない。
- Plasmo のエントリファイル（`popup.tsx` / `options.tsx` / `background.ts`）は `src/` 配下に置く（`~*` → `./src/*`）。`assets/` はルートのまま。

## 実装上の注意

- 権限（`package.json` の `manifest.permissions`）は最小限に保つ。現在は `activeTab` / `storage` / `downloads` / `scripting` のみで、`host_permissions`・`tabs`・`clipboardWrite` は意図的に使っていない。追加が必要なら事前に相談する。E2E はビルド成果物の複製に `host_permissions` を足して読み込んでいるだけで、配布物は変更しない。
- Manifest V3 の現行仕様に沿い、非推奨 API や古いライブラリを持ち込まない。API キー等をハードコードしない。
- 絵文字はビルドで壊れるため、ソースに直書きせず `String.fromCodePoint` を使う（i18n 辞書内は `\uXXXX` 表記になっても可）。
- UI 文言は `en` / `ja` の両方の辞書に追加し、`t()` / `useI18n()` 経由で使う。拡張機能名・説明は `assets/_locales/{en,ja}/messages.json`。

## 機能別の仕様

正本は [docs/SPECIFICATION.md](docs/SPECIFICATION.md)。機能・画面を直す前に該当項目を読み（全体は読まず、見出し語で探す）、新機能の追加や仕様変更をしたら更新・追記する。人の判断と実機で確かめた制約が書いてあるので、読まずに変えない。

項目: ページ全体の撮影 / 拡大中のページ全体の撮影 / 範囲を選んで撮影 / ページの一部（要素）を選んで撮影 / ドラッグで範囲を選んで撮影 / 保存形式 / PDF で保存 / 保存（ダウンロード） / クリップボード / キーボードショートカット / はみ出し防止 / 遅延撮影タイマー / SNS 共有 / アイコン / サイズ基準の記憶 / popup のレイアウト / テーマ / 設定画面の保存 / 設定の書き出し・読み込み / ビューポートと画像のサイズ / 拡大縮小されたページのリサイズ / 評価のお願い / ツールバーアイコンの色 / ポップアップの高さ

## バージョン・リリース

- 作業中は `package.json` の `version` を変更しない。全実装と確認が終わり、完了を報告する直前に1回だけ上げる（バグ修正・微調整は PATCH、機能追加は MINOR、全面刷新・権限の大幅変更は MAJOR）。
- 1.0.0 で正式版になった（2026-11-06）。ZIP 名とタグは `-beta.<n>` なし。
- `version` は必ず3桁の整数（`MAJOR.MINOR.PATCH`）。プレリリース表記や4桁は Plasmo のビルドエラーになるので禁止。ベータ版であることは ZIP 名・README・Git タグで表す（`window-resizer-screenshot-v0.2.1-beta.2.zip`）。
- ドキュメントのみの変更ではバージョン更新もビルドも不要。
- リリース後のストア更新と LP 更新は `/publish` で行う。ストア掲載の資料（説明文・プライバシー・画像）と LP の本文（`store/lp/page.{ja,en}.html`）の正本は `store/`。
- LP（うしブロの固定ページ 10268／10273）を本番で直すときだけは、このリポジトリの外の `F:\claude\sdm\sites\www` のスクリプトとルールを使い、作業ログもそちらに残す（2026-10-31 ユーザーの指示）。それ以外で親フォルダや他のリポジトリには触れない。

## README

- `README.md` と `README.en.md` は常に両方を同じ内容で更新する。公開向けの文書なので、進捗ログや ToDo を書かない。
- 構成と順序を崩さない: 概要 → バグ報告（GitHub Issues へのリンク）→ 技術スタック/ディレクトリ構成 → インストール・開発手順 → 仕様と制約事項 → Changelog（表形式、最新を最上部に追記）→ ライセンス（商用利用・再配布・転売の禁止、個人利用は自由）。
- 最下部の「開発を応援する」（英語版は Support development）セクションと `.github/funding.yml` は維持する。
