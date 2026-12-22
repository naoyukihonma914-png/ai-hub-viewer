/* AIハブ 閲覧画面
 * 非公開の ai-hub リポジトリにある hub.json（GitHub Actions が作る）を、
 * 本人のトークンで GitHub API から読んで表示する。ファイルは書き換えない。
 * 受信箱の答えと、成果物の「消す／戻す」だけは Issue で送り、GitHub Actions がハブの投稿に変える。
 * トークンはこのブラウザの localStorage にだけ保存し、api.github.com 以外には送らない。
 * 手元で確かめるときは ?local=1 を付けると、../hub.json と ../projects/ をそのまま読む。
 */
const DEFAULT_REPO = "naoyukihonma914-png/ai-hub";
const BRANCH = "main";
const LOCAL = new URLSearchParams(location.search).has("local");
const store = {
  get token(){ return localStorage.getItem("hub.token") || ""; },
  set token(v){ v ? localStorage.setItem("hub.token", v) : localStorage.removeItem("hub.token"); },
  get repo(){ return localStorage.getItem("hub.repo") || DEFAULT_REPO; },
  set repo(v){ localStorage.setItem("hub.repo", v); },
  get night(){ return localStorage.getItem("hub.night") !== "0"; },
  set night(v){ localStorage.setItem("hub.night", v ? "1" : "0"); },
};

const COLOR = {"灰":"#7c838d","紫":"#8b5cf6","橙":"#f08a24","茶":"#9a6b45","緑":"#22a06b","青":"#3b82f6","赤":"#e5484d","黄":"#d4a017","黒":"#444"};
const PJ_COLORS = ["#5865f2","#d64f6b","#1f9d6b","#e8833a","#8b5cf6","#0ea5b7"];
const STATE_TXT = {done:"✓ 完了", part:"◐ 途中", now:"● 進行中", wait:"🙋 判断待ち", todo:"○ これから"};
const PJ_STATE = {done:["done","🎉 完了"], waiting_platina:["wait","🙋 プラチナの判断待ち"], in_progress:["prog","🔄 進行中"], blocked:["wait","⛔ 詰まり"]};

let HUB = null, M = {}, loadedAt = null, loadError = "";
let S = {p:null, view:"chat", open:null, sheet:false, home:null, arc:null, step:0, zoom:null, know:"", board:null, bg:"", manage:false};
let SEL = new Set();   // 「整理する」で選んだ成果物
let sendError = "";
let DRAFT = {};   // 受信箱で選びかけの答え {"投稿ID#Q1": {choice, note, sent}}
try { Object.assign(S, JSON.parse(decodeURIComponent(location.hash.slice(1) || "{}"))); } catch {}

/* ---------- 読み込み ---------- */
async function gh(path, accept){
  const r = await fetch(`https://api.github.com/repos/${store.repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${BRANCH}`, {
    headers: {Authorization: `Bearer ${store.token}`, Accept: accept, "X-GitHub-Api-Version": "2022-11-28"}, cache: "no-store"});
  if (!r.ok){
    const e = new Error(r.status === 401 ? "トークンが使えません（期限切れか、打ち間違い）。作り直して入れ直してください。"
      : r.status === 404 ? `見つかりません: ${store.repo} の ${path}\nトークンがこのリポジトリを読めるか、hub.json がまだ作られていないかを確かめてください（main にプッシュすると自動で作られます）。`
      : r.status === 403 ? "GitHub に断られました（読み取りの権限が足りないか、回数の上限）。少し待つか、トークンの権限を確かめてください。"
      : `読み込みに失敗しました（${r.status}）`);
    e.status = r.status; throw e;
  }
  return r;
}
async function loadHub(){
  loadError = "";
  try {
    const r = LOCAL ? await fetch("../hub.json", {cache:"no-store"}) : await gh("hub.json", "application/vnd.github.raw+json");
    if (!r.ok) throw new Error(`hub.json を読めませんでした（${r.status}）`);
    HUB = await r.json();
    M = Object.fromEntries(HUB.members.map(m => [m.id, m]));
    // 送ったままの答えを戻し、ハブに反映された分は忘れる
    if (!LOCAL) for (const [id, d] of Object.entries({...sent.load(), ...DRAFT})){
      if (!d.issue || d.redo) continue;
      if (d.taken || Date.now() - new Date(d.sent) > 864e5) delete DRAFT[id]; else { DRAFT[id] = d; watchIssue(id); }
    }
    if (!LOCAL) sent.save();
    loadedAt = new Date();
    if (!HUB.projects.some(p => p.id === S.p)){
      S.p = HUB.projects[0]?.id || null;
      if (!S.home && openQuestions().some(q => !q.answer)) S.home = "inbox";   // 判断待ちがあれば受信箱から開く
    }
  } catch (e) {
    loadError = e.message;
    if (e.status === 401) store.token = "";
  }
  render();
  document.querySelector(".msg.sel")?.scrollIntoView({block:"center"});
}

/* 画像は認証つきで取り、ブラウザの中だけで表示する。画面に近づいた分だけ読む */
const imgCache = new Map();
const nearby = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting){ nearby.unobserve(e.target); hydrate(e.target); } }), {rootMargin:"400px"});
function hydrateImages(){
  nearby.disconnect();
  document.querySelectorAll("img[data-path]").forEach(img => nearby.observe(img));
}
async function hydrate(img){
    const path = img.dataset.path; img.removeAttribute("data-path");
    if (LOCAL){ img.src = "../" + path; return; }
    try {
      if (!imgCache.has(path)) imgCache.set(path, gh(path, "application/vnd.github.raw+json").then(r => r.blob()).then(b => URL.createObjectURL(b)));
      img.src = await imgCache.get(path);
    } catch { img.alt = "読めませんでした"; }
}
const ghLink = (path, dir) => LOCAL ? "../" + path : `https://github.com/${store.repo}/${dir ? "tree" : "blob"}/${BRANCH}/${path.split("/").map(encodeURIComponent).join("/")}`;

/* ---------- 見本（HTML）を開く ---------- */
/* 見本のコードがトークンや画面に触れないよう、sandbox で隔離した mock.html の中で動かす。allow-same-origin は付けない */
async function openMock(path){
  document.querySelector(".mockview")?.remove();
  const box = document.createElement("div"); box.className = "mockview";
  box.innerHTML = `<div class="mockbar"><b>${esc(path.split("/").pop())}</b><span role="status">読み込み中…</span><button class="btn ghost sm" type="button">閉じる</button></div>`;
  const say = t => { box.querySelector("[role=status]").textContent = t; };
  box.querySelector("button").addEventListener("click", () => box.remove());
  document.body.append(box); box.querySelector("button").focus();
  try {
    const r = LOCAL ? await fetch("../" + path, {cache:"no-store"}) : await gh(path, "application/vnd.github.raw+json");
    if (!r.ok) throw new Error(`見本を読めませんでした（${r.status}）`);
    const html = await r.text(), f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-scripts"); f.title = "見本"; f.src = "mock.html";
    f.addEventListener("load", () => { f.contentWindow.postMessage({html}, "*"); say(""); f.focus(); }, {once:true});
    box.append(f);
  } catch (e) { say(e.message); }
}

