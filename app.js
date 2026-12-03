'use strict';

// ===== 設定 =====
const DATA_BASE = 'https://aikatsukamen.github.io/aikatsu-card-data';
const STORAGE_KEY = 'aikatsu-coord-gacha:works';
// カテゴリ情報が無く、部位で引けない作品（選択肢にも出さない）
const NO_CATEGORY_WORKS = new Set(['アイカツプラネット！']);
// 表示順
const WORK_ORDER = ['アイカツ！', 'アイカツスターズ！', 'アイカツフレンズ！', 'アイカツオンパレード！', 'アイカツ！アンコール'];

const CAT = {
  TOPS: 'トップス',
  BOTTOMS: 'ボトムス',
  TB: 'トップス＆ボトムス',
  SHOES: 'シューズ',
  ACC: 'アクセサリー',
};
const SLOT_LABELS = ['トップス', 'ボトムス', 'シューズ', 'アクセサリー'];

// ===== 状態 =====
let index = null; // index.json
let works = []; // [{ name, versions: [vid] }]
const versionCache = new Map(); // vid -> Promise<card[]>

const $ = (id) => document.getElementById(id);

// ===== データ読み込み =====
async function fetchJson(path) {
  const res = await fetch(`${DATA_BASE}/${path}`);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

/** index.json から作品→弾の一覧を作る。work が空の弾は同じ作品番号(先頭3桁)の作品に寄せる */
function buildWorks(idx) {
  const map = new Map();
  const prefixToWork = new Map();
  const orphans = [];
  for (const f of idx.files) {
    if (f.kind !== 'cards') continue;
    if (f.work) {
      if (!map.has(f.work)) map.set(f.work, []);
      map.get(f.work).push(f.version_id);
      prefixToWork.set(f.version_id.slice(0, 3), f.work);
    } else {
      orphans.push(f.version_id);
    }
  }
  for (const vid of orphans) {
    const w = prefixToWork.get(vid.slice(0, 3));
    if (w) map.get(w).push(vid);
  }
  const list = [...map.entries()]
    .filter(([name]) => !NO_CATEGORY_WORKS.has(name))
    .map(([name, versions]) => ({ name, versions }));
  list.sort((a, b) => {
    const ia = WORK_ORDER.indexOf(a.name);
    const ib = WORK_ORDER.indexOf(b.name);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return list;
}

/**
 * アピールポイント。appeal_point を優先し、数値でなければ（'-' 等）appeal_point_plus を使う。
 * どちらも数値でなければ null（不明）
 */
function toAppeal(c) {
  if (typeof c.appeal_point === 'number') return c.appeal_point;
  if (typeof c.appeal_point_plus === 'number') return c.appeal_point_plus;
  return null;
}

/**
 * 弾の JSON を読み、ガチャ用に整形する。
 * - パラレルは除外
 * - 同じ card_id・同じ画像の重複は1枚にまとめる
 * - 同じ card_id で画像が違うものは key に ~n を付けて区別する
 */
function loadVersion(vid) {
  if (!versionCache.has(vid)) {
    const p = fetchJson(`v/${vid}.json`).then((d) => {
      const seen = new Set();
      const ordinal = new Map();
      const cards = [];
      for (const c of d.cards) {
        if (c.is_parallel) continue;
        const dupKey = `${c.card_id}\t${c.image_card || ''}`;
        if (seen.has(dupKey)) continue;
        seen.add(dupKey);
        const n = ordinal.get(c.card_id) || 0;
        ordinal.set(c.card_id, n + 1);
        cards.push({
          key: `${vid}~${c.card_id}${n ? `~${n}` : ''}`,
          vid,
          card_id: c.card_id,
          name: c.name,
          category: c.category,
          rarity: c.rarity,
          type: c.type || null,
          brand: c.brand,
          appeal: toAppeal(c),
          image: c.image_card,
          series: [d.work, d.series_title].filter(Boolean).join(' '),
        });
      }
      return cards;
    });
    p.catch(() => versionCache.delete(vid));
    versionCache.set(vid, p);
  }
  return versionCache.get(vid);
}

// ===== 作品選択 =====
function loadEnabled() {
  try {
    const s = localStorage.getItem(STORAGE_KEY);
    if (s) return new Set(JSON.parse(s));
  } catch (e) {
    /* ignore */
  }
  return null;
}

function saveEnabled(set) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...set]));
  } catch (e) {
    /* ignore */
  }
}

