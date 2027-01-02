# P0バックアップインポート修正 — ロールバック手順

## 変更の安全境界

- 対象リポジトリ: `psnpspgnb-wq/sakelog`
- 作業ブランチ: `fix/2027-01-02-p0-import-durability`
- ベースブランチ: `main`
- ベースコミット: `d64a6f550d3ce3f7eaceb9774f6e7cbcf9f9c12c`（v1.18.0）
- この変更は `main` へ直接コミットしていない。
- IndexedDBのDB名・object store・schemaVersion・既存JSONバックアップ形式は変更していない。
- データ移行や既存レコードの一括書き換えは行っていない。

## 変更ファイル

1. `index.html`: JSONインポートが保存Promiseを待機し、永続化失敗時はインポート前のメモリ状態へ戻す。予備保存領域へ保存した場合は通常のIndexedDB保存と区別して通知。
2. `tests/run-test.js`: インポート完了待機と、IndexedDB/localStorage両方の保存失敗時にメモリ状態を戻す回帰テスト。
3. `GUIDE.md`: 端末内OCRとGeminiクラウド解析の写真送信を区別し、ローカル保存と機能実行時の外部送信を明記。
4. `docs/SPEC.md`: 旧localStorage/CDN中心の説明を現行IndexedDB/PWA構成へ更新。

## ロールバック方法

### PRをマージする前
PRをクローズすれば、`main` には変更が入りません。作業ブランチを削除しても `main` は変わりません。

### PRマージ後に問題が発生した場合
GitHub上でこのPRのMerge commitを確認し、そのマージコミットを対象に `git revert -m 1 <merge-commit-sha>` を行う専用PRを作成してください。共有ブランチ上で `git reset --hard` やforce pushを行わないでください。

このPRはDB schemaや保存データ形式を変更しないため、コードをrevertしても既存IndexedDBデータを巻き戻す必要はありません。ロールバック後はJSONバックアップを取得し、記録件数と写真の表示を確認してください。

## 検証ゲート

- GitHub ActionsのPRテストが全件成功すること。
- 失敗時のテストが「保存失敗」結果を返し、メモリ上の記録配列をインポート前へ戻すこと。
- 既存のインポート統合テストとその他の既存テストが成功すること。
- iOS Safari/Android Chrome実機試験はこの変更だけでは未実施。PRの自動テスト成功を実機合格と表現しないこと。

## 他AIへの引き継ぎ

- このブランチを直接mainへ取り込まず、PR差分とActions結果をレビューしてから判断する。
- mainがベースコミットから進んでいる場合は、最新mainとの差分を再確認し、競合や保存ロジックの変更を確認してからrebase/更新する。
- 変更の意図を変える場合は、#20の受け入れ条件（保存完了前に成功表示しない、失敗時にデータを保持する）を維持する。
