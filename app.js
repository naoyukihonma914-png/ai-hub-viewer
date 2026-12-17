/* AIハブ 閲覧画面
 * 非公開の ai-hub リポジトリにある hub.json（GitHub Actions が作る）を、
 * 本人の読み取り専用トークンで GitHub API から読んで表示する。見るだけで、書き込みはしない。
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
const STATE_TXT = {done:"✓ 完了", now:"● 進行中", wait:"🙋 判断待ち", todo:"○ これから"};
const PJ_STATE = {done:["done","🎉 完了"], waiting_platina:["wait","🙋 プラチナの判断待ち"], in_progress:["prog","🔄 進行中"], blocked:["wait","⛔ 詰まり"]};

let HUB = null, M = {}, loadedAt = null, loadError = "";
let S = {p:null, view:"chat", open:null, sheet:false};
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
    loadedAt = new Date();
    if (!HUB.projects.some(p => p.id === S.p)) S.p = HUB.projects[0]?.id || null;
  } catch (e) {
    loadError = e.message;
    if (e.status === 401) store.token = "";
  }
  render();
  document.querySelector(".msg.sel")?.scrollIntoView({block:"center"});
}

/* 画像は認証つきで取り、ブラウザの中だけで表示する */
const imgCache = new Map();
function hydrateImages(){
  document.querySelectorAll("img[data-path]").forEach(async img => {
    const path = img.dataset.path; img.removeAttribute("data-path");
    if (LOCAL){ img.src = "../" + path; return; }
    try {
      if (!imgCache.has(path)) imgCache.set(path, gh(path, "application/vnd.github.raw+json").then(r => r.blob()).then(b => URL.createObjectURL(b)));
      img.src = await imgCache.get(path);
    } catch { img.alt = "読めませんでした"; }
  });
}
const ghLink = (path, dir) => LOCAL ? "../" + path : `https://github.com/${store.repo}/${dir ? "tree" : "blob"}/${BRANCH}/${path.split("/").map(encodeURIComponent).join("/")}`;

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
function mdLite(s){
  const lines = (s || "").split("\n").filter(l => l.trim());
  if (!lines.length) return `<p style="color:var(--faint)">なし</p>`;
  if (lines.every(l => /^\s*[-*]\s/.test(l))) return "<ul>" + lines.map(l => `<li>${inline(l.trim().slice(2))}</li>`).join("") + "</ul>";
  return lines.map(l => `<p>${inline(l)}</p>`).join("");
}
const plain = s => (s || "").replace(/\*\*|`/g, "");
const pjIndex = id => HUB.projects.findIndex(p => p.id === id);

function stageStates(p){
  const posted = new Set(p.posts.filter(x => !x.superseded).map(x => x.stage));
  const cur = p.status.current_stage, st = p.status.state;
  return Object.fromEntries(p.roles.map(r => {
    const id = r["工程ID"];
    let s = posted.has(id) || st === "done" ? "done" : "todo";
    if (id === cur && st !== "done") s = (st === "waiting_platina" || st === "blocked") ? "wait" : "now";
    return [id, s];
  }));
}

function outsFor(p, paths){
  const items = [];
  for (const raw of paths){
    const path = raw.replace(/\/$/, "");
    if (/^https?:\/\//.test(path)){ items.push(`<a class="out dir" href="${esc(path)}" target="_blank" rel="noopener">🔗 ${esc(path)}</a>`); continue; }
    const hits = p.artifacts.filter(a => a.path === path || a.path.startsWith(path + "/"));
    if (!hits.length){ items.push(`<a class="out dir" href="${esc(ghLink(path))}" target="_blank" rel="noopener">📄 ${esc(path.split("/").slice(-2).join("/"))}</a>`); continue; }
    const imgs = hits.filter(a => /\.(png|jpe?g|gif|webp)$/i.test(a.path));
    const docs = hits.filter(a => a.path.endsWith(".md"));
    const isDir = hits.length > 1 || hits[0].path !== path;
    if (isDir && hits.length > 3 && !imgs.length){
      items.push(`<a class="out dir" href="${esc(ghLink(path, true))}" target="_blank" rel="noopener">📁 ${esc(path.split("/").slice(-2).join("/"))}（${hits.length}ファイル）</a>`); continue;
    }
    docs.slice(0,2).forEach(a => items.push(`<a class="out doc" href="${esc(ghLink(a.path))}" target="_blank" rel="noopener"><b>📝 ${esc(a.title)}${a.replaced?"（古い版）":""}</b><span>${esc(plain(a.excerpt))}</span></a>`));
    imgs.slice(0,4).forEach(a => items.push(`<a class="out" href="${esc(ghLink(a.path))}" target="_blank" rel="noopener"><img data-path="${esc(a.path)}" alt=""><div class="on">${esc(a.path.split("/").pop())}</div></a>`));
    if (imgs.length > 4) items.push(`<a class="out dir" href="${esc(ghLink(path, true))}" target="_blank" rel="noopener">ほか画像 ${imgs.length-4} 枚</a>`);
    hits.filter(a => !imgs.includes(a) && !docs.includes(a)).slice(0,1).forEach(a => items.push(`<a class="out dir" href="${esc(ghLink(a.path))}" target="_blank" rel="noopener">💾 ${esc(a.path.split("/").slice(-2).join("/"))}${hits.length>3?" ほか":""}</a>`));
  }
  return `<div class="outs">${items.join("")}</div>`;
}

function chips(p, x){
  const sn = stageNames(p);
  const c = [`<span class="chip stage">${esc(sn[x.stage] || x.stage)}</span>`];
  if (x.superseded) c.push(`<span class="chip old">訂正済み</span>`);
  if (x.state === "question") c.push(`<span class="chip q">❓ 決めてほしいこと</span>`);
  if (x.state === "blocked") c.push(`<span class="chip q">⛔ 詰まり</span>`);
  if (x.outputs.length) c.push(`<span class="chip">📎 成果物 ${x.outputs.length}</span>`);
  if (x.proxy) c.push(`<span class="chip proxy">✍ ${esc(mname(x.proxy))}が代筆</span>`);
  if (x.copy === 0) c.push(`<span class="chip copy0">コピペ0</span>`);
  if (x.copy > 0) c.push(`<span class="chip copyN">コピペ${x.copy}</span>`);
  if (x.copy == null) c.push(`<span class="chip">コピペ未記入</span>`);
  if (x.time_is_commit && x.created && Math.abs(new Date(x.time) - new Date(x.created)) / 60000 >= 5)
    c.push(`<span class="chip drift">⏱ 本文の時刻 ${hm(x.created)}（実際は ${hm(x.time)}）</span>`);
  return `<div class="chips">${c.join("")}</div>`;
}

function postCard(p, x){
  return `<div class="post">
    <div class="ph">${av(x.from,"s")}<b>${esc(mname(x.from))}</b>${x.proxy ? `<span style="color:var(--sub);font-size:12px">（代筆 ${esc(mname(x.proxy))}）</span>` : ""}
      <span style="color:var(--sub);font-size:12px">→ ${esc(mname(x.to))}</span>
      <span class="time">${md(x.time)} ${hm(x.time)} ・ <a href="${esc(ghLink(x.file))}" target="_blank" rel="noopener" style="color:inherit">${esc(x.id)}</a>${x.superseded ? " ・ 訂正済み" : ""}</span></div>
    ${x.proxy ? `<div class="proxybox">✍ この投稿は ${esc(mname(x.from))}の発言をもとに ${esc(mname(x.proxy))} が書きました。本人が書いた判断ではありません。</div>` : ""}
    <div class="pb">
      <h4>申し送り</h4>${mdLite(x.summary)}
      <h4>できたこと</h4>${mdLite(x.done_list)}
      <h4>不安な点</h4>${mdLite(x.worry)}
      <h4>次のお願い</h4>${mdLite(x.next)}
      ${x.outputs.length ? `<h4>出したもの</h4>${outsFor(p, x.outputs)}` : ""}
    </div></div>`;
}

/* ---------- 画面 ---------- */
function renderGate(){
  return `<div class="gate-screen"><div class="gate-card">
    <h1>AIハブを開く</h1>
    <p>非公開のハブを読むために、GitHub の<b>読み取り専用</b>トークンを1回だけ入れてください。トークンはこの端末のブラウザにだけ保存され、GitHub 以外には送りません。</p>
    <ol>
      <li>GitHub の <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">新しいトークンを作る画面</a>を開く（Fine-grained token）</li>
      <li>Repository access で <b>Only select repositories</b> → <b>${esc(store.repo.split("/")[1] || "ai-hub")}</b> だけを選ぶ</li>
      <li>Permissions の Repository permissions で <b>Contents</b> を <b>Read-only</b> にする（ほかは触らない）</li>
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
function forget(){ store.token = ""; HUB = null; imgCache.clear(); render(); }

function render(){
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

  const rail = `<aside class="rail"><div class="logo">AI</div><hr>
    ${HUB.projects.map((q,i)=>`<button title="${esc(q.title)}" ${G({p:q.id,open:null})}>${pjIcon(q,i,i===pi?"active":"")}</button>`).join("")}</aside>`;

  const side = `<aside class="side">
    <div class="head"><h1>${esc(p.title)}</h1><span class="pill ${pcls}">${esc(ptxt)}</span>
      <div class="purpose">${esc(p.purpose)}</div></div>
    <nav><div class="cap">チャンネル</div>
      <button class="ch ${S.view!=="files"?"active":""}" ${G({view:"chat"})}>💬 流れと申し送り<span class="n">${p.posts.length}</span></button>
      <button class="ch ${S.view==="files"?"active":""}" ${G({view:"files"})}>📁 成果物<span class="n">${p.artifacts.length}</span></button>
      <div class="cap" style="margin-top:12px">メンバー</div>
      ${HUB.members.map(m => `<div class="mem ${m.away?"away":""}">${av(m.id,"s")}<span>${esc(m.name)}<br><small>${m.away?"離席中":esc(m.skill)}</small></span></div>`).join("")}
    </nav></aside>`;

  const flow = `<section class="flowwrap">
    <div class="flowtitle"><b>全体の流れ</b><span>今: ${esc(sn[p.status.current_stage] || p.status.current_stage || "—")} ・ 次: ${esc(p.status.next ? mname(p.status.next) : "—")}</span>
      <span class="legend"><span><i style="background:var(--done)"></i>完了</span><span><i style="background:var(--now)"></i>進行中</span><span><i style="background:var(--wait)"></i>判断待ち</span><span><i style="background:#888"></i>これから</span></span></div>
    ${p.status_text ? `<div style="font-size:12px;color:var(--sub);margin:-4px 0 10px">${inline(p.status_text.split("\n")[0])}</div>` : ""}
    <div class="flow">${p.roles.map((r,i)=>{
      const id = r["工程ID"], n = p.posts.filter(x => x.stage === id).length;
      const posters = [...new Set(p.posts.filter(x => x.stage === id).map(x => x.from))];
      const owners = posters.length ? posters : splitOwners(r["担当"]).filter(o => M[o]);
      const gate = /プラチナがOK/.test(r["終わりの条件"] || "") ? `<span class="gate">要OK</span>` : "";
      return `${i ? '<span class="arrow">→</span>' : ""}<button class="node ${ss[id]} ${S.open==="stage:"+id?"sel":""}" ${G({open:"stage:"+id})}>
        <div class="st">${STATE_TXT[ss[id]]}</div><div class="nm">${esc(r["工程名"] || id)}</div>
        <div class="who">${owners[0] ? av(owners[0],"xs") : ""}<span class="w">${esc(owners.length ? owners.map(mname).join(" / ") : r["担当"])}</span></div>
        <div class="meta"><span>💬 ${n}</span>${gate}</div></button>`;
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
  p.artifacts.forEach(a => { const g = a.path.split("/")[3] || "その他"; (groups[g] ||= []).push(a); });
  const label = g => { const r = p.roles.find(r => r["工程ID"] === g || (g === "code" && r["工程ID"] === "build")); return r ? `${r["工程名"]}（${g}）` : g; };
  const files = `<section class="files">${Object.keys(groups).length ? Object.entries(groups).map(([g, list]) =>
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
        head = `<span class="pill ${ss[key]==="done"?"done":ss[key]==="wait"?"wait":ss[key]==="now"?"prog":""}">${STATE_TXT[ss[key]]}</span><b>${esc(r["工程名"] || key)}</b>`;
        inner = `<div class="dsec"><h3>この工程</h3><dl class="kv">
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
    ${HUB.projects.map((q,i) => `<button class="row ${i===pi?"active":""}" ${G({p:q.id,sheet:false,open:null})}>${pjIcon(q,i)}<span><b>${esc(q.title)}</b><small>${esc((PJ_STATE[q.status.state]||[,q.status.state])[1])} ・ 申し送り ${q.posts.length}件</small></span></button>`).join("")}
  </div></div>` : "";

  app.innerHTML = `<div class="app ${detail?"open":""}">${rail}${side}
    <main class="main v-${S.view}">
      <div class="mobilebar"><button class="pjbtn" ${G({sheet:true})}>${pjIcon(p,pi)}<span class="t"><b>${esc(p.title)}</b><span class="pill ${pcls}">${esc(ptxt)}</span></span><span class="caret">▼</span></button>${tools}</div>
      <div class="tabs"><button class="${S.view==="flow"?"active":""}" ${G({view:"flow"})}>流れ</button><button class="${S.view==="chat"?"active":""}" ${G({view:"chat"})}>申し送り</button><button class="${S.view==="files"?"active":""}" ${G({view:"files"})}>成果物</button></div>
      <div class="topbar">${S.view==="files" ? "📁 成果物" : "💬 流れと申し送り"}<span class="sub">${S.view==="files" ? "工程ごとの置き場" : "時刻はハブに書き込まれた実際の時刻です"}</span>${tools}</div>
      <div class="scroll">${loadError ? `<div class="err" style="padding:10px 20px">${esc(loadError)}</div>` : ""}${S.view==="files" ? files : flow + chat}</div>
    </main>${detail}</div>${sheet}`;
  hydrateImages();
}
/* CSP でインラインの onclick を禁じているので、クリックはまとめてここで受ける */
const G = patch => `data-go="${esc(JSON.stringify(patch))}"`;
document.addEventListener("click", e => {
  const el = e.target.closest("[data-go],[data-act],[data-stop]");
  if (!el || el.hasAttribute("data-stop")) return;
  if (el.dataset.go) return go(JSON.parse(el.dataset.go));
  const act = el.dataset.act;
  if (act === "reload") loadHub();
  if (act === "theme"){ store.night = !store.night; render(); }
  if (act === "forget" && confirmForget()) forget();
  if (act === "save") saveToken();
});
document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.id === "tk") saveToken(); });
function confirmForget(){ return window.confirm("この端末に保存したトークンを消します。次に開くときは入れ直しが必要です。"); }
function go(patch){
  Object.assign(S, patch);
  history.replaceState(null, "", "#" + encodeURIComponent(JSON.stringify({p:S.p, view:S.view, open:S.open})));
  render();
  if (patch.open && patch.open.startsWith("post:")) document.querySelector(".msg.sel")?.scrollIntoView({block:"nearest"});
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && HUB && loadedAt && Date.now() - loadedAt > 60e3) loadHub(); });
render();
if (LOCAL || store.token) loadHub();