function getEnabled() {
  return new Set([...document.querySelectorAll('#works input:checked')].map((el) => el.value));
}

function renderWorks() {
  const saved = loadEnabled();
  const box = $('works');
  box.innerHTML = '';
  for (const w of works) {
    const label = document.createElement('label');
    label.className = 'work';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = w.name;
    input.checked = saved ? saved.has(w.name) : true;
    label.classList.toggle('on', input.checked);
    input.addEventListener('change', () => {
      label.classList.toggle('on', input.checked);
      saveEnabled(getEnabled());
      updateDrawButton();
    });
    label.append(input, document.createTextNode(w.name));
    box.append(label);
  }
}

function updateDrawButton() {
  const btn = $('draw');
  const n = getEnabled().size;
  btn.disabled = n === 0;
  btn.textContent = n === 0 ? '作品を選んでね' : 'ガチャを引く！';
  $('works-open').textContent = `作品 ${n}/${works.length}`;
}

// ===== ガチャ =====
const pick = (arr) => (arr.length ? arr[Math.floor(Math.random() * arr.length)] : null);

async function buildPools(enabled) {
  const vids = works.filter((w) => enabled.has(w.name)).flatMap((w) => w.versions);
  let done = 0;
  setStatus(`カードを読み込み中… (0/${vids.length})`);
  const lists = await Promise.all(
    vids.map((v) =>
      loadVersion(v).then((cards) => {
        done++;
        setStatus(`カードを読み込み中… (${done}/${vids.length})`);
        return cards;
      }),
    ),
  );
  const pools = { [CAT.TOPS]: [], [CAT.BOTTOMS]: [], [CAT.TB]: [], [CAT.SHOES]: [], [CAT.ACC]: [] };
  for (const cards of lists) {
    for (const c of cards) {
      if (pools[c.category]) pools[c.category].push(c);
    }
  }
  return pools;
}

async function draw() {
  const btn = $('draw');
  btn.disabled = true;
  try {
    const pools = await buildPools(getEnabled());
    // トップス枠は トップス と トップス＆ボトムス から1枚。トップス＆ボトムスならボトムスは引かない
    const top = pick([...pools[CAT.TOPS], ...pools[CAT.TB]]);
    const isTB = top && top.category === CAT.TB;
    const bottom = isTB ? null : pick(pools[CAT.BOTTOMS]);
    const shoes = pick(pools[CAT.SHOES]);
    const acc = $('opt-accessory').checked ? pick(pools[CAT.ACC]) : null;
    const result = [top, bottom, shoes, acc];
    setStatus('');
    renderResult(result);
    history.replaceState(null, '', buildShareUrl(result));
  } catch (e) {
    console.error(e);
    setStatus('読み込みに失敗しました。時間をおいて再度お試しください。');
  } finally {
    updateDrawButton();
  }
}

// ===== 表示 =====
function setStatus(msg) {
  $('status').textContent = msg;
}

