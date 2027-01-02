# SAKElog 再監査レポート（2027-01-02 / v1.18.0）

## 1. 監査対象と前提

- 対象リポジトリ: https://github.com/psnpspgnb-wq/sakelog
- 対象ブランチ: `main`
- 対象バージョン: `v1.18.0`
- 対象コミット: `d64a6f550d3ce3f7eaceb9774f6e7cbcf9f9c12c`
- 比較起点: `v1.15.0` / `3f0863dffa733d8588b334353bfd01e085dfd20c`
- 差分: 7 commits。主な追加・変更は #20 保存失敗対応、#23 CI/テスト導入、#16 戻る操作・safe-area/a11y、#22 AI由来表示、#19 詳細画面改善。
- 実施方法: GitHub main のソース・テスト・README/GUIDE/CHANGELOG/SPEC・Issue本文・Actions結果を読み合わせた静的レビュー。
- 未実施: iOS/Android実機操作、Safari/Chromeの実際のストレージ障害注入、通信キャプチャ、実データ数百件での性能計測、VoiceOver/TalkBack/キーボード実機検証、画面スクリーンショット比較。

**注意:** GitHub Actions の最新 push run（run #4）は成功している。ただし、これはリポジトリ内の Node.js + jsdom + fake-indexeddb テストと Service Workerモックテストの成功であり、実ブラウザ・実機の合格を意味しない。

## 2. 総合評価

v1.15.0からv1.18.0までの修正は有意義で、前回の複数指摘はコード上改善している。特に、保存結果を待ってから記録画面を閉じる処理、履歴APIによる戻る操作、ダーク時theme-color更新、Service WorkerのOCRキャッシュ分離、AI由来の記録属性が追加された。

ただし、Issueを一括で閉じる段階ではない。現時点で最も重要な残課題は次のとおり。

1. **P0 / #20:** 通常の記録保存はawait化されたが、JSONインポートは保存Promiseをawaitせず「読み込み完了」を表示する。IndexedDB障害時のlocalStorage退避を含む失敗注入テストも存在しない。
2. **P1 / #14:** 2000件上限、日付の実在性、文字列長の一部、座標範囲などは改善。ただし全フィールド・日時・スキーマ検証は未完了。
3. **P1 / #15:** Service Workerのキャッシュ整理は進展。だが保存ごとに全レコード・全写真のJSON複製と比較Map再構築が残り、性能改善は不完全。
4. **P1 / #21:** READMEには外部送信先が追記されたが、GUIDEの保存説明とAI写真送信の説明が不整合。アプリ内の事前説明・同意導線や外部API利用条件の検証も未完了。
5. **P1 / #22:** レコード単位のsource（ai/manual等）は追加されたが、項目単位の由来・本人確認済み状態を表せない。OCR/一括インポート経路と既存レコード編集時の由来遷移もテスト不足。
6. **P1 / #23:** CIは導入済みで成功。ただし現状のテストはjsdomとService Workerモック中心。E2E、障害注入、実機チェックリスト・実施記録が不足。
7. **P1 / #13・#16:** コード上の改善はあるが、iPhoneホーム画面PWA／Safari、Android Chrome／インストールPWAの実機確認が未実施。
8. **P2 / #17:** theme-color同期、dialog role、Escape/戻る操作などは改善。フォーカス移動・トラップ・復帰、背景操作抑止、div onclick等のキーボード操作は未確認・未完了。また `docs/SPEC.md` が旧プロトタイプ構成（CDN/localStorage）を記述したままで、mainのIndexedDB/PWA/SW構成と乖離。
9. **P2 / #24:** 単一HTMLの段階的分割は未着手。直ちに全面リライトせず、テスト追加後の長期保守課題として維持する。
10. **#18:** Google Drive同期は利用者が将来機能として明示したため、未実装のままFutureとして維持する。現行実装済みと誤認させない。

## 3. Issueごとの判定

