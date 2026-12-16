# SAKElog｜一期一会の酒録帳

日本酒のラベルを撮影して、銘柄・蔵元・特定名称・限定ボトル・味わいを手軽に記録・振り返りできる、スマホ専用PWAです。
Android / iPhone 両対応。居酒屋の暗めの席でも片手で使える和モダンUI（ホワイト／ダーク切替）。

- アプリ: https://psnpspgnb-wq.github.io/sakelog/
- 使い方: [GUIDE.md](./GUIDE.md)
- 仕様メモ: [docs/SPEC.md](./docs/SPEC.md)

## 主な機能

- カメラ撮影／アルバム選択（EXIF向き補正・長辺1280pxへ圧縮）
- AIラベル解析（各自のGemini APIキー＋Google Search Groundingで銘柄・蔵元・特徴を自動入力）
- 検索（ひらがな／カタカナ・表記ゆれ吸収）・限定ボトル絞り込み・日付／銘柄／評価ソート・同一銘柄の回数と飲酒履歴
- LINE投稿（整形テキスト＋共有起動）
- 端末内保存（IndexedDB、写真込みで数百件規模）＋JSONバックアップ書き出し／読み込み（統合方式）
- 対応ブラウザでは指定フォルダへ自動保存（File System Access API、ハンドルは再訪時も復元）
- PWA：ホーム画面追加・オフライン起動（Service Worker）

## 構成

| ファイル | 役割 |
|---|---|
| `index.html` | アプリ本体（UI＋ロジック） |
| `manifest.webmanifest` / `sw.js` / `icons/` | PWA（インストール・オフライン） |
| `GUIDE.md` | テスト利用者向け使い方 |
| `docs/SPEC.md` | 仕様・課題メモ |

データは各端末のブラウザ内にのみ保存されます。APIキーも端末内保存で、このリポジトリには含まれません。

## 今後の拡張候補

- AIキーを配布不要にする軽量プロキシ（Cloudflare Workers等）＋利用制限
- Googleドライブ正式連携（OAuth）による複数端末同期
- 銘柄マスタによる名寄せ強化