function renderResult(result) {
  const [top, bottom, shoes, acc] = result;
  const slots = $('slots');
  slots.innerHTML = '';
  const isTB = top && top.category === CAT.TB;

  const items = isTB
    ? [
      { label: CAT.TB, card: top },
      { label: SLOT_LABELS[2], card: shoes },
      { label: SLOT_LABELS[3], card: acc },
    ]
    : [
      { label: SLOT_LABELS[0], card: top },
      { label: SLOT_LABELS[1], card: bottom },
      { label: SLOT_LABELS[2], card: shoes },
      { label: SLOT_LABELS[3], card: acc },
    ];

  items.forEach((it, i) => {
    const el = document.createElement('div');
    el.className = 'slot' + (it.card ? '' : ' empty');
    el.style.animationDelay = `${i * 0.12}s`;
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = it.label;
    el.append(label);
    if (it.card) {
      const wrap = document.createElement('div');
      wrap.className = 'imgwrap';
      const img = document.createElement('img');
      img.src = it.card.image;
      img.alt = it.card.name;
      img.referrerPolicy = 'no-referrer';
      wrap.append(img);
      wrap.addEventListener('click', () => openDetail(it.card));
      const name = document.createElement('button');
      name.type = 'button';
      name.className = 'name';
      name.textContent = it.card.name;
      name.addEventListener('click', () => openDetail(it.card));
      el.append(wrap, name);
    } else {
      el.append(document.createTextNode('なし'));
    }
    slots.append(el);
  });

  const drawn = items.map((it) => it.card).filter(Boolean);

  const messages = buildMessages(drawn);
  const msgBox = $('message');
  msgBox.innerHTML = '';
  for (const m of messages) {
    const p = document.createElement('p');
    p.textContent = m;
    msgBox.append(p);
  }
  msgBox.hidden = messages.length === 0;

  const totalText = buildTotalText(drawn);
  $('total').textContent = totalText;

  leaveInitialMode();
  $('result').hidden = false;
  // いったんツイートは出さないこととする
  // $('tweet').hidden = false;
  $('copy').hidden = false;
  $('result').dataset.parts = JSON.stringify(
    items.filter((it) => it.card).map((it) => ({ label: it.label, name: it.card.name })),
  );
  $('result').dataset.messages = JSON.stringify(messages);
  $('result').dataset.total = totalText;
}

/** 初期表示を終え、作品パネルをダイアログへ移す */
function leaveInitialMode() {
  if (!document.body.classList.contains('is-initial')) return;
  document.body.classList.remove('is-initial');
  $('works-dialog').insertBefore($('works-panel'), $('works-close'));
}

/** カード詳細ダイアログを開く */
function openDetail(card) {
  $('detail-img').src = card.image;
  $('detail-img').alt = card.name;
  $('detail-name').textContent = card.name;
  const rows = [
    ['弾', card.series],
    ['番号', card.card_id],
    ['部位', card.category],
    ['レアリティ', card.rarity],
    ['タイプ', card.type],
    ['ブランド', card.brand],
    ['アピール', card.appeal ?? '-'],
  ];
  const dl = $('detail-meta');
  dl.innerHTML = '';
  for (const [k, v] of rows) {
    if (v === null || v === undefined || v === '') continue;
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    dl.append(dt, dd);
  }
  $('detail').showModal();
}

/** 組み合わせメッセージ。2枚以上で、全カードのタイプ／ブランドが一致したら出す */
function buildMessages(cards) {
  const messages = [];
  if (cards.length < 2) return messages;
  const sameValue = (key) => {
    const v = cards[0][key];
    return v && cards.every((c) => c[key] === v) ? v : null;
  };
  const type = sameValue('type');
  if (type) messages.push(`${type}コーデだね！`);
  const brand = sameValue('brand');
  if (brand && brand !== 'ノーブランド') messages.push(`すごーい！${brand}のコーデだよ！`);
  return messages;
}

/** アピールポイントの合計表示。数値でないカードがあれば「一部不明」を付ける */
function buildTotalText(cards) {
  const sum = cards.reduce((acc, c) => acc + (c.appeal ?? 0), 0);
  const unknown = cards.some((c) => c.appeal === null);
  return `アピールポイント合計：${sum.toLocaleString('ja-JP')}${unknown ? '（一部不明）' : ''}`;
}

// ===== 共有 =====
function buildShareUrl(result) {
  const r = result.map((c) => (c ? c.key : '-')).join(',');
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('r', r);
  return url.toString();
}

// X の文字数カウント（twitter-text の重み付け）。上限 280、URL は長さによらず 23
const X_MAX = 280;
const X_URL_LENGTH = 23;
const X_LIGHT_RANGES = [
  [0x0000, 0x10ff],
  [0x2000, 0x200d],
  [0x2010, 0x201f],
  [0x2032, 0x2037],
];