| Issue | 現在の状態 | v1.18.0で確認したこと | 監査判定 |
|---|---|---|---|
| #13 iPhoneバックアップ | Open | UI案内・JSON選択のコード変更は既存記録済み | **Open維持**。実機でexport/importと共有シートを確認するまで閉じない |
| #14 セキュリティ/インポート | Open | ID・画像形式/サイズ、HTML escape、50MB/2000件、暦日、文字列一部、座標範囲の検証を確認 | **Open維持**。全フィールド、日時、schemaVersion、座標ペア、悪意あるJSONの試験が不足 |
| #15 SW/性能 | Open | SW v50、OCR cache分離、動的API除外、30秒fetch廃止、IndexedDB差分更新を確認 | **Open維持**。全件JSON複製/Map比較と実測性能、Cache Storage/通信ログが未確認 |
| #16 iOS/Android | Open | popstate、Escape、dialog role、header safe-area、カメラ処理等を確認 | **Open維持**。safe-area対象網羅、HEIC/権限/復帰、実機試験が未完了 |
| #17 UI/a11y | Open | meta theme-colorはmanifestと整合し、applyThemeが動的更新。dialog role/Escapeも追加 | **Open維持・範囲縮小**。focus trap/復帰、全モーダルARIA、非button操作、ガイド乖離を確認 |
| #18 Drive同期 | Open | 実装なし。IndexedDBローカル保存とJSONバックアップは継続 | **Open維持（Future）**。実装Issueと混同しない |
| #19 詳細画面閲覧主役 | Open | v1.18.0で固定編集バーを廃止し、編集/削除を詳細下部へ移動 | **実装は反映済み**。視覚・操作の実画面確認が済めばCompletedで閉じてよい |
| #20 保存信頼性 | Open | saveRecordは保存結果をawaitし、完全失敗時は画面を閉じない。fallbackAt優先の復元処理あり | **P0でOpen維持**。importBackupJsonはawaitなしで成功toast、障害注入テストなし |
| #21 外部送信/プライバシー | Open | READMEにGemini画像/Overpass・Nominatim座標送信を明記。SWはこれらをcacheしない | **Open維持**。GUIDEの説明が矛盾、実行前説明と利用条件/通信ログが不足 |
| #22 AI/OCR由来 | Open | sourceをrecordに保存し、AI味わいを「本人確認前」と表示 | **Open維持・一部対応**。フィールド単位の由来・確認済みフラグ、OCR/bulk/編集遷移の試験不足 |
| #23 テスト/CI | Open | Node 22、GitHub Actions、jsdom/fake-indexeddb、SWモックテストを導入。最新run success | **Open維持・一部対応**。E2E、失敗注入、実機チェックリスト/記録、PRテンプレート不足 |
| #24 モジュール分割 | Open | mainでは未着手 | **Open維持（P2/長期）**。現行機能を維持し小さく分割 |
| #26 v1.15.0再監査引継ぎ | Open | 対象がv1.15.0で古く、今回のv1.18.0監査に置換 | **Superseded**。#27と本レポートへ引継ぎ、旧Issueはクローズ候補 |

### 既にClosedのIssue #1〜#12

全12件の本文・状態を確認。現時点で再オープンが必要と判断できる明確な根拠は見つからない。#1〜#3、#6〜#12は対応コミット/CHANGELOG上の実装と整合する。#4/#5は実環境でのAI速度/OCR精度の再測定までは今回実施していないが、過去のIssue本文に検証制約が明記され、#5にはv1.9.0の比較測定が記録されているため、今回の静的レビューだけで再オープンはしない。

## 4. 詳細な残存指摘と修正要件

### A. #20 — インポート完了表示が保存完了を保証しない（P0）

確認箇所:
- `saveLogsToLocalStorage()`: IndexedDB成功時は `idbPutAllRecords` をawait。失敗時はlocalStorageへ退避し、退避成功なら `{ok:true, fallback:true}` を返す。
- `saveRecord()`: 保存結果をawaitし、完全失敗なら入力を保持してモーダルを閉じない。これは改善。
- `importBackupJson()`: 同期関数のFileReader onload内で `saveLogsToLocalStorage()` を呼ぶがawaitせず、直後に一覧更新・「読み込み完了」を表示する。これは残存不具合。
- `idbPutAllRecords()`: transaction oncompleteでresolveする。transaction完了待ちは実装済み。