/* ---------- 小道具 ---------- */
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const initial = id => ({platina:"プ",muse:"M","claude-chat":"C","claude-code":"CC",codex:"Cx"}[id] || (M[id]?.name || id || "?").slice(0,1).toUpperCase());
const mcolor = id => COLOR[M[id]?.color] || "#888";
const av = (id, cls="") => `<span class="av ${cls}" style="background:${mcolor(id)}">${esc(initial(id))}</span>`;
const mname = id => M[id]?.name || id || "（未記入）";
const hm = iso => iso ? iso.slice(11,16) : "";
const md = iso => { if (!iso) return "日時不明"; const [y,m,d] = iso.slice(0,10).split("-"); return `${+m}月${+d}日`; };
const stageNames = p => Object.fromEntries(p.roles.map(r => [r["工程ID"], r["工程名"] || r["工程ID"]]));
const splitOwners = s => (s || "").split(/\s*(?:または|\/|、)\s*/).filter(Boolean);
function inline(s){ return esc(s).replace(/`([^`]+)`/g,"<code>$1</code>").replace(/\*\*([^*]+)\*\*/g,"<b>$1</b>"); }
/* 文章の中のURLを押せるようにする（ボタンの中では使わない） */
const linked = s => inline(s).replace(/https?:\/\/(?:&amp;|[^\s<>&"'（）「」、。])+/g, u => `<a class="url" href="${u}" target="_blank" rel="noopener">${u}</a>`);
function mdLite(s){
  const lines = (s || "").split("\n").filter(l => l.trim());
  if (!lines.length) return `<p style="color:var(--faint)">なし</p>`;
  if (lines.every(l => /^\s*[-*]\s/.test(l))) return "<ul>" + lines.map(l => `<li>${linked(l.trim().slice(2))}</li>`).join("") + "</ul>";
  return lines.map(l => `<p>${linked(l)}</p>`).join("");
}
const plain = s => (s || "").replace(/\*\*|`/g, "");
const pjIndex = id => HUB.projects.findIndex(p => p.id === id);

/* 投稿があるだけでは完了にしない。status.md の「今の工程」が先へ進んだら完了、まだなら途中 */
function stageStates(p){
  const posted = new Set(p.posts.filter(x => !x.superseded).map(x => x.stage));
  const cur = p.status.current_stage, st = p.status.state;
  const at = p.roles.findIndex(r => r["工程ID"] === cur);
  return Object.fromEntries(p.roles.map((r, i) => {
    const id = r["工程ID"];
    let s = st === "done" || posted.has(id) && i < at ? "done" : posted.has(id) ? "part" : "todo";
    if (id === cur && st !== "done") s = (st === "waiting_platina" || st === "blocked") ? "wait" : "now";
    return [id, s];
  }));
}

const mb = n => n >= 1e6 ? `${(n/1e6).toFixed(n < 1e7 ? 1 : 0)}MB` : `${Math.max(1, Math.round(n/1e3))}KB`;
/* 画像ボードが取り込んだ画像は、ボードの中だけで見せる */
const shownArtifacts = p => { const dirs = p.artifacts.filter(a => a.board).map(a => a.board.dir + "/"); return p.artifacts.filter(a => !dirs.some(d => a.path.startsWith(d))); };
const weight = (p, a) => a.size + (a.board ? p.artifacts.filter(b => b.path.startsWith(a.board.dir + "/")).reduce((n,b) => n + b.size, 0) : 0);
function boardCard(p, a){
  const pics = a.board.items.flatMap(i => i.images.slice(0,1));
  return `<button class="out boardcard" ${G({home:null, p:p.id, view:"files", board:a.path, bg:"", manage:false, open:null})}><span class="bc">${pics.slice(0,4).map(i => `<img data-path="${esc(i)}" alt="">`).join("")}</span>
    <b>🖼 ${esc(a.board.title || a.title)}${a.replaced ? "（古い版）" : ""}</b><small>画像ボード ・ ${a.board.items.length}件</small></button>`;
}
function renderBoard(p, a){
  const b = a.board, gs = [...new Set(b.items.map(i => i.group).filter(Boolean))], list = b.items.filter(i => !S.bg || i.group === S.bg);
  return `<section class="board"><button class="lnk" ${G({board:null})}>‹ 成果物</button><h2>${esc(b.title || a.title)}</h2>${b.intro ? `<p>${linked(b.intro)}</p>` : ""}
    ${gs.length > 1 ? `<div class="kinds">${["", ...gs].map(g => `<button class="chip ${S.bg===g?"stage":""}" ${G({bg:g})}>${esc(g || "すべて")} ${b.items.filter(i => !g || i.group === g).length}</button>`).join("")}</div>` : ""}
    <div class="bgrid">${list.map(i => `<figure><div class="pics">${i.images.map(x => `<button ${G({zoom:x})} aria-label="${esc(i.name)}を大きく見る"><img data-path="${esc(x)}" alt="${esc(i.name)}"></button>`).join("") || `<div class="nopic">画像なし<small>${esc(i.missing[0] || "")}</small></div>`}</div>
      <figcaption><b>${esc(i.name)}</b>${i.images.length > 1 ? `<span class="chip">${i.images.length}枚</span>` : ""}${i.memo ? `<p>${linked(i.memo)}</p>` : ""}${/^https?:/.test(i.source) ? `<a class="url" href="${esc(i.source)}" target="_blank" rel="noopener">出典 ${esc(i.source.split("/")[2])}</a>` : i.source ? `<small>出典 ${esc(i.source)}</small>` : ""}</figcaption></figure>`).join("")}</div></section>`;
}

/* ---------- 成果物を整理する（消す・戻す） ---------- */
/* 答え待ちの質問のカードに出ている成果物。まとめて選ぶときは外す */
function neededPaths(p){
  return new Set(openQuestions().filter(q => q.p.id === p.id && !q.answer).flatMap(({x}) => [isImg, isMock, a => a.path.endsWith(".md")].flatMap(t => liveOutputs(p, x, t).list.map(a => a.path))));
}
const oldOnes = p => { const need = neededPaths(p); return shownArtifacts(p).filter(a => a.replaced && !need.has(a.path)); };
function renderManage(p, label){
  const id = `files:${p.id}`, d = DRAFT[id] || {}, need = neededPaths(p), all = shownArtifacts(p), old = oldOnes(p), sum = l => l.reduce((n,a) => n + weight(p,a), 0);
  const going = d.sent ? new Set(d.paths || []) : new Set(), rows = all.filter(a => !going.has(a.path)), sel = rows.filter(a => SEL.has(a.path)), groups = {};
  rows.forEach(a => { (groups[a.path.split("/")[3] || "その他"] ||= []).push(a); });
  const gone = p.deleted || [];
  return `<section class="files manage"><button class="lnk" ${G({manage:false})}>‹ 成果物</button>
    <div class="usage"><div><b>${mb(sum(all))}</b><span>今ある成果物</span></div><div><b>${mb(sum(old))}</b><span>うち古い版（${old.length}件）</span></div><div><b>${HUB.history_mb ?? "—"}MB</b><span>ハブ全体（履歴も含む。目安は10GBまで）</span></div></div>
    ${old.length && !going.size ? `<button class="btn ghost sm" data-selold="1">古い版をすべて選ぶ（${old.length}件 ・ ${mb(sum(old))}）</button>` : ""}
    ${going.size ? `<p class="why" role="status">${going.size}件を消しています。1分ほどで反映されます。</p>` : ""}
    ${Object.entries(groups).map(([g, l]) => `<h2>${esc(label(g))}</h2><div class="mrows">${l.map(a => `<label class="mrow"><input type="checkbox" data-sel="${esc(a.path)}" ${SEL.has(a.path) ? "checked" : ""}>
      ${isImg(a) ? `<img data-path="${esc(a.path)}" alt="">` : `<span class="ic">${a.board ? "🖼" : isMock(a) ? "▶" : a.path.endsWith(".md") ? "📝" : "📄"}</span>`}
      <span class="nm">${esc(a.board?.title || a.title || a.path.split("/").pop())}${a.board || a.title ? `<small>${esc(a.path.split("/").slice(4).join("/"))}</small>` : ""}</span>
      ${need.has(a.path) ? `<span class="chip q">質問で使用中</span>` : a.replaced ? `<span class="chip">古い版</span>` : ""}<span class="sz">${mb(weight(p,a))}</span></label>`).join("")}</div>`).join("")}
    ${gone.length ? `<h2>消したもの（${gone.length}件）</h2><div class="mrows">${gone.map(x => { const u = DRAFT[`undo:${x.path}`] || {}; return `<div class="mrow"><span class="ic">🗑</span><span class="nm">${esc(x.path.split("/").pop())}<small>${md(x.at)} ${hm(x.at)}に消した</small></span><span class="sz">${mb(x.size)}</span>
      <button class="btn ghost sm" data-undo="${esc(x.path)}" ${u.busy || u.sent ? "disabled" : ""}>${u.busy || u.sent ? "戻しています" : "戻す"}</button></div>`; }).join("")}</div>` : ""}
    ${sel.length ? `<div class="mbar"><span><b>${sel.length}件 ・ ${mb(sum(sel))}</b> を選択中<small>${sel.some(a => need.has(a.path)) ? "答え待ちの質問で使っているものが入っています。" : ""}消したあとも、この画面から戻せます。</small></span><button class="btn ghost sm" data-selnone="1">選び直す</button><button class="btn sm del" data-del="${esc(p.id)}" ${d.busy || d.sent ? "disabled" : ""}>${d.busy ? "送信中" : "消す"}</button></div>` : ""}</section>`;
}
function deleteSelected(pid){
  const p = HUB.projects.find(p => p.id === pid), paths = shownArtifacts(p).map(a => a.path).filter(x => SEL.has(x)); if (!paths.length) return;
  submit(`files:${pid}`, `成果物を${paths.length}件消す`, paths.map(x => "- " + x.split("/").slice(2).join("/")).join("\n"), {type:"files", action:"delete", project:pid, paths}, {paths}).then(() => { if (DRAFT[`files:${pid}`]?.sent){ SEL.clear(); render(); } });
}
function restoreFile(path){
  submit(`undo:${path}`, "成果物を戻す", path.split("/").slice(2).join("/"), {type:"files", action:"restore", project:path.split("/")[1], paths:[path]}, {});
}