/** X の数え方での文字数（全角などは 2、半角は 1） */
function xWeightedLength(text) {
  let n = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    n += X_LIGHT_RANGES.some(([a, b]) => cp >= a && cp <= b) ? 1 : 2;
  }
  return n;
}

/**
 * 投稿本文を作る。url パラメータの分を差し引いた残りに収まるよう、
 * 見出しの短縮 → 部位名の省略 → 長いカード名の切り詰め の順で削る
 */
function buildTweetText(parts, messages, total) {
  // url は X 側で本文の後ろに半角スペース区切りで付く
  const budget = X_MAX - (1 + X_URL_LENGTH);
  const fits = (t) => xWeightedLength(t) <= budget;
  const compose = (title, withLabel, names) =>
    [title, ...parts.map((p, i) => (withLabel ? `${p.label}：${names[i]}` : names[i])), total, ...messages]
      .filter(Boolean)
      .join('\n');

  const names = parts.map((p) => p.name);
  const candidates = [
    compose('アイカツ！コーデガチャの結果はこちら！', true, names),
    compose('コーデガチャの結果！', true, names),
    compose('コーデガチャの結果！', false, names),
  ];
  for (const t of candidates) if (fits(t)) return t;

  // 長いカード名から1文字ずつ削って「…」を付ける
  const cut = [...names];
  while (!fits(compose('コーデガチャの結果！', false, cut))) {
    let longest = 0;
    cut.forEach((n, i) => {
      if ([...n].length > [...cut[longest]].length) longest = i;
    });
    const chars = [...cut[longest].replace(/…$/, '')];
    if (chars.length <= 1) break;
    cut[longest] = chars.slice(0, -1).join('') + '…';
  }
  return compose('コーデガチャの結果！', false, cut);
}

function tweet() {
  const parts = JSON.parse($('result').dataset.parts || '[]');
  const messages = JSON.parse($('result').dataset.messages || '[]');
  const total = $('result').dataset.total || '';
  const intent = new URL('https://x.com/intent/tweet');
  intent.searchParams.set('text', buildTweetText(parts, messages, total));
  intent.searchParams.set('url', location.href);
  window.open(intent.toString(), '_blank', 'noopener');
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(location.href);
    setStatus('リンクをコピーしました');
  } catch (e) {
    setStatus('コピーできませんでした');
  }
}

/** ?r=... から結果を復元する */
async function restoreFromUrl() {
  const r = new URLSearchParams(location.search).get('r');
  if (!r) return;
  const keys = r.split(',');
  if (keys.length !== 4) return;
  const vids = [...new Set(keys.filter((k) => k !== '-').map((k) => k.split('~')[0]))];
  const known = new Set(index.files.filter((f) => f.kind === 'cards').map((f) => f.version_id));
  if (vids.some((v) => !known.has(v))) {
    setStatus('共有された結果を読み込めませんでした');
    return;
  }
  setStatus('共有された結果を読み込み中…');
  const all = (await Promise.all(vids.map(loadVersion))).flat();
  const byKey = new Map(all.map((c) => [c.key, c]));
  const result = keys.map((k) => (k === '-' ? null : byKey.get(k) || null));
  setStatus('');
  renderResult(result);
}

// ===== 初期化 =====
async function init() {
  $('draw').addEventListener('click', draw);
  $('tweet').addEventListener('click', tweet);
  $('copy').addEventListener('click', copyLink);
  $('works-open').addEventListener('click', () => $('works-dialog').showModal());
  $('works-close').addEventListener('click', () => $('works-dialog').close());
  $('detail-close').addEventListener('click', () => $('detail').close());
  // ダイアログの枠の外（背景）をタップしたら閉じる
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click', (e) => {
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (!inside) dialog.close();
    });
  }
  try {
    index = await fetchJson('index.json');
    works = buildWorks(index);
    renderWorks();
    updateDrawButton();
    await restoreFromUrl();
  } catch (e) {
    console.error(e);
    setStatus('データの読み込みに失敗しました');
    $('draw').textContent = '読み込み失敗';
  }
}

init();