必須:
1. import処理をasync化し、保存結果をawaitしてから成功表示・件数更新する。
2. 保存失敗時にインポート前の状態へ戻すか、未保存状態を明確に保持して再試行できるようにする。
3. fallback成功とIndexedDB永続化成功を別状態としてUI/バックアップ説明に表示する。
4. IndexedDB unavailable、transaction abort、QuotaExceededError、localStorage quota超過を注入するテストを追加。
5. 古いIndexedDB＋新しいfallbackの復元順序、fallback復元後のIndexedDB再同期、削除も含む再起動テストを追加。
6. `navigator.storage.persist()` の戻り値・例外を扱い、許可されない場合の説明を確認する。

### B. #14 — Import validationの完全性

現状:
- 50MBファイル上限、2000件上限あり。
- 日付は暦日として検証され、異常値は当日へ置換。
- 主要テキストの一部（brand/brewery/spec/place/shopPlace/aiNotes/memo等）に長さ制限あり。
- lat/lng、shopLat/shopLngは個別の地理範囲を確認。
- photoは許可MIMEのdata URLとサイズを検証。
- しかしkanaは長さ制限がなく、createdAt/updatedAtは任意文字列のまま保持、schemaVersion/app識別子は検証されない。緯度・経度の片方のみ存在する組合せも許容される。異常レコードを無言でfilterするため、読み込み件数の説明も不十分。

必須:
- 全文字列項目の最大長を一元定義。
- createdAt/updatedAtを型・ISO日時として検証し、未来/不正値の扱いを決める。
- app識別子/schemaVersionの許容範囲と旧版migrationを明示する。
- 座標はペア整合性を検証。無効な組は両方nullにする。
- skip/reject件数と理由を利用者へ表示。
- 正常/不正/旧版/巨大データのfixtureでテストする。

### C. #15 — 全件走査・複製による性能懸念

`saveLogsToLocalStorage()` は毎回 `JSON.parse(JSON.stringify(sakeLogs))` で全記録・写真を複製する。`idbPutAllRecords()` も全記録をJSON stringifyしてMapを作り、既存Mapと全件比較する。DB書き込みは差分でもCPU/メモリは全件走査である。

必須:
- 追加/編集/削除では変更対象だけを保存キューへ渡す。
- bulk importだけbatch transactionを使う。
- 100/500/1000件、写真込みデータでメモリピーク・保存時間・UI応答時間を測定。
- 同時に複数保存が発生した際の順序・失敗時の再試行をテスト。
- SWのOCRアセットURL全種類を実通信で記録し、キャッシュ判定漏れを確認。

### D. #16/#13 — 実機回帰試験

コードではpopstate/Escapeと一部safe-area対応が確認できる。これをもってiOS/Android実機対応済みとはしない。

必須実機マトリクス:
- iPhone Safariタブ／ホーム画面PWA：バックアップ書出し・JSON読込・共有シート・カメラ・戻るジェスチャー・safe-area・キーボード。
- Android Chromeタブ／インストールPWA：バックアップ、戻るボタン、カメラ権限、カメラ切替、画面復帰。
- HEIC/JPEG/PNG/WebP、EXIFなし/破損、ファイル選択キャンセル。
- 端末名、OS、ブラウザ/PWAバージョン、手順、期待値、結果、証跡を記録。未実施は未実施。

### E. #17 — Accessibility / design QA

修正確認:
- index.html theme-color初期値とmanifest theme_colorは #F7F5F0 で整合。
- applyTheme()はdark/lightに応じてmeta theme-colorを更新。
- record/detail modalにはrole=dialog、aria-modal=trueを追加。Escapeとpopstateによるcloseも実装。

残り:
- dialogにaria-labelledbyがあるか、open時の初期focus、focus trap、close後の元要素focus復帰を確認・実装。
- 背景コンテンツのinert/aria-hidden、複数sheet stackでのフォーカス管理。
- div onclick等をbutton/aに置き換えるか、role/tabindex/keyboard handlerを付ける。
- VoiceOver/TalkBack/キーボードで検証。
- GUIDEとREADMEの記述を実装と一致させる。
- `docs/SPEC.md` は現行mainで旧プロトタイプ記述（Tailwind CDN、localStorage中心、PWA/IndexedDB未反映）が残り、実装構成と大きく乖離している。前回監査ブランチで更新案は作成されたが、mainには未反映。現行のIndexedDB、SW、同梱vendor、AI/OCR、外部通信、ローカル保存/将来Drive方針に合わせて更新する。

