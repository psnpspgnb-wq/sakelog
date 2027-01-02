# SAKElog 再監査レポート（2027-01-02）

## 監査対象・前提

- Repository: https://github.com/psnpspgnb-wq/sakelog
- 対象ブランチ: `main`
- 対象コミット: `3f0863dffa733d8588b334353bfd01e085dfd20c`
- バージョン: v1.15.0
- 監査方法: GitHub上の現行ソース、README/GUIDE/CHANGELOG、既存Issueを確認した静的コードレビュー。
- **未実施:** iOS/Android実機テスト、ブラウザでの障害注入、通信ログ取得、負荷試験、CI実行。したがって、実機での再現・修正完了を意味しない。

## 総合判定

v1.15.0では、XSS対策、Service Workerのキャッシュ整理、IndexedDBの差分更新、カメラ処理、位置情報APIのタイムアウトなど、前回指摘への改善が確認できる。一方、保存失敗時の成功誤表示と復元優先順位にはデータ保全上の重大な問題が残る。新機能より先にP0の保存経路を修正し、障害注入テストで保証すること。

## 指摘一覧

| 優先度 | Issue | 指摘 | 状態・判断 |
|---|---:|---|---|
| P0 | #20 | IndexedDB失敗時に退避保存へフォールバックしても成功扱いとなり、次回起動で古いIndexedDBが優先される可能性。保存呼び出し元も完了を待たず成功表示する。 | 最優先で修正 |
| P1 | #14 | JSONインポートに件数・各フィールド長・座標範囲・実在日付・日時・スキーマ検証の不足。 | XSS改善とは別に対応 |
| P1 | #15 | 差分DB書き込みは改善したが、保存ごとに全記録・全画像データをJSON複製・比較する処理が残る。 | 大量データ性能を測定 |
| P1 | #21 | GPS座標をOverpass/Nominatimへ送信し、Gemini解析では写真をGoogle APIへ送信する。端末内保存という説明だけでは外部送信の実態が伝わらない。 | 実行前説明・代替手段を整備 |
| P1 | #16 | popstateによる戻る操作制御が見当たらない。主要固定UIのsafe-area対応、HEIC、権限・カメラ復帰は実機検証が必要。 | iOS/Android実機テスト |
| P2 | #17 | meta theme-colorとmanifest theme_colorの不一致。テーマ切替時のブラウザUI色同期、モーダルのARIA/フォーカス管理、キーボード操作性に改善余地。 | UIの一貫性とa11y改善 |

## 詳細・根拠

### 1. P0 — 保存成功の誤表示／復元データ不整合（Issue #20）

確認箇所（main v1.15.0 の `index.html`）:
- `saveLogsToLocalStorage()`（約1829行）
- `loadFromStorage()`（約1805〜1820行）
- `importBackupJson()`（約3204行以降）
- `saveRecord()`（約4204行以降）

確認した制御フロー:
1. IndexedDB書き込み失敗をcatchし、localStorageへの退避を試みる。
2. 退避が成功／失敗しても、保存関数が呼び出し元へ失敗を伝えない経路がある。
3. IndexedDBに古いレコードが1件以上残ると、起動時にIndexedDBを採用して早期returnし、localStorage側の新しい退避データを採用しない可能性がある。
4. `saveRecord()`等が保存完了をawaitせず、成功トーストやモーダル終了へ進む。

影響:
- 利用者が保存済みと認識した新規・編集データが、再起動後に表示されない可能性。
- インポートでも成功表示と永続化結果が一致しない可能性。

必須対応:
- 保存関数はtransaction完了をawaitし、永続化失敗をrejectまたは明示的な結果として呼び出し元へ返す。
- 成功トースト／モーダル終了は永続化確認後にのみ行う。
- フォールバックを残す場合は、保存先・世代番号／更新日時・起動時復元優先順位を設計し直す。古いDBが新しい退避データを上書きしないこと。
- 失敗時は入力状態を保持し、再試行・バックアップ導線を提示する。
- `navigator.storage.persist()`のboolean結果を確認し、拒否時の意味を案内する。

受け入れテスト:
- IndexedDB transaction abort
- QuotaExceededError
- IndexedDB利用不可
- 既存DBに古いデータがある状態で新規作成・編集・インポート・削除
- 各ケースで成功誤表示がなく、再起動後に最新データが復元されること。

### 2. P1 — インポート検証（Issue #14）

`importBackupJson()`では50MBのファイルサイズ制限やnormalize処理がある一方、次の検証が不足している:
- records配列の最大件数
- `brewery`、`spec`、`place`、`shopPlace`、`memo`、`aiNotes`、`kana`等の文字列長
- 緯度±90、経度±180の範囲と座標ペアの整合性
- `YYYY-MM-DD`形式だけでなく実在する暦日か
- `createdAt`／`updatedAt`の型と日時妥当性
- アプリ識別子・schemaVersion等の形式

対応:
- フィールドごとの型・長さ・数値範囲・日付・件数上限を定義。
- 不正データを拒否／スキップした件数と理由を利用者に表示。
- 大量データ時のメモリとUI応答性をテスト。
- 既存データを壊さないトランザクション設計とする。

### 3. P1 — 保存性能（Issue #15）

IndexedDBの更新は差分化されているが、保存処理で全記録をJSON.stringify/parseし、写真データも含む全体走査・複製を行う処理が残る。

