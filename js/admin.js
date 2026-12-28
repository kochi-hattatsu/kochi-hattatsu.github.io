// 管理ページの画面。文字は textContent だけで入れる(HTMLとして解釈しない)。データは、名簿に載った管理者にだけGASが返す。
(function () {
  'use strict';
  var TARGET_LABEL = { public: '一般向け(誰でも見られる)', maker: 'メーカー向け', volunteer: 'ボランティア向け', skip: '載せない' };
  var KINDS = ['お知らせ', 'イベント', '単発イベント', '機器展の内容', 'タスク', 'その他'];
  var KIND_HINT = '種類: 高知ふくし機器展そのもの=「イベント」(開催の1か月前から、トップに機器展の案内カードが出る)/機器展の中のセミナー・展示・地図・資料=「機器展の内容」(機器展のページに出る。終わっても残る)/勉強会などの単発=「単発イベント」(トップ・みんなのお知らせ掲示板に出る)。日付(終了日)を過ぎると、一般向けのお知らせ・掲示板から自動で消えます。';
  var TOPICS = ['配置', '当日の流れ', '相談', '議事録置き場', 'セミナー', '定例会予定', '事務局への回答'];
  var ATTENDS = ['全員', '希望者のみ', 'リーダーのみ'];   // gas/main/Config.js と合わせる(2026-11-08 「全員参加」→「全員」)
  var PROGRESS_LABEL = { '': '(なし)', open: 'これから', doing: '対応中', done: '対応済み' };
  var TASK_LABEL = { open: 'これから', doing: '対応中', done: '済' };
  var STATUS_LABEL = { active: '公開中', withdrawn: '取り下げ済み', archived: 'アーカイブ' };
  var ERR = {
    busy: 'ほかの操作中です。少し待ってから、もう一度お試しください。',
    'ai-cap': '今月のAIの使用量が上限に達しています。',
    'ai-nokey': 'AIのキーがまだ設定されていません。',
    'last-admin': '管理者の最後の1人は、消したり、役割を下げたりできません。',
    email: 'メールアドレスの形を確認してください。', length: '12文字以上にしてください。',
    text: '内容が空か、長すぎます(12000文字まで)。',
    imgok: '新しく載せる写真があります。写っている方・個人情報を確認して、「確認しました」にチェックを入れてください。', imgmax: '写真・資料は、1つの内容に6つまでです。', imgid: '写真・資料を確認できませんでした。選び直してください。',
    imgfail: '写真・資料の保存に失敗しました。時間をおいて、もう一度お試しください。(「設定」の「写真の保存を診断する」で原因を確認できます)', drive: 'ドライブへの保存に失敗しました。(「設定」の「写真の保存を診断する」で原因を確認できます)', 'no-token': 'サイトの更新設定が未完了です(サイト更新用のトークン)。',
    files: 'ファイルを読み込めませんでした。画像(写真・スクリーンショット)か、4MBまでのPDFを、8つまで選んでください。合計で約10MBまでです。', failed: 'うまくいきませんでした。時間をおいてお試しください。'
  };

  function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'class') e.className = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  var app = document.getElementById('app');
  var view = h('div');
  var msgBox = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });

  function say(text, ok) { msgBox.className = 'status ' + (ok ? 'ok' : 'ng'); msgBox.textContent = text || ''; }
  function api(action, data) {
    var body = { action: action, idToken: window.APP.cred };
    Object.keys(data || {}).forEach(function (k) { body[k] = data[k]; });
    return window.callGas(body);
  }
  function errText(r) { return ERR[(r && (r.reason || r.error))] || ERR.failed; }
  function field(label, input) { return h('div', { class: 'field' }, [h('label', { text: label }), input]); }
  function sel(options, value, labelFn) {
    var s = h('select');
    options.forEach(function (o) { var op = h('option', { value: o, text: labelFn ? labelFn(o) : o }); if (o === value) op.selected = true; s.appendChild(op); });
    return s;
  }

  // 載せる先は、複数選べる(一般向け・ボランティア向け)。initial: 「public,volunteer」のような文字。
  function targetChecks(initial) {
    var cur = String(initial || '').split(',');
    var box = h('div', { class: 'checks', role: 'group', 'aria-label': '載せる先(複数選べます)' });
    var inputs = ['public', 'volunteer'].map(function (k) {   // メーカー向けは廃止(2026-11-05)
      var cb = h('input', { type: 'checkbox', value: k });
      cb.checked = cur.indexOf(k) >= 0;
      box.appendChild(h('label', {}, [cb, TARGET_LABEL[k]]));
      return cb;
    });
    return { box: box, get: function () { return inputs.filter(function (c) { return c.checked; }).map(function (c) { return c.value; }); } };
  }
  function targetsText(str) { return String(str || '').split(',').map(function (k) { return TARGET_LABEL[k] || ''; }).filter(Boolean).join('・'); }

  // 元の内容(何をもとに作った候補か)。文章と、元のメール・ファイルを開くリンク。
  function srcBox(text, urlStr, linkLabel) {
    var urls = String(urlStr || '').split(/\s+/).filter(function (u) { return /^https:\/\//.test(u); });
    if (!text && !urls.length) return null;
    var d = h('details', { class: 'srcbox' }, [h('summary', { text: '元の内容を見る' })]);
    if (text) d.appendChild(h('p', { class: 'src', text: text }));
    urls.forEach(function (u, i) {
      d.appendChild(h('p', {}, [h('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: linkLabel + (urls.length > 1 ? '(' + (i + 1) + ')' : '') })]));
    });
    return d;
  }

  // 話題: 一覧から選ぶか、「新しい話題を文字で入れる」を選んで入力する
  var KNOWN_TOPICS = TOPICS.slice();
  function topicInput(initial) {
    var known = KNOWN_TOPICS.slice();
    if (initial && known.indexOf(initial) < 0) known.push(initial);
    var s = h('select', { 'aria-label': '話題' });
    [''].concat(known).forEach(function (o) { var op = h('option', { value: o, text: o || '(話題なし)' }); if (o === (initial || '')) op.selected = true; s.appendChild(op); });
    s.appendChild(h('option', { value: '__new__', text: '＋ 新しい話題を文字で入れる' }));
    var t = h('input', { type: 'text', maxlength: '20', placeholder: '新しい話題(20字まで)', 'aria-label': '新しい話題' });
    t.hidden = true;
    s.addEventListener('change', function () { t.hidden = s.value !== '__new__'; if (!t.hidden) t.focus(); });
    return { box: h('div', {}, [s, t]), inputs: [s, t], get: function () { return s.value === '__new__' ? t.value.trim() : s.value; } };
  }

  // 反映したページを、すぐ開いて確かめるためのリンク(反映には1〜2分かかる)
  function fiscalYearOf(date) {
    var d = /^(\d{4})-(\d{2})/.exec(date || ''), y, m;
    if (d) { y = +d[1]; m = +d[2]; } else { var n = new Date(); y = n.getFullYear(); m = n.getMonth() + 1; }
    return m >= 4 ? y : y - 1;
  }
  function pageLinks(res, kind, targets, date) {
    var t = [].concat(targets || []), links = [];
    if (t.indexOf('public') >= 0) {
      if (kind === '機器展の内容') links.push(['機器展のページ', 'kikiten-' + fiscalYearOf(date) + '.html']);
      if (kind === 'イベント') links.push(['機器展のページ', 'kikiten-' + fiscalYearOf(date) + '.html']);
      if (kind === '単発イベント') links.push(['みんなのお知らせ', 'board.html']);
      if (['お知らせ', 'イベント', '単発イベント', 'その他'].indexOf(kind) >= 0) links.push(['トップページ', 'index.html']);
    }
    if (t.indexOf('volunteer') >= 0) links.push(['ボランティア向けページ', 'volunteer.html']);
    var old = res.parentNode && res.parentNode.querySelector('.pagelinks');
    if (old) old.remove();
    if (!links.length || !res.parentNode) return false;
    var p = h('p', { class: 'pagelinks' }, [h('span', { text: '反映されたページを開く(反映に1〜2分かかります。出ないときは、少し待って再読み込み): ' })]);
    links.forEach(function (l, i) { if (i) p.appendChild(document.createTextNode(' / ')); p.appendChild(h('a', { href: l[1], target: '_blank', rel: 'noopener noreferrer', text: l[0] })); });
    res.parentNode.insertBefore(p, res.nextSibling);
    return true;
  }

  // ---- 写真・資料を載せる(承認・修正・直接入力の画面で使う)
  var LAYOUTS = { top: '文章の上に、大きく', side: '文章の横に、小さく(パソコンの画面)', bottom: '文章の下に、並べる' };
  var IMG_MAX = 6;
  function driveIds(urlStr) {
    var ids = [];
    String(urlStr || '').split(/\s+/).forEach(function (u) { var m = /^https:\/\/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,80})/.exec(u); if (m && ids.indexOf(m[1]) < 0) ids.push(m[1]); });
    return ids;
  }
  function toB64(buf) { var b = new Uint8Array(buf), s = '', i; for (i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return btoa(s); }
  function prepFile0(f) {   // 画像は縮小(長い辺1600px・JPEG)。PDFはそのまま(4MBまで)
    if (f.type === 'application/pdf') {
      if (f.size > 4 * 1024 * 1024) return Promise.reject(new Error('big'));
      return f.arrayBuffer().then(function (buf) { return { mime: 'application/pdf', b64: toB64(buf), name: f.name }; });
    }
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return Promise.reject(new Error('type'));
    return createImageBitmap(f).then(function (bm) {
      var sc = Math.min(1, 1600 / Math.max(bm.width, bm.height)), c = document.createElement('canvas');
      c.width = Math.round(bm.width * sc); c.height = Math.round(bm.height * sc);
      c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
      return new Promise(function (ok, ng) { c.toBlob(function (bl) { bl ? bl.arrayBuffer().then(function (buf) { ok({ mime: 'image/jpeg', b64: toB64(buf), name: f.name }); }) : ng(new Error('img')); }, 'image/jpeg', 0.85); });
    });
  }
  // ファイルをドラッグして入れる場所。onFiles(ファイルの配列)。クリックでも選べる。
  function dropZone(label, multiple, onFiles) {
    var inp = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,application/pdf', 'aria-label': label });
    if (multiple) inp.multiple = true;
    inp.className = 'dz-input';
    var z = h('label', { class: 'dropzone' }, [h('span', { text: label }), inp]);
    function take(files) { var l = Array.prototype.slice.call(files || []); if (l.length) onFiles(l); }
    inp.addEventListener('change', function () { take(inp.files); inp.value = ''; });
    ['dragenter', 'dragover'].forEach(function (ev) { z.addEventListener(ev, function (e) { e.preventDefault(); z.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { z.addEventListener(ev, function (e) { e.preventDefault(); z.classList.remove('over'); }); });
    z.addEventListener('drop', function (e) { take(e.dataTransfer && e.dataTransfer.files); });
    return z;
  }
  // ほかの場所にドロップして、ブラウザがファイルを開いてしまわないように
  ['dragover', 'drop'].forEach(function (ev) { window.addEventListener(ev, function (e) { if (!e.target.closest || !e.target.closest('.dropzone')) e.preventDefault(); }); });

  function driveOpenUrl(id) { return 'https://drive.google.com/file/d/' + id + '/view'; }

  // sourceUrl: 取り込み元のファイル(Drive)のリンク。existing: いま載っているもの。layout: 並べ方。picks: 最初からチェックを入れるファイルid(AIが選んだもの)。
  // get() → { images: [...], imgOk, imgLayout, hasNew }。画像は、「載せる」にチェックしたものだけ。
  function imgPicker(sourceUrl, existing, layout, picks) {
    existing = existing || []; picks = picks || [];
    var wrap = h('details', { class: 'srcbox imgbox' }, [h('summary', { text: '写真・資料を載せる' + (existing.length ? '(いま ' + existing.length + ' 件)' : '') })]);
    var rows = [], grid = h('div', { class: 'imggrid' }), loaded = false, status = h('p', { class: 'status', role: 'status' });
    if (picks.length) wrap.open = true;
    function addRow(o) {
      var cb = h('input', { type: 'checkbox' }); cb.checked = !!o.checked;
      var alt = h('input', { type: 'text', maxlength: '80', placeholder: '写真の説明(例: 体験コーナーの様子)', 'aria-label': '写真の説明' }); alt.value = o.alt || '';
      var thumb = h('div', { class: 'imgthumb' });
      var row = { cb: cb, alt: alt, src: o.src || '', pdf: o.pdf || '', fid: o.fid || '', data: o.data || null, pdfCb: null, thumb: thumb };
      if (o.data) {   // この端末から足したもの(保存のときに、そのまま送る)
        if (o.data.mime === 'application/pdf') thumb.appendChild(h('span', { class: 'muted', text: 'PDF(資料として載ります): ' + o.data.name }));
        else thumb.appendChild(h('img', { src: 'data:' + o.data.mime + ';base64,' + o.data.b64, alt: '' }));
      }
      else if (o.src) thumb.appendChild(h('img', { src: o.src, alt: '' }));
      else if (o.pdf) thumb.appendChild(h('span', { class: 'muted', text: 'PDF資料' }));
      else thumb.appendChild(h('span', { class: 'muted', text: '読み込み中…' }));
      var lab = h('label', {}, [cb, (o.fid || o.data) ? '載せる(新しい写真・資料)' : '載せる(いま載っているもの)']);
      var right = h('div', {}, [lab, field('写真の説明(読み上げ・見えないときの代わり)', alt)]);
      if (o.fid) right.appendChild(h('p', {}, [h('a', { href: driveOpenUrl(o.fid), target: '_blank', rel: 'noopener noreferrer', text: '元のファイルを開く(Google ドライブ)' })]));
      if (o.pdf && o.src) right.appendChild(h('p', { class: 'hint', text: 'PDFの資料つき(写真を押すとPDFが開きます)' }));
      var box = h('div', { class: 'imgrow' }, [thumb, right]);
      grid.appendChild(box);
      row.right = right; row.box = box; rows.push(row);
      return row;
    }
    existing.forEach(function (e) { addRow({ src: e.src, pdf: e.pdf, alt: e.alt, checked: true }); });
    driveIds(sourceUrl).forEach(function (id) { addRow({ fid: id, checked: picks.indexOf(id) >= 0 }); });
    function loadPreview(row) {
      return api('admin.file.preview', { id: row.fid }).then(function (r) {
        row.thumb.textContent = '';
        if (r && r.ok && r.b64) {
          row.thumb.appendChild(h('img', { src: 'data:' + r.mime + ';base64,' + r.b64, alt: '' }));
          if (r.kind === 'pdf') row.thumb.appendChild(h('span', { class: 'muted', text: 'PDFの1ページ目' }));
        } else if (r && r.ok && r.kind === 'pdf') row.thumb.appendChild(h('span', { class: 'muted', text: 'PDF(表紙の画像はありません。資料として載ります)' }));
        else {   // Excel・Word など、写真としては載せられないもの(下の「元のファイルを開く」で中身を見られます)
          row.thumb.appendChild(h('span', { class: 'muted', text: '写真としては載せられません' }));
          row.cb.checked = false; row.cb.disabled = true; row.alt.disabled = true;
        }
        if (r && r.ok && r.kind === 'pdf') {
          row.pdfCb = h('input', { type: 'checkbox' });
          row.right.appendChild(h('label', {}, [row.pdfCb, 'PDFそのものも「資料を開く」で載せる']));
        }
      }).catch(function () { row.thumb.textContent = '見本を表示できません'; });
    }
    function loadAll() {
      if (loaded) return; loaded = true;
      rows.filter(function (r) { return r.fid; }).reduce(function (p, r) { return p.then(function () { return loadPreview(r); }); }, Promise.resolve());
    }
    wrap.addEventListener('toggle', function () { if (wrap.open) loadAll(); });
    if (wrap.open) setTimeout(loadAll, 0);
    function addFiles(list) {   // この端末から足す(ドラッグ・選択)。1つずつ縮小して保存する
      var left = list.slice();
      status.className = 'status'; status.textContent = '保存しています…';
      (function next() {
        var f = left.shift();
        if (!f) { status.className = 'status ok'; status.textContent = '足しました。載せるものにチェックを入れて、承認・保存してください。'; return; }
        if (rows.length >= IMG_MAX) { status.className = 'status ng'; status.textContent = ERR.imgmax; return; }
        prepFile0(f).then(function (pf) {
          addRow({ data: pf, checked: true }); wrap.open = true; next();
        }).catch(function () { status.className = 'status ng'; status.textContent = ERR.files; });
      })();
    }
    var lay = sel(['top', 'side', 'bottom'], layout || 'top', function (o) { return LAYOUTS[o]; });
    var ok = h('input', { type: 'checkbox' });
    [h('p', { class: 'hint', text: '載せたいものに「載せる」を入れてください(6件まで)。取り込んだ写真・PDFは、AIが選んだものにチェックが入っています。子どもの顔や名前が写っているものは、載せる前によく確認してください。' }),
      grid, dropZone('ここに写真・PDFをドラッグして入れる(押して選ぶこともできます)', true, addFiles), status,
      field('並べ方', lay), h('label', {}, [ok, '載せる写真に、写っている方・個人情報の問題がないことを確認しました(新しく載せるときは必須)'])].forEach(function (x) { wrap.appendChild(x); });
    return { box: wrap, get: function () {
      var images = [];
      rows.forEach(function (r) {
        if (!r.cb.checked) return;
        if (r.data) images.push({ b64: r.data.b64, mime: r.data.mime, alt: r.alt.value });
        else if (r.fid) images.push({ fid: r.fid, alt: r.alt.value, pdf: !!(r.pdfCb && r.pdfCb.checked) });
        else images.push({ src: r.src, pdf: r.pdf, alt: r.alt.value });
      });
      return { images: images, imgOk: ok.checked, imgLayout: lay.value, hasNew: images.some(function (i) { return i.fid || i.b64; }) };
    } };
  }
  function imgCheck(pk, res) {   // 送る前の確認。問題があれば文字を出して false
    if (pk.images.length > IMG_MAX) { res.className = 'status ng'; res.textContent = ERR.imgmax; return false; }
    if (pk.hasNew && !pk.imgOk) { res.className = 'status ng'; res.textContent = ERR.imgok; return false; }
    return true;
  }

  // ---- 承認待ち
  function renderPending() {
    view.textContent = '';
    view.appendChild(h('h2', { text: '承認待ち' }));
    api('admin.pending.list').then(function (r) {
      if (!r || !r.ok) { say('読み込めませんでした。もう一度ログインしてください。'); return; }
      if (!r.items.length) { view.appendChild(h('p', { class: 'muted', text: '承認待ちはありません。' })); return; }
      if (r.topics) KNOWN_TOPICS = r.topics;
      r.items.forEach(function (p) { view.appendChild(pendingCard(p)); });
    }).catch(function () { say(ERR.failed); });
  }
  function pendingCard(p) {
    var title = h('input', { type: 'text', maxlength: '80', value: p.title });
    var kind = sel(KINDS, p.kind);
    var tc = targetChecks(p.proposed_target);   // 「skip」(載せない)のときは、どれもチェックなし
    var topic = topicInput(p.topic);
    var attend = sel([''].concat(ATTENDS), p.attendance, function (o) { return o || '(指定なし)'; });
    var date = h('input', { type: 'date', value: /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : '' });
    var endDate = h('input', { type: 'date', value: '' });
    var dateText = h('input', { type: 'text', maxlength: '60', value: p.date_text || '' });
    var place = h('input', { type: 'text', maxlength: '80', value: p.place || '' });
    var summary = h('textarea', { rows: '4', maxlength: '400' }); summary.value = p.summary || '';
    var url = h('input', { type: 'url', maxlength: '300', value: p.url || '' });
    var res = h('p', { class: 'status', role: 'status' });
    var card = h('section', { class: 'item' });
    var source = srcBox(p.source_text, p.source_url, p.source === 'mail' ? '元のメールを開く(専用アカウントのGmail)' : '元のファイルを開く(Google ドライブ)');
    var badges = h('p');
    if (p.personal_flag) badges.appendChild(h('span', { class: 'badge warn', text: '個人情報が含まれる可能性' }));
    if (p.duplicate_of) badges.appendChild(h('span', { class: 'badge', text: '近い内容がすでにあります' }));
    badges.appendChild(h('span', { class: 'badge', text: '元: ' + (p.source_ref || p.source) }));
    var pick = imgPicker(p.source_url, [], 'top', String(p.img_pick || '').split(/\s+/).filter(Boolean));
    var replCb = null, repl = null;
    if (p.dup_title) {   // 近い内容が、すでにある(公開中・承認待ち)
      replCb = h('input', { type: 'checkbox' }); replCb.checked = true;
      repl = h('div', { class: 'dupbox' }, [h('p', { class: 'hint', text: '近い内容が' + p.dup_where + 'にあります: 「' + p.dup_title + '」' }),
        h('label', {}, [replCb, '入れ替える(古いほうは「取り下げ済み」/載せない扱いにします。消さないので、あとで戻せます)'])]);
    }
    var armedPublic = false;
    function decide(decision) {
      if (decision === 'approve' && !tc.get().length) {   // 載せる先が1つも選ばれていない
        res.className = 'status ng'; res.textContent = '載せる先を、1つ以上選んでください(載せないときは「載せない」を押します)。';
        return;
      }
      if (decision === 'approve' && p.personal_flag && tc.get().indexOf('public') >= 0 && !armedPublic) {   // 個人情報の可能性があるものを、一般に公開する前の再確認
        armedPublic = true; res.className = 'status ng';
        res.textContent = '個人情報が含まれる可能性があります。内容を確認して、問題なければ、もう一度「承認して載せる」を押してください。';
        return;
      }
      var pk = pick.get();
      if (decision === 'approve' && !imgCheck(pk, res)) return;
      approve.disabled = reject.disabled = true; res.textContent = '送信しています…(写真があると少し時間がかかります)';
      api('admin.pending.decide', {
        id: p.id, decision: decision, replace: (decision === 'approve' && replCb && replCb.checked) ? p.duplicate_of : '',
        images: decision === 'approve' ? pk.images : [], imgOk: pk.imgOk,
        edits: { title: title.value, kind: kind.value, targets: decision === 'reject' ? [] : tc.get(), topic: topic.get(), attendance: attend.value, date: date.value, endDate: endDate.value, dateText: dateText.value, place: place.value, summary: summary.value, url: url.value, imgLayout: pk.imgLayout }
      }).then(function (r) {
        if (r && r.ok) {
          res.className = 'status ok';
          res.textContent = decision === 'reject' ? '載せないことにしました。' :
            (r.published ? (r.site === 'updated' ? '載せました。サイトの更新は1〜2分かかります。' : (r.site === 'no-token' ? '保存しました(サイトの更新設定が未完了です)。' : '保存しました。')) : '載せないことにしました。');
          var shown = decision === 'approve' && r.published && pageLinks(res, kind.value, tc.get(), date.value);
          setTimeout(function () { card.remove(); }, shown ? 20000 : 1500);   // リンクを押せるよう、少し長く残す
        } else { res.className = 'status ng'; res.textContent = errText(r); approve.disabled = reject.disabled = false; }
      }).catch(function () { res.className = 'status ng'; res.textContent = ERR.failed; approve.disabled = reject.disabled = false; });
    }
    var approve = h('button', { class: 'btn', type: 'button', text: '承認して載せる', onclick: function () { decide('approve'); } });
    var reject = h('button', { class: 'btn-sub', type: 'button', text: '載せない', onclick: function () { decide('reject'); } });
    [badges, repl, source, field('見出し', title), field('種類', kind), field('載せる先(複数選べます)', tc.box), field('話題(ボランティア向けのとき。一覧にないものは文字で入れられます)', topic.box), field('参加区分(ボランティア向けのとき)', attend),
      field('日付(開始日)', date), field('終了日(複数日のときだけ)', endDate), field('日時の文章', dateText), field('場所', place), field('要約', summary), field('リンク(https)', url),
      pick.box, h('div', { class: 'btn-row' }, [approve, reject]), res].forEach(function (x) { if (x) card.appendChild(x); });
    return card;
  }

  // ---- 取り込み(貼り付け・画像/PDF・メール)
  // 載せ方の指定(載せる先・話題・参加区分・補足メモ)。貼り付けと画像・PDFで共通。空のものは、AIの提案に任せる。
  function presetBox() {
    var tcp = targetChecks('');   // 何も選ばなければ、AIが提案する
    var topic = sel([''].concat(KNOWN_TOPICS), '', function (o) { return o || '(おまかせ・話題なし)'; });
    var attend = sel([''].concat(ATTENDS), '', function (o) { return o || '(指定なし)'; });
    var memo = h('textarea', { rows: '2', maxlength: '300', 'aria-label': '補足メモ', placeholder: '例: 全員でなくてよいです。参加できる方だけで。' });
    var box = h('section', { class: 'item' }, [
      h('p', { class: 'hint', text: 'ここで指定すると、承認待ちに、その内容で入ります(承認のときにも直せます)。空のところは、AIが提案します。' }),
      field('載せる先(複数選べます。選ばなければ、AIが提案します)', tcp.box), field('話題(ボランティア向けのとき)', topic), field('参加区分(ボランティア向けのとき)', attend),
      field('補足メモ(任意。要約にも反映します)', memo)]);
    return {
      box: box,
      get: function () { return { targets: tcp.get(), topic: topic.value, attendance: attend.value, memo: memo.value }; },
      clear: function () { memo.value = ''; }
    };
  }

  function renderIngest() {
    view.textContent = '';
    view.appendChild(h('h2', { text: '取り込み' }));
    view.appendChild(h('p', { text: 'LINEの文章や、スクリーンショット・写真・PDFを入れると、AIが「載せる候補」に整理します。載せるかどうかは、承認待ちで決めます。' }));
    var preset = presetBox();
    view.appendChild(h('h2', { text: '載せ方の指定(任意)' }));
    view.appendChild(preset.box);

    view.appendChild(h('h2', { text: '文章の貼り付け' }));
    var ta = h('textarea', { rows: '8', maxlength: '12000', 'aria-label': '貼り付ける文章' });
    var res = h('p', { class: 'status', role: 'status' });
    var go = h('button', { class: 'btn', type: 'button', text: 'AIで整理する', onclick: function () {
      go.disabled = true; res.className = 'status'; res.textContent = '整理しています…(30秒ほどかかります)';
      api('admin.ingest.text', { text: ta.value, preset: preset.get() }).then(function (r) {
        go.disabled = false;
        if (r && r.ok) { res.className = 'status ok'; res.textContent = r.added + '件を承認待ちに入れました。'; ta.value = ''; preset.clear(); }
        else { res.className = 'status ng'; res.textContent = errText(r); }
      }).catch(function () { go.disabled = false; res.className = 'status ng'; res.textContent = ERR.failed; });
    } });
    view.appendChild(ta); view.appendChild(h('div', { class: 'btn-row' }, [go])); view.appendChild(res);

    view.appendChild(h('h2', { text: '画像・PDFの取り込み' }));
    view.appendChild(h('p', { text: 'LINEのスクリーンショットや写真、PDFを選んでください(8つまで。PDFは1つ4MBまで・合計で約10MBまで)。個人の名前や電話番号は、AIが要約に書かないようになっています。' }));
    var fin = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,application/pdf', multiple: 'multiple', 'aria-label': '画像・PDFを選ぶ' });
    var fnames = h('p', { class: 'hint' });
    function showNames() { var l = Array.prototype.slice.call(fin.files || []); fnames.textContent = l.length ? '選んだファイル(' + l.length + '件): ' + l.map(function (f) { return f.name; }).join('、') : ''; }
    fin.addEventListener('change', showNames);
    var fdrop = h('div', { class: 'dropzone', role: 'group', 'aria-label': 'ここにドラッグして入れる' }, [h('span', { text: 'ここに写真・PDFをドラッグして入れる(下のボタンで選ぶこともできます)' })]);
    ['dragenter', 'dragover'].forEach(function (ev) { fdrop.addEventListener(ev, function (e) { e.preventDefault(); fdrop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { fdrop.addEventListener(ev, function (e) { e.preventDefault(); fdrop.classList.remove('over'); }); });
    fdrop.addEventListener('drop', function (e) { var dt = e.dataTransfer; if (dt && dt.files && dt.files.length) { try { fin.files = dt.files; } catch (x) { /* 入れられないときは、下のボタンから */ } showNames(); } });
    var fres = h('p', { class: 'status', role: 'status' });
    function toB64(buf) { var b = new Uint8Array(buf), s = '', i; for (i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return btoa(s); }
    function prepFile(f) {   // 画像は縮小(長い辺1600px・JPEG)。PDFはそのまま
      if (f.type === 'application/pdf') {
        if (f.size > 4 * 1024 * 1024) return Promise.reject(new Error('big'));
        return f.arrayBuffer().then(function (buf) { return { mime: 'application/pdf', b64: toB64(buf), name: f.name }; });
      }
      if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return Promise.reject(new Error('type'));
      return createImageBitmap(f).then(function (bm) {
        var sc = Math.min(1, 1600 / Math.max(bm.width, bm.height)), c = document.createElement('canvas');
        c.width = Math.round(bm.width * sc); c.height = Math.round(bm.height * sc);
        c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
        return new Promise(function (ok, ng) { c.toBlob(function (bl) { bl ? bl.arrayBuffer().then(function (buf) { ok({ mime: 'image/jpeg', b64: toB64(buf), name: f.name }); }) : ng(new Error('img')); }, 'image/jpeg', 0.85); });
      });
    }
    var fgo = h('button', { class: 'btn', type: 'button', text: 'AIで読み取る', onclick: function () {
      var list = Array.prototype.slice.call(fin.files || []);
      if (!list.length || list.length > 8) { fres.className = 'status ng'; fres.textContent = ERR.files; return; }
      fgo.disabled = true; fres.className = 'status'; fres.textContent = '読み取っています…(1分ほどかかることがあります)';
      Promise.all(list.map(prepFile)).then(function (files) {
        var total = files.reduce(function (n, f) { return n + f.b64.length; }, 0);
        if (total > 13000000) return { ok: false, reason: 'files' };   // 合計が大きすぎる(送信の上限は約14MB)
        return api('admin.ingest.files', { files: files, preset: preset.get() });
      }).then(function (r) {
        fgo.disabled = false;
        if (r && r.ok) {
          fres.className = 'status ok'; fres.textContent = r.added + '件を承認待ちに入れました。'; fin.value = ''; fnames.textContent = ''; preset.clear();
          if (r.saveFail) { fres.className = 'status ng'; fres.textContent += ' ただし、元の写真・PDFの保存に失敗しました(コード ' + r.saveCode + (r.saveWhy ? '・' + r.saveWhy : '') + ')。このままでは、あとで写真として載せられません。「設定」の「写真の保存を診断する」を押してください。'; }
        }
        else { fres.className = 'status ng'; fres.textContent = errText(r); }
      }).catch(function () { fgo.disabled = false; fres.className = 'status ng'; fres.textContent = ERR.files; });
    } });
    view.appendChild(fdrop);
    view.appendChild(h('div', { class: 'field' }, [fin])); view.appendChild(fnames);
    view.appendChild(h('p', { class: 'hint', text: '取り込んだ写真・PDFは、承認のときに「載せる写真」の候補になります(AIが、どの内容の写真かを選んで、チェックを入れておきます)。' }));
    view.appendChild(h('div', { class: 'btn-row' }, [fgo])); view.appendChild(fres);

    view.appendChild(h('h2', { text: 'メールの取り込み' }));
    view.appendChild(h('p', { text: '専用Gmailで、ラベル「HP取込」を付けたメールだけを読みます(30分おきに自動。いますぐ読むときは下のボタン)。他のメールは読みません。' }));
    var res2 = h('p', { class: 'status', role: 'status' });
    var go2 = h('button', { class: 'btn-sub', type: 'button', text: 'いまメールを読む', onclick: function () {
      go2.disabled = true; res2.className = 'status'; res2.textContent = '読んでいます…';
      api('admin.ingest.mail').then(function (r) {
        go2.disabled = false;
        if (r && r.ok) { res2.className = 'status ok'; res2.textContent = r.added + '件を承認待ちに入れました。'; }
        else { res2.className = 'status ng'; res2.textContent = (r && r.reason === 'no-label') ? 'ラベル「HP取込」がまだありません。' : errText(r); }
      }).catch(function () { go2.disabled = false; res2.className = 'status ng'; res2.textContent = ERR.failed; });
    } });
    view.appendChild(h('div', { class: 'btn-row' }, [go2])); view.appendChild(res2);
  }

  // ---- 公開中(修正・取り下げ)
  function renderPublished() {
    view.textContent = '';
    view.appendChild(h('h2', { text: '公開中の内容' }));
    view.appendChild(h('p', { class: 'hint', text: '載せたあとの修正と、取り下げができます。取り下げは、消さずに「取り下げ済み」にするので、あとで戻せます(30日たつと自動で消えます)。来年の参考に残したいけれど、どのページにも出したくないものは「アーカイブへ移す」を使うと、消えずに「アーカイブ」タブに残ります。' }));
    view.appendChild(addBox(renderPublished));
    view.appendChild(h('h3', { text: 'いま載っているもの' }));
    var list = h('div', { class: 'list' });
    view.appendChild(list);
    api('admin.published.list').then(function (r) {
      if (!r || !r.ok) { say('読み込めませんでした。もう一度ログインしてください。'); return; }
      if (r.topics) KNOWN_TOPICS = r.topics;
      var live = r.items.filter(function (it) { return it.status !== 'archived'; });
      if (!live.length) { list.appendChild(h('p', { class: 'muted', text: 'まだ、載せた内容はありません。' })); return; }
      live.forEach(function (it) { list.appendChild(publishedCard(it)); });
    }).catch(function () { say(ERR.failed); });
  }
  // 管理者が直接入れる(勉強会などの単発のお知らせ。承認待ちを通さず、そのまま載る)
  function addBox(reload) {
    var box = h('details', { class: 'item' });
    box.appendChild(h('summary', { text: '＋ お知らせを直接入れる(勉強会など)' }));
    var title = h('input', { type: 'text', maxlength: '80' });
    var kind = sel(KINDS.slice(0, 4), '単発イベント');
    var topic = topicInput('');
    var attend = sel([''].concat(ATTENDS), '', function (o) { return o || '(指定なし)'; });
    var pick = imgPicker('', [], 'top');
    var tc = targetChecks('public');
    var date = h('input', { type: 'date' });
    var endDate = h('input', { type: 'date' });
    var dateText = h('input', { type: 'text', maxlength: '60' });
    var place = h('input', { type: 'text', maxlength: '80' });
    var summary = h('textarea', { rows: '4', maxlength: '400' });
    var url = h('input', { type: 'url', maxlength: '300' });
    var res = h('p', { class: 'status', role: 'status' });
    var go = h('button', { class: 'btn', type: 'button', text: 'これを載せる', onclick: function () {
      if (!title.value.trim()) { res.className = 'status ng'; res.textContent = '見出しを入れてください。'; return; }
      if (!tc.get().length) { res.className = 'status ng'; res.textContent = '載せる先を1つ以上選んでください。'; return; }
      var pk = pick.get();
      if (!imgCheck(pk, res)) return;
      go.disabled = true; res.className = 'status'; res.textContent = '載せています…';
      api('admin.published.add', { images: pk.images, imgOk: pk.imgOk, edits: { title: title.value, kind: kind.value, targets: tc.get(), topic: topic.get(), attendance: attend.value, date: date.value, endDate: endDate.value,
        dateText: dateText.value, place: place.value, summary: summary.value, url: url.value, imgLayout: pk.imgLayout } }).then(function (r) {
        go.disabled = false;
        if (r && r.ok) { res.className = 'status ok'; res.textContent = '載せました。' + (r.site === 'updated' ? '(サイトの更新は1〜2分かかります)' : ''); var shown = pageLinks(res, kind.value, tc.get(), date.value); setTimeout(reload, shown ? 20000 : 1500); }
        else { res.className = 'status ng'; res.textContent = errText(r); }
      }).catch(function () { go.disabled = false; res.className = 'status ng'; res.textContent = ERR.failed; });
    } });
    [h('p', { class: 'hint', text: KIND_HINT }), field('見出し', title), field('種類', kind), field('載せる先(複数選べます)', tc.box), field('話題(ボランティア向けのとき。文字で新しく入れられます)', topic.box), field('参加区分(ボランティア向けのとき)', attend), field('日付(開始日)', date),
      field('終了日(複数日のときだけ)', endDate), field('日時の文章(例: 12月5日(金)19時〜)', dateText), field('場所', place), field('内容', summary),
      field('リンク(https)', url), pick.box, h('div', { class: 'btn-row' }, [go]), res].forEach(function (x) { box.appendChild(x); });
    return box;
  }
  function publishedCard(it, onChange) {
    var card = h('section', { class: 'item' });
    var active = it.status === 'active';
    var title = h('input', { type: 'text', maxlength: '80', value: it.title });
    var kind = sel(KINDS, it.kind);
    var tcq = targetChecks(it.target);
    var topic = topicInput(it.topic);
    var attend = sel([''].concat(ATTENDS), it.attendance, function (o) { return o || '(指定なし)'; });
    var date = h('input', { type: 'date', value: /^\d{4}-\d{2}-\d{2}$/.test(it.date) ? it.date : '' });
    var endDate = h('input', { type: 'date', value: /^\d{4}-\d{2}-\d{2}$/.test(it.end_date) ? it.end_date : '' });
    var dateText = h('input', { type: 'text', maxlength: '60', value: it.date_text || '' });
    var place = h('input', { type: 'text', maxlength: '80', value: it.place || '' });
    var summary = h('textarea', { rows: '4', maxlength: '400' }); summary.value = it.summary || '';
    var url = h('input', { type: 'url', maxlength: '300', value: it.url || '' });
    var progress = sel(['', 'open', 'doing', 'done'], it.progress || '', function (o) { return PROGRESS_LABEL[o]; });
    var progNote = h('textarea', { rows: '2', maxlength: '300', placeholder: '例: 11/5 県社協へ○○を送りました' }); progNote.value = it.progress_note || '';
    var vtop = h('input', { type: 'checkbox' }); vtop.checked = it.vtop === true;   // ボランティア向けページの一番上に出す
    var res = h('p', { class: 'status', role: 'status' });
    var badges = h('p', {}, [h('span', { class: 'badge' + (active ? '' : ' warn'), text: STATUS_LABEL[it.status] || it.status }),
      h('span', { class: 'badge', text: targetsText(it.target) || it.target })]);
    var pick = imgPicker(it.source_url, it.images, it.img_layout);
    var dupNote = it.dup_title ? h('p', { class: 'hint' }, [h('span', { class: 'badge warn', text: '重複かも' }), ' 近い内容のものがほかにもあります: 「' + it.dup_title + '」。同じ内容なら、どちらかを取り下げてください。']) : null;
    var inputs = [title, kind, attend, date, endDate, dateText, place, summary, url, progress, progNote, vtop].concat(topic.inputs).concat([].slice.call(tcq.box.querySelectorAll('input')));
    if (!active) inputs.forEach(function (x) { x.disabled = true; });
    function done(r, okText) {
      if (r && r.ok) {
        res.className = 'status ok';
        res.textContent = okText + (r.site === 'updated' ? '(サイトの更新は1〜2分かかります)' : (r.site ? '(サイトの更新がうまくいきませんでした。「設定」から「公開データを作り直す」を押してください)' : ''));
        var shown = okText.indexOf('取り下げ') < 0 && pageLinks(res, kind.value, tcq.get(), date.value);
        if (onChange) setTimeout(onChange, shown ? 20000 : 1800);
        return true;
      }
      res.className = 'status ng'; res.textContent = errText(r); return false;
    }
    var save = h('button', { class: 'btn', type: 'button', text: '修正を保存', onclick: function () {
      var pk = pick.get();
      if (!imgCheck(pk, res)) return;
      save.disabled = true; res.className = 'status'; res.textContent = '保存しています…(写真があると少し時間がかかります)';
      api('admin.published.update', { id: it.id, images: pk.images, imgOk: pk.imgOk, edits: { title: title.value, kind: kind.value, targets: tcq.get(), topic: topic.get(), attendance: attend.value,
        date: date.value, endDate: endDate.value, dateText: dateText.value, place: place.value, summary: summary.value, url: url.value, imgLayout: pk.imgLayout, progress: progress.value, progressNote: progNote.value, vtop: vtop.checked } }).then(function (r) {
        save.disabled = false; done(r, '保存しました。');
      }).catch(function () { save.disabled = false; res.className = 'status ng'; res.textContent = ERR.failed; });
    } });
    var armed = false;
    var withdraw = h('button', { class: 'btn-sub', type: 'button', text: '取り下げる', onclick: function () {
      if (!armed) { armed = true; withdraw.textContent = '本当に取り下げる(もう一度押す)'; setTimeout(function () { armed = false; withdraw.textContent = '取り下げる'; }, 5000); return; }
      withdraw.disabled = true;
      api('admin.published.withdraw', { id: it.id }).then(function (r) { if (done(r, '取り下げました。')) setTimeout(function () { card.remove(); }, 1500); else withdraw.disabled = false; })
        .catch(function () { withdraw.disabled = false; res.className = 'status ng'; res.textContent = ERR.failed; });
    } });
    var restore = h('button', { class: 'btn', type: 'button', text: '公開に戻す', onclick: function () {
      restore.disabled = true;
      api('admin.published.withdraw', { id: it.id, restore: true }).then(function (r) { if (done(r, '公開に戻しました。')) setTimeout(function () { card.remove(); }, 1500); else restore.disabled = false; })
        .catch(function () { restore.disabled = false; res.className = 'status ng'; res.textContent = ERR.failed; });
    } });
    var arArmed = false;   // アーカイブへ移す(消さない。どのページにも出ない。自動でも消えない)
    var archive = h('button', { class: 'btn-sub', type: 'button', text: 'アーカイブへ移す', onclick: function () {
      if (!arArmed) { arArmed = true; archive.textContent = '本当にアーカイブへ移す(もう一度押す)'; res.className = 'status'; res.textContent = 'どのページにも出なくなります。消えはせず、「アーカイブ」タブから公開に戻せます。'; setTimeout(function () { arArmed = false; archive.textContent = 'アーカイブへ移す'; }, 5000); return; }
      archive.disabled = true;
      api('admin.published.archive', { id: it.id }).then(function (r) { if (done(r, 'アーカイブへ移しました。')) setTimeout(function () { card.remove(); }, 1500); else archive.disabled = false; })
        .catch(function () { archive.disabled = false; res.className = 'status ng'; res.textContent = ERR.failed; });
    } });
    var unarchive = h('button', { class: 'btn', type: 'button', text: '公開に戻す', onclick: function () {
      unarchive.disabled = true;
      api('admin.published.archive', { id: it.id, restore: true }).then(function (r) { if (done(r, '公開に戻しました。')) setTimeout(function () { card.remove(); }, 1500); else unarchive.disabled = false; })
        .catch(function () { unarchive.disabled = false; res.className = 'status ng'; res.textContent = ERR.failed; });
    } });
    var delArmed = false;
    var del = h('button', { class: 'btn-sub', type: 'button', text: '完全に消す', onclick: function () {
      if (!delArmed) { delArmed = true; del.textContent = '本当に消す(戻せません。もう一度押す)'; setTimeout(function () { delArmed = false; del.textContent = '完全に消す'; }, 5000); return; }
      del.disabled = true; restore.disabled = true;
      api('admin.published.delete', { id: it.id }).then(function (r) {
        if (r && r.ok) { res.className = 'status ok'; res.textContent = '消しました。'; setTimeout(function () { if (onChange) onChange(); else card.remove(); }, 1200); }
        else { del.disabled = false; restore.disabled = false; res.className = 'status ng'; res.textContent = r && r.reason === 'notfound' ? 'すでに消えているか、公開中に戻っています。' : errText(r); }
      }).catch(function () { del.disabled = false; restore.disabled = false; res.className = 'status ng'; res.textContent = ERR.failed; });
    } });
    var source = srcBox('', it.source_url, '元の資料を開く');
    [badges, dupNote, source, field('見出し', title), field('種類', kind), field('載せる先(複数選べます。あとから追加もできます)', tcq.box), field('話題(ボランティア向けのとき。一覧にないものは文字で入れられます)', topic.box),
      field('参加区分(ボランティア向けのとき)', attend), field('日付(開始日)', date), field('終了日(複数日のとき。この日を過ぎると一般向けから消えます)', endDate), field('日時の文章', dateText), field('場所', place), field('要約', summary),
      field('リンク(https)', url), field('対応状況(依頼などのとき。ボランティア向けのページに出ます)', progress), field('対応メモ(送った内容・済んだことなど。ボランティア向けのページに出ます)', progNote), h('label', { class: 'check' }, [vtop, ' ボランティア向けページの一番上に出す(集合時間・持ち物など、まず見てほしいもの)']), active ? pick.box : null, h('div', { class: 'btn-row' }, active ? [save, withdraw, archive] : (it.status === 'archived' ? [unarchive] : [restore, archive, del])), res].forEach(function (x) { if (x) card.appendChild(x); });
    return card;
  }

  // ---- やること(タスク): 状態・メモ(送った内容、済んだこと)を書き込める。消さずに「済」にして記録に残す。
  function tasksBox() {
    var box = h('section', { class: 'item' }, [h('h3', { text: 'やること(ボランティア向けページの「やること」)' })]);
    var list = h('div', { class: 'list' }), res = h('p', { class: 'status', role: 'status' });
    var nt = h('input', { type: 'text', maxlength: '80', placeholder: '新しいやること(例: ○○の資料を事務局へ送る)', 'aria-label': '新しいやること' });
    var nd = h('input', { type: 'date', 'aria-label': '期限' });
    function load() {
      list.textContent = '読み込み中です…';
      api('admin.tasks.list').then(function (r) {
        list.textContent = '';
        if (!r || !r.ok) { list.textContent = '読み込めませんでした。'; return; }
        if (!r.items.length) list.appendChild(h('p', { class: 'muted', text: 'やることは、まだありません。' }));
        r.items.forEach(function (t) { list.appendChild(taskRow(t)); });
      }).catch(function () { list.textContent = ERR.failed; });
    }
    function taskRow(t) {
      var st = sel(['open', 'doing', 'done'], t.status, function (o) { return TASK_LABEL[o]; });
      var title = h('input', { type: 'text', maxlength: '80', value: t.title });
      var due = h('input', { type: 'date', value: /^\d{4}-\d{2}-\d{2}$/.test(t.due) ? t.due : '' });
      var note = h('textarea', { rows: '2', maxlength: '300', placeholder: '送った内容・済んだことなど(ボランティア向けのページに出ます)' }); note.value = t.note || '';
      var r2 = h('p', { class: 'status', role: 'status' });
      var save = h('button', { class: 'btn-sub', type: 'button', text: '保存', onclick: function () {
        save.disabled = true; r2.className = 'status'; r2.textContent = '保存しています…';
        api('admin.tasks.update', { id: t.id, title: title.value, due: due.value, status: st.value, note: note.value }).then(function (r) {
          save.disabled = false; r2.className = 'status ' + (r && r.ok ? 'ok' : 'ng'); r2.textContent = r && r.ok ? '保存しました。' : errText(r);
        }).catch(function () { save.disabled = false; r2.className = 'status ng'; r2.textContent = ERR.failed; });
      } });
      return h('div', { class: 'item' }, [field('やること', title), field('期限', due), field('状態', st), field('対応メモ', note), h('div', { class: 'btn-row' }, [save]), r2]);
    }
    var addBtn = h('button', { class: 'btn', type: 'button', text: '足す', onclick: function () {
      if (!nt.value.trim()) { res.className = 'status ng'; res.textContent = 'やることを入れてください。'; return; }
      addBtn.disabled = true;
      api('admin.tasks.add', { title: nt.value, due: nd.value }).then(function (r) {
        addBtn.disabled = false;
        if (r && r.ok) { nt.value = ''; nd.value = ''; res.className = 'status ok'; res.textContent = '足しました。'; load(); } else { res.className = 'status ng'; res.textContent = errText(r); }
      }).catch(function () { addBtn.disabled = false; res.className = 'status ng'; res.textContent = ERR.failed; });
    } });
    [field('新しいやること', nt), field('期限(任意)', nd), h('div', { class: 'btn-row' }, [addBtn]), res, list].forEach(function (x) { box.appendChild(x); });
    load();
    return box;
  }

  // ---- ページで直す: 公開しているページと同じ見た目で並べて、そこから直す・取り下げる・写真を足す
  var PAGE_GROUPS = [
    ['top', 'トップのお知らせ'], ['board', 'みんなのお知らせ'], ['kikiten', '機器展のページ'],
    ['volunteer', 'ボランティア向け'], ['out', '取り下げ済み']
  ];
  var KEEP_DAYS = 30;   // gas/main/Config.js の WITHDRAWN_KEEP_DAYS と合わせる
  function daysLeftText(it) {   // 取り下げ済みが自動で消えるまでの日数
    var d = String(it.updated_at || it.published_at || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return '自動で消えるまで: 不明';
    var left = KEEP_DAYS - Math.floor((Date.parse(todayJst() + 'T00:00:00Z') - Date.parse(d + 'T00:00:00Z')) / 86400000);
    return left <= 0 ? '次の朝に自動で消えます' : 'あと' + left + '日で自動で消えます';
  }
  function todayJst() { var d = new Date(Date.now() + 9 * 3600000); return d.toISOString().slice(0, 10); }
  function isExpiredIt(it) { var last = it.end_date || it.date; return !!last && last < todayJst(); }
  function pageOf(it) {   // この内容が、どのページに出るか(複数のことがある)
    var g = [];
    if (it.status === 'archived') return [];   // アーカイブは「アーカイブ」タブだけ
    if (it.status !== 'active') return ['out'];
    var t = String(it.target || '').split(',');
    if (t.indexOf('public') >= 0) {
      if (it.kind === '機器展の内容' || it.kind === 'イベント') g.push('kikiten');   // イベント=機器展そのもの(トップの案内カードのもと)
      if (it.kind === '単発イベント' && !isExpiredIt(it)) g.push('board');
      if (['お知らせ', 'イベント', '単発イベント', 'その他'].indexOf(it.kind) >= 0 && !isExpiredIt(it)) g.push('top');
    }
    if (t.indexOf('volunteer') >= 0) g.push('volunteer');
    return g;
  }
  function previewItem(it) {   // 公開ページと同じ並べ方の見本
    var lay = it.images && it.images.length ? it.img_layout || 'top' : '';
    var d = h('div', { class: 'item' + (lay ? ' has-pics pics-' + lay : '') });
    var main = h('div', { class: 'item-main' });
    var when = it.date_text || it.date;
    if (when) main.appendChild(h('time', { text: when }));
    main.appendChild(h('h3', { text: it.title }));
    if (it.place) main.appendChild(h('p', { text: '場所: ' + it.place }));
    if (it.summary) main.appendChild(h('p', { text: it.summary }));
    if (it.topic) main.appendChild(h('p', { class: 'hint', text: '話題: ' + it.topic }));
    var pics = null;
    if (lay) {
      pics = h('div', { class: 'item-pics' });
      it.images.forEach(function (im) {
        if (im.src) pics.appendChild(h('figure', { class: 'pic' }, [h('img', { src: im.src, alt: im.alt || '' })]));
        else if (im.pdf) pics.appendChild(h('p', { class: 'pic-file', text: '資料(PDF)あり' }));
      });
    }
    if (lay === 'bottom') { d.appendChild(main); if (pics) d.appendChild(pics); } else { if (pics) d.appendChild(pics); d.appendChild(main); }
    return d;
  }
  var liveGroup = 'top';
  function renderLive() {
    view.textContent = '';
    view.appendChild(h('h2', { text: 'ページで直す' }));
    view.appendChild(h('p', { class: 'hint', text: '公開しているページに近い見た目で並べています。「直す」を押すと、その場で文章の修正・写真の追加・取り下げができます。' }));
    var chips = h('div', { class: 'tabs', role: 'group', 'aria-label': 'ページを選ぶ' });
    var list = h('div', { class: 'list' });
    view.appendChild(chips); view.appendChild(list);
    api('admin.published.list').then(function (r) {
      if (!r || !r.ok) { say('読み込めませんでした。もう一度ログインしてください。'); return; }
      if (r.topics) KNOWN_TOPICS = r.topics;
      var items = r.items.slice();
      var by = {}; PAGE_GROUPS.forEach(function (g) { by[g[0]] = []; });
      items.forEach(function (it) { pageOf(it).forEach(function (k) { if (by[k]) by[k].push(it); }); });
      by.top = by.top.sort(function (a, b) { return String(b.published_at).localeCompare(String(a.published_at)); });
      var topIds = by.top.slice(0, 5).map(function (x) { return x.id; });
      function show() {
        list.textContent = '';
        Array.prototype.forEach.call(chips.children, function (b) { b.className = 'tab' + (b.getAttribute('data-k') === liveGroup ? ' on' : ''); });
        var arr = by[liveGroup] || [];
        if (liveGroup === 'volunteer') { list.appendChild(tasksBox()); list.appendChild(addBox(renderLive)); }
        else if (liveGroup === 'top' || liveGroup === 'board' || liveGroup === 'kikiten') list.appendChild(addBox(renderLive));
        if (liveGroup === 'kikiten') list.appendChild(h('p', { class: 'hint', text: 'チラシ・地図の画像は、「設定」の「機器展のページのチラシ・地図」から入れ替えられます。' }));
        if (liveGroup === 'out') list.appendChild(h('p', { class: 'hint', text: '取り下げ済みは、取り下げてから' + KEEP_DAYS + '日たつと自動で消えます(毎朝)。すぐ消すときは「直す…」から「完全に消す」を押してください。消したものは戻せません(週1回のバックアップには残ります)。' }));
        if (liveGroup === 'top') list.appendChild(h('p', { class: 'hint', text: 'トップには、新しいものから5件まで出ます(「トップに出ない」の印のものは、6件目以降です)。' }));
        if (!arr.length) { list.appendChild(h('p', { class: 'muted', text: 'このページに出ている内容はありません。' })); return; }
        arr.forEach(function (it) {
          var wrap = h('div', { class: 'livewrap' });
          if (liveGroup === 'top' && topIds.indexOf(it.id) < 0) wrap.appendChild(h('p', {}, [h('span', { class: 'badge warn', text: 'トップに出ない(5件を超えています)' })]));
          if (it.dup_title) wrap.appendChild(h('p', {}, [h('span', { class: 'badge warn', text: '重複かも' }), ' 近い内容: 「' + it.dup_title + '」']));
          if (liveGroup === 'out') wrap.appendChild(h('p', {}, [h('span', { class: 'badge warn', text: daysLeftText(it) })]));
          wrap.appendChild(previewItem(it));
          var editor = null;
          var edit = h('button', { class: 'btn-sub', type: 'button', text: '直す・写真を足す・取り下げる', onclick: function () {
            if (editor) { editor.remove(); editor = null; edit.textContent = '直す・写真を足す・取り下げる'; return; }
            editor = publishedCard(it, renderLive); wrap.appendChild(editor); edit.textContent = '閉じる';
          } });
          wrap.appendChild(h('div', { class: 'btn-row' }, [edit]));
          list.appendChild(wrap);
        });
      }
      PAGE_GROUPS.forEach(function (g) {
        chips.appendChild(h('button', { class: 'tab', type: 'button', 'data-k': g[0], text: g[1] + '(' + by[g[0]].length + ')', onclick: function () { liveGroup = g[0]; show(); } }));
      });
      show();
    }).catch(function () { say(ERR.failed); });
  }

  // ---- アーカイブ(来年以降の参考に残す。どのページにも出ない。自動では消えない)
  function renderArchive() {
    view.textContent = '';
    view.appendChild(h('h2', { text: 'アーカイブ' }));
    view.appendChild(h('p', { class: 'hint', text: '「公開中」や「ページで直す」で「アーカイブへ移す」を押したものが、ここに残ります。一般向け・ボランティア向けのどのページにも出ません。取り下げと違って、自動では消えません。「公開に戻す」で、また載せられます。' }));
    var find = h('input', { type: 'search', maxlength: '40', placeholder: '題名で探す', 'aria-label': '題名で探す' });
    view.appendChild(field('探す', find));
    var box = h('div', { class: 'list' });
    view.appendChild(box);
    api('admin.published.list').then(function (r) {
      if (!r || !r.ok) { say('読み込めませんでした。もう一度ログインしてください。'); return; }
      if (r.topics) KNOWN_TOPICS = r.topics;
      var arch = r.items.filter(function (it) { return it.status === 'archived'; });
      function fyOf(it) { var y = String(it.year || '').trim(); if (/^\d{4}$/.test(y)) return y; var d = String(it.date || it.published_at || '').slice(0, 4); return /^\d{4}$/.test(d) ? d : ''; }
      function draw() {
        box.textContent = '';
        var q = find.value.replace(/[\s　]/g, '');
        var shown = arch.filter(function (it) { return !q || String(it.title || '').replace(/[\s　]/g, '').indexOf(q) >= 0; });
        if (!shown.length) { box.appendChild(h('p', { class: 'muted', text: arch.length ? '当てはまるものはありません。' : 'アーカイブは、まだありません。' })); return; }
        var years = {}; shown.forEach(function (it) { var y = fyOf(it); (years[y] = years[y] || []).push(it); });
        Object.keys(years).sort().reverse().forEach(function (y, i) {
          var det = h('details', { class: 'item' }); if (i === 0 || q) det.open = true;
          det.appendChild(h('summary', { text: (y ? y + '年度' : '年度が不明') + '(' + years[y].length + '件)' }));
          years[y].forEach(function (it) {
            var wrap = h('div', { class: 'livewrap' }), editor = null;
            wrap.appendChild(previewItem(it));
            var open = h('button', { class: 'btn-sub', type: 'button', text: '中身を見る・公開に戻す', onclick: function () {
              if (editor) { editor.remove(); editor = null; open.textContent = '中身を見る・公開に戻す'; return; }
              editor = publishedCard(it); wrap.appendChild(editor); open.textContent = '閉じる';
            } });
            wrap.appendChild(h('div', { class: 'btn-row' }, [open]));
            det.appendChild(wrap);
          });
          box.appendChild(det);
        });
      }
      find.addEventListener('input', draw);
      draw();
    }).catch(function () { say(ERR.failed); });
  }

  // ---- 公開ページの「管理」ボタンから来たとき: その1件だけを開く(#edit=番号)
  function renderOne(id) {
    view.textContent = '';
    view.appendChild(h('h2', { text: 'この1件を直す' }));
    view.appendChild(h('div', { class: 'btn-row' }, [h('button', { class: 'btn-sub', type: 'button', text: 'ほかのものも見る(一覧へ)', onclick: function () { try { history.replaceState(null, '', location.pathname); } catch (e) { /* そのまま */ } window.__selectTab(2); } })]));
    var box = h('div', { class: 'list' }); view.appendChild(box);
    api('admin.published.list').then(function (r) {
      if (!r || !r.ok) { say('読み込めませんでした。もう一度ログインしてください。'); return; }
      if (r.topics) KNOWN_TOPICS = r.topics;
      var it = r.items.filter(function (x) { return x.id === id; })[0];
      if (!it) { box.appendChild(h('p', { class: 'muted', text: 'この内容は見つかりませんでした(すでに消えたか、取り下げて30日たった可能性があります)。' })); return; }
      box.appendChild(previewItem(it));
      box.appendChild(publishedCard(it, function () { renderOne(id); }));
    }).catch(function () { say(ERR.failed); });
  }

  // ---- お問い合わせ
  function renderContacts() {
    view.textContent = '';
    view.appendChild(h('h2', { text: 'お問い合わせ' }));
    api('admin.contact.list').then(function (r) {
      if (!r || !r.ok) { say('読み込めませんでした。'); return; }
      if (!r.items.length) { view.appendChild(h('p', { class: 'muted', text: '新しいお問い合わせはありません。' })); return; }
      var REPLY = { mail: 'メールで返事希望', tel: '電話で返事希望', either: 'どちらでもよい', none: '返事は不要' };
      r.items.forEach(function (c) {
        var card = h('section', { class: 'item' });
        card.appendChild(h('time', { text: String(c.created_at).replace('T', ' ') }));
        card.appendChild(h('p', { text: (c.name || '(名前なし)') + ' / ' + (REPLY[c.reply] || '') }));
        if (c.email) card.appendChild(h('p', { text: 'メール: ' + c.email }));
        if (c.tel) card.appendChild(h('p', { text: '電話: ' + c.tel }));
        card.appendChild(h('p', { text: c.message }));
        card.appendChild(h('button', { class: 'btn-sub', type: 'button', text: '対応済みにする', onclick: function (ev) {
          ev.target.disabled = true;
          api('admin.contact.done', { id: c.id }).then(function () { card.remove(); });
        } }));
        view.appendChild(card);
      });
    }).catch(function () { say(ERR.failed); });
  }

  // ---- カルテ(相手ごとのメールのやり取り)。コピーして、そのまま貼れる形にする
  function copyText(text, res) {
    function manual() {
      var ta = h('textarea', { rows: '8', readonly: 'readonly', 'aria-label': 'コピーする文' });
      ta.value = text; res.textContent = '下の枠を長押し(右クリック)してコピーしてください。'; res.className = 'status'; res.appendChild(ta); ta.select();
    }
    if (!navigator.clipboard || !navigator.clipboard.writeText) { manual(); return; }
    navigator.clipboard.writeText(text).then(function () { res.className = 'status ok'; res.textContent = 'コピーしました。'; }, manual);
  }
  function karteText(x) {
    return [String(x.at).replace('T', ' ').slice(0, 16) + ' ' + (x.dir === 'out' ? '【こちらから送信】' : '【受信】') + ' ' + x.subject,
      x.from ? '差出人: ' + x.from : '', x.to ? '宛先: ' + x.to : '', x.cc ? 'CC: ' + x.cc : '', x.files ? '添付: ' + x.files : '', '', x.body]
      .filter(function (l, i) { return i === 5 || l !== ''; }).join('\n');
  }
  function renderKarte() {
    view.textContent = '';
    view.appendChild(h('h2', { text: 'カルテ(メールのやり取り)' }));
    view.appendChild(h('p', { class: 'hint', text: '専用Gmailの受信・送信と、ホームページのお問い合わせを、相手ごとに残しています(30分ごと)。個人のGmailから送った返事は入りません。' }));
    var st = h('p', { class: 'status', role: 'status' });
    var search = h('input', { type: 'search', placeholder: '名前・アドレス・件名で探す', 'aria-label': 'カルテを探す' });
    search.style.cssText = 'width:100%;box-sizing:border-box;font-size:16px;padding:10px;margin:8px 0';
    var list = h('div', { class: 'list' });
    view.appendChild(h('div', { class: 'btn-row' }, [h('button', { class: 'btn-sub', type: 'button', text: '今すぐ取り込む', onclick: function (ev) {
      var b = ev.target; b.disabled = true; st.className = 'status'; st.textContent = '取り込んでいます…(1〜2分かかることがあります)';
      api('admin.karte.sync').then(function (r) {
        b.disabled = false;
        if (!r || !r.ok) { st.className = 'status ng'; st.textContent = errText(r); return; }
        st.className = 'status ok'; st.textContent = r.added + '通を足しました。' + (r.more ? '続きがあります(自動でも続けます)。' : '');
        load();
      }).catch(function () { b.disabled = false; st.className = 'status ng'; st.textContent = ERR.failed; });
    } })]));
    view.appendChild(st); view.appendChild(search); view.appendChild(list);
    var people = [];
    function draw() {
      list.textContent = '';
      var q = search.value.trim().toLowerCase();
      var shown = people.filter(function (p) { return !q || (p.name + ' ' + p.who + ' ' + p.subject).toLowerCase().indexOf(q) >= 0; });
      if (!shown.length) { list.appendChild(h('p', { class: 'muted', text: 'まだありません。' })); return; }
      shown.forEach(function (p) {
        var address = p.who.indexOf('form:') === 0 ? '(メールなし)' : p.who;
        list.appendChild(h('section', { class: 'item' }, [
          h('p', { text: (p.name || address) + ' / ' + p.count + '通' }),
          h('p', { class: 'muted', text: (p.name ? address + ' ・ ' : '') + '最後: ' + p.last.slice(0, 10) + ' ' + p.subject }),
          h('button', { class: 'btn-sub', type: 'button', text: 'やり取りを見る', onclick: function () { open(p, address); } })
        ]));
      });
    }
    function open(p, address) {
      list.textContent = '読み込んでいます…';
      api('admin.karte.get', { who: p.who }).then(function (r) {
        if (!r || !r.ok) { list.textContent = errText(r); return; }
        list.textContent = '';
        var title = (p.name || '') + ' <' + address + '>';
        var res = h('p', { class: 'status', role: 'status' });
        list.appendChild(h('div', { class: 'btn-row' }, [
          h('button', { class: 'btn-sub', type: 'button', text: '一覧へ戻る', onclick: draw }),
          h('button', { class: 'btn', type: 'button', text: '全部コピー', onclick: function () {
            copyText('相手: ' + title + '\n\n' + r.items.map(karteText).join('\n\n----------\n\n'), res);
          } })
        ]));
        list.appendChild(res);
        list.appendChild(h('h3', { text: title }));
        r.items.slice().reverse().forEach(function (x) {
          var one = h('p', { class: 'status', role: 'status' });
          var body = h('p', { text: x.body }); body.style.whiteSpace = 'pre-wrap';
          list.appendChild(h('section', { class: 'item' }, [
            h('time', { text: String(x.at).replace('T', ' ').slice(0, 16) + '  ' + (x.dir === 'out' ? 'こちらから送信' : '受信') }),
            h('p', { text: x.subject }),
            x.cc ? h('p', { class: 'muted', text: 'CC: ' + x.cc }) : null,
            x.files ? h('p', { class: 'muted', text: '添付: ' + x.files }) : null,
            body,
            h('button', { class: 'btn-sub', type: 'button', text: 'この1通をコピー', onclick: function () { copyText(karteText(x), one); } }),
            one
          ]));
        });
      }).catch(function () { list.textContent = ERR.failed; });
    }
    function load() {
      api('admin.karte.list').then(function (r) {
        if (!r || !r.ok) { st.className = 'status ng'; st.textContent = errText(r); return; }
        people = r.items; draw();
      }).catch(function () { st.className = 'status ng'; st.textContent = ERR.failed; });
    }
    search.addEventListener('input', draw);
    load();
  }

  // ---- コメント(アプリづくりノート)。確認待ちを「載せる/載せない」、返信を書く。載せないは本文が消えるので2回押し
  function renderComments() {
    view.textContent = '';
    view.appendChild(h('h2', { text: 'コメント(アプリづくりノート)' }));
    view.appendChild(h('p', { class: 'hint', text: '返信を書くと、コメントの下に「発達ブース 田中より」として出ます。「載せない(消す)」を押すと、コメントはサイトから消え、本文もシートから消えます。' }));
    var modeBox = h('div', { class: 'cm-mode' });
    view.appendChild(modeBox);
    var box = h('div', { class: 'cm-admin' });
    view.appendChild(box);
    function showMode(review) {
      modeBox.textContent = '';
      modeBox.appendChild(h('p', { class: 'status ok', text: review ? 'いまの設定: 確認してから表示(「載せる」を押すまで、サイトに出ません)' : 'いまの設定: すぐに表示(送られたコメントは、すぐ記事の下に出ます)' }));
      var mres = h('p', { class: 'status', role: 'status' });
      modeBox.appendChild(h('button', { class: 'btn-sub', type: 'button', text: review ? 'すぐに表示する設定に切り替える' : '確認してから表示する設定に切り替える', onclick: function (ev) {
        ev.target.disabled = true;
        api('admin.comment.mode', { review: !review }).then(function (r) { if (r && r.ok) { say('切り替えました。', true); renderComments(); } else { ev.target.disabled = false; mres.className = 'status ng'; mres.textContent = '切り替えられませんでした。'; } }).catch(function () { ev.target.disabled = false; mres.className = 'status ng'; mres.textContent = ERR.failed; });
      } }));
      modeBox.appendChild(mres);
    }
    function card(c, pending) {
      var el = h('section', { class: 'item cm-card' });
      el.appendChild(h('time', { text: String(c.created_at || '').replace('T', ' ').slice(0, 16) + ' / 記事: ' + c.post }));
      el.appendChild(h('p', { class: 'cm-who', text: (c.name || '(名前なし)') }));
      el.appendChild(h('p', { class: 'cm-body', text: c.body }));
      var ta = h('textarea', { rows: '3', maxlength: '800', 'aria-label': '返信', placeholder: '返信(空のままなら返信なし)' });
      ta.value = c.reply || '';
      var res = h('p', { class: 'status', role: 'status' });
      var row = h('div', { class: 'btn-row' });
      function act(label, cls, fn) { var b = h('button', { class: cls, type: 'button', text: label, onclick: function () { fn(b); } }); row.appendChild(b); return b; }
      act('返信を保存', 'btn-sub', function (b) {
        b.disabled = true;
        api('admin.comment.reply', { id: c.id, reply: ta.value }).then(function (r) { b.disabled = false; res.className = 'status ' + (r && r.ok ? 'ok' : 'ng'); res.textContent = r && r.ok ? '保存しました。' : '保存できませんでした。'; }).catch(function () { b.disabled = false; res.className = 'status ng'; res.textContent = ERR.failed; });
      });
      if (pending) act('載せる', 'btn', function (b) {
        b.disabled = true;
        api('admin.comment.reply', { id: c.id, reply: ta.value }).then(function (rr) { if (!rr || !rr.ok) throw new Error('reply'); return api('admin.comment.decide', { id: c.id, decision: 'publish' }); }).then(function (r) {
          if (r && r.ok) { el.remove(); say('載せました(記事のページに、1分ほどで出ます)。', true); } else { b.disabled = false; res.className = 'status ng'; res.textContent = '載せられませんでした。'; }
        }).catch(function () { b.disabled = false; res.className = 'status ng'; res.textContent = ERR.failed; });
      });
      else act('確認待ちに戻す', 'btn-sub', function (b) {
        b.disabled = true;
        api('admin.comment.decide', { id: c.id, decision: 'unpublish' }).then(function (r) { if (r && r.ok) { el.remove(); say('確認待ちに戻しました。', true); } else b.disabled = false; });
      });
      var armed = false;
      act('載せない(消す)', 'btn-sub', function (b) {
        if (!armed) { armed = true; b.textContent = '本当に消す(もう一度押す)'; setTimeout(function () { armed = false; b.textContent = '載せない(消す)'; }, 5000); return; }
        b.disabled = true;
        api('admin.comment.decide', { id: c.id, decision: 'reject' }).then(function (r) { if (r && r.ok) { el.remove(); say('消しました。', true); } else { b.disabled = false; armed = false; } });
      });
      el.appendChild(ta); el.appendChild(row); el.appendChild(res);
      return el;
    }
    api('admin.comments.list').then(function (r) {
      if (!r || !r.ok) { say('読み込めませんでした。'); return; }
      showMode(!!r.review);
      if (r.review || r.pending.length) {
        box.appendChild(h('h3', { text: '確認待ち(' + r.pending.length + '件)' }));
        if (!r.pending.length) box.appendChild(h('p', { class: 'muted', text: '確認待ちのコメントはありません。' }));
        r.pending.forEach(function (c) { box.appendChild(card(c, true)); });
      }
      box.appendChild(h('h3', { text: '表示中(最近の' + r.published.length + '件)' }));
      if (!r.published.length) box.appendChild(h('p', { class: 'muted', text: 'まだ表示中のコメントはありません。' }));
      r.published.forEach(function (c) { box.appendChild(card(c, false)); });
    }).catch(function () { say(ERR.failed); });
  }

  // ---- 名簿
  function renderRoster() {
    view.textContent = '';
    view.appendChild(h('h2', { text: '名簿(ログインできる人)' }));
    var list = h('div', { class: 'list' });
    function load() {
      list.textContent = '';
      api('admin.roster.list').then(function (r) {
        if (!r || !r.ok) { say('読み込めませんでした。'); return; }
        r.items.forEach(function (m) {
          var row = h('div', { class: 'item' });
          row.appendChild(h('p', { text: m.email + (m.name ? '(' + m.name + ')' : '') + ' — ' + (m.role === 'admin' ? '管理者' : 'ボランティア') }));
          var armed = false;
          var del = h('button', { class: 'btn-sub', type: 'button', text: '名簿から外す', onclick: function () {
            if (!armed) { armed = true; del.textContent = '本当に外す(もう一度押す)'; setTimeout(function () { armed = false; del.textContent = '名簿から外す'; }, 5000); return; }
            api('admin.roster.remove', { email: m.email }).then(function (x) { if (x && x.ok) { say('外しました。', true); load(); } else say(errText(x)); });
          } });
          var toggle = h('button', { class: 'btn-sub', type: 'button', text: m.role === 'admin' ? 'ボランティアにする' : '管理者にする', onclick: function () {
            api('admin.roster.set', { email: m.email, role: m.role === 'admin' ? 'volunteer' : 'admin' }).then(function (x) { if (x && x.ok) { say('変更しました。', true); load(); } else say(errText(x)); });
          } });
          row.appendChild(h('div', { class: 'btn-row' }, [toggle, del]));
          list.appendChild(row);
        });
      }).catch(function () { say(ERR.failed); });
    }
    var em = h('input', { type: 'email', maxlength: '120', autocomplete: 'off' });
    var nm = h('input', { type: 'text', maxlength: '60', autocomplete: 'off' });
    var rl = sel(['volunteer', 'admin'], 'volunteer', function (o) { return o === 'admin' ? '管理者' : 'ボランティア'; });
    var add = h('button', { class: 'btn', type: 'button', text: '名簿に追加', onclick: function () {
      api('admin.roster.set', { email: em.value, role: rl.value, name: nm.value }).then(function (x) {
        if (x && x.ok) { say('追加しました。', true); em.value = nm.value = ''; load(); } else say(errText(x));
      });
    } });
    view.appendChild(list);
    view.appendChild(h('h2', { text: '追加' }));
    [field('メールアドレス(Googleアカウント)', em), field('表示名(任意)', nm), field('役割', rl), h('div', { class: 'btn-row' }, [add])].forEach(function (x) { view.appendChild(x); });
    view.appendChild(h('p', { class: 'hint', text: '外した人は、1分ほどでログインできなくなります。' }));
    load();
  }

  // ---- 設定: HP専用LINE(鍵を入れる・受け口のURL・登録の番号)。鍵は画面に出さない
  function renderLineSettings() {
    view.appendChild(h('h2', { text: 'HP専用LINE' }));
    var st = h('p', { class: 'status', role: 'status', text: '状態を確かめています…' });
    view.appendChild(st);
    function loadLine() {
      api('admin.line.status').then(function (r) {
        if (!r || !r.ok) { st.className = 'status ng'; st.textContent = '状態を読み込めませんでした。'; return; }
        var t = !r.hasToken ? '鍵: 未設定' : (r.tokenOk ? '鍵: OK' : '鍵: 入っていますが、LINEに断られました(コード ' + r.tokenCode + ')。入れ直してください');
        st.className = 'status ' + (r.tokenOk && r.registered ? 'ok' : 'ng');
        st.textContent = t + ' / 田中さんのLINEの登録: ' + (r.registered ? '済み' : 'まだ') + (r.basicId ? ' / LINEのID: ' + r.basicId : '') + (r.registered ? ' / 読み込み待ち: ' + r.waiting + '件' : '') +
          (r.dayOver ? ' / 今日の上限に達したため、LINEの' + ({ in: '受け取り', run: '読み込み', push: '通知' }[r.dayOver] || '処理') + 'を止めています(明日、自動で再開)' : '');
      }).catch(function () { st.className = 'status ng'; st.textContent = ERR.failed; });
    }
    loadLine();

    view.appendChild(h('h3', { text: '① LINEの鍵を入れる' }));
    view.appendChild(h('p', { class: 'hint', text: 'LINE Developers の「Messaging API設定」の一番下にある「チャネルアクセストークン(長期)」の文字列を、コピーして貼り付けてください。保存したあとは、画面には出ません。' }));
    var tk = h('input', { id: 'line-token', type: 'password', autocomplete: 'off', maxlength: '400' });
    var tres = h('p', { class: 'status', role: 'status' });
    view.appendChild(field('チャネルアクセストークン(長期)', tk));
    view.appendChild(h('div', { class: 'btn-row' }, [h('button', { class: 'btn', type: 'button', text: '鍵を保存する', onclick: function () {
      tres.className = 'status'; tres.textContent = 'LINEに確かめています…';
      api('admin.line.setToken', { token: tk.value }).then(function (r) {
        if (r && r.ok) { tres.className = 'status ok'; tres.textContent = '保存しました。LINEで使える鍵でした。'; tk.value = ''; loadLine(); }
        else if (r && r.reason === 'format') { tres.className = 'status ng'; tres.textContent = '鍵の形ではありません。前後の空白や、別の文字が入っていないか確かめてください。'; }
        else if (r && r.reason === 'rejected') { tres.className = 'status ng'; tres.textContent = 'LINEに断られました(コード ' + r.code + ')。「チャネルアクセストークン(長期)」をコピーし直してください。保存はしていません。'; }
        else { tres.className = 'status ng'; tres.textContent = errText(r); }
      }).catch(function () { tres.className = 'status ng'; tres.textContent = ERR.failed; });
    } })]));
    view.appendChild(tres);

    view.appendChild(h('h3', { text: '② LINEに入れる受け口のURL' }));
    view.appendChild(h('p', { class: 'hint', text: 'LINE Developers の「Messaging API設定」の「Webhook URL」に貼り付けて、「Webhookの利用」をオンにしてください。' }));
    var gas = (typeof GAS_URL === 'string') ? GAS_URL : '';
    var ures = h('p', { class: 'status', role: 'status' });
    var urlBox = h('input', { id: 'line-webhook-url', type: 'text', readonly: 'readonly', value: gas });
    view.appendChild(field('Webhook URL', urlBox));
    view.appendChild(h('div', { class: 'btn-row' }, [h('button', { class: 'btn-sub', type: 'button', text: 'URLをコピーする', onclick: function () {
      function fallback() { urlBox.focus(); urlBox.select(); ures.className = 'status'; ures.textContent = '選んだ状態にしました。長押し(右クリック)でコピーしてください。'; }
      try {
        navigator.clipboard.writeText(gas).then(function () { ures.className = 'status ok'; ures.textContent = 'コピーしました。'; }, fallback);
      } catch (e) { fallback(); }
    } })]));
    view.appendChild(ures);

    view.appendChild(h('h3', { text: '③ 田中さんのLINEを登録する' }));
    view.appendChild(h('p', { class: 'hint', text: 'HP専用LINEを友だちに追加してから、下のボタンで番号を出し、HP専用LINEに「登録 番号」と送ってください(10分だけ使えます)。登録したLINEからの転送だけを受け付けます。' }));
    var cres = h('p', { class: 'status', role: 'status' });
    view.appendChild(h('div', { class: 'btn-row' }, [h('button', { class: 'btn-sub', type: 'button', text: '登録の番号を出す', onclick: function () {
      api('admin.line.regCode').then(function (r) {
        if (r && r.ok) { cres.className = 'status ok'; cres.textContent = 'HP専用LINEに「登録 ' + r.code + '」と送ってください(' + r.minutes + '分以内)。送ったら、このページを開き直すと「登録: 済み」になります。'; }
        else { cres.className = 'status ng'; cres.textContent = errText(r); }
      }).catch(function () { cres.className = 'status ng'; cres.textContent = ERR.failed; });
    } })]));
    view.appendChild(cres);

    view.appendChild(h('h3', { text: '④ LINEの下のメニューを作る' }));
    view.appendChild(h('p', { class: 'hint', text: 'HP専用LINEの下に「やること・締切/確認待ちの案/使い方」のボタンを出します。①〜③が済んでから、1回押してください(作り直すときも、もう一度押せば入れ替わります)。' }));
    var mres = h('p', { class: 'status', role: 'status' });
    view.appendChild(h('div', { class: 'btn-row' }, [h('button', { class: 'btn-sub', type: 'button', text: 'LINEのメニューを作る', onclick: function () {
      mres.className = 'status'; mres.textContent = '作っています…';
      api('admin.line.menu').then(function (r) {
        if (r && r.ok) { mres.className = 'status ok'; mres.textContent = '作りました。LINEのトークを開き直すと、下にメニューが出ます。'; }
        else { mres.className = 'status ng'; mres.textContent = 'うまくいきませんでした(' + ({ token: '鍵が未設定', site: 'サイトのURLが未設定', image: 'メニューの絵が見つかりません。サイトの公開を待ってから押してください', create: 'LINEに断られました', upload: '絵の登録に失敗', 'default': 'メニューの切り替えに失敗' }[r && r.reason] || '原因不明') + (r && r.code ? '・コード ' + r.code : '') + ')。'; }
      }).catch(function () { mres.className = 'status ng'; mres.textContent = ERR.failed; });
    } })]));
    view.appendChild(mres);
  }

  // ---- 設定: 機器展のページ(kikiten-YYYY.html)のチラシ・地図。年ごとに入れ替える(data/kikiten_media.json)
  var MEDIA_SLOTS = [['flyer', 'チラシ'], ['map', '地図(会場の配置図・会場までの地図など)']];
  function prepMedia(f) {   // チラシの字が読めるよう、長い辺2400pxまで(JPEG)
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return Promise.reject(new Error('type'));
    return createImageBitmap(f).then(function (bm) {
      var sc = Math.min(1, 2400 / Math.max(bm.width, bm.height)), c = document.createElement('canvas');
      c.width = Math.round(bm.width * sc); c.height = Math.round(bm.height * sc);
      var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bm, 0, 0, c.width, c.height);
      return new Promise(function (ok, ng) {
        c.toBlob(function (bl) { bl ? bl.arrayBuffer().then(function (buf) { ok({ mime: 'image/jpeg', b64: toB64(buf) }); }) : ng(new Error('img')); }, 'image/jpeg', 0.86);
      });
    });
  }
  function renderMediaSettings() {
    view.appendChild(h('h2', { text: '機器展のページのチラシ・地図' }));
    view.appendChild(h('p', { class: 'hint', text: '年ごとの機器展のページに載せる、チラシと地図の画像です。年を選んで、画像を足す・並べ替える・外す・説明を書く → 「この年の分を保存する」。来年度のページができたら、年を来年度に切り替えて入れてください(前の年の分は、そのまま残ります)。' }));
    var fy = fiscalYearOf(todayJst());
    var yearSel = sel([String(fy + 1), String(fy), String(fy - 1)], String(fy), function (y) { return y + '年度' + (y === String(fy) ? '(今年度)' : ''); });
    yearSel.id = 'media-year';
    var area = h('div', {});
    var mres = h('p', { class: 'status', role: 'status' });
    var all = [], rows = [];
    var saveBtn = h('button', { class: 'btn', type: 'button', text: 'この年の分を保存する', onclick: save });
    view.appendChild(field('年度', yearSel));
    view.appendChild(area);
    view.appendChild(h('div', { class: 'btn-row' }, [saveBtn]));
    view.appendChild(mres);
    function draw() {
      area.textContent = '';
      var y = yearSel.value;
      area.appendChild(h('p', { class: 'hint' }, ['載せる先: ', h('a', { href: 'kikiten-' + y + '.html', target: '_blank', rel: 'noopener noreferrer', text: '高知ふくし機器展 ' + y + ' のページ' }), '(ページがまだ無い年は、ページを作ったときに出ます)']));
      MEDIA_SLOTS.forEach(function (sl) {
        var mine = rows.filter(function (r) { return r.slot === sl[0]; });
        var box = h('div', { class: 'item' }, [h('h3', { text: sl[1] + '(' + mine.length + ')' })]);
        mine.forEach(function (r) {
          var cap = h('input', { type: 'text', maxlength: '80', value: r.caption || '', placeholder: '例: 表面 / 5階の配置図' });
          cap.addEventListener('input', function () { r.caption = cap.value; });
          var idx = function () { return rows.indexOf(r); };
          var move = function (d) {   // 同じ種類の中で、前後と入れ替える
            var same = rows.filter(function (x) { return x.slot === r.slot; }), k = same.indexOf(r), o = same[k + d];
            if (!o) return;
            var a = idx(), b = rows.indexOf(o); rows[a] = o; rows[b] = r; draw();
          };
          box.appendChild(h('div', { class: 'imgrow' }, [
            h('div', { class: 'imgthumb' }, [h('img', { src: r.url || r.src, alt: '' })]),
            h('div', {}, [field('説明(画像の下に出ます)', cap), r.b64 ? h('p', { class: 'hint', text: '新しく足した画像です(まだ保存していません)' }) : null,
              h('div', { class: 'btn-row' }, [
                h('button', { class: 'btn-sub', type: 'button', text: '↑ 前へ', onclick: function () { move(-1); } }),
                h('button', { class: 'btn-sub', type: 'button', text: '↓ 後ろへ', onclick: function () { move(1); } }),
                h('button', { class: 'btn-sub', type: 'button', text: '外す', onclick: function () { rows.splice(idx(), 1); draw(); } })])])
          ]));
        });
        box.appendChild(dropZone('ここに画像をドラッグ、または押して選ぶ(' + sl[1].replace(/\(.*$/, '') + 'を足す)', true, function (files) {
          mres.className = 'status'; mres.textContent = '画像を読み込んでいます…';
          files.reduce(function (p, f) {
            return p.then(function () { return prepMedia(f).then(function (pf) { rows.push({ slot: sl[0], b64: pf.b64, mime: pf.mime, url: 'data:' + pf.mime + ';base64,' + pf.b64, caption: '' }); }); });
          }, Promise.resolve()).then(function () { mres.textContent = '足しました。説明を書いて「この年の分を保存する」を押してください。'; draw(); })
            .catch(function () { mres.className = 'status ng'; mres.textContent = '画像(写真・スクリーンショット)を選んでください。PDFは、画像にしてから入れてください。'; draw(); });
        }));
        area.appendChild(box);
      });
    }
    function pickYear() {
      rows = all.filter(function (x) { return x.year === yearSel.value; }).map(function (x) { return { slot: x.slot, src: x.src, caption: x.caption || x.alt || '' }; });
      draw();
    }
    function load() {
      area.textContent = ''; area.appendChild(h('p', { class: 'muted', text: '読み込み中です…' }));
      api('admin.media.list').then(function (r) {
        if (!r || !r.ok) { area.textContent = ''; mres.className = 'status ng'; mres.textContent = errText(r); return; }
        all = r.items || []; pickYear();
      }).catch(function () { area.textContent = ''; mres.className = 'status ng'; mres.textContent = ERR.failed; });
    }
    function save() {
      if (rows.length > 12) { mres.className = 'status ng'; mres.textContent = '1つの年に12枚までです。'; return; }
      var items = rows.map(function (r) { return r.b64 ? { slot: r.slot, b64: r.b64, mime: r.mime, caption: r.caption, alt: r.caption } : { slot: r.slot, src: r.src, caption: r.caption, alt: r.caption }; });
      var total = items.reduce(function (n, x) { return n + (x.b64 ? x.b64.length : 0); }, 0);
      if (total > 12000000) { mres.className = 'status ng'; mres.textContent = '一度に送る画像が大きすぎます。2〜3枚ずつ足して、そのつど保存してください。'; return; }
      saveBtn.disabled = true; yearSel.disabled = true; mres.className = 'status'; mres.textContent = '保存しています…(画像が多いと1分ほどかかります)';
      api('admin.media.save', { year: yearSel.value, items: items }).then(function (r) {
        saveBtn.disabled = false; yearSel.disabled = false;
        if (r && r.ok) { mres.className = 'status ok'; mres.textContent = '保存しました(' + r.count + '枚)。ページへの反映は1〜2分かかります。'; load(); }
        else { mres.className = 'status ng'; mres.textContent = errText(r); }
      }).catch(function () { saveBtn.disabled = false; yearSel.disabled = false; mres.className = 'status ng'; mres.textContent = ERR.failed; });
    }
    yearSel.addEventListener('change', pickYear);
    load();
  }

  // ---- 設定: 当日の参加メンバー(ボランティア向けページのいちばん上の表。名前が入るので、ログインした人にだけ見える)
  function renderMemberSettings() {
    view.appendChild(h('h2', { text: '当日の参加メンバー' }));
    view.appendChild(h('p', { class: 'hint', text: 'ボランティア向けページのいちばん上に出る表です(ログインした人だけが見られます)。直したら、下の「この内容で保存する」を押してください。上から順に並びます。全員を外して保存すると、表は出なくなります。' }));
    var STATE = [['', 'まだ聞いていない'], ['yes', '○ 参加'], ['maybe', '△ 未定'], ['no', '− 不参加']];
    var area = h('div', { class: 'list' }), res = h('p', { class: 'status', role: 'status' });
    var days = [], rows = [], max = 40;
    var asOf = h('input', { type: 'date' });   // 何日時点の回答か(表の上に「○月○日 時点」と出る)
    view.appendChild(field('何日時点の回答か(参加表・メールの日付)', asOf));
    var saveBtn = h('button', { class: 'btn', type: 'button', text: 'この内容で保存する', onclick: save });
    var addBtn = h('button', { class: 'btn-sub', type: 'button', text: '＋ メンバーを足す', onclick: function () {
      if (rows.length >= max) { res.className = 'status ng'; res.textContent = max + '人までです。'; return; }
      rows.push({ name: '', org: '', s: [], note: '' }); draw();
      var ins = area.querySelectorAll('input.m-in-name'); if (ins.length) ins[ins.length - 1].focus();
    } });
    view.appendChild(area);
    view.appendChild(h('div', { class: 'btn-row' }, [addBtn, saveBtn]));
    view.appendChild(res);
    function draw() {
      area.textContent = '';
      if (!rows.length) area.appendChild(h('p', { class: 'muted', text: 'まだ誰も入っていません。「＋ メンバーを足す」から入れてください。' }));
      rows.forEach(function (r, i) {
        var name = h('input', { type: 'text', class: 'm-in-name', maxlength: '40', value: r.name || '', autocomplete: 'off' });
        name.addEventListener('input', function () { r.name = name.value; });
        var org = h('input', { type: 'text', maxlength: '60', value: r.org || '', autocomplete: 'off' });
        org.addEventListener('input', function () { r.org = org.value; });
        var note = h('input', { type: 'text', maxlength: '120', value: r.note || '', autocomplete: 'off' });
        note.addEventListener('input', function () { r.note = note.value; });
        var slots = h('div', { class: 'slots' });
        days.forEach(function (d, di) {
          ['午前', '午後'].forEach(function (half, hi) {
            var k = di * 2 + hi, s = h('select');
            STATE.forEach(function (o) { var op = h('option', { value: o[0], text: o[1] }); if ((r.s[k] || '') === o[0]) op.selected = true; s.appendChild(op); });
            s.addEventListener('change', function () { r.s[k] = s.value; });
            slots.appendChild(h('label', {}, [h('span', { text: d[1] + ' ' + half }), s]));
          });
        });
        var move = function (dlt) { var o = rows[i + dlt]; if (!o) return; rows[i + dlt] = r; rows[i] = o; draw(); };
        area.appendChild(h('div', { class: 'item member-edit' }, [
          field('名前(' + (i + 1) + '人目)', name), field('所属(空でもよい)', org), slots, field('ひとこと(空でもよい)', note),
          h('div', { class: 'btn-row' }, [
            h('button', { class: 'btn-sub', type: 'button', text: '↑ 前へ', onclick: function () { move(-1); } }),
            h('button', { class: 'btn-sub', type: 'button', text: '↓ 後ろへ', onclick: function () { move(1); } }),
            h('button', { class: 'btn-sub', type: 'button', text: '外す', onclick: function () { rows.splice(i, 1); draw(); } })])
        ]));
      });
    }
    function load() {
      area.textContent = ''; area.appendChild(h('p', { class: 'muted', text: '読み込み中です…' }));
      api('admin.members.list').then(function (r) {
        if (!r || !r.ok) { area.textContent = ''; res.className = 'status ng'; res.textContent = errText(r); return; }
        days = r.days || []; max = r.max || 40;
        asOf.value = r.asOf || todayJst();
        rows = (r.rows || []).map(function (x) { return { name: x.name || '', org: x.org || '', s: (x.s || []).slice(), note: x.note || '' }; });
        draw();
      }).catch(function () { area.textContent = ''; res.className = 'status ng'; res.textContent = ERR.failed; });
    }
    function save() {
      if (!days.length) return;   // 読み込めていないときは、空で上書きしない
      if (rows.some(function (r) { return !String(r.name || '').trim(); })) { res.className = 'status ng'; res.textContent = '名前が空の人がいます。名前を入れるか、「外す」を押してください。'; return; }
      saveBtn.disabled = true; res.className = 'status'; res.textContent = '保存しています…';
      api('admin.members.save', { items: rows, asOf: asOf.value }).then(function (r) {
        saveBtn.disabled = false;
        if (r && r.ok) { res.className = 'status ok'; res.textContent = '保存しました(' + r.count + '人)。ボランティア向けページを開き直すと出ます。'; }
        else { res.className = 'status ng'; res.textContent = r && r.reason === 'members' ? '保存できませんでした。人数は' + max + '人までです。' : errText(r); }
      }).catch(function () { saveBtn.disabled = false; res.className = 'status ng'; res.textContent = ERR.failed; });
    }
    load();
  }

  // ---- 設定: ボランティア向けの話題(追加は、承認・修正のときに文字で入れる。ここでは消す)
  function renderTopicSettings() {
    view.appendChild(h('h2', { text: 'ボランティア向けの話題' }));
    view.appendChild(h('p', { class: 'hint', text: '使わなくなった話題を消せます。消すと、その話題を使っていたお知らせは「話題なし」になります(お知らせ自体は消えません)。新しい話題は、承認や修正のときに「＋ 新しい話題を文字で入れる」から足せます。機器展のページの欄(セミナーなど)は変わりません。' }));
    var list = h('div', { class: 'list' });
    var tres = h('p', { class: 'status', role: 'status' });
    view.appendChild(list); view.appendChild(tres);
    function load() {
      list.textContent = '';
      api('admin.topics.list').then(function (r) {
        if (!r || !r.ok) { tres.className = 'status ng'; tres.textContent = errText(r); return; }
        KNOWN_TOPICS = r.topics.map(function (t) { return t.name; });
        if (!r.topics.length) list.appendChild(h('p', { class: 'muted', text: '話題はありません。' }));
        r.topics.forEach(function (t) {
          var armed = false;
          var del = h('button', { class: 'btn-sub', type: 'button', text: '消す', onclick: function () {
            if (!armed) { armed = true; del.textContent = t.count ? '本当に消す(' + t.count + '件が話題なしに。もう一度押す)' : '本当に消す(もう一度押す)'; setTimeout(function () { armed = false; del.textContent = '消す'; }, 5000); return; }
            del.disabled = true; tres.className = 'status'; tres.textContent = '消しています…';
            api('admin.topic.delete', { topic: t.name }).then(function (x) {
              if (x && x.ok) { tres.className = 'status ok'; tres.textContent = '「' + t.name + '」を消しました' + (x.count ? '(' + x.count + '件を話題なしにしました)' : '') + '。'; load(); }
              else { del.disabled = false; tres.className = 'status ng'; tres.textContent = errText(x); }
            }).catch(function () { del.disabled = false; tres.className = 'status ng'; tres.textContent = ERR.failed; });
          } });
          list.appendChild(h('div', { class: 'item' }, [h('p', { text: t.name + '(使っている数: ' + t.count + '件)' }), h('div', { class: 'btn-row' }, [del])]));
        });
      }).catch(function () { tres.className = 'status ng'; tres.textContent = ERR.failed; });
    }
    load();
  }

  // ---- アクセス数(GoatCounter の数を、日本語で見やすく。数はGASが10分覚えている)
  var PAGE_NAMES = { '/': 'トップ', '/index.html': 'トップ', '/about.html': '概要', '/events.html': 'イベント情報', '/gallery.html': 'フォトギャラリー',
    '/board.html': 'みんなのお知らせ', '/links.html': 'リンク', '/makers.html': 'メーカー紹介', '/contact.html': 'お問い合わせ', '/staff.html': '関係者の方',
    '/volunteer.html': 'ボランティアの方(ログイン)', '/volunteer-join.html': 'ボランティアスタッフの登録', '/admin.html': '管理者の方', '/edit.html': 'その場で直す',
    '/poster2026/': 'ポスター発表', '/poster2026/index.html': 'ポスター発表', '/404.html': '(ページが見つからない)' };
  var SIZE_NAMES = { 'Phones': 'スマホ', 'Large phones, small tablets': '大きめのスマホ・小さいタブレット', 'Tablets and small laptops': 'タブレット・小さいパソコン',
    'Computer monitors': 'パソコン', 'Computer monitors larger than HD': '大きな画面のパソコン', '(unknown)': 'わからない',
    phone: 'スマホ', largephone: '大きめのスマホ・小さいタブレット', tablet: 'タブレット・小さいパソコン', desktop: 'パソコン', desktophd: '大きな画面のパソコン', unknown: 'わからない' };
  var SIZE_ORDER = ['スマホ', '大きめのスマホ・小さいタブレット', 'タブレット・小さいパソコン', 'パソコン', '大きな画面のパソコン', 'わからない'];   // 名前も記号も無いときは、GoatCounter の並び順で
  function sizeName(x) { return SIZE_NAMES[x.name] || SIZE_NAMES[String(x.id).toLowerCase()] || x.name || SIZE_ORDER[x.i] || 'わからない'; }
  function pageName(p) {
    var path = String(p.path || '').replace(/^\/[^\/]*\.github\.io/, '');
    var m = /^\/kikiten-(\d{4})\.html$/.exec(path);
    if (m) return '高知ふくし機器展 ' + m[1];
    if (/^\/poster2026\//.test(path) && !PAGE_NAMES[path]) return 'ポスター発表(' + path.replace('/poster2026/', '') + ')';
    return PAGE_NAMES[path] || (String(p.title || '').split(' | ')[0] || path);
  }
  function refName(n) {
    n = String(n || '');
    if (!n || n === '(no data)') return '直接(ブックマーク・LINE・QRコードなど)';
    if (/google/i.test(n)) return 'Google検索';
    if (/yahoo/i.test(n)) return 'Yahoo!検索';
    if (/bing/i.test(n)) return 'Bing検索';
    if (/kochiken-shakyo/i.test(n)) return '高知県社会福祉協議会のサイト';
    if (/wweb\.jp/i.test(n)) return '旧ホームページ';
    if (/facebook|fb\./i.test(n)) return 'Facebook';
    if (/instagram/i.test(n)) return 'Instagram';
    if (/line\.me|line/i.test(n)) return 'LINE';
    if (/kochi-hattatsu\.github\.io/i.test(n)) return 'このサイトの中';
    return n;
  }
  function placeName(n) { n = String(n || ''); return n === 'Japan' ? '日本' : (n === '(unknown)' || !n ? 'わからない' : n); }
  function barTable(title, rows, nameFn, note, top) {   // top: 棒の長さの基準(省くと、いちばん多い行)
    var sec = h('section', { class: 'stat-sec' }, [h('h3', { text: title })]);
    if (note) sec.appendChild(h('p', { class: 'hint', text: note }));
    if (!rows.length) { sec.appendChild(h('p', { class: 'muted', text: 'まだ数がありません。' })); return sec; }
    var max = Math.max.apply(null, rows.map(function (r) { return r.count; }).concat([top || 1]));
    var ol = h('ol', { class: 'stat-bars' });
    rows.forEach(function (r) {
      var bar = h('span', { class: 'stat-bar' }); bar.style.width = (r.count ? Math.max(2, Math.round(r.count / max * 100)) : 0) + '%';
      ol.appendChild(h('li', {}, [h('span', { class: 'stat-name', text: nameFn(r) }), h('span', { class: 'stat-track' }, [bar]), h('span', { class: 'stat-num', text: r.count + '人' })]));
    });
    sec.appendChild(ol);
    return sec;
  }
  // 期間の合計・1日の平均・今日と、日ごとのグラフ
  function statSummary(out, total, daily, totalLabel) {
    var avg = daily.length ? Math.round(total / daily.length * 10) / 10 : 0;
    var today = daily.length ? daily[daily.length - 1].n : 0;
    out.appendChild(h('div', { class: 'stat-cards' }, [[totalLabel, total], ['1日の平均', avg], ['今日', today]].map(function (c) {
      return h('div', { class: 'stat-card' }, [h('span', { text: c[0] }), h('strong', { text: c[1] + '人' })]);
    })));
    var most = Math.max.apply(null, daily.map(function (d) { return d.n; }).concat([0]));
    var chart = h('div', { class: 'stat-days', role: 'img', 'aria-label': '日ごとの人数のグラフ' });
    daily.forEach(function (d) {
      var col = h('span', { class: 'stat-day', title: d.day.slice(5).replace('-', '/') + ' ' + d.n + '人' });
      col.style.height = Math.round(d.n / Math.max(1, most) * 100) + '%';
      chart.appendChild(col);
    });
    out.appendChild(h('section', { class: 'stat-sec' }, [h('h3', { text: '日ごとの人数' }), chart,
      h('p', { class: 'hint', text: (daily.length ? daily[0].day.slice(5).replace('-', '/') : '') + ' 〜 今日(いちばん多い日 ' + most + '人)' })]));
  }
  // 同じ集計を使う、ほかのホームページの欄。名前・アドレスはGASから届く(このファイルは誰でも読めるので書かない)
  function otherSite(s) {
    var sec = h('section', { id: 'stat-' + s.key }, [h('h2', { text: s.name })]);
    statSummary(sec, s.total, s.daily, '期間の合計(ページを開いた人)');
    sec.appendChild(barTable('うち、どこを2秒以上見たか', s.parts, function (x) { return x.name; }, 'ページの上から順です。棒の長さは、ページを開いた人の数とくらべたものです。', s.total));
    if (s.more.length) sec.appendChild(barTable('そのほか', s.more, function (x) { return x.name; }));
    var res = h('p', { class: 'status', role: 'status' });
    var inp = h('input', { id: 'nocount-' + s.key, type: 'text', readonly: 'readonly', value: s.nocount });
    var pickText = function () { inp.focus(); inp.select(); res.className = 'status'; res.textContent = '選んだ状態にしました。長押し(右クリック)でコピーしてください。'; };
    sec.appendChild(h('section', { class: 'stat-sec' }, [
      h('h3', { text: '自分の端末を数えない' }),
      h('p', { class: 'hint', text: '数えたくないスマホやパソコンで、下のアドレスを1回開くと、その端末は次から数えません(端末とブラウザごとに1回ずつ)。' }),
      field('数えないためのアドレス', inp),
      h('div', { class: 'btn-row' }, [
        h('a', { class: 'btn', href: s.nocount, target: '_blank', rel: 'noopener noreferrer', text: 'この端末で開く(数えなくなります)' }),
        h('button', { class: 'btn-sub', type: 'button', text: 'アドレスをコピーする', onclick: function () {
          if (!navigator.clipboard || !navigator.clipboard.writeText) { pickText(); return; }
          navigator.clipboard.writeText(s.nocount).then(function () { res.className = 'status ok'; res.textContent = 'コピーしました。'; }, pickText);
        } })
      ]), res]));
    return sec;
  }
  function renderStats() {
    view.textContent = '';
    view.appendChild(h('h2', { text: 'アクセス数' }));
    view.appendChild(h('p', { class: 'hint', text: 'このサイトを見た人の数です(GoatCounter の数を、日本語に直して表示しています)。ボランティア・管理者のページにログインした端末と、「数えない」にした端末は入りません。数は10分ごとに新しくなります。' }));
    var days = 30;
    var pick = h('div', { class: 'btn-row' });
    var out = h('div', {});
    var st = h('p', { class: 'status', role: 'status' });
    [[7, 'この1週間'], [30, 'この30日'], [90, 'この3か月']].forEach(function (d) {
      pick.appendChild(h('button', { class: d[0] === days ? 'btn' : 'btn-sub', type: 'button', text: d[1], onclick: function (ev) {
        Array.prototype.forEach.call(pick.children, function (b) { b.className = 'btn-sub'; }); ev.target.className = 'btn'; days = d[0]; load(false);
      } }));
    });
    pick.appendChild(h('button', { class: 'btn-sub', type: 'button', text: '最新にする', onclick: function () { load(true); } }));
    view.appendChild(pick); view.appendChild(st); view.appendChild(out);
    function load(fresh) {
      st.className = 'status'; st.textContent = '数を取りに行っています…(10秒ほどかかることがあります)'; out.textContent = '';
      api('admin.stats.get', { days: days, fresh: !!fresh }).then(function (r) {
        if (!r || !r.ok) {
          st.className = 'status ng';
          st.textContent = (r && r.reason === 'gc-nokey') ? 'まだ GoatCounter の鍵が入っていません。「設定」の「アクセス数の集計」で鍵を保存してください。' :
            (r && r.reason === 'gc-key') ? 'GoatCounter に鍵を断られました。「設定」で鍵を入れ直してください。' : '数を取れませんでした。時間をおいて「最新にする」を押してください。';
          return;
        }
        st.textContent = '';
        var sites = r.sites || [];
        if (sites.length) out.appendChild(h('div', { class: 'btn-row' }, sites.map(function (x) {
          return h('button', { class: 'btn-sub', type: 'button', text: '「' + x.name + '」の数へ', onclick: function () { document.getElementById('stat-' + x.key).scrollIntoView(); } });
        })));
        if (sites.length) out.appendChild(h('h2', { text: '発達ブースのホームページ' }));
        statSummary(out, r.total, r.daily, '期間の合計');
        if (r.mixed) out.appendChild(h('p', { class: 'hint', text: '下の「どこから来たか」「スマホかパソコンか」「見ている場所」には、ほかのホームページの分も入っています(分けて取れませんでした)。' }));
        out.appendChild(barTable('よく見られているページ', r.pages, pageName));
        out.appendChild(barTable('どこから来たか', r.refs, function (x) { return refName(x.name); }, 'LINEやQRコードから開いた場合は「直接」に入ることが多いです。'));
        out.appendChild(barTable('スマホかパソコンか', r.sizes, sizeName, '画面の大きさで分けています。'));
        out.appendChild(barTable('見ている場所', r.locations, function (x) { return placeName(x.name || x.id); }));
        sites.forEach(function (x) { out.appendChild(otherSite(x)); });
        out.appendChild(h('p', { class: 'small', text: '数えた時刻: ' + String(r.at || '').replace('T', ' ').slice(0, 16) + '。くわしい画面(英語)は https://kochi-hattatsu.goatcounter.com/ です。' }));
      }).catch(function () { st.className = 'status ng'; st.textContent = ERR.failed; });
    }
    load(false);
  }

  // ---- 設定: アクセス数の集計(鍵・この端末を数えない)
  function renderStatsSettings() {
    view.appendChild(h('h2', { text: 'アクセス数の集計' }));
    var st = h('p', { class: 'status', role: 'status' });
    view.appendChild(st);
    api('admin.stats.status').then(function (r) { if (r && r.ok) { st.className = 'status ' + (r.hasToken ? 'ok' : 'ng'); st.textContent = 'GoatCounter の鍵: ' + (r.hasToken ? 'OK(「アクセス数」のタブで見られます)' : '未設定'); } });
    view.appendChild(h('h3', { text: '① GoatCounter の鍵を入れる(最初の1回だけ)' }));
    view.appendChild(h('p', { class: 'hint', text: 'GoatCounter の画面の右上のメールアドレス →「API」→ 新しい鍵(New API key)を作ります。名前は「HP集計」など、できることは「統計を読む(Read statistics)」だけにチェック。できた鍵の文字列をコピーして、下に貼り付けてください。保存したあとは、画面には出ません。' }));
    var tk = h('input', { id: 'gc-token', type: 'password', autocomplete: 'off', maxlength: '200' });
    var tres = h('p', { class: 'status', role: 'status' });
    view.appendChild(field('GoatCounter の鍵(APIキー)', tk));
    view.appendChild(h('div', { class: 'btn-row' }, [h('button', { class: 'btn', type: 'button', text: '鍵を保存する', onclick: function () {
      tres.className = 'status'; tres.textContent = 'GoatCounter に確かめています…';
      api('admin.stats.setToken', { token: tk.value }).then(function (r) {
        if (r && r.ok) { tres.className = 'status ok'; tres.textContent = '保存しました。「アクセス数」のタブで数が見られます。'; tk.value = ''; st.className = 'status ok'; st.textContent = 'GoatCounter の鍵: OK'; }
        else if (r && r.reason === 'format') { tres.className = 'status ng'; tres.textContent = '鍵の形ではありません。前後の空白や、別の文字が入っていないか確かめてください。'; }
        else if (r && r.reason === 'rejected') { tres.className = 'status ng'; tres.textContent = 'GoatCounter に断られました(コード ' + r.code + ')。鍵をコピーし直してください。保存はしていません。'; }
        else { tres.className = 'status ng'; tres.textContent = errText(r); }
      }).catch(function () { tres.className = 'status ng'; tres.textContent = ERR.failed; });
    } })]));
    view.appendChild(tres);

    view.appendChild(h('h3', { text: '② 身内の端末を数えない' }));
    view.appendChild(h('p', { class: 'hint', text: 'ボランティア・管理者のページにログインした端末は、自動で数えなくなります。ログインしない家族のスマホなどは、その端末で下のアドレスを一度開くと、数えなくなります(LINEで自分あてに送って、開いてもOK)。' }));
    var link = 'https://kochi-hattatsu.github.io/#nocount';
    var lres = h('p', { class: 'status', role: 'status' });
    var linkIn = h('input', { id: 'nocount-link', type: 'text', readonly: 'readonly', value: link });
    view.appendChild(field('数えないためのアドレス', linkIn));
    var mine = function () { try { return localStorage.getItem('hp_staff') === '1'; } catch (e) { return false; } };
    var now = h('p', { class: 'hint', text: 'この端末: ' + (mine() ? '数えない(身内)' : '数える') });
    view.appendChild(h('div', { class: 'btn-row' }, [
      h('button', { class: 'btn-sub', type: 'button', text: 'アドレスをコピーする', onclick: function () {
        var done = function () { lres.className = 'status ok'; lres.textContent = 'コピーしました。'; };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, function () { linkIn.select(); lres.className = 'status'; lres.textContent = '選んだ状態にしました。長押し(右クリック)でコピーしてください。'; });
        else { linkIn.select(); lres.className = 'status'; lres.textContent = '選んだ状態にしました。長押し(右クリック)でコピーしてください。'; }
      } }),
      h('button', { class: 'btn-sub', type: 'button', text: 'この端末を数えない', onclick: function () {
        try { localStorage.setItem('hp_staff', '1'); } catch (e) { lres.className = 'status ng'; lres.textContent = 'この端末では設定できませんでした(プライベートモードなど)。'; return; }
        now.textContent = 'この端末: 数えない(身内)'; lres.className = 'status ok'; lres.textContent = 'この端末は、これから数えません。';
      } }),
      h('button', { class: 'btn-sub', type: 'button', text: 'この端末を数えるに戻す', onclick: function () {
        try { localStorage.removeItem('hp_staff'); } catch (e) { /* なにもしない */ }
        now.textContent = 'この端末: 数える'; lres.className = 'status ok'; lres.textContent = 'この端末を、数えるに戻しました(ログインすると、また数えなくなります)。';
      } })
    ]));
    view.appendChild(now);
    view.appendChild(lres);
  }

  // ---- 設定
  function renderSettings() {
    view.textContent = '';
    view.appendChild(h('h2', { text: '設定の状態' }));
    var box = h('div', { class: 'list' });
    view.appendChild(box);
    api('admin.status').then(function (r) {
      if (!r || !r.ok) { say('読み込めませんでした。'); return; }
      function row(label, ok, extra) { box.appendChild(h('div', { class: 'item' }, [h('p', { text: label + ': ' + (ok ? 'OK' : '未設定') + (extra ? '(' + extra + ')' : '') })])); }
      row('AIのキー(' + (r.aiProvider === 'anthropic' ? 'Claude Haiku' : 'Gemini') + ')', r.hasAiKey, '今月の使用量 ' + r.ai.used + ' / 上限 ' + r.ai.cap);
      row('サイト更新用のトークン', r.hasGithub);
    }).catch(function () { say(ERR.failed); });
    view.appendChild(h('h2', { text: 'お知らせの本文の表示' }));
    view.appendChild(h('p', { class: 'hint', text: 'スマホで長くならないよう、本文・写真・リンクを「くわしく見る」の中に折りたたむかどうかの基本です(短い本文は折りたたみません。折りたたむと、写真も「くわしく見る」の中に入ります)。1件ずつ変えるときは、LINEのカードの「表示」ボタンや「言葉で直す」で。' }));
    var foldSel = sel(['fold', 'open'], 'fold', function (o) { return o === 'fold' ? '折りたたむ' : 'そのまま見せる'; });
    foldSel.id = 'fold-default';
    var fres = h('p', { class: 'status', role: 'status' });
    api('admin.status').then(function (r) { if (r && r.ok && r.foldDefault) foldSel.value = r.foldDefault; });
    view.appendChild(field('基本の表示', foldSel));
    view.appendChild(h('div', { class: 'btn-row' }, [h('button', { class: 'btn-sub', type: 'button', text: 'この表示にする', onclick: function () {
      fres.className = 'status'; fres.textContent = '変えています…';
      api('admin.site.fold', { value: foldSel.value }).then(function (r) {
        if (r && r.ok) { fres.className = 'status ok'; fres.textContent = '変えました' + (r.site === 'updated' ? '(公開ページへの反映に1〜2分)。' : '。公開データの作り直しだけ失敗しました(「サイトを更新し直す」を押してください)。'); }
        else { fres.className = 'status ng'; fres.textContent = errText(r); }
      }).catch(function () { fres.className = 'status ng'; fres.textContent = ERR.failed; });
    } })]));
    view.appendChild(fres);
    renderMemberSettings();
    renderMediaSettings();
    renderTopicSettings();
    renderLineSettings();
    renderStatsSettings();
    view.appendChild(h('h2', { text: '写真の保存の診断' }));
    view.appendChild(h('p', { class: 'hint', text: '写真を載せられないときに押してください。ドライブ(取り込み元の保存)と、サイト(GitHub)への保存を、それぞれ試して、結果を表示します。' }));
    var dres = h('p', { class: 'status', role: 'status' });
    view.appendChild(h('div', { class: 'btn-row' }, [h('button', { class: 'btn-sub', type: 'button', text: '写真の保存を診断する', onclick: function () {
      dres.className = 'status'; dres.textContent = '調べています…';
      api('admin.diag').then(function (r) {
        if (!r || !r.ok) { dres.className = 'status ng'; dres.textContent = errText(r); return; }
        var d = r.drive || {}, g = r.github || {};
        dres.className = 'status ' + ((d.ok && g.code === 200) ? 'ok' : 'ng');
        dres.textContent = 'ドライブへの保存: ' + (d.ok ? 'OK' : '失敗(コード ' + d.code + (d.why ? '・' + d.why : '') + ')') +
          ' / サイトの保存先(GitHub): ' + (!g.hasToken ? 'トークン未設定' : (g.code === 200 ? 'OK' : '失敗(コード ' + g.code + ')'));
      }).catch(function () { dres.className = 'status ng'; dres.textContent = ERR.failed; });
    } })]));
    view.appendChild(dres);
    view.appendChild(h('h2', { text: 'サイトを更新し直す' }));
    var res3 = h('p', { class: 'status', role: 'status' });
    view.appendChild(h('div', { class: 'btn-row' }, [h('button', { class: 'btn-sub', type: 'button', text: '公開データを作り直す', onclick: function () {
      api('admin.publish.rebuild').then(function (r) { res3.className = 'status ' + (r && r.ok ? 'ok' : 'ng'); res3.textContent = r && r.ok ? '更新しました(反映に1〜2分)。' : 'うまくいきませんでした(トークンの設定を確認してください)。'; });
    } })]));
    view.appendChild(res3);
  }

  var TABS = [['承認待ち', renderPending], ['取り込み', renderIngest], ['ページで直す', renderLive], ['公開中', renderPublished], ['アーカイブ', renderArchive], ['お問い合わせ', renderContacts], ['カルテ', renderKarte], ['コメント', renderComments], ['名簿', renderRoster], ['アクセス数', renderStats], ['設定', renderSettings]];
  document.addEventListener('member-ready', function () {
    if (!app) return;
    if (window.APP.role !== 'admin') { app.textContent = ''; return; }
    var nav = h('div', { class: 'tabs', role: 'tablist' });
    function selectTab(i) {
      Array.prototype.forEach.call(nav.children, function (b, k) { b.className = 'tab' + (k === i ? ' on' : ''); });
      say(''); TABS[i][1]();
    }
    window.__selectTab = selectTab;
    TABS.forEach(function (t, i) {
      nav.appendChild(h('button', { class: 'tab' + (i === 0 ? ' on' : ''), type: 'button', role: 'tab', text: t[0], onclick: function () { selectTab(i); } }));
    });
    app.appendChild(h('p', { class: 'hint', text: 'ふだんの取り込み・確認・直し・「済み」は、HP専用LINE(下のメニュー)でできます。このページは、一覧でまとめて見たいとき、写真を細かく直したいとき、名簿・設定に使います。' }));
    app.appendChild(nav); app.appendChild(msgBox); app.appendChild(view);
    var m = /^#edit=([A-Za-z0-9_-]{1,40})$/.exec(location.hash || '');   // 公開ページの「管理」ボタンから来たとき
    if (m) { Array.prototype.forEach.call(nav.children, function (b) { b.className = 'tab'; }); renderOne(m[1]); }
    else if (location.hash === '#comments') selectTab(TABS.map(function (t) { return t[0]; }).indexOf('コメント'));   // コメントの通知メールのリンクから
    else renderPending();
  });
})();