### F. #21 — 外部送信説明の文書不整合

READMEにはGeminiへ写真、OpenStreetMap系へGPS座標を送る旨が追記されている。一方GUIDEの「記録と写真は自分のスマホの中だけ」「写真が外部へ送られることはありません」はAI解析時の写真送信と矛盾する。端末内OCRだけが外部送信しない。

必須:
- GUIDEを「保存先」と「機能実行時の外部送信」に分けて書き直す。
- Gemini解析前に写真がGoogleへ送信されることをアプリ内で明示。AIを使わない手入力/端末内OCRを選べることも表示。
- 現在地検索前に座標がOverpass/Nominatimへ送信されることを明示。
- 利用する各サービスの現行利用条件・帰属表示・レート制限を公式情報で確認し、確認日と根拠を記録。
- 429、連続検索、タイムアウト、キャンセル、拒否時の手入力をテスト。
- 通信ログで送信項目とService Worker非キャッシュを確認。

### G. #22 — AI/OCR由来の粒度

現状はrecord.sourceにai/manual等を保持し、tasteの表示でAI由来を「AI推定（本人確認前）」と区別する。ただしレコード全体のsourceだけでは、AIで埋めたbrandを利用者が手修正した場合、別の項目だけOCRで補った場合などを正確に表現できない。

必須:
- まず全項目のprovenanceが必要かを設計し、必要最小限のデータモデルにする。
- AI推定、OCR候補、本人入力、本人確認済みを区別。
- AI解析→一部修正→保存→再編集→バックアップ/復元のテスト。
- 既存record.sourceなしデータをmanualと断定するかunknown扱いにするか決定。
- 由来表示を過剰なバッジだらけにせず、閲覧の邪魔にならないUXにする。

### H. #23 — CIを段階的に強化

現状:
- Node 22で `npm test` を実行するGitHub Actionsあり。
- run #4 (commit d64a6f5) はsuccess。
- jsdom/fake-indexeddbのアプリロジックテスト、Service Workerのモックテストあり。

不足:
- #20の障害注入（IDB abort/quota/fallback）。
- #14のmalformed JSON / schema / field limits。
- XSS payloadのDOM実行検証。
- Playwright等の実ブラウザE2E。
- iOS/Android実機チェックリストと結果記録ファイル。
- PRテンプレート（データ移行・rollback・スクリーンショット・テスト結果）。

## 5. 実装優先順位

1. **P0 #20** import save await + rollback/failed state + fault injection.
2. **P1 #14** import schema/field/date/coordinate/timestamp validation.
3. **P1 #21** GUIDEとアプリ内外部送信説明の整合、利用条件・レート制御。
4. **P1 #22** source/provenanceモデルとテストの完成。
5. **P1 #23** fault injection/E2E/実機記録の土台。
6. **P1 #13/#16** 実機マトリクスをSaと実施し、結果を添付。
7. **P1 #15** 性能計測をしてから差分保存APIへ段階変更。
8. **P2 #17** a11yとガイド整合。
9. **P2 #24** 既存テストを保った段階的モジュール分割。
10. **Future #18** Drive同期は設計後、別PR/Issue単位で着手。

## 6. 他AI/実装担当への引継ぎルール

- このレポートとIssue #27を今回の監査基準とする。旧Issue #26はv1.15.0を対象とする過去記録。
- mainの対象コミットを作業開始時に再確認し、別ブランチで小さなPRを作る。
- Issue本文に書かれた行番号は過去の行番号。関数名と現在のコードを基準に再確認する。
- 既存の記録、写真、JSON互換性、IndexedDB、オフライン起動、PWA、Service Workerを弱めない。
- Google Drive同期は未実装。IndexedDBはローカル作業保存として維持する。
- デザインは「蔵の白」：白/生成り、余白、写真主役、明朝＋可読性の高いゴシック、控えめな色、暗所・片手操作を維持。不要なカード乱立やAIテンプレ風の刷新をしない。
- 「コードで変更を確認」「自動テスト成功」「実機で確認」は別の証拠として記録する。
- 未実施の試験を完了扱いにしない。データ破壊を伴う変更は移行前バックアップ・復旧・ロールバック手順を必須とする。

---
監査者: ChatGPT（設計/実装を含む静的コード監査）