対応:
- 単件追加・編集・削除は変更対象レコードのみをキューに渡す。
- インポート等の一括操作は変更分のみを単一transactionで処理。
- 数百件の写真付きデータでメモリピーク、操作応答時間、連続保存の順序を計測。

### 4. P1 — 外部通信とプライバシー（Issue #21）

現行コードで確認した通信:
- 現在地検索: `fetchPlaceCandidates(lat, lng, kind)`からOverpass APIへ座標を含むPOST。候補がない場合、`detectCurrentPlace()`からNominatim reverse APIへ座標を送信。
- Geminiラベル解析: `buildParts()`から画像base64をGemini APIの`inlineData`として送信。
- 端末内OCRはGemini画像送信とは異なる処理。

対応:
- 実行前に送信先・送信項目・目的を表示し、利用者の明示的な操作で開始。
- AI解析では写真がGoogleへ送信されることを説明。
- 現在地検索では座標がOpenStreetMap系サービスへ送信されることを説明。
- 拒否時も手入力／端末内OCRで記録できる導線を維持。
- README/GUIDEの「端末内保存」説明と外部通信説明を併記。
- 実機通信ログと各サービスの利用条件を確認。

### 5. P1 — iOS/Android操作（Issue #16）

静的コードで未確認または実機依存の項目:
- `popstate`連動の戻る操作による最前面シート／モーダル終了。
- `viewport-fit=cover`に対する主要固定UIのsafe-area inset。
- HEIC、EXIF欠落・破損画像。
- カメラ権限拒否、バックグラウンド復帰、フォルダ権限再取得。
- iOS Safari／ホーム画面PWA、Android Chrome／インストールPWAの差。

対応:
- iPhoneとAndroid実機で、画面幅・アドレスバー伸縮・ノッチ／ホームインジケータ・戻る操作をテスト。
- 端末・OS・ブラウザ・再現手順・結果をIssueまたはPRへ記録。

### 6. P2 — UI・アクセシビリティ（Issue #17）

確認事項:
- `index.html`のmeta theme-colorは`#FFFFFF`、`manifest.webmanifest`のtheme_colorは`#F7F5F0`で不一致。
- `applyTheme()`はHTMLのdark classを切り替えるが、ブラウザUIのtheme-colorを動的に同期していない。
- モーダルにrole=dialog／aria-modal、フォーカス移動・フォーカストラップ・Escape閉じ等の実装が確認できない。
- クリック領域の一部はbutton等のキーボード操作可能な要素への置換が望ましい。

対応:
- ライト／ダーク／端末追従の各モードでブラウザUI色を同期。
- VoiceOver、TalkBack、キーボード操作でモーダルの読み上げ・フォーカス・閉じ操作を検証。
- 既存の「蔵の白」デザイン、余白、写真主役、落ち着いた配色を壊さず改善。

## 改善を確認した項目

- `normalizeRecord()`でID形式を制限。
- 写真data URLのMIMEとサイズを制限。
- HTML描画箇所でユーザー入力と画像srcのescapeを追加。
- Service Workerのフォントキャッシュ分離、定期再取得の削除。
- OCR関連アセットのキャッシュ方針を整理。
- Nominatim／Overpass等を通常キャッシュ対象から除外。
- IndexedDBの全件clear/putを通常更新で行わない差分処理へ変更。
- カメラ解像度ヒント、play処理、バックグラウンド時のカメラ終了を追加。
- 位置情報APIのタイムアウト、手入力時の古い座標クリア。
- 一部のTailwindクラス・サンプルデータ削除確認などを改善。

これらはコード上の改善確認であり、実機・負荷・障害注入試験の合格を意味しない。

## 他AI／実装担当への作業指示

1. まずIssue #20を修正し、障害注入テストを追加する。保存成功表示とtransaction完了を一致させる。
2. #14、#21、#16を並行して設計・実装可能だが、Issueごとに独立したPRと受け入れ条件を持つ。
3. 既存機能・既存データ・オフライン利用を削除または弱体化させない。
4. Google Drive同期は現時点で実装済みと扱わない。IndexedDBをローカルのオフライン作業データとして維持し、Drive連携は明示的なオプトイン設計とする。
5. UI変更は「蔵の白」の日本的モダン、余白、写真主役、読みやすさ、片手操作という既存方針を維持する。
6. 実機未検証項目を完了扱いにしない。テスト結果・端末情報・ログをPRへ添付する。
7. 変更前にバックアップを確認し、データ移行・復旧・ロールバック手順を明記する。

## 関連Issue

- #14: https://github.com/psnpspgnb-wq/sakelog/issues/14
- #15: https://github.com/psnpspgnb-wq/sakelog/issues/15
- #16: https://github.com/psnpspgnb-wq/sakelog/issues/16
- #17: https://github.com/psnpspgnb-wq/sakelog/issues/17
- #20: https://github.com/psnpspgnb-wq/sakelog/issues/20
- #21: https://github.com/psnpspgnb-wq/sakelog/issues/21
- #23: https://github.com/psnpspgnb-wq/sakelog/issues/23
- #25: https://github.com/psnpspgnb-wq/sakelog/pull/25

## 監査の結論

現時点の最大リスクは、保存失敗時に成功と表示され、再起動後に新しいデータが復元されない可能性があること。P0の修正とテストを最優先とする。次にインポート検証・外部送信の説明・実機操作を整備し、その後に性能とアクセシビリティを改善する。
