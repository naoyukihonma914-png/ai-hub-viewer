# AIハブ 閲覧画面

非公開リポジトリ `ai-hub` の進み具合を見るための画面です。**このリポジトリには画面のコードだけを置き、ハブのデータは置きません。**

- 開くと、GitHub のトークン（Fine-grained、`ai-hub` だけ、Contents: Read-only、Issues: Read and write）を1回だけ聞かれます
- 受信箱の答えと、成果物の「消す・戻す」は `ai-hub` の Issue として送ります。`ai-hub` の自動処理が投稿に変えて閉じます
- トークンはその端末のブラウザ（localStorage）にだけ保存し、`api.github.com` 以外には送りません（CSP でも制限）
- 「見本を開く」は、見本の HTML を `mock.html` の中で動かします。隔離してあるので、見本からトークンや画面には触れません
- データは `ai-hub` の `hub.json`（GitHub Actions が自動で作る）を読みます

コードの正本は `ai-hub` の `viewer/` です。直すときはそちらを直し、ここに写します。
