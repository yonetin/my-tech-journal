# my-tech-journal
Personal daily technology journal

## プロジェクト概要

My Tech Journal は、RSS で集めた技術ニュースから AI が毎日最大10件を選び、日本語の要約と推薦理由を添える個人向け技術新聞です。Viewer と試験配信データは GitHub Pages で公開しています。

- [公開サイト](https://yonetin.github.io/my-tech-journal/)
- [GitHub リポジトリ](https://github.com/yonetin/my-tech-journal)

Windows PC で、RSS 収集 → Codex CLI による選定・要約・推薦 → 日付別 JSON 生成 → 妥当性検証 → `data/index.json` 更新 → GitHub への commit・push を毎日実行することが目標です。ChatGPT アカウントで認証した Codex CLI を使い、別途有料 API は契約しない方針です。

## 現在のファイル構成

| パス | 役割 |
| --- | --- |
| `index.html` | HTML、CSS、JavaScript を含む単一ファイルの Viewer |
| `.nojekyll` | GitHub Pages の Jekyll 処理を無効にするマーカー |
| `data/index.json` | Viewer が取得する日付別 JSON のファイル名一覧 |
| `data/2026-12-06.json`、`data/2026-12-08.json` | 試験配信データ。順に10件、8件 |
| `data/2026-12-07.json` | 一貫動作試験で遡及配信した号。10件 |
| `run-daily.ps1`、`scripts/daily.mjs` | Windows 向けの入口と処理の実行順序 |
| `register-task.ps1`、`unregister-task.ps1`、`scripts/scheduled.mjs` | タスクの登録・解除と、タスクから起動するログ付きランナー |
| `scripts/retry.mjs` | 一時的な通信障害に対する上限付き再試行 |
| `scripts/collect.mjs`、`scripts/edit.mjs` | RSS・Atom の収集と Codex CLI による編集 |
| `scripts/validate.mjs`、`scripts/publish.mjs` | JSON の検証、ローカル保存、Git 公開 |
| `config/feeds.json`、`config/editor.md`、`config/editor.schema.json` | 媒体設定、編集方針、AI 出力の構造 |
| `package.json`、`package-lock.json`、`test/` | Node.js の依存関係とローカルテスト |
| `README.md`、`AGENTS.md` | プロジェクト概要と Codex 向け開発指針 |

## Viewer の実装

- 起動時に `data/index.json` を取得し、一覧にある日付別 JSON を並行取得します。取得・パースに成功した号を `date` の降順に並べ、最新号を初期表示します。一部の取得が失敗した場合は、表示できた号とともにその旨を通知します。
- 「今日の新聞」は選択した号を表示し、検索やタグ絞り込みがないときは先頭記事を Editor’s Pick として扱います。「週間タグ」は選択日を含む月曜から日曜までを対象とし、タグ未選択時はタグ別、選択時は発行日別に表示します。「アーカイブ」は読み込んだ全号を発行日別に表示します。
- 検索は記事データ全体を文字列化し、大文字小文字を区別せずに部分一致で絞り込みます。検索とタグで絞り込んだ後、`id`、`url`、`title` の順で利用可能な値を使い、表示対象の重複を除きます。
- 記事の文字列は HTML エスケープされ、元記事へのリンクは HTTPS の URL のみ表示されます。
- データを読み込めない場合は、公開サイトまたは HTTP サーバー経由でのローカル閲覧を案内します。

## 今日の技術探究

- `study.mjs` に固定の学習記事と順番を明示します。初回は Entra 非人間 ID・AI エージェントの Microsoft Learn 4記事。朝刊・過去号とは独立し、収集・編集・配信の処理は変更しません。
- 読了ボタンでブラウザーの localStorage に記録し、日本時間の同日中は次の課題を表示しません。未読の場合は同じ記事を継続し、全4本の完了で停止します。別端末間で同期せず、外部送信もしません。保存不可・不正な履歴は進捗取得不能として表示します。
- `npm.cmd test` で固定リスト、JST日付境界、同日重複、日付繰越、完了、不正履歴を検証します。
- 実画面の追加検証は `node scripts/verify-study.mjs`（Playwright が解決できる場合）。既存の Playwright を使う Windows 環境では `$env:PLAYWRIGHT_MODULE="C:\program1\MyMathLab\node_modules\playwright"` と `$env:PLAYWRIGHT_CHROMIUM_EXECUTABLE="C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"` を指定して実行できます。320・390・1280px で朝刊記事数／過去号切替、学習キュー、JST日付、読了・再読み込み・不正履歴を検証します。

## JSON データ仕様

以下は既存の2号と Viewer から確認した形式です。自動生成した新規号のスキーマは `scripts/validate.mjs` に定義しています。既存の試験配信データは従来の形式で読み込みます。

### 日付別ファイル

ファイル名は `data/YYYY-MM-DD.json` です。ルートは JSON オブジェクトです。

| キー | 既存データの型 | 意味・Viewer の扱い |
| --- | --- | --- |
| `date` | 文字列（`YYYY-MM-DD`） | 号の発行日。既存の2号ではファイル名の日付と一致 |
| `articles` | オブジェクトの配列 | 記事を掲載順に格納 |
| `provisional` | 真偽値 | 真の号が読み込み済みの号に一つでもあると、サイトに試験配信の案内を表示 |

### 記事オブジェクト

| キー | 既存データの型 | 意味・Viewer の扱い |
| --- | --- | --- |
| `id` | 文字列 | 記事識別子。既存記事では `url` と同じ値 |
| `title`、`source` | 文字列 | 記事タイトルと配信元 |
| `published` | 文字列（`YYYY-MM-DD`） | 元記事の公開日。空や省略時は「日付未確認」 |
| `url` | 文字列 | 元記事 URL。HTTPS として解釈できない場合や省略時は「元記事URL未確認」 |
| `category` | 文字列 | カテゴリ。通常の記事表示で空や省略時は `TECHNOLOGY` |
| `tags` | 文字列の配列 | タグ表示・絞り込み・週間集計に使用。タグ絞り込みの処理は配列を前提とする |
| `summary`、`reason` | 文字列 | 要約と推薦理由 |
| `provisional` | 真偽値 | 真なら記事に「試験配信・元記事未検証」を表示。既存データには偽と省略の両方がある |

### `data/index.json`

日付別ファイルのベース名（例 `2026-12-08.json`）を要素とする JSON 配列です。Viewer は `YYYY-MM-DD.json` に相当する数字と区切りのパターンを確認し、`data/` を付けて取得します。ファイル名の実在日付や、ファイル名と本文の `date` の一致の検査はありません。現行の一覧は日付昇順ですが、Viewer の表示順は各号の `date` で決まります。

## キャッシュ制御

Viewer は一覧と日付別 JSON の両方を `fetch(..., { cache: 'no-cache' })` で取得します。通常の再読み込み時にもブラウザーがキャッシュ済み応答を再検証します。公開直後の反映時刻は GitHub Pages のデプロイと CDN の状態に依存します。変更前に最新記事が見えず、Ctrl + F5 で解消した記録があります。どの応答が古かったかは未特定です。

## 構築・障害記録（2026-12-08）

| 項目 | 記録 |
| --- | --- |
| 実行環境 | Windows PowerShell に Node.js、npm、Git を導入済み。クローン先は `C:\program1\MyTechJournal\repository` |
| npm | `npm -v` が応答せず、`npm.cmd -v` は正常動作。原因は未特定。Windows では `npm.cmd` と `codex.cmd` を使用 |
| Codex CLI | バージョン 0.174.0。ChatGPT アカウントで認証済み。Folder Trust とサンドボックス設定画面を通過済み |
| 生成確認 | `codex exec` の非対話実行と JSON のファイル出力・パースに成功 |
| 公開表示 | 最新記事が見えない事象は Ctrl + F5 で解消 |
| 未検証 | GitHub への書き込み認証、Windows タスク スケジューラでの無人実行 |

## 収集対象

2026-12-08 に公式ドメイン上の9フィードを実際に取得し、RSS または Atom として読めることを確認しました。 2026-12-26 に Microsoft Entra Blog と OpenAI News を追加し、Windows 上の既存収集処理で取得・解析を確認しました（計11フィード）。

| 媒体 | フィード | 取得件数 |
| --- | --- | ---: |
| Publickey | [Atom](https://www.publickey1.jp/atom.xml) | 15 |
| ITmedia NEWS | [最新記事 RSS](https://rss.itmedia.co.jp/rss/2.0/news_bursts.xml) | 50 |
| JPCERT/CC | [注意喚起・Weekly Report RSS](https://www.jpcert.or.jp/rss/jpcert.rdf) | 21 |
| JVN | [新着・更新 RSS](https://jvn.jp/rss/jvn.rdf) | 20 |
| IPA | [重要なセキュリティ情報 RSS](https://www.ipa.go.jp/security/alert-rss.rdf) | 30 |
| DevelopersIO | [RSS](https://dev.classmethod.jp/feed/) | 30 |
| IIJ Engineers Blog | [RSS](https://eng-blog.iij.ad.jp/feed/) | 10 |
| GMO Flatt Security Blog | [RSS](https://blog.flatt.tech/rss) | 30 |
| メルカリエンジニアリングブログ | [RSS](https://engineering.mercari.com/blog/feed.xml) | 100 |
| Microsoft Entra Blog | [RSS](https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=microsoft-entra-blog) | 20 |
| OpenAI News | [RSS](https://openai.com/news/rss.xml) | 1492 |

件数は候補期間で絞る前の一回の実測値です。JPCERT/CC の統合版には JVN の新着も含まれるため、JPCERT/CC の個別フィードを使用します。一部の取得に失敗しても成功したフィードで継続します。失敗の媒体と理由は標準エラーに記録され、全媒体から取得できない場合はエラー終了します。収集はフィードに限り、スクレイピングによる代替は行いません。

## 実行方法

Windows PowerShell でリポジトリを開きます。Node.js 22 以上、npm、Git、ChatGPT アカウント認証済みの Codex CLI が必要です。

```powershell
npm.cmd ci
npm.cmd test
.\run-daily.ps1 -Mode FeedsOnly
.\run-daily.ps1 -Mode DryRun
```

PowerShell の実行ポリシーで `.ps1` を起動できない環境では、同じ入口を Node.js から呼び出せます。

```powershell
node scripts/daily.mjs --feeds-only
node scripts/daily.mjs --dry-run
```

| モード | 動作 |
| --- | --- |
| `FeedsOnly` | 11フィードを取得し、媒体別の成功・失敗と件数を表示 |
| `DryRun`（既定） | 収集、AI 編集、検証まで実施し、公開データは変更せずに件数を表示 |
| `Write` | 新しい号と一覧をローカルに保存 |
| `Publish` | Git の作者情報が利用でき、先端が `origin/main` と一致するクリーンな `main` で、対象 JSON のみを commit して push |

`Publish` を使う前に、実行ユーザーの Git 設定で `user.name` と `user.email` を確認してください。公開処理はファイルを書き込む前に、Git が作者とコミッターの情報を解決できることを検査します。

発行日は日本時間（JST）で決めます。発行日が一覧に登録済みなら収集前にスキップします。候補は実行時刻から直近24時間を優先し、適切な候補で最大10件を満たせない場合は最大7日前まで広げます。時刻がない日付は JST の午前0時として扱い、公開日が読めない記事、未来の記事、HTTPS リンクのない記事は収集対象から外します。候補または掲載対象がゼロなら号は作成しません。

配信済み全号との照合に URL、表記を正規化したタイトル、CVE・JVN 番号を使用します。識別子が一致しない同一ニュースや同じ脆弱性の報道は、直近7日分の配信履歴も参照して AI が除外します。内容による重複判定は、フィードに含まれる情報と AI の判断に依存します。

Codex は非対話・読み取り専用サンドボックスで、候補 ID と編集用フィールドだけを構造化 JSON として返します。タイトル、URL、公開日、媒体名は収集結果から設定します。検証では必須キー、型、1〜10件、元記事情報と ID の一致、重複、発行日・公開日、要約80文字・推薦理由100文字の上限を確認します。検証エラーでは号と一覧を更新しません。ログは標準エラーへ出し、編集用ファイルは OS の一時ディレクトリに作成して終了時に片付けます。

### 公開エラーからの復旧

commit に失敗した場合は、ローカルに残った号と一覧の差分を確認してください。push に失敗した場合は、同日中に通常の公開処理を再実行すると、リモートの先端を親とする同日分の公開コミット1件の内容を検証し、push を再試行します。翌日以降に残った未送信コミット、作業ツリーの変更、リモートとの分岐がある場合は処理が停止します。対象の号と一覧だけがコミットに含まれることを確認し、リモートの状態を確認して復旧してください。強制終了後に一覧にない号が残った場合は公開を停止するため、当該ファイルと一覧の整合性を確認してください。Windows の更新ロックはプロセス終了時に OS が解放します。

## 検証状況

- ローカルテストでは RSS・Atom、取得障害、期間の境界、重複、AI 出力、JSON 検証、空の結果、dry-run、ローカル保存、同日再実行、Viewer の再取得を確認します。
- 公式フィード9件と実際の Codex CLI を使った dry-run では、一時アーカイブを対象に10記事の生成・検証に成功しました。実データの当日号はすでに登録されており、通常の実行では同日スキップを確認できます。
- GitHub への書き込み認証、push、GitHub Pages での反映は下記の遡及配信で確認しました。タスク スケジューラの検証結果は「Windows での定期無人実行」に記載しています。

### 一貫動作試験（2026-12-08 実施、2026-12-07 号）

12月7日23:59:59.999 JST を実装済みの `runDaily` に指定し、実際の RSS と Codex CLI で遡及生成しました。通常のコマンド入口は当日を使うため、今回の過去日指定は試験用の呼び出しで行いました。

| 項目 | 結果 |
| --- | --- |
| RSS 取得 | 上表の9媒体すべて成功、失敗0。計306件のうち基準時刻以前は249件 |
| 選定 | 日付と6日号・8日号との重複を確認した後の候補は直近24時間で18件、直近7日で50件。採用10件はすべて12月7日公開 |
| 検証 | JSON スキーマ、ID と元記事情報、HTTPS URL、件数、日付、重複、要約・推薦理由の文字数が適合。自動テスト8件が成功 |
| 変更範囲 | 号の JSON を新規追加し、一覧に1項目を追加。6日号、8日号、Viewer の差分なし |
| GitHub・Pages | [配信コミット `051a1fe`](https://github.com/yonetin/my-tech-journal/commit/051a1fec6bb4c0fe885989ec2b41f3a57ad54b4d) を `main` へ push し、[デプロイの成功](https://github.com/yonetin/my-tech-journal/actions/runs/48081747086) を確認。公開中の一覧と号の JSON はローカルの検証済みデータと一致 |
| 問題・対応 | push 直後の最初の確認では7日号が HTTP 404。再確認で HTTP 200 となったためコード変更なし。Git の作者情報は既存コミットと同じ値をこの試験のコミットに指定 |
| 人間の介入 | 試験開始後の追加操作なし。GitHub 認証は試験前に完了済み |

## Windows での定期無人実行

`MyTechJournal-Daily` は Windows のタイムゾーン `Tokyo Standard Time` で毎朝6時に起動します。現在の Windows ユーザーのログオンセッションで標準権限として動き、登録時に解決した Node.js、Git、`codex.cmd` のパスを使用します。作業ディレクトリはリポジトリで、タスクは PowerShell プロファイルや対話入力を介さず Node.js を直接起動します。

PC 停止などで朝6時を過ぎた場合に備え、開始可能になった時点での起動を有効にし、同じユーザーのログオン時にもタスクを起動します。ログオン時にまだ朝6時前なら、その処理は正常終了します。起動した日の号だけを対象にし、既に公開済みなら正常終了します。過去の欠号は自動生成しません。ログオフ中はこの登録方式では実行できず、次のログオンが必要です。

タスクは同時起動を無視し、公開処理にもリポジトリ単位の更新ロックがあります。実行上限は40分です。短時間の通信障害と一部のHTTP 5xxは最大3回まで試行します。認証・利用枠・JSON検証のエラーを繰り返し送信しません。JSON 検証に失敗した場合は公開せず、push 成功後の Viewer への反映は GitHub Pages のデプロイとキャッシュ更新を待ちます。

### 登録・解除と手動起動

リポジトリを開いた PowerShell で実行します。事前に `npm.cmd ci` を実行し、Git の `user.name` と `user.email` をリポジトリまたは実行ユーザーに設定します。実行ファイルの場所が変わった場合はタスクを再登録します。

```powershell
.\register-task.ps1
Start-ScheduledTask -TaskName MyTechJournal-Daily
Get-ScheduledTaskInfo -TaskName MyTechJournal-Daily
.\unregister-task.ps1
```

既に当日号がある日に認証や AI 編集まで確認する場合は、試験専用タスクを使用します。Git の認証確認は `git push --dry-run`、AI 生成と JSON 検証は一時アーカイブの dry-run で行います。

```powershell
.\register-task.ps1 -Test
Start-ScheduledTask -TaskName MyTechJournal-Daily-Check
Get-ScheduledTaskInfo -TaskName MyTechJournal-Daily-Check
# 試験の終了後
.\unregister-task.ps1 -Test
```

### ログと障害時の復旧

`%LOCALAPPDATA%\MyTechJournal\logs` に JST の日付で通常の `YYYY-MM-DD.log` と試験用の `YYYY-MM-DD-check.log` を保存します。開始・終了時刻、標準出力、標準エラー、終了コードを記録し、次の実行時に30日を過ぎたログを削除します。ファイルはリポジトリの外にあります。

```powershell
$journalLogDate = Get-Date -Format yyyy-MM-dd
Get-Content (Join-Path $env:LOCALAPPDATA "MyTechJournal\logs\$journalLogDate.log") -Encoding UTF8 -Tail 40
```

- ログがない場合は `Get-ScheduledTaskInfo` の `LastTaskResult`、タスクの実行ユーザー、起動コマンドを確認します。
- 認証期限が切れた場合は、タスクと同じ Windows ユーザーで ChatGPT は `codex.cmd login`、GitHub は `git credential-manager github login --browser` を実行します。認証完了後に試験用タスクを再実行します。
- 公開が途中で失敗した場合は上の「公開エラーからの復旧」に従います。push 成功後にまだ表示されない場合は GitHub Pages のデプロイ状況と公開サイトの `data/index.json` を確認します。

### タスク試験結果（2026-12-08、JST）

- 実際に登録した通常タスクをログオン中に手動起動し、既存の12月8日号をスキップして終了コード0で完了しました。
- 試験用タスクもログオン中に手動起動し、Node.js 26.14.0、Codex CLI 0.174.0、Git の作者・コミッター設定、GitHub への dry-run push を確認しました。RSS 9媒体の取得と ChatGPT の既存認証を使った10件の JSON 生成・検証が成功し、終了コードは0でした。
- 通常・試験双方のログと、30日経過ログの削除を確認しました。通常・試験起動による記事更新や push は発生していません。
- 自動テスト10件が成功しました。一時 Git リポジトリでは、同日号の未送信コミットだけが一度 push されることも確認しました。
- ログオフ中の実行、実際の電源断やスリープからの復帰試験、朝6時のトリガーによる当日号の実公開は未検証です。ログオフ中の運用を有効にするには、別途 Windows の資格情報を使う登録方式と、同じ状態での ChatGPT・GitHub 認証の検証が必要です。

商品割引情報などへの転用では、対象媒体と編集ポリシーを外部ファイルで管理する構成を活用し、追加の共通化は次の媒体の要件が具体化した時点で検討します。