const isImg = a => /\.(png|jpe?g|gif|webp)$/i.test(a.path), isMock = a => /\.html?$/i.test(a.path);
const mockBtn = (a, cls="out dir") => `<button class="${cls}" data-mock="${esc(a.path)}">▶ 見本を開く<small>${esc(a.path.split("/").pop())}${a.replaced ? "（古い版）" : ""}</small></button>`;
/* 投稿が出した成果物のうち、今も新しいもの。全部が作り直されていたら、作り直した投稿の方を見る */
function liveOutputs(p, x, test, seen = new Set()){
  seen.add(x.id);
  const own = [...new Set(x.outputs.flatMap(o => p.artifacts.filter(a => test(a) && (a.path === o || a.path.startsWith(o.replace(/\/$/,"") + "/")))))];   // 投稿に書いた順
  const live = own.filter(a => !a.replaced);
  if (live.length || !own.length) return {list: live, newer: false};
  const next = p.posts.filter(y => !seen.has(y.id) && y.replaces_outputs.some(o => own.some(a => a.path === o || a.path.startsWith(o.replace(/\/$/,"") + "/")))).at(-1);
  return next ? {list: liveOutputs(p, next, test, seen).list, newer: true} : {list: [], newer: false};
}
function outsFor(p, paths){
  const items = [];
  for (const raw of paths){
    const path = raw.replace(/\/$/, "");
    if (/^https?:\/\//.test(path)){ items.push(`<a class="out dir" href="${esc(path)}" target="_blank" rel="noopener">🔗 ${esc(path)}</a>`); continue; }
    const hits = p.artifacts.filter(a => a.path === path || a.path.startsWith(path + "/"));
    if (!hits.length && (p.deleted || []).some(d => d.path === path || d.path.startsWith(path + "/"))){ items.push(`<span class="out dir">🗑 ${esc(path.split("/").pop())}（削除済み）</span>`); continue; }
    if (!hits.length){ items.push(`<a class="out dir" href="${esc(ghLink(path))}" target="_blank" rel="noopener">📄 ${esc(path.split("/").slice(-2).join("/"))}</a>`); continue; }
    const imgs = hits.filter(a => /\.(png|jpe?g|gif|webp)$/i.test(a.path));
    const boards = hits.filter(a => a.board), docs = hits.filter(a => a.path.endsWith(".md") && !a.board);
    const mocks = hits.filter(isMock);
    const isDir = hits.length > 1 || hits[0].path !== path;
    if (isDir && hits.length > 3 && !imgs.length){
      items.push(`<a class="out dir" href="${esc(ghLink(path, true))}" target="_blank" rel="noopener">📁 ${esc(path.split("/").slice(-2).join("/"))}（${hits.length}ファイル）</a>`); continue;
    }
    boards.forEach(a => items.push(boardCard(p, a)));
    mocks.slice(0,3).forEach(a => items.push(mockBtn(a)));
    docs.slice(0,2).forEach(a => items.push(`<a class="out doc" href="${esc(ghLink(a.path))}" target="_blank" rel="noopener"><b>📝 ${esc(a.title)}${a.replaced?"（古い版）":""}</b><span>${esc(plain(a.excerpt))}</span></a>`));
    imgs.slice(0,4).forEach(a => items.push(`<a class="out" href="${esc(ghLink(a.path))}" target="_blank" rel="noopener"><img data-path="${esc(a.path)}" alt=""><div class="on">${esc(a.path.split("/").pop())}</div></a>`));
    if (imgs.length > 4) items.push(`<a class="out dir" href="${esc(ghLink(path, true))}" target="_blank" rel="noopener">ほか画像 ${imgs.length-4} 枚</a>`);
    hits.filter(a => !imgs.includes(a) && !docs.includes(a) && !boards.includes(a) && !mocks.includes(a)).slice(0,1).forEach(a => items.push(`<a class="out dir" href="${esc(ghLink(a.path))}" target="_blank" rel="noopener">💾 ${esc(a.path.split("/").slice(-2).join("/"))}${hits.length>3?" ほか":""}</a>`));
  }
  return `<div class="outs">${items.join("")}</div>`;
}

function chips(p, x){
  const sn = stageNames(p);
  const c = [`<span class="chip stage">${esc(sn[x.stage] || x.stage)}</span>`];
  if (x.superseded) c.push(`<span class="chip old">訂正済み</span>`);
  c.push(aimChip(p, x));
  if (x.state === "question") c.push(`<span class="chip q">❓ 決めてほしいこと</span>`);
  if (x.state === "blocked") c.push(`<span class="chip q">⛔ 詰まり</span>`);
  if (x.outputs.length) c.push(`<span class="chip">📎 成果物 ${x.outputs.length}</span>`);
  if (x.proxy) c.push(`<span class="chip proxy">✍ ${esc(mname(x.proxy))}が代筆</span>`);
  if (proxied(x).length) c.push(`<span class="chip proxy">✍ 答えを代筆</span>`);
  if (x.outside?.length && !x.superseded) c.push(`<span class="chip aim">⚠ ハブに無い成果物 ${x.outside.length}</span>`);
  if (x.copy === 0) c.push(`<span class="chip copy0">コピペ0</span>`);
  if (x.copy > 0) c.push(`<span class="chip copyN">コピペ${x.copy}</span>`);
  if (x.copy == null) c.push(`<span class="chip">コピペ未記入</span>`);
  if (x.time_is_commit && x.created && Math.abs(new Date(x.time) - new Date(x.created)) / 60000 >= 5)
    c.push(`<span class="chip drift">⏱ 本文の時刻 ${hm(x.created)}（実際は ${hm(x.time)}）</span>`);
  return `<div class="chips">${c.join("")}</div>`;
}

/* AIが自分の投稿の中で、プラチナの答えを代わりに書いた分（投稿まるごとの代筆は x.proxy） */
const proxied = x => x.from === "platina" ? [] : (x.answers || []).filter(a => a.proxy);
function answerText(p, a){
  const q = p.posts.find(y => y.id === a.post)?.questions.find(q => q.key === a.q);
  return {title: q?.title || a.q, text: a.choice === "TEXT" ? "" : q?.options.find(o => o.key === a.choice)?.text || a.choice};
}
function postCard(p, x){
  return `<div class="post">
    <div class="ph">${av(x.from,"s")}<b>${esc(mname(x.from))}</b>${x.proxy ? `<span style="color:var(--sub);font-size:12px">（代筆 ${esc(mname(x.proxy))}）</span>` : ""}
      <span style="color:var(--sub);font-size:12px">→ ${esc(mname(x.to))}</span>
      <span class="time">${md(x.time)} ${hm(x.time)} ・ <a href="${esc(ghLink(x.file))}" target="_blank" rel="noopener" style="color:inherit">${esc(x.id)}</a>${x.superseded ? " ・ 訂正済み" : ""}</span></div>
    ${drifts(p).filter(d => d.id === x.id).map(d => driftBox(p, d)).join("")}
    ${x.proxy ? `<div class="proxybox">✍ この投稿は ${esc(mname(x.from))}の発言をもとに ${esc(mname(x.proxy))} が書きました。本人が書いた判断ではありません。</div>` : ""}
    ${proxied(x).map(a => { const t = answerText(p, a); return `<div class="proxybox">✍ プラチナの答えを ${esc(mname(a.proxy))} が代筆: ${esc(t.title)} → <b>${esc(t.text || "文章で回答")}</b>${a.note ? `<br>「${esc(a.note)}」` : ""}</div>`; }).join("")}
    ${x.outside?.length && !x.superseded ? `<div class="driftbox"><b>⚠ ハブに無い成果物</b><ul>${x.outside.map(o => `<li>${linked(o)}</li>`).join("")}</ul><small>中身を artifacts/ に置き、この投稿を訂正する新しい投稿を足すと消えます。</small></div>` : ""}
    <div class="pb">
      <h4>申し送り</h4>${mdLite(x.summary)}
      ${(x.questions || []).map(q => `<h4>決めてほしいこと</h4><p><b>${esc(q.title)}</b></p><ul>${q.options.map(o => `<li>${inline(o.text)}${o.recommended ? "（おすすめ）" : ""}</li>`).join("")}</ul>`).join("")}
      <h4>できたこと</h4>${mdLite(x.done_list)}
      <h4>不安な点</h4>${mdLite(x.worry)}
      <h4>次のお願い</h4>${mdLite(x.next)}
      ${x.outputs.length ? `<h4>出したもの</h4>${outsFor(p, x.outputs)}` : ""}
    </div></div>`;
}

/* ---------- 趣旨ずれの印 ---------- */
/* ずれ始めた投稿ごとに1つ。印は消さず、直ったら「解消済み」にする */
function drifts(p){
  const m = new Map();
  p.posts.filter(x => x.aim === "drift" && !x.superseded).forEach(x => {
    const id = x.aim_from || x.id, src = p.posts.find(y => y.id === id) || x;
    if (!m.has(id)) m.set(id, {id, src, by: x, stage: src.stage, fixed: p.posts.find(y => (y.aim_resolves || []).includes(id))});
  });
  return [...m.values()];
}
function driftBox(p, d){
  const c = d.by.aim_check || {};
  return `<div class="driftbox ${d.fixed ? "fixed" : ""}"><b>${d.fixed ? "✓ 趣旨ずれ（解消済み）" : "⚠ 趣旨ずれ?"}</b>
    <dl><dt>依頼の言葉</dt><dd class="said">${esc(c["依頼の言葉"] || "（未記入）")}</dd><dt>今の内容</dt><dd>${esc(c["今の内容"] || "（未記入）")}</dd><dt>違い</dt><dd>${esc(c["違い"] || "（未記入）")}</dd></dl>
    <small>${esc(mname(d.by.from))}が気づきました。作業は止まっていません。</small></div>`;
}
function aimChip(p, x){
  const d = drifts(p).find(d => d.id === x.id);
  if (d) return `<span class="chip ${d.fixed ? "" : "aim"}">${d.fixed ? "✓ 趣旨ずれ・解消済み" : "⚠ 趣旨ずれ?"}</span>`;
  if (x.aim === "changed") return `<span class="chip">↪ 依頼を変更</span>`;
  if (p.request && !x.aim && x.from !== "platina") return `<span class="chip">趣旨 未確認</span>`;
  return "";
}

/* ---------- 判断待ちの受信箱 ---------- */
function openQuestions(){
  const out = [];
  HUB.projects.forEach(p => p.posts.forEach(x => {
    if (x.superseded || x.to !== "platina") return;
    (x.questions || []).forEach(q => {
      const id = `${x.id}#${q.key}`;
      let answer = null;
      p.posts.forEach(y => (y.answers || []).forEach(a => { if (a.post === x.id && a.q === q.key) answer = {choice: a.choice, note: a.note, proxy: a.proxy, time: y.time, via: y.via, by: y.id}; }));
      if (DRAFT[id]?.sent) answer = {choice: DRAFT[id].choice, note: DRAFT[id].note, time: DRAFT[id].sent, justNow: true, pending: !LOCAL};
      if (p.status.state === "done" && !answer) return;
      out.push({id, p, x, q, answer});
    });
  }));
  return out.sort((a,b) => b.x.time.localeCompare(a.x.time));   // 新しい質問が上。同じ投稿の中は Q1 から
}
const later = {
  get list(){ try { return JSON.parse(localStorage.getItem("hub.later") || "[]"); } catch { return []; } },
  toggle(id){ const l = this.list; localStorage.setItem("hub.later", JSON.stringify(l.includes(id) ? l.filter(i => i !== id) : [...l, id])); },
};
const dur = min => { min = Math.max(0, Math.round(min)); return min < 60 ? `${min}分` : min < 1440 ? `${Math.floor(min/60)}時間${min%60 ? min%60+"分" : ""}` : `${Math.floor(min/1440)}日`; };
const mins = (a,b) => (new Date(b) - new Date(a)) / 60000;

function askCard({id, p, x, q}){
  const d = DRAFT[id] || {}, sn = stageNames(p), isLater = later.list.includes(id);
  const pics = liveOutputs(p, x, isImg), mocks = liveOutputs(p, x, isMock);
  const imgs = pics.list.slice(0,3), papers = liveOutputs(p, x, a => a.path.endsWith(".md")), docs = papers.newer ? [] : papers.list.slice(0,2);
  const pick = q.options.find(o => o.key === d.choice);
  return `<article class="ask">
    <div class="ah"><span class="pj mini" style="background:${PJ_COLORS[pjIndex(p.id) % PJ_COLORS.length]}">${esc(p.short)}</span><span class="apj">${esc(p.title)}</span>
      <span class="wait">${dur(mins(x.time, Date.now()))}待ち</span></div>
    <h2>${esc(q.title)}</h2>
    ${q.why ? `<p class="why">${linked(q.why)}</p>` : ""}
    ${imgs.length ? `<div class="thumbs">${imgs.map(a => `<button ${G({zoom:a.path})} title="大きく見る"><img data-path="${esc(a.path)}" alt="${esc(a.path.split("/").pop())}"></button>`).join("")}</div>` : ""}
    ${mocks.list.length || docs.length ? `<div class="mats">${mocks.list.slice(0,2).map(a => mockBtn(a, "mat main")).join("")}${docs.map(a => a.board ? `<button class="mat main" ${G({home:null, p:p.id, view:"files", board:a.path, bg:"", manage:false, open:null})}>🖼 ${esc(a.board.title || a.title)}<small>${a.board.items.length}件</small></button>` : `<a class="mat" href="${esc(ghLink(a.path))}" target="_blank" rel="noopener">📝 ${esc(a.title)}</a>`).join("")}</div>` : ""}
    ${pics.newer && imgs.length || mocks.newer && mocks.list.length ? `<p class="why">この質問のあとに作り直された、新しい版を出しています。</p>` : ""}
    <div class="opts">${q.options.map(o => `<button class="opt ${d.choice === o.key ? "on" : ""}" aria-pressed="${d.choice === o.key}" data-pick="${esc(id)}" data-key="${o.key}">
      <i></i><span>${inline(o.text)} ${o.recommended ? `<em>おすすめ</em>` : ""}${o.to ? `<small>次は ${esc(sn[o.stage] || o.stage)} ・ ${esc(mname(o.to))}</small>` : ""}</span></button>`).join("")}</div>
    <textarea class="note" rows="2" maxlength="1000" data-note="${esc(id)}" placeholder="${pick ? "ひとこと添える（なくてもよい）" : "選ばずに、文章だけで答えてもよい"}" aria-label="文章で答える、またはひとこと添える">${esc(d.note || "")}</textarea>
    <div class="af"><button class="lnk" ${G({home:null, p:p.id, view:"chat", open:"post:"+x.id})}>${av(x.from,"xs")} ${esc(mname(x.from))}の申し送り</button>
      <button class="lnk r" data-later="${esc(id)}">${isLater ? "戻す" : "あとで"}</button>
      <button class="btn send" ${(pick || d.note?.trim()) && !d.busy ? "" : "disabled"} data-send="${esc(id)}">${d.busy ? "送信中" : "送る"}</button></div></article>`;
}
function doneRow({id, p, x, q, answer}){
  const o = q.options.find(o => o.key === answer.choice);
  const left = openQuestions().filter(k => k.p.id === p.id && (!k.answer || DRAFT[k.id]?.redo)).length;
  const call = answer.justNow && left ? `<div class="call">このプロジェクトは、あと${left}件答えると次へ進みます。</div>` : (answer.justNow && (o?.to || answer.choice === "TEXT")) || (answer.by && answer.by === p.status.last_handoff && p.status.state === "in_progress") ? `<div class="call">次は<b>${esc(mname(answer.justNow ? o?.to || x.from : p.status.next))}</b>の番です。<button class="btn ghost sm" data-copy="ハブの ${esc(p.id)} を見て、続きをお願い。">声かけの文をコピー</button></div>` : "";
  return `<div class="donerow"><span class="tick">✓</span><div><b>${esc(q.title)}</b><span>${esc(o?.text || (answer.choice === "TEXT" ? "文章で回答" : answer.choice))}</span>${answer.note ? `<span class="said">「${esc(answer.note)}」</span>` : ""}
    <small>${esc(p.title)} ・ ${md(answer.time)} ${hm(answer.time)}${answer.proxy ? ` ・ <em class="px">✍ ${esc(mname(answer.proxy))}が代筆</em>` : answer.via || answer.justNow ? " ・ 本人が画面で回答" : ""}${answer.pending ? " ・ ハブに反映中" : ""}</small>${call}</div>
    ${p.status.state === "done" ? "" : `<button class="lnk" data-redo="${esc(id)}">答え直す</button>`}</div>`;
}
function renderInbox(){
  const all = openQuestions(), l = later.list;
  const wait = all.filter(q => (!q.answer || DRAFT[q.id]?.redo)), now = wait.filter(q => !l.includes(q.id)), aside = wait.filter(q => l.includes(q.id));
  const done = all.filter(q => q.answer && !DRAFT[q.id]?.redo).sort((a,b) => b.answer.time.localeCompare(a.answer.time)).slice(0,10);
  return `<section class="home">${now.map(askCard).join("") || `<div class="empty">今、決めることはありません</div>`}
    ${aside.length ? `<h3>あとで（${aside.length}）</h3>${aside.map(askCard).join("")}` : ""}
    ${done.length ? `<h3>回答済み</h3>${done.map(doneRow).join("")}` : ""}</section>`;
}
/* 答えは Issue で送る。GitHub Actions（tools/apply_answers.py）がハブの投稿に変えて、Issue を閉じる */
const nowJst = () => new Date(Date.now() + 9*3600e3).toISOString().slice(0,19) + "+09:00";
const sent = {   // 送ったあと、ハブに反映されるまで覚えておく分（この端末だけ）
  load(){ try { return JSON.parse(localStorage.getItem("hub.sent") || "{}"); } catch { return {}; } },
  save(){ localStorage.setItem("hub.sent", JSON.stringify(Object.fromEntries(Object.entries(DRAFT).filter(([,d]) => d.sent && d.issue)))); },
};
async function ghIssues(path, body){
  const r = await fetch(`https://api.github.com/repos/${store.repo}/issues${path}`, {method: body ? "POST" : "GET", cache: "no-store",
    headers: {Authorization: `Bearer ${store.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}, ...(body ? {body: JSON.stringify(body)} : {})});
  if (!r.ok) throw new Error(r.status === 403 || r.status === 404 ? "答えを送れませんでした。トークンの Issues を Read and write にしてください。"
    : r.status === 401 ? "トークンが使えません（期限切れか、打ち間違い）。" : `答えを送れませんでした（${r.status}）。もう一度押してください。`);
  return r.json();
}
async function submit(id, title, human, data, patch){
  const before = DRAFT[id] || {};
  if (before.busy) return;
  DRAFT[id] = {...before, busy: true}; sendError = ""; render();
  try {
    const issue = LOCAL ? {number: 0} : await ghIssues("", {title: `[ハブ回答] ${title}`, body: `${human}\n\n\`\`\`json\n${JSON.stringify(data)}\n\`\`\``});
    DRAFT[id] = {...patch, sent: nowJst(), issue: issue.number};
    sent.save(); if (!LOCAL) watchIssue(id);
  } catch (e) { DRAFT[id] = {...before, busy: false}; sendError = e.message; }
  render();
}
/* 取り込みが終わるまで見る。断られたら理由を出して、答える前に戻す */
const watching = new Set();
async function watchIssue(id){
  const n = DRAFT[id]?.issue; if (!n || watching.has(n)) return;
  watching.add(n);
  for (let i = 0; i < 24; i++){
    await new Promise(r => setTimeout(r, i < 6 ? 5000 : 10000));
    if (DRAFT[id]?.issue !== n) break;   // 答え直した
    try {
      const it = await ghIssues("/" + n);
      if (it.state !== "closed") continue;
      if (it.state_reason === "not_planned"){
        const c = await ghIssues(`/${n}/comments`);
        sendError = c.at(-1)?.body || "答えが取り込まれませんでした。";
        delete DRAFT[id]; sent.save(); render();
      } else { DRAFT[id].taken = true; sent.save(); await loadHub(); }
      break;
    } catch { /* つながらないときは次の回でもう一度 */ }
  }
  watching.delete(n);
}
function sendAnswer(id){
  const d = DRAFT[id], k = openQuestions().find(k => k.id === id), note = (d?.note || "").trim(); if (!k || !(d?.choice || note)) return;
  const choice = d.choice || "TEXT", o = k.q.options.find(o => o.key === choice);   // TEXT = 選ばずに文章だけ
  submit(id, k.q.title, `${k.q.title}\n→ ${o?.text || "文章で回答"}${note ? `\n${note}` : ""}`, {type:"answer", project:k.p.id, post:k.x.id, q:k.q.key, choice, note}, {choice, note});
}
function keepLesson(id, state){
  const [pid, n] = id.split("#L"), l = HUB.projects.find(p => p.id === pid)?.lessons?.[+n]; if (!l) return;
  submit(id, `知見を${state}`, `${l.title}\n→ ${state}`, {type:"lesson", project:pid, title:l.title, state}, {state});
}

/* ---------- アーカイブと知見 ---------- */
function flowSteps(p){
  const order = Object.fromEntries(p.roles.map((r,i) => [r["工程ID"], i]));
  const ds = drifts(p);
  return p.posts.map((x,i) => {
    const next = p.posts[i+1], marks = [];
    if (next && order[next.stage] < order[x.stage]) marks.push(["↩ 差し戻し","q"]);
    if (x.aim === "changed") marks.push(["↪ 依頼を変更",""]);
    if (ds.some(d => d.id === x.id)) marks.push(["⚠ 趣旨ずれ","aim"]);
    if (x.state === "blocked") marks.push(["⛔ 詰まり","q"]);
    if (x.state === "question") marks.push(["❓ 判断を依頼","q"]);
    return {x, gap: i ? mins(p.posts[i-1].time, x.time) : 0, waited: i > 0 && x.from === "platina" && p.posts[i-1].to === "platina" && p.posts[i-1].from !== "platina", marks};
  });
}
function flowNumbers(p){
  const st = flowSteps(p), c = p.posts.filter(x => x.copy != null);
  return {total: p.posts.length ? mins(p.posts[0].time, p.posts.at(-1).time) : 0,
    wait: st.filter(s => s.waited).reduce((a,s) => a + s.gap, 0), waits: st.filter(s => s.waited).length,
    back: st.filter(s => s.marks.some(m => m[0].includes("差し戻し"))).length, copy: c.reduce((a,x) => a + x.copy, 0), drift: drifts(p).length};
}
function lessonCard(p, l, i){
  const id = `${p.id}#L${i}`, st = DRAFT[id]?.state || l.state, sn = stageNames(p);
  return `<article class="lesson"><div class="lh"><span class="chip stage">${esc(l.kind || "知見")}</span><span class="chip">${esc(sn[l.stage] || l.stage)}</span>${st === "残す" ? `<span class="chip copy0">✓ 残した</span>` : `<span class="chip">下書き</span>`}</div>
    <h4>${esc(l.title)}</h4><p>${inline(l.body)}</p>${l.next ? `<p class="nx"><b>次は</b> ${inline(l.next)}</p>` : ""}
    <div class="ev">根拠: ${l.evidence.map((e,n) => p.posts.some(x => x.id === e) ? `<button class="lnk" ${G({home:null, p:p.id, view:"chat", open:"post:"+e})}>${esc(mname(p.posts.find(x => x.id === e).from))}の${esc(sn[p.posts.find(x => x.id === e).stage] || "")}</button>` : esc(e)).join("、")}</div>
    ${st === "残す" ? "" : `<div class="lb"><button class="btn sm" data-keep="${esc(id)}" data-v="残す">残す</button><button class="btn ghost sm" data-keep="${esc(id)}" data-v="外す">外す</button></div>`}</article>`;
}
const lessonsOf = p => (p.lessons || []).map((l,i) => ({p,l,i})).filter(({p,l,i}) => (DRAFT[`${p.id}#L${i}`]?.state || l.state) !== "外す");
function renderArchive(){
  const done = HUB.projects.filter(p => p.status.state === "done");
  const p = done.find(p => p.id === S.arc);
  if (p) return renderArchived(p);
  const tab = S.know ? "know" : "list", kinds = ["うまくいった","つまずいた","次に変える"];
  const less = done.flatMap(lessonsOf).filter(({l}) => S.know === "" || S.know === "all" || l.kind === S.know);
  return `<section class="home wide"><div class="seg"><button class="${tab==="list"?"on":""}" ${G({know:""})}>プロジェクト ${done.length}</button><button class="${tab==="know"?"on":""}" ${G({know:"all"})}>知見 ${done.flatMap(lessonsOf).length}</button></div>
    ${tab === "list" ? done.map(p => { const n = flowNumbers(p), ls = lessonsOf(p).length;
      return `<button class="arow" ${G({arc:p.id, step:0})}><span class="pj mini" style="background:${PJ_COLORS[pjIndex(p.id) % PJ_COLORS.length]}">${esc(p.short)}</span>
        <span class="ab"><b>${esc(p.title)}</b><small>${md(p.posts.at(-1)?.time)}に完了 ・ ${dur(n.total)} ・ 差し戻し ${n.back} ・ 知見 ${ls}</small>
        <span class="mini-flow">${p.roles.map(r => `<i title="${esc(r["工程名"])}" style="background:${mcolor((p.posts.find(x => x.stage === r["工程ID"]) || {}).from)}"></i>`).join("")}</span></span><span class="caret">›</span></button>`; }).join("") || `<div class="empty">終わったプロジェクトはまだありません</div>`
    : `<div class="kinds">${["all",...kinds].map(k => `<button class="chip ${S.know===k?"stage":""}" ${G({know:k})}>${k==="all"?"すべて":k}</button>`).join("")}</div>
      <div class="lessons">${less.map(({p,l,i}) => lessonCard(p,l,i)).join("") || `<div class="empty">まだありません</div>`}</div>`}</section>`;
}
function renderArchived(p){
  const st = flowSteps(p), n = flowNumbers(p), sn = stageNames(p), k = Math.min(Math.max(S.step|0, 0), st.length-1), cur = st[k];
  return `<section class="home wide">
    <div class="nums"><div><b>${dur(n.total)}</b><span>全体の時間</span></div><div><b>${dur(n.wait)}</b><span>判断待ち（${n.waits}回）</span></div><div><b>${n.back}</b><span>差し戻し</span></div><div><b>${n.drift}</b><span>趣旨ずれ</span></div><div><b>${n.copy}</b><span>コピペ</span></div></div>
    <h3>流れをたどる</h3>
    <div class="track">${st.map((s,i) => `<button class="tk ${i===k?"on":""} ${i<k?"past":""}" ${G({step:i})} aria-label="${i+1}手目 ${esc(sn[s.x.stage]||s.x.stage)}">
      <span class="gap">${i ? dur(s.gap) : "開始"}</span>${av(s.x.from,"s")}<span class="tn">${esc(sn[s.x.stage] || s.x.stage)}</span>${s.marks.length ? `<span class="mk">${s.marks.map(m => m[0].split(" ")[0]).join("")}</span>` : ""}</button>`).join("")}</div>
    ${cur ? `<div class="stepper"><button class="btn ghost sm" ${k ? G({step:k-1}) : "disabled"}>‹ 前へ</button><span>${k+1} / ${st.length}手目</span><button class="btn ghost sm" ${k < st.length-1 ? G({step:k+1}) : "disabled"}>次へ ›</button>
      ${cur.marks.map(m => `<span class="chip ${m[1]}">${m[0]}</span>`).join("")}</div>${postCard(p, cur.x)}` : ""}
    <h3>このプロジェクトの知見</h3><div class="lessons">${lessonsOf(p).map(({p,l,i}) => lessonCard(p,l,i)).join("") || `<div class="empty">まだありません</div>`}</div>
    <div class="reuse"><div><b>この流れを次でも使う</b><span>${p.roles.map(r => esc(r["工程名"])).join(" → ")}</span></div><button class="btn sm" data-copy="${esc(p.id)} の roles.md を写して、新しいプロジェクトを始めて。残した知見も先に読んで。">依頼文をコピー</button></div>
  </section>`;
}

/* ---------- 画面 ---------- */
function renderGate(){
  return `<div class="gate-screen"><div class="gate-card">
    <h1>AIハブを開く</h1>
    <p>非公開のハブを読むために、GitHub のトークンを1回だけ入れてください。トークンはこの端末のブラウザにだけ保存され、GitHub 以外には送りません。</p>
    <ol>
      <li>GitHub の <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">新しいトークンを作る画面</a>を開く（Fine-grained token）</li>
      <li>Repository access で <b>Only select repositories</b> → <b>${esc(store.repo.split("/")[1] || "ai-hub")}</b> だけを選ぶ</li>
      <li>Permissions の Repository permissions で <b>Contents</b> を <b>Read-only</b> にする</li>
      <li>同じ場所で <b>Issues</b> を <b>Read and write</b> にする（受信箱の答えを送るため。ほかは触らない）</li>
      <li>作ったトークンを下に貼る</li>
    </ol>
    <label for="tk">トークン</label><input id="tk" type="password" autocomplete="off" placeholder="github_pat_...">
    <label for="rp">リポジトリ</label><input id="rp" value="${esc(store.repo)}">
    <button class="btn" data-act="save">開く</button>
    ${loadError ? `<div class="err">${esc(loadError)}</div>` : ""}
  </div></div>`;
}
function saveToken(){
  const t = document.getElementById("tk").value.trim(), r = document.getElementById("rp").value.trim();
  if (!t) return;
  store.token = t; store.repo = r || DEFAULT_REPO; loadHub();
}
function forget(){ store.token = ""; localStorage.removeItem("hub.sent"); DRAFT = {}; HUB = null; imgCache.clear(); render(); }

/* 描き直しても、同じ場所を見ているあいだはスクロールを保つ */
let lastPlace = "";
function render(){
  const place = JSON.stringify([S.p, S.view, S.home, S.arc, S.board, S.bg, S.manage]), top = document.querySelector(".scroll:not(.d)")?.scrollTop || 0, y = window.scrollY;
  draw();
  const el = document.querySelector(".scroll:not(.d)");
  if (el && place === lastPlace){ el.scrollTop = top; window.scrollTo(0, y); } else if (lastPlace) window.scrollTo(0, 0);
  lastPlace = place;
}
function draw(){
  document.body.classList.toggle("night", store.night);
  const app = document.getElementById("app");
  if (!LOCAL && !store.token){ app.innerHTML = renderGate(); return; }
  if (!HUB){ app.innerHTML = loadError ? renderGate() : `<div class="gate-screen"><p style="color:var(--sub)">読み込み中…</p></div>`; return; }
  if (!HUB.projects.length){ app.innerHTML = `<div class="empty">プロジェクトがまだありません</div>`; return; }

  const pi = Math.max(0, pjIndex(S.p)); const p = HUB.projects[pi];
  const sn = stageNames(p), ss = stageStates(p);
  const [pcls, ptxt] = PJ_STATE[p.status.state] || ["prog", p.status.state || "状態未記入"];
  const pjIcon = (q, i, extra="") => {
    const st = q.status.state;
    const mark = st === "waiting_platina" || st === "blocked" || q.status.next === "platina" && st !== "done" ? `<span class="badge">!</span>` : st === "done" ? `<span class="ok">✓</span>` : "";
    return `<span class="pj ${extra}" style="background:${PJ_COLORS[i % PJ_COLORS.length]}">${esc(q.short)}${mark}</span>`;
  };
  const tools = `<span class="toolbar">${loadedAt ? `<span class="updated">${hm(new Date(loadedAt.getTime() + 9*3600e3).toISOString())} 読込</span>` : ""}
    <button class="theme" data-act="reload" title="読み直す">↻</button>
    <button class="theme" data-act="theme">${store.night ? "☀ ライト" : "🌙 ナイト"}</button>
    ${LOCAL ? "" : `<button class="theme" data-act="forget" title="この端末からトークンを消す">⎋</button>`}</span>`;

  const nWait = openQuestions().filter(q => !q.answer).length, home = S.home;
  const homeBtn = (h, icon, label, n) => `<button title="${label}" aria-label="${label}${n ? ` ${n}件` : ""}" ${G({home:h, arc:null, open:null})}><span class="pj hm ${home===h?"active":""}">${icon}${n ? `<span class="badge">${n}</span>` : ""}</span></button>`;
  const rail = `<aside class="rail">${homeBtn("inbox","📥","判断待ちの受信箱",nWait)}${homeBtn("archive","📚","アーカイブ",0)}<hr>
    ${HUB.projects.map((q,i)=> q.status.state === "done" && !(q.id === S.p && !home) ? "" : `<button title="${esc(q.title)}" ${G({p:q.id,open:null,home:null})}>${pjIcon(q,i,i===pi&&!home?"active":"")}</button>`).join("")}</aside>`;

  const side = `<aside class="side">
    <div class="head"><h1>${esc(p.title)}</h1><span class="pill ${pcls}">${esc(ptxt)}</span>
      <div class="purpose">${esc(p.purpose)}</div></div>
    <nav><div class="cap">チャンネル</div>
      <button class="ch ${S.view!=="files"?"active":""}" ${G({view:"chat"})}>💬 流れと申し送り<span class="n">${p.posts.length}</span></button>
      <button class="ch ${S.view==="files"?"active":""}" ${G({view:"files"})}>📁 成果物<span class="n">${shownArtifacts(p).length}</span></button>
      <div class="cap" style="margin-top:12px">メンバー</div>
      ${HUB.members.map(m => `<div class="mem ${m.away?"away":""}">${av(m.id,"s")}<span>${esc(m.name)}<br><small>${m.away?"離席中":esc(m.skill)}</small></span></div>`).join("")}
    </nav></aside>`;

  const flow = `<section class="flowwrap">
    <div class="flowtitle"><b>全体の流れ</b><span>今: ${esc(sn[p.status.current_stage] || p.status.current_stage || "—")} ・ 次: ${esc(p.status.next ? mname(p.status.next) : "—")}</span>
      <span class="legend"><span><i style="background:var(--done)"></i>完了</span><span><i style="background:var(--now)"></i>進行中</span><span><i style="background:var(--wait)"></i>判断待ち</span><span title="投稿はあるが、まだ終わっていない">◐ 途中</span><span><i style="background:#888"></i>これから</span></span></div>
    ${p.status_text ? `<div style="font-size:12px;color:var(--sub);margin:-4px 0 10px">${inline(p.status_text.split("\n")[0])}</div>` : ""}
    <div class="flow">${p.roles.map((r,i)=>{
      const id = r["工程ID"], n = p.posts.filter(x => x.stage === id).length;
      const posters = [...new Set(p.posts.filter(x => x.stage === id).map(x => x.from))];
      const owners = posters.length ? posters : splitOwners(r["担当"]).filter(o => M[o]);
      const gate = /プラチナがOK/.test(r["終わりの条件"] || "") ? `<span class="gate">要OK</span>` : "";
      const dr = drifts(p).filter(d => d.stage === id), drOn = dr.some(d => !d.fixed);
      return `${i ? '<span class="arrow">→</span>' : ""}<button class="node ${ss[id]} ${drOn?"drift":""} ${S.open==="stage:"+id?"sel":""}" ${G({open:"stage:"+id})}>
        <div class="st">${STATE_TXT[ss[id]]}</div><div class="nm">${esc(r["工程名"] || id)}</div>
        <div class="who">${owners[0] ? av(owners[0],"xs") : ""}<span class="w">${esc(owners.length ? owners.map(mname).join(" / ") : r["担当"])}</span></div>
        <div class="meta"><span>💬 ${n}</span>${gate}</div>${dr.length ? `<div class="dm ${drOn?"":"fixed"}">${drOn ? "⚠ 趣旨ずれ?" : "✓ ずれ解消"}</div>` : ""}</button>`;
    }).join("")}</div></section>`;

  let lastDay = "";
  const chat = `<section class="chat">${p.posts.length ? p.posts.map((x,i) => {
    const d = md(x.time); const day = d !== lastDay ? `<div class="day">${d}</div>` : ""; lastDay = d;
    return `${day}<button class="msg ${x.superseded?"old":""} ${S.open==="post:"+x.id?"sel":""}" ${G({open:"post:"+x.id})}>${av(x.from)}
      <div class="body"><div class="line1"><span class="name" style="color:${mcolor(x.from)}">${esc(mname(x.from))}</span>
      <span class="to">→ ${esc(mname(x.to))}</span><span class="time">${hm(x.time)}</span></div>
      <div class="text">${esc(plain(x.summary))}</div>${chips(p,x)}</div></button>`;
  }).join("") : `<div class="empty">まだ申し送りはありません</div>`}</section>`;

  const groups = {};
  shownArtifacts(p).forEach(a => { const g = a.path.split("/")[3] || "その他"; (groups[g] ||= []).push(a); });
  const label = g => { const r = p.roles.find(r => r["工程ID"] === g || (g === "code" && r["工程ID"] === "build")); return r ? `${r["工程名"]}（${g}）` : g; };
  const board = S.board && p.artifacts.find(a => a.path === S.board && a.board);
  const files = board ? renderBoard(p, board) : S.manage ? renderManage(p, label) : `<section class="files"><div class="fhead"><span>${mb(p.artifacts.reduce((n,a) => n + a.size, 0))}${oldOnes(p).length ? ` ・ 古い版 ${oldOnes(p).length}件` : ""}</span><button class="btn ghost sm" ${G({manage:true})}>整理する</button></div>${Object.keys(groups).length ? Object.entries(groups).map(([g, list]) =>
    `<h2>${esc(label(g))}</h2>${outsFor(p, [...new Set(list.map(a => a.path.split("/").slice(0,5).join("/")))])}`).join("")
    : `<div class="empty">まだ成果物はありません</div>`}</section>`;

  let detail = "";
  if (S.open){
    const [kind, ...rest] = S.open.split(":"); const key = rest.join(":");
    let head = "", inner = "";
    if (kind === "stage"){
      const r = p.roles.find(r => r["工程ID"] === key);
      if (r){
        const posts = p.posts.filter(x => x.stage === key);
        head = `<span class="pill ${ss[key]==="done"?"done":ss[key]==="wait"?"wait":ss[key]==="now"||ss[key]==="part"?"prog":""}">${STATE_TXT[ss[key]]}</span><b>${esc(r["工程名"] || key)}</b>`;
        inner = `${posts.some(x => drifts(p).some(d => d.id === x.id)) && p.request ? `<div class="dsec"><h3>最初の依頼（プラチナの言葉）</h3><div class="req">${mdLite(p.request.replace(/^#.*$/gm,""))}</div></div>` : ""}<div class="dsec"><h3>この工程</h3><dl class="kv">
          <dt>担当</dt><dd>${esc(splitOwners(r["担当"]).map(o => M[o] ? mname(o) : o).join(" または "))}</dd>
          <dt>受け取るもの</dt><dd>${esc(r["受け取るもの"])}</dd><dt>出すもの</dt><dd>${esc(r["出すもの"])}</dd>
          <dt>終わりの条件</dt><dd>${esc(r["終わりの条件"])}</dd></dl></div>
          <div class="dsec"><h3>伝達履歴（${posts.length}件・実際の時刻順）</h3>${posts.map(x => postCard(p,x)).join("") || '<p style="color:var(--faint)">まだ投稿はありません</p>'}</div>`;
      }
    } else {
      const x = p.posts.find(x => x.id === key);
      if (x){ head = `${av(x.from,"s")}<b>${esc(sn[x.stage] || x.stage)} の申し送り</b>`; inner = `<div class="dsec">${postCard(p,x)}</div>`; }
    }
    if (inner) detail = `<aside class="detail"><div class="dhead"><button class="backbtn" ${G({open:null})}>‹</button>${head}<button class="close" ${G({open:null})}>×</button></div><div class="scroll d">${inner}</div></aside>`;
  }

  const sheet = S.sheet ? `<div class="sheet" ${G({sheet:false})}><div class="panel" data-stop><div class="grip"></div><div class="cap">プロジェクトを切り替え</div>
    ${HUB.projects.map((q,i) => `<button class="row ${i===pi?"active":""}" ${G({p:q.id,sheet:false,open:null,home:null})}>${pjIcon(q,i)}<span><b>${esc(q.title)}</b><small>${esc((PJ_STATE[q.status.state]||[,q.status.state])[1])} ・ 申し送り ${q.posts.length}件</small></span></button>`).join("")}
  </div></div>` : "";

  const zoom = S.zoom ? `<div class="zoom" ${G({zoom:null})}><img data-path="${esc(S.zoom)}" alt=""><button class="close" ${G({zoom:null})} aria-label="閉じる">×</button></div>` : "";
  const bottom = `<nav class="bottom">${[["inbox","📥","判断待ち",nWait],[null,"💬","プロジェクト",0],["archive","📚","アーカイブ",0]].map(([h,ic,lb,n]) => `<button class="${home===h||(!home&&!h)?"on":""}" ${G({home:h,arc:null,open:null})}><span>${ic}${n?`<i>${n}</i>`:""}</span>${lb}</button>`).join("")}</nav>`;
  if (home){
    const arc = home === "archive" && HUB.projects.find(q => q.id === S.arc);
    const ttl = home === "inbox" ? "📥 判断待ちの受信箱" : arc ? esc(arc.title) : "📚 アーカイブ";
    const sub = home === "inbox" ? (nWait ? `${nWait}件 ・ 新しい順` : "") : arc ? "" : "終わったプロジェクトの流れと知見";
    const back = arc ? `<button class="lnk bk" ${G({arc:null})}>‹ アーカイブ</button>` : "";
    app.innerHTML = `<div class="app homeapp">${rail}<main class="main">
      <div class="hbar">${back}<b>${ttl}</b><span class="sub">${sub}</span>${tools}</div>
      <div class="scroll">${loadError || sendError ? `<div class="err" role="alert" style="padding:10px 20px">${esc(loadError || sendError)}</div>` : ""}${home === "inbox" ? renderInbox() : renderArchive()}</div></main>${bottom}</div>${zoom}`;
    hydrateImages(); return;
  }
  app.innerHTML = `<div class="app ${detail?"open":""}">${rail}${side}
    <main class="main v-${S.view}">
      <div class="mobilebar"><button class="pjbtn" ${G({sheet:true})}>${pjIcon(p,pi)}<span class="t"><b>${esc(p.title)}</b><span class="pill ${pcls}">${esc(ptxt)}</span></span><span class="caret">▼</span></button>${tools}</div>
      <div class="tabs"><button class="${S.view==="flow"?"active":""}" ${G({view:"flow"})}>流れ</button><button class="${S.view==="chat"?"active":""}" ${G({view:"chat"})}>申し送り</button><button class="${S.view==="files"?"active":""}" ${G({view:"files"})}>成果物</button></div>
      <div class="topbar">${S.view==="files" ? "📁 成果物" : "💬 流れと申し送り"}<span class="sub">${S.view==="files" ? "工程ごとの置き場" : "時刻はハブに書き込まれた実際の時刻です"}</span>${tools}</div>
      <div class="scroll">${loadError || sendError ? `<div class="err" role="alert" style="padding:10px 20px">${esc(loadError || sendError)}</div>` : ""}${S.view==="files" ? files : flow + chat}</div>
    </main>${detail}${bottom}</div>${sheet}${zoom}`;
  hydrateImages();
}
/* CSP でインラインの onclick を禁じているので、クリックはまとめてここで受ける */
const G = patch => `data-go="${esc(JSON.stringify(patch))}"`;
document.addEventListener("click", e => {
  const el = e.target.closest("[data-go],[data-act],[data-stop],[data-pick],[data-send],[data-later],[data-redo],[data-keep],[data-copy],[data-mock],[data-selold],[data-selnone],[data-del],[data-undo]");
  if (!el || el.hasAttribute("data-stop")) return;
  if (el.dataset.go) return go(JSON.parse(el.dataset.go));
  const ds = el.dataset;
  if (ds.pick){ DRAFT[ds.pick] = {...DRAFT[ds.pick], choice: ds.key}; return render(); }
  if (ds.selold){ oldOnes(HUB.projects.find(p => p.id === S.p)).forEach(a => SEL.add(a.path)); return render(); }
  if (ds.selnone){ SEL.clear(); return render(); }
  if (ds.del) return deleteSelected(ds.del);
  if (ds.undo) return restoreFile(ds.undo);
  if (ds.mock) return openMock(ds.mock);
  if (ds.send) return sendAnswer(ds.send);
  if (ds.later){ later.toggle(ds.later); return render(); }
  if (ds.redo){ DRAFT[ds.redo] = {redo:true}; return render(); }
  if (ds.keep) return keepLesson(ds.keep, ds.v);
  if (ds.copy){ navigator.clipboard?.writeText(ds.copy).then(() => { el.textContent = "コピーしました"; }, () => { el.textContent = "コピーできませんでした"; }); return; }
  const act = ds.act;
  if (act === "reload") loadHub();
  if (act === "theme"){ store.night = !store.night; render(); }
  if (act === "forget" && confirmForget()) forget();
  if (act === "save") saveToken();
});
document.addEventListener("change", e => { const x = e.target.dataset?.sel; if (!x) return; e.target.checked ? SEL.add(x) : SEL.delete(x); render(); });
document.addEventListener("input", e => { const id = e.target.dataset?.note; if (!id) return;
  DRAFT[id] = {...DRAFT[id], note: e.target.value};
  const b = e.target.closest(".ask")?.querySelector("[data-send]"); if (b) b.disabled = !(DRAFT[id].choice || DRAFT[id].note.trim()); });
document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.id === "tk") saveToken(); });
function confirmForget(){ return window.confirm("この端末に保存したトークンを消します。次に開くときは入れ直しが必要です。"); }
function go(patch){
  sendError = "";
  if (!("board" in patch) && ("view" in patch || "home" in patch || "p" in patch)) S.board = null;
  if (!("manage" in patch) && ("view" in patch || "home" in patch || "p" in patch)) S.manage = false;
  if ("manage" in patch || "p" in patch) SEL.clear();
  Object.assign(S, patch);
  history.replaceState(null, "", "#" + encodeURIComponent(JSON.stringify({p:S.p, view:S.view, open:S.open, home:S.home, arc:S.arc, step:S.step, know:S.know, board:S.board})));
  render();
  if (patch.open && patch.open.startsWith("post:")) document.querySelector(".msg.sel")?.scrollIntoView({block:"nearest"});
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && HUB && loadedAt && Date.now() - loadedAt > 60e3) loadHub(); });
render();
if (LOCAL || store.token) loadHub();
