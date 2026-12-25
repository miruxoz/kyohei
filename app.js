/* ==========================================================================
   app.js — 쿄헤이 메신저 화면 동작
   - 데이터는 전부 Core.readJSON / Core.modifyJSON 으로 (암호화된 data/*.json)
   - 콘솔에 대화·토큰·열쇠를 찍지 않음
   ========================================================================== */
(function () {
    'use strict';

    var CHAT = 'data/chat.json', CONF = 'data/config.json', THEME = 'data/theme.json', PUSH = 'data/push.json';
    var EMPTY = function () { return { chat: [], letters: {}, notes: [], events: [], memory: { summary: '', upto: '' } }; };
    var OOC_RE = /\*\s*OOC\s*[:：][\s\S]*?\*/gi;
    var PHOTO_RE = /^\(\s*사진\s*[:：]\s*([^()]+?)\s*\)$/;
    var DEFAULT_CONF = {
        ai_name: '쿄헤이', ai_full: '사쿠라바 쿄헤이 · 桜庭 恭平', user_name: '세이', timezone: 'Asia/Seoul', provider: 'both', ja: 'all',
        prompt: {}, models: { main: [], light: [] }, think: { chat: 'high', letter: 'high' }, temperature: 0.95,
        max_bubbles: 4, one_sentence: false, max_chat_replies_per_day: 60, max_letter_replies: 5, max_note_replies: 5,
        memory_every: 40, memory_chars: 600, history: 30, history_days: 3
    };
    var DEF = { temperature: 0.95, max_bubbles: 4, max_chat_replies_per_day: 60, max_letter_replies: 5, max_note_replies: 5, memory_every: 40, memory_chars: 600, history: 30, history_days: 3 };

    var S = {
        chat: EMPTY(), conf: {}, draft: {}, theme: { use: 'candy', dark: 'night', mine: [], emoji: [] }, push: null,
        tab: 'chat', shown: 200, running: false, again: false, timer: null, saving: [], failed: {}, letterBusy: {},
        lang: localStorage.getItem('sub_lang') === 'ja' ? 'ja' : 'ko',
        letterOpen: null, setPage: null, loaded: false, stamps: { packs: [] }, hide: {}, revealT: null, lastType: 0, picking: false, sel: {},
        callOpen: null, callSeen: {}, callSkip: {}, callOld: {}, callAfter: {}
    };

    // ---------------------------------------------------------------- 작은 도구
    var $ = function (s, el) { return (el || document).querySelector(s); };
    var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function clone(o) { return JSON.parse(JSON.stringify(o == null ? null : o)); }
    function stamp(d) {   // 2026-11-28T20:00:05+09:00 (ai.py 와 같은 모양)
        d = d || new Date();
        var p = function (n) { return String(Math.abs(n)).padStart(2, '0'); }, o = -d.getTimezoneOffset();
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) +
            (o >= 0 ? '+' : '-') + p(Math.trunc(o / 60)) + ':' + p(o % 60);
    }
    var uid = function (pre) { return pre + Date.now().toString(16) + Math.random().toString(16).slice(2, 6); };
    function ymd(d) { var p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
    function letterDay() { return ymd(new Date(Date.now() - 5 * 3600e3)); }      // 새벽 5시 전은 어제
    var WEEK = '일월화수목금토';
    function dayLabel(day) { var d = new Date(day.slice(0, 10) + 'T12:00:00'); return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + WEEK[d.getDay()] + '요일'; }
    function timeLabel(at) { var h = +at.slice(11, 13), m = at.slice(14, 16); return (h < 12 ? '오전 ' : '오후 ') + ((h % 12) || 12) + ':' + m; }
    function getp(o, p) { return p.split('.').reduce(function (a, k) { return a == null ? a : a[k]; }, o); }
    function setp(o, p, v) { var ks = p.split('.'), last = ks.pop(); ks.forEach(function (k) { if (!o[k] || typeof o[k] !== 'object') o[k] = {}; o = o[k]; }); o[last] = v; }
    function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    function conf(k) { var v = S.conf[k]; return v == null || v === '' ? (DEF[k] != null ? DEF[k] : DEFAULT_CONF[k]) : v; }
    function aiName() { return conf('ai_name') || '쿄헤이'; }
    function userName() { return conf('user_name') || '세이'; }
    function stripOOC(t) { return String(t || '').replace(OOC_RE, ' ').replace(/[ \t]{2,}/g, ' ').trim(); }
    function isTouch() { return matchMedia('(pointer: coarse)').matches; }
    function b64url(u8) { return Core.b64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
    function siteURL() { return location.origin + location.pathname.replace(/index\.html$/, ''); }

    // ---------------------------------------------------------------- 얇은 선 아이콘 (라인풍)
    var ICONS = {
        back: '<path d="M15 5l-7 7 7 7"/>',
        chev: '<path d="M9 5l7 7-7 7"/>',
        profile: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
        theme: '<path d="M10 3.5h4v6h4.5v4.5h-13V9.5H10z"/><path d="M6.5 14v6.5h11V14M10.5 20.5v-3M13.5 20.5v-2"/>',
        notify: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
        prompt: '<path d="M14.5 3.5H7A1.5 1.5 0 0 0 5.5 5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V7.5z"/><path d="M14.5 3.5v4h4M9 12h6M9 15.5h6"/>',
        ai: '<path d="M11 3.5l1.8 5.2 5.2 1.8-5.2 1.8L11 17.5l-1.8-5.2L4 10.5l5.2-1.8z"/><path d="M18.5 15.5v5M16 18h5"/>',
        memory: '<path d="M9 17.5h6M10 20.5h4"/><path d="M12 3.5a5.5 5.5 0 0 0-3.3 9.9c.5.4.8 1 .8 1.6v.5h5V15c0-.6.3-1.2.8-1.6A5.5 5.5 0 0 0 12 3.5z"/>',
        archive: '<rect x="3.5" y="4.5" width="17" height="4.5" rx="1"/><path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9M10 13h4"/>',
        device: '<rect x="7" y="3" width="10" height="18" rx="2.2"/><path d="M11 18h2"/>',
        stamps: '<circle cx="12" cy="12" r="8.5"/><path d="M8.8 14.2c.8 1.2 1.9 1.8 3.2 1.8s2.4-.6 3.2-1.8"/><path d="M9.3 9.8v.6M14.7 9.8v.6"/>',
        sub: '<path d="M4 6.5h9M8.5 4.5v2M6 6.5c.4 2.6 2.4 4.6 5 5.5M11 6.5c-.6 3-2.8 5.3-6 6.5"/><path d="M13 20l3.5-8 3.5 8M14.2 17.3h4.6"/>',
        reload: '<path d="M19 12.5a7 7 0 1 1-2.1-5.6"/><path d="M19.5 4v4.5H15"/>',
        cal: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/>',
        close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
        qna: '<path d="M4.5 5.5h15v10.5h-8.5l-4 3.5V16h-2.5z"/><path d="M10 9.3a2 2 0 1 1 2.8 1.8c-.5.2-.8.6-.8 1.1v.4M12 14.4v.1"/>',
        note: '<path d="M6.5 3.5h8l3 3v14h-11z"/><path d="M14.5 3.5v3h3M9 11h6M9 14.5h6M9 18h3.5"/>',
        check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
        trash: '<path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.9 12.2a1 1 0 0 0 1 .8h7.2a1 1 0 0 0 1-.8L17.5 7M10.3 10.5v6M13.7 10.5v6"/>',
        heart: '<path d="M12 19.5s-7.5-4.6-7.5-10A4 4 0 0 1 12 7.3a4 4 0 0 1 7.5 2.2c0 5.4-7.5 10-7.5 10z"/>',
        gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3.5l1.6 2.3 2.7-.7.6 2.7 2.6 1-1 2.6 1.6 2.3-2.3 1.6.1 2.8-2.8.3-1.3 2.5L12 20l-2.5 1.2-1.3-2.5-2.8-.3.1-2.8-2.3-1.6L4.8 11.4l-1-2.6 2.6-1 .6-2.7 2.7.7z"/>',
        rt: '<path d="M7 16.5V8h9.5M13.5 5l3 3-3 3"/><path d="M17 7.5V16H7.5M10.5 19l-3-3 3-3"/>',
        reply: '<path d="M5 6h14v10h-7.5L7 19.5V16H5z"/>',
        bm: '<path d="M7 4.5h10v15.5l-5-3.8-5 3.8z"/>',
        bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
        lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
        cast: '<circle cx="9" cy="9" r="3"/><circle cx="16.5" cy="10" r="2.5"/><path d="M3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8M14.5 14.6c.7-.3 1.3-.4 2-.4 2.2 0 3.7 1.5 4 4"/>',
        book: '<path d="M4.5 5.5c2.6-.9 5.1-.6 7.5 1v13c-2.4-1.6-4.9-1.9-7.5-1z"/><path d="M19.5 5.5c-2.6-.9-5.1-.6-7.5 1v13c2.4-1.6 4.9-1.9 7.5-1z"/>'
    };
    function ico(name) { return '<svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || '') + '</svg>'; }

    // ---------------------------------------------------------------- 부드러운 움직임 (아이폰 '동작 줄이기'면 CSS 가 꺼 줌)
    function play(el, cls) {
        if (!el) return;
        ['fade-in', 'push-in', 'pop-in', 'up-in'].forEach(function (c) { el.classList.remove(c); });
        void el.offsetWidth;                       // 같은 움직임도 다시 시작되게
        el.classList.add(cls);
        el.addEventListener('animationend', function done() { el.classList.remove(cls); el.removeEventListener('animationend', done); });
    }

    // ---------------------------------------------------------------- 토스트 · 확인 창 · 시트
    var toastT;
    function toast(msg, ms) {
        var t = $('#toast'); t.textContent = msg; t.classList.add('show');
        clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('show'); }, ms || 2000);
    }
    function modal(html, buttons) {          // buttons: [{label, value, cls}] → Promise(value)
        return new Promise(function (resolve) {
            var m = $('#modal');
            m.innerHTML = '<div class="mb"><div class="mc">' + html + '</div><div class="btns">' +
                buttons.map(function (b, i) { return '<button type="button" class="btn ' + (b.cls || '') + '" data-i="' + i + '">' + esc(b.label) + '</button>'; }).join('') + '</div></div>';
            m.classList.remove('hidden');
            var done = function (v) { m.classList.add('hidden'); m.innerHTML = ''; resolve(v); };
            m.onclick = function (e) {
                var b = e.target.closest('[data-i]');
                if (b) { var bt = buttons[+b.dataset.i]; done(typeof bt.value === 'function' ? bt.value(m) : bt.value); }
                else if (e.target === m) done(null);
            };
            var ta = $('textarea', m); if (ta) { autoGrow(ta); ta.addEventListener('input', function () { autoGrow(ta); }); setTimeout(function () { ta.focus(); }, 50); }
        });
    }
    function confirmBox(msg, ok) { return modal(esc(msg), [{ label: '취소', value: false }, { label: ok || '확인', value: true, cls: 'main' }]); }
    function editBox(title, text) {
        return modal('<div class="f-t">' + esc(title) + '</div><textarea class="in">' + esc(text) + '</textarea>',
            [{ label: '취소', value: null }, { label: '저장', cls: 'main', value: function (m) { return $('textarea', m).value; } }]);
    }
    var REACTS = ['❤️', '😂', '👍', '😮', '😢', '😡'];      // 말풍선 반응 (LINE 처럼)
    function sheet(preview, items, rx) {    // items: [{label, fn}] · rx: { cur, fn(이모지) } 면 맨 위에 반응 줄
        var sh = $('#sheet');
        sh.innerHTML = '<div class="sh">' + (preview ? '<div class="sh-prev">' + esc(preview) + '</div>' : '') +
            (rx ? '<div class="sh-rx">' + REACTS.concat(rx.cur && REACTS.indexOf(rx.cur) < 0 ? [rx.cur] : []).map(function (e) { return '<button type="button" data-rx="' + esc(e) + '" class="' + (rx.cur === e ? 'on' : '') + '">' + esc(e) + '</button>'; }).join('') +
                '<button type="button" class="rx-plus" data-rxplus aria-label="다른 이모지">＋</button></div>' : '') +
            items.map(function (it, i) { return '<button type="button" data-i="' + i + '">' + esc(it.label) + '</button>'; }).join('') +
            '<button type="button" data-i="x">닫기</button></div>';
        sh.classList.remove('hidden');
        sh.onclick = function (e) {
            var x = e.target.closest('[data-rx]');
            if (x) { sh.classList.add('hidden'); rx.fn(x.dataset.rx); return; }
            if (e.target.closest('[data-rxplus]')) { sh.classList.add('hidden'); pickEmoji().then(function (em) { if (em) rx.fn(em); }); return; }
            var b = e.target.closest('[data-i]');
            if (!b && e.target !== sh) return;
            sh.classList.add('hidden');
            if (b && b.dataset.i !== 'x') items[+b.dataset.i].fn();
        };
    }
    // 아무 이모지나 하나 (키보드에서 이모지를 골라 넣으면 첫 이모지만 씀)
    function firstEmoji(t) {
        var parts = typeof Intl.Segmenter === 'function' ? Array.from(new Intl.Segmenter().segment(t || ''), function (x) { return x.segment; }) : Array.from(t || '');
        return parts.filter(function (g) { return /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(g); })[0] || '';
    }
    async function pickEmoji() {
        var pending = modal('<div class="f-t">다른 이모지로 반응</div><div class="hint">키보드에서 🌐(지구본)을 눌러 이모지 자판으로 바꾼 뒤 하나 골라 주세요.</div>' +
            '<input class="in rx-in" id="rx-in" inputmode="text" autocomplete="off" placeholder="😊">',
            [{ label: '취소', value: null }, { label: '달기', cls: 'main', value: function (m) { return $('#rx-in', m).value; } }]);
        setTimeout(function () { var i = $('#rx-in'); if (i) i.focus(); }, 60);
        var v = await pending;
        if (v == null) return '';
        var e = firstEmoji(v);
        if (!e) toast('이모지를 하나 넣어 주세요');
        return e;
    }
    function autoGrow(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, ta.classList.contains('in') ? 600 : 132) + 'px'; }
    async function copy(text) {
        try { await navigator.clipboard.writeText(text); toast('복사했어요'); }
        catch (e) { var t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); toast('복사했어요'); }
    }
    function errText(e) {
        if (!e) return '문제가 생겼어요';
        if (e.code === 'notoken') return 'GitHub 토큰을 먼저 넣어 주세요 (설정 → 이 기기)';
        if (e.code === 'nokey') return '이 기기에 열쇠가 없어요 (설정 → 이 기기)';
        if (e.code === 'badkey') return '열쇠가 맞지 않아요 (설정 → 이 기기)';
        if (e.status === 401 || e.status === 403 || e.status === 404) return '토큰 권한(Contents·Actions 읽기/쓰기)을 확인해 주세요';
        return e.message || '문제가 생겼어요';
    }

    // 앱 전체: 왼쪽 끝에서 오른쪽으로 쓸면 뒤로 (화면이 손가락을 따라옴 · 피드는 따로)
    function backTarget() {
        if (!$('#modal').classList.contains('hidden') || !$('#sheet').classList.contains('hidden') || !$('#viewer').classList.contains('hidden')) return null;
        var o = $('#overlay');
        if (!o.classList.contains('hidden')) {
            var inner = (S.notesOn && (S.noteOpen || S.diaryOpen)) || (S.qnaOn && S.qnaOpen);
            return { el: o, btn: $('[data-close]', o), final: !inner };
        }
        var ph = $('#phone');
        if (ph && S.phoneOn && !S.callOpen) return { el: ph, btn: $('[data-ph="back"]', ph) };
        var m = $('#cmenu');
        if (!m.classList.contains('hidden')) return { el: m, btn: $('[data-cm="back"]', m), final: true };
        if (S.tab === 'letter' && !$('#letter-back').classList.contains('hidden')) return { el: $('#tab-letter'), btn: $('#letter-back') };
        if (S.tab === 'settings' && !$('#set-back').classList.contains('hidden')) return { el: $('#tab-settings'), btn: $('#set-back') };
        return null;
    }
    function swipeBack() {
        var sx = 0, sy = 0, tg = null, mode = '', dx = 0;
        document.addEventListener('touchstart', function (e) {
            mode = ''; tg = null;
            if (e.touches.length > 1 || e.touches[0].clientX > 26) return;
            tg = backTarget(); if (!tg || !tg.btn) { tg = null; return; }
            sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; mode = 'wait';
        }, { passive: true });
        document.addEventListener('touchmove', function (e) {
            if (!tg || !mode) return;
            var t = e.touches[0]; dx = t.clientX - sx;
            if (mode === 'wait') {
                if (Math.abs(t.clientY - sy) > Math.abs(dx)) { mode = ''; return; }
                if (dx < 8) return;
                mode = 'drag'; tg.el.style.transition = 'none'; tg.el.style.boxShadow = '-8px 0 24px rgba(0,0,0,.12)';
            }
            e.preventDefault();
            var base = tg.el === $('#overlay') || tg.el === $('#cmenu') ? 'translateX(-50%) ' : '';      // 겹쳐 뜨는 화면은 가운데 정렬용 이동이 있음
            tg.el.style.transform = base + 'translateX(' + Math.max(0, dx) + 'px)';
        }, { passive: false });
        document.addEventListener('touchend', function () {
            if (mode !== 'drag' || !tg) { mode = ''; tg = null; return; }
            var el = tg.el, g = tg, go = dx > Math.min(110, el.clientWidth * .3), base = el === $('#overlay') || el === $('#cmenu') ? 'translateX(-50%) ' : '';
            el.style.transition = 'transform .2s ease-out';
            el.style.transform = base + (go ? 'translateX(100%)' : 'translateX(0)');
            mode = ''; tg = null;
            setTimeout(function () {
                if (go) {
                    if (g.final) { S.swipeClose = true; g.btn.click(); S.swipeClose = false; }
                    else g.btn.click();
                }
                el.style.transition = 'none'; el.style.transform = ''; el.style.boxShadow = '';
                if (go && !g.final) play(el === $('#overlay') ? $('.list', el) || el : el, 'pop-in');     // 겹친 화면은 안쪽만 (가운데 정렬 이동과 안 겹치게)
                setTimeout(function () { el.style.transition = ''; }, 30);
            }, 200);
        }, { passive: true });
    }

    // 꾹 누르기 (500ms) · PC 오른쪽 클릭
    function longPress(container, selector, fn) {
        var timer = null, sx = 0, sy = 0, fired = false;
        container.addEventListener('pointerdown', function (e) {
            var el = e.target.closest(selector); if (!el) return;
            fired = false; sx = e.clientX; sy = e.clientY;
            clearTimeout(timer);
            timer = setTimeout(function () { fired = true; if (navigator.vibrate) navigator.vibrate(12); fn(el); }, 500);
        });
        var cancel = function () { clearTimeout(timer); };
        container.addEventListener('pointermove', function (e) { if (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10) cancel(); });
        container.addEventListener('pointerup', cancel);
        container.addEventListener('pointercancel', cancel);
        container.addEventListener('scroll', cancel, true);
        container.addEventListener('contextmenu', function (e) {
            var el = e.target.closest(selector); if (!el) return;
            e.preventDefault(); clearTimeout(timer); if (!fired) fn(el); fired = false;
        });
        container.addEventListener('click', function (e) { if (fired && e.target.closest(selector)) { e.stopPropagation(); e.preventDefault(); fired = false; } }, true);
    }

    // ---------------------------------------------------------------- 사진 (테마·이모지용: GIF·PNG 투명도 그대로)
    var assetCache = {};
    async function readRaw(p) {
        var u = '/contents/' + p.split('/').map(encodeURIComponent).join('/') + '?ref=main&t=' + Date.now();
        var res = await Core.api(u, { raw: true });
        if (!res.ok) return null;
        var j = await res.json();
        if (j.encoding === 'base64' && j.content) return new TextDecoder().decode(Core.unb64(j.content));
        var r2 = await Core.api(u, { raw: true, headers: { Accept: 'application/vnd.github.raw' } });
        return r2.text();
    }
    function assetURL(p, mime) {
        if (!p) return Promise.resolve('');
        if (!assetCache[p]) {
            assetCache[p] = readRaw(p).then(async function (txt) {
                if (!txt) return '';
                return URL.createObjectURL(new Blob([await Core.unseal(txt)], { type: mime || 'image/png' }));
            }).catch(function () { delete assetCache[p]; return ''; });
        }
        return assetCache[p];
    }
    async function uploadAsset(file, kind, maxSide) {       // kind: bg | icon | emoji | raw(크기 그대로)
        var mime = file.type || 'image/png', bytes;
        if (mime === 'image/gif') {
            if (file.size > 2 * 1024 * 1024) throw new Error('GIF는 2MB 이하만 올릴 수 있어요');
            bytes = new Uint8Array(await file.arrayBuffer());       // 움직이는 GIF 그대로
        } else {
            var max = maxSide || (kind === 'bg' ? 1600 : kind === 'icon' ? 192 : 160);
            var bmp = await createImageBitmap(file), s = Math.min(1, max / Math.max(bmp.width, bmp.height));
            var c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
            var ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = kind === 'bg'; ctx.drawImage(bmp, 0, 0, c.width, c.height);
            mime = kind === 'bg' && mime !== 'image/png' ? 'image/jpeg' : 'image/png';
            var blob = await new Promise(function (r) { c.toBlob(r, mime, 0.88); });
            bytes = new Uint8Array(await blob.arrayBuffer());
        }
        var p = 'data/images/theme/' + Date.now() + '_' + Math.random().toString(36).slice(2, 7) + '.enc';
        var sealed = await Core.seal(bytes);
        await Core.api('/contents/' + p, { method: 'PUT', body: { message: '테마 사진', content: btoa(sealed), branch: 'main' } });
        assetCache[p] = Promise.resolve(URL.createObjectURL(new Blob([bytes], { type: mime })));
        return { path: p, mime: mime };
    }
    var picURL = {};     // 채팅 사진: 이미 받은 주소는 바로
    function loadPics(root) {
        $$('img[data-src]', root).forEach(function (img) {
            var p = img.dataset.src;
            if (picURL[p]) { img.src = picURL[p]; img.parentNode.classList.remove('loading'); return; }
            Core.imageURL(p).then(function (u) { picURL[p] = u; img.src = u; img.parentNode.classList.remove('loading'); }).catch(function () {});
        });
        loadStamps(root);
    }

    // ---------------------------------------------------------------- 스탬프 (목록 = data/stamps.json · 그림 = data/stamps/*.enc, 둘 다 암호화)
    //   packs = [{ id, name, who: 'both' | 'me'(세이만) | 'ai'(쿄헤이만), items: [{ id, mean(뜻), path, mime, hash }] }]
    //   한 번 받은 그림은 이 기기에 풀어서 기억(캐시) → 다음부턴 바로
    var STAMPS = 'data/stamps.json', stampURLs = {};
    var WHO = [['me', '세이만'], ['ai', '쿄헤이만'], ['both', '둘 다']];
    function shortAi() { return aiName().trim().split(/\s+/)[0].slice(0, 8) || '쿄헤이'; }   // きょうへい ᶻz(ᐡ-ᐡ) ♡ → きょうへい
    function whoLabel(w) { return w === 'me' ? userName() + '만' : w === 'ai' ? shortAi() + '만' : '둘 다'; }
    function stampPacks(who) { return (S.stamps.packs || []).filter(function (p) { return !who || p.who === 'both' || p.who === who; }); }
    function findPack(id) { return (S.stamps.packs || []).filter(function (p) { return p.id === id; })[0]; }
    function stampCacheKey(p) { return siteURL() + '__stamp/' + p; }
    function stampURL(p, mime) {
        if (!stampURLs[p]) stampURLs[p] = (async function () {
            var bytes = null, cache = null;
            try { cache = await caches.open('kyohei-stamps'); var hit = await cache.match(stampCacheKey(p)); if (hit) bytes = await hit.arrayBuffer(); } catch (e) {}
            if (!bytes) {
                var txt = await readRaw(p); if (!txt) return '';
                var u8 = await Core.unseal(txt); bytes = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
                try { if (cache) await cache.put(stampCacheKey(p), new Response(bytes.slice(0))); } catch (e) {}
            }
            return URL.createObjectURL(new Blob([bytes], { type: mime || 'image/png' }));
        })().catch(function () { delete stampURLs[p]; return ''; });
        return stampURLs[p];
    }
    function stampImg(it, cls) {
        return '<img class="' + (cls || '') + '" alt="' + esc(it.mean || '스탬프') + '" data-stamp="' + esc(it.path) + '" data-mime="' + esc(it.mime || '') + '" draggable="false">';
    }
    // 채팅 속 스탬프: 정사각형은 136, 세로로 길면 세로를, 가로로 길면 가로를 190까지 (라인처럼 그림 모양대로)
    var stampRatio = {};
    function fitStamp(img, r) {
        var w = 136, h = 136;
        if (r >= 1) { h = Math.min(190, 136 * r); w = h / r; } else { w = Math.min(190, 136 / r); h = w * r; }
        img.style.width = Math.round(w) + 'px'; img.style.height = Math.round(h) + 'px';
    }
    function loadStamps(root) {
        $$('img[data-stamp]', root).forEach(function (img) {
            var p = img.dataset.stamp, chat = img.classList.contains('stamp-img');
            if (chat && stampRatio[p]) fitStamp(img, stampRatio[p]);
            if (img.getAttribute('src')) return;
            if (chat) img.onload = function () { if (img.naturalWidth) { stampRatio[p] = img.naturalHeight / img.naturalWidth; fitStamp(img, stampRatio[p]); } };
            stampURL(p, img.dataset.mime).then(function (u) { if (u) img.src = u; });
        });
    }
    // 움직이는 스탬프를 누르면 처음부터 다시 (몇 번 돌고 멈추는 GIF·APNG 도) — 같은 그림을 새 주소로 다시 넣어야 처음부터 돎
    function replayStamp(img) {
        fetch(img.src).then(function (r) { return r.blob(); }).then(function (b) {
            var u = URL.createObjectURL(b), old = img.dataset.replay;
            img.src = u; img.dataset.replay = u;
            if (old) setTimeout(function () { URL.revokeObjectURL(old); }, 1000);
        }).catch(function () {});
    }
    function saveStamps(mutate, msg) {
        return Core.modifyJSON(STAMPS, { packs: [] }, function (d) { d.packs = d.packs || []; mutate(d); }, msg || '스탬프')
            .then(function (d) { S.stamps = Object.assign({ packs: [] }, d); return d; });
    }

    // 파일 이름 → 뜻: "하트 2.png" "하트(2).png" → 하트
    function meanOf(name) {
        var n = String(name).replace(/^.*\//, '').replace(/\.[^.]+$/, '').trim();
        return (n.replace(/^(.*?\D)[\s_-]*\(?\d+\)?$/, '$1').trim() || n).slice(0, 20) || '스탬프';
    }
    var IMG_EXT = /\.(png|apng|gif|webp|jpe?g)$/i;
    function mimeOf(name, type) {
        if (type && /^image\//.test(type)) return type;
        var e = (IMG_EXT.exec(name) || [])[1] || 'png';
        return { gif: 'image/gif', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg' }[e.toLowerCase()] || 'image/png';
    }
    function hasBytes(u8, str, limit) {
        var b = str.split('').map(function (c) { return c.charCodeAt(0); }), n = Math.min(u8.length, limit || u8.length) - b.length;
        for (var i = 0; i <= n; i++) { for (var j = 0; j < b.length && u8[i + j] === b[j]; j++); if (j === b.length) return true; }
        return false;
    }
    // 움직이는 그림(GIF · 움직이는 PNG · 움직이는 WEBP)은 그대로, 멈춘 그림은 320px 로 줄여서 PNG
    async function prepStamp(f) {
        var u8 = f.bytes, mime = mimeOf(f.name, f.type);
        var hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', u8))).slice(0, 12).map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
        var moving = mime === 'image/gif' || (mime === 'image/png' && hasBytes(u8, 'acTL', 65536)) || (mime === 'image/webp' && hasBytes(u8, 'ANIM', 4096));
        if (moving) {
            if (u8.length > 3 * 1024 * 1024) throw new Error('움직이는 스탬프는 3MB 이하만 돼요');
            return { bytes: u8, mime: mime, hash: hash };
        }
        var bmp = await createImageBitmap(new Blob([u8], { type: mime })), s = Math.min(1, 320 / Math.max(bmp.width, bmp.height));
        var c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        var blob = await new Promise(function (r) { c.toBlob(r, 'image/png'); });
        return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png', hash: hash };
    }
    async function putStamp(prep) {
        var p = 'data/stamps/' + uid('s') + '.enc';
        await Core.api('/contents/' + p, { method: 'PUT', body: { message: '스탬프', content: btoa(await Core.seal(prep.bytes)), branch: 'main' } });
        stampURLs[p] = Promise.resolve(URL.createObjectURL(new Blob([prep.bytes], { type: prep.mime })));
        try { await (await caches.open('kyohei-stamps')).put(stampCacheKey(p), new Response(prep.bytes.slice(0))); } catch (e) {}
        return p;
    }

    // 압축(.zip) 읽기: 폴더 = 묶음, 파일 이름 = 뜻. 윈도우 압축의 한글 이름(EUC-KR)도
    async function readZip(file) {
        var buf = new Uint8Array(await file.arrayBuffer()), dv = new DataView(buf.buffer), e = -1;
        for (var i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
        if (e < 0) throw new Error('압축 파일을 못 읽었어요');
        var n = dv.getUint16(e + 10, true), off = dv.getUint32(e + 16, true), out = [];
        var utf = new TextDecoder('utf-8', { fatal: true }), kr = null;
        try { kr = new TextDecoder('euc-kr'); } catch (x) {}
        for (var k = 0; k < n && dv.getUint32(off, true) === 0x02014b50; k++) {
            var flag = dv.getUint16(off + 8, true), method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true);
            var nlen = dv.getUint16(off + 28, true), xlen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true), loff = dv.getUint32(off + 42, true);
            var raw = buf.subarray(off + 46, off + 46 + nlen), name = null;
            for (var x = off + 46 + nlen, xe = x + xlen; x + 4 <= xe;) {            // 유니코드 이름 칸 (있으면)
                var id = dv.getUint16(x, true), sz = dv.getUint16(x + 2, true);
                if (id === 0x7075 && sz > 5) name = new TextDecoder().decode(buf.subarray(x + 9, x + 4 + sz));
                x += 4 + sz;
            }
            if (!name) {
                if (flag & 0x800) name = new TextDecoder().decode(raw);
                else { try { name = utf.decode(raw); } catch (er) { name = kr ? kr.decode(raw) : new TextDecoder().decode(raw); } }
            }
            off += 46 + nlen + xlen + clen;
            if (/\/$/.test(name)) continue;
            out.push({ name: name.normalize('NFC'), flag: flag, method: method, csize: csize, loff: loff });
        }
        async function read(en) {
            if (en.flag & 1) throw new Error('암호 걸린 압축은 못 열어요');
            var l = en.loff, ds = l + 30 + dv.getUint16(l + 26, true) + dv.getUint16(l + 28, true), data = buf.subarray(ds, ds + en.csize);
            if (en.method === 0) return data.slice();
            if (en.method !== 8) throw new Error('이 압축 방식은 못 열어요');
            return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
        }
        return { entries: out, read: read };
    }
    function okName(path) { return IMG_EXT.test(path) && !/(^|\/)(__MACOSX|\.)/.test(path); }
    function parentName(path, fallback) { var p = path.split('/').filter(Boolean); return p.length > 1 ? p[p.length - 2] : fallback; }
    // 고른 파일들 → [{ name(묶음), files: [{ name, bytes, type }] }]
    async function groupFiles(files, how, fallback) {
        var groups = {}, order = [];
        function add(g, f) { if (!groups[g]) { groups[g] = { name: g, files: [] }; order.push(g); } groups[g].files.push(f); }
        for (var i = 0; i < files.length; i++) {
            var f = files[i];
            if (how === 'zip') {
                var z = await readZip(f), base = f.name.replace(/\.zip$/i, '') || fallback;
                for (var j = 0; j < z.entries.length; j++) {
                    var en = z.entries[j]; if (!okName(en.name)) continue;
                    add(parentName(en.name, base), { name: en.name.split('/').pop(), bytes: await z.read(en), type: '' });
                }
            } else {
                var rel = (f.webkitRelativePath || f.name).normalize('NFC');
                if (!okName(rel) && !/^image\//.test(f.type)) continue;
                add(how === 'folder' ? parentName(rel, fallback) : fallback, { name: f.name.normalize('NFC'), bytes: new Uint8Array(await f.arrayBuffer()), type: f.type });
            }
        }
        return order.map(function (k) { return groups[k]; });
    }

    // 올리기 전 확인 화면 → 올리기. target 이 있으면(묶음 안 「+ 추가」) 그 묶음에만
    async function importStamps(groups, target) {
        groups = groups.filter(function (g) { return g.files.length; });
        if (!groups.length) return toast('올릴 수 있는 그림이 없어요 (png · gif · webp · jpg)', 3000);
        var urls = [];
        var byName = function (n) { return (S.stamps.packs || []).filter(function (p) { return p.name === String(n).trim(); })[0]; };
        var html = '<div class="st-confirm"><b>올릴 스탬프 확인</b>' + groups.map(function (g, gi) {
            var old = target || byName(g.name), w = old ? old.who : 'both';
            var thumbs = g.files.slice(0, 10).map(function (f) { var u = URL.createObjectURL(new Blob([f.bytes], { type: mimeOf(f.name, f.type) })); urls.push(u); return '<img alt="" src="' + u + '">'; }).join('');
            return '<div class="stc">' +
                (target ? '<div class="stc-h"><span class="stc-n">' + esc(target.name) + '</span><span class="badge">➕ 기존 묶음에 추가</span></div>'
                    : '<div class="stc-h"><input class="in" data-gname="' + gi + '" value="' + esc(g.name) + '" maxlength="30"><span class="badge" data-gbadge="' + gi + '">' + (old ? '➕ 기존 묶음에 추가' : '🆕 새 묶음') + '</span></div>' +
                      '<div class="seg">' + WHO.map(function (o) { return '<label><input type="radio" name="gw' + gi + '" value="' + o[0] + '"' + (w === o[0] ? ' checked' : '') + '><span>' + esc(whoLabel(o[0])) + '</span></label>'; }).join('') + '</div>') +
                '<div class="stc-t">' + thumbs + (g.files.length > 10 ? '<span class="more-n">+' + (g.files.length - 10) + '</span>' : '') + '</div>' +
                '<small class="hint">' + g.files.length + '개 · 뜻은 파일 이름으로 (올린 뒤 고칠 수 있어요)</small></div>';
        }).join('') + '</div>';
        var p = modal(html, [{ label: '취소', value: null }, { label: '올리기', cls: 'main', value: function (m) {
            return groups.map(function (g, gi) {
                var ni = $('[data-gname="' + gi + '"]', m), wi = $('input[name="gw' + gi + '"]:checked', m);
                return { name: ni ? ni.value.trim().slice(0, 30) || g.name : g.name, who: wi ? wi.value : null, files: g.files };
            });
        } }]);
        $$('[data-gname]', $('#modal')).forEach(function (inp) {
            inp.addEventListener('input', function () { $('[data-gbadge="' + inp.dataset.gname + '"]').textContent = byName(inp.value) ? '➕ 기존 묶음에 추가' : '🆕 새 묶음'; });
        });
        var plan = await p;
        urls.forEach(function (u) { URL.revokeObjectURL(u); });
        if (!plan) return;
        var total = plan.reduce(function (a, g) { return a + g.files.length; }, 0), done = 0, added = 0, same = 0, bad = 0;
        var known = {}; (S.stamps.packs || []).forEach(function (pk) { pk.items.forEach(function (it) { if (it.hash) known[pk.id + ':' + it.hash] = 1; }); });
        for (var gi = 0; gi < plan.length; gi++) {
            var g = plan[gi], pack = target || byName(g.name);
            var info = pack ? { id: pack.id, name: g.name, who: g.who || pack.who } : { id: uid('p'), name: g.name, who: g.who || 'both' };
            if (target) info.name = target.name;
            var items = [];
            for (var fi = 0; fi < g.files.length; fi++) {
                var f = g.files[fi];
                toast('스탬프 올리는 중… ' + (++done) + '/' + total, 60000);
                try {
                    var prep = await prepStamp(f);
                    if (known[info.id + ':' + prep.hash]) { same++; continue; }
                    known[info.id + ':' + prep.hash] = 1;
                    items.push({ id: uid('t'), mean: meanOf(f.name), path: await putStamp(prep), mime: prep.mime, hash: prep.hash });
                    added++;
                } catch (e) { bad++; }
            }
            try {
                await saveStamps(function (d) {
                    var pk = d.packs.filter(function (x) { return x.id === info.id; })[0];
                    if (!pk) { pk = { id: info.id, name: info.name, who: info.who, items: [] }; d.packs.push(pk); }
                    pk.name = info.name; pk.who = info.who; pk.items = (pk.items || []).concat(items);
                }, '스탬프 올리기');
            } catch (e) { toast('목록 저장을 못 했어요: ' + errText(e), 4000); return; }
        }
        toast('스탬프 ' + added + '개 올렸어요 ♡' + (same ? ' · 이미 있던 ' + same + '개 건너뜀' : '') + (bad ? ' · 못 올린 ' + bad + '개' : ''), 3500);
        renderSettings(); renderStampPanel();
    }

    // ---------------------------------------------------------------- 스탬프 판 (입력 칸 옆 버튼 → 키보드 자리에)
    var stampSel = null;
    function stampTab() { var t = localStorage.getItem('stamp_tab'), ps = stampPacks('me'); return ps.filter(function (p) { return p.id === t; })[0] || ps[0]; }
    // 미리 보기는 입력 칸 바로 위에 (스탬프 판이 열려 있든 키보드가 올라와 있든)
    function placePreview() {
        var pv = $('#stamp-preview'), c = $('#composer');
        if (!pv || pv.classList.contains('hidden')) return;
        pv.style.bottom = (c.offsetParent.clientHeight - c.offsetTop + 8) + 'px';
    }
    function updateSend() { $('#btn-send').classList.toggle('off', !$('#input').value.trim() && !stampSel); }
    function clearStampSel() {
        stampSel = null; $('#stamp-preview').classList.add('hidden'); updateSend();
        $$('#stamp-panel [data-st].on').forEach(function (b) { b.classList.remove('on'); });
    }
    // keep: 입력 칸을 눌러 글을 쓰러 갈 땐 고른 스탬프(미리 보기)는 그대로 → 보내기로 스탬프 + 글 같이
    function openStampPanel(on, keep) {
        var panel = $('#stamp-panel');
        on = on == null ? panel.classList.contains('hidden') : on;
        panel.classList.toggle('hidden', !on);
        $('#btn-stamp').classList.toggle('on', on);
        $('#app').classList.toggle('stamping', on);
        if (!on) { if (!keep) clearStampSel(); requestAnimationFrame(placePreview); return; }
        $('#input').blur(); renderStampPanel(); toBottom();
    }
    function renderStampPanel() {
        var panel = $('#stamp-panel'); if (!panel || panel.classList.contains('hidden')) return;
        var ps = stampPacks('me'), cur = stampTab();
        if (!cur) { panel.innerHTML = '<div class="empty">설정 → 스탬프에서 올려 주세요 ♡</div>'; return; }
        panel.innerHTML = '<div class="sp-tabs">' + ps.map(function (p) {
            return '<button type="button" data-sptab="' + esc(p.id) + '" class="' + (p.id === cur.id ? 'on' : '') + '" aria-label="' + esc(p.name) + '">' + (p.items[0] ? stampImg(p.items[0]) : esc(p.name.slice(0, 2))) + '</button>';
        }).join('') + '</div><div class="sp-grid">' + (cur.items.length ? cur.items.map(function (it) {
            return '<button type="button" data-st="' + esc(it.id) + '" class="' + (stampSel && stampSel.id === it.id ? 'on' : '') + '">' + stampImg(it) + stampName(it) + '</button>';
        }).join('') : '<div class="empty">이 묶음은 비어 있어요</div>') + '</div>';
        loadStamps(panel);
    }
    // 고를 때 그림 밑에 뜻(이름)을 작게
    function stampName(it) { return it.mean ? '<small class="sp-n">' + esc(it.mean) + '</small>' : ''; }
    function pickStamp(id) {
        var cur = stampTab(), it = cur && cur.items.filter(function (x) { return x.id === id; })[0]; if (!it) return;
        if (stampSel && stampSel.id === id) return sendStamp();        // 한 번 더 누르면 보내기
        stampSel = it;
        var pv = $('#stamp-preview');
        pv.innerHTML = stampImg(it, 'pv') + (it.mean ? '<div class="pv-n">' + esc(it.mean) + '</div>' : '') + '<button type="button" class="pv-x" aria-label="닫기">✕</button>';
        pv.classList.remove('hidden'); placePreview(); play(pv, 'pop-in'); loadStamps(pv); updateSend();
        $$('#stamp-panel [data-st]').forEach(function (b) { b.classList.toggle('on', b.dataset.st === id); });
    }
    function sendStamp() {
        var it = stampSel; if (!it) return;
        clearStampSel();
        send('', null, { path: it.path, mime: it.mime, mean: it.mean }).catch(function () {});
    }

    // ---------------------------------------------------------------- 댓글 스탬프 (노트 · 일기 · 오늘의 질문 · 편지 답장)
    //   댓글 = { id, from, text, at, stamp?: { path, mime, mean } } — 글만, 스탬프만, 둘 다 가능
    var cmStamp = null;                 // 고른 스탬프 { key, it } (보내기 전)
    function cmCtx(id) { return id + ':' + ({ 'note-in': S.noteOpen, 'diary-in': S.diaryOpen, 'qa-cm': S.qnaOpen, 'reply-in': S.letterOpen }[id] || ''); }
    function replyBox(id, ph, btn) {
        return '<div class="cm-pend hidden" data-for="' + id + '"></div><div class="reply-box">' +
            (stampPacks('me').length ? '<button type="button" class="cm-st" data-cmst="' + id + '" aria-label="스탬프">' + ico('stamps') + '</button>' : '') +
            '<textarea class="in" id="' + id + '" rows="2" placeholder="' + esc(ph) + '"></textarea><button type="button" class="btn main" ' + btn + '>보내기</button></div>';
    }
    function cmStampHTML(c) { return c.stamp ? '<div class="ncm-st">' + stampImg(c.stamp, 'cm-stamp') + '</div>' : ''; }
    function cmText(c, html) { return c.text ? '<div class="ncm-t">' + html + '</div>' : ''; }
    function cmPendShow() {
        $$('.cm-pend').forEach(function (el) {
            var on = cmStamp && cmStamp.key === cmCtx(el.dataset.for);
            el.classList.toggle('hidden', !on);
            el.innerHTML = on ? stampImg(cmStamp.it, 'pv') + '<button type="button" class="pv-x" aria-label="빼기">✕</button>' : '';
            if (on) loadStamps(el);
        });
    }
    function cmTake(id) { var it = cmStamp && cmStamp.key === cmCtx(id) ? cmStamp.it : null; return it ? { path: it.path, mime: it.mime, mean: it.mean } : null; }
    function cmPicker(id) {
        var sh = $('#sheet'), tab = stampTab(), key = cmCtx(id);
        if (!tab) { toast('설정 → 스탬프에서 올려 주세요'); return; }
        var draw = function () {
            sh.innerHTML = '<div class="sh cmp"><div class="sp-tabs">' + stampPacks('me').map(function (p) {
                return '<button type="button" data-sptab="' + esc(p.id) + '" class="' + (p.id === tab.id ? 'on' : '') + '" aria-label="' + esc(p.name) + '">' + (p.items[0] ? stampImg(p.items[0]) : esc(p.name.slice(0, 2))) + '</button>';
            }).join('') + '</div><div class="sp-grid">' + (tab.items.length ? tab.items.map(function (it) {
                return '<button type="button" data-st="' + esc(it.id) + '">' + stampImg(it) + stampName(it) + '</button>';
            }).join('') : '<div class="empty">이 묶음은 비어 있어요</div>') + '</div></div>';
            loadStamps(sh);
        };
        draw(); sh.classList.remove('hidden');
        sh.onclick = function (e) {
            var t = e.target.closest('[data-sptab]');
            if (t) { tab = findPack(t.dataset.sptab) || tab; localStorage.setItem('stamp_tab', tab.id); draw(); return; }
            var b = e.target.closest('[data-st]');
            if (b) {
                var it = tab.items.filter(function (x) { return x.id === b.dataset.st; })[0];
                if (it) { cmStamp = { key: key, it: it }; cmPendShow(); }
                sh.classList.add('hidden'); return;
            }
            if (e.target === sh) sh.classList.add('hidden');
        };
    }

    // ---------------------------------------------------------------- 설정 → 스탬프
    var stampOpen = null;
    function pickFiles(input, how, target) {
        input.onchange = async function () {
            var files = Array.prototype.slice.call(input.files || []); input.value = '';
            if (!files.length) return;
            toast('읽는 중…', 20000);
            try { var g = await groupFiles(files, how, target ? target.name : how === 'files' ? '새 묶음' : '스탬프'); toast('', 1); await importStamps(g, target); }
            catch (e) { toast(errText(e), 3500); }
        };
        input.click();
    }
    function pageStamps(box) {
        if (stampOpen && findPack(stampOpen)) return pageStampPack(box, findPack(stampOpen));
        stampOpen = null;
        var ps = S.stamps.packs || [];
        box.innerHTML = '<div class="box"><span class="box-t">올리기</span>' +
            '<div class="hint">폴더 이름 → 묶음 이름, 파일 이름 → 뜻 (예: 토끼 스탬프/삐짐.gif). 움직이는 그림도 그대로 움직여요. 암호화해서 저장돼요.</div>' +
            '<div class="btns col">' +
            '<button type="button" class="btn" id="st-folder">📁 폴더째 올리기 <small>컴퓨터</small></button>' +
            '<button type="button" class="btn" id="st-zip">📦 압축 파일 올리기 <small>.zip</small></button>' +
            '<button type="button" class="btn" id="st-files">🖼 여러 장 골라서 새 묶음</button></div>' +
            '<input type="file" id="st-in-folder" webkitdirectory multiple hidden>' +
            '<input type="file" id="st-in-zip" accept=".zip,application/zip,application/x-zip-compressed" hidden>' +
            '<input type="file" id="st-in-files" accept="image/*" multiple hidden></div>' +
            '<div class="menu-h">묶음 ' + ps.length + '개</div>' +
            (ps.length ? '<div class="menu st-packs">' + ps.map(function (p) {
                return '<button type="button" data-pack="' + esc(p.id) + '"><span class="st-th">' + (p.items[0] ? stampImg(p.items[0]) : '') + '</span><span class="ml">' + esc(p.name) +
                    '<small>' + esc(whoLabel(p.who)) + ' · ' + p.items.length + '개</small></span><span class="mc">' + ico('chev') + '</span></button>';
            }).join('') + '</div>' : '<div class="empty">아직 스탬프가 없어요</div>');
        $('#st-folder').onclick = function () { pickFiles($('#st-in-folder'), 'folder'); };
        $('#st-zip').onclick = function () { pickFiles($('#st-in-zip'), 'zip'); };
        $('#st-files').onclick = function () { pickFiles($('#st-in-files'), 'files'); };
        $$('[data-pack]', box).forEach(function (b) { b.onclick = function () { stampOpen = b.dataset.pack; play(box, 'push-in'); renderSettings(); }; });
        loadStamps(box);
    }
    function pageStampPack(box, p) {
        $('#set-title').textContent = p.name;
        box.innerHTML = '<div class="box"><span class="box-t">묶음</span>' +
            '<label class="f"><span>묶음 이름</span><input type="text" id="sp-name" value="' + esc(p.name) + '" maxlength="30"></label>' +
            '<div class="f"><span>누가 쓸까요?</span><div class="seg">' + WHO.map(function (o) {
                return '<label><input type="radio" name="sp-who" value="' + o[0] + '"' + (p.who === o[0] ? ' checked' : '') + '><span>' + esc(whoLabel(o[0])) + '</span></label>';
            }).join('') + '</div></div></div>' +
            '<div class="box"><span class="box-t">스탬프 ' + p.items.length + '개</span><div class="hint">뜻을 고치면 바로 저장돼요. ' + esc(shortAi()) + '도 이 뜻을 보고 스탬프를 골라요.</div>' +
            '<div class="st-items">' + p.items.map(function (it) {
                return '<div class="st-it">' + stampImg(it) + '<input type="text" data-mean="' + esc(it.id) + '" value="' + esc(it.mean) + '" maxlength="20"><button type="button" data-sdel="' + esc(it.id) + '" aria-label="지우기">✕</button></div>';
            }).join('') + '</div>' +
            '<div class="btns"><button type="button" class="btn main" id="sp-add">＋ 추가</button></div><input type="file" id="sp-in" accept="image/*" multiple hidden></div>' +
            '<button type="button" class="btn danger wide" id="sp-del">묶음 지우기</button>';
        var save = function (fn, msg) { return saveStamps(function (d) { var x = d.packs.filter(function (y) { return y.id === p.id; })[0]; if (x) fn(x); }, msg).catch(function (e) { toast('저장 못 했어요: ' + errText(e), 3000); }); };
        $('#sp-name').onchange = function () { var v = this.value.trim().slice(0, 30); if (!v) return; save(function (x) { x.name = v; }, '스탬프 묶음 이름').then(function () { $('#set-title').textContent = v; toast('저장했어요'); }); };
        $$('input[name="sp-who"]', box).forEach(function (r) { r.onchange = function () { var v = r.value; save(function (x) { x.who = v; }, '스탬프 쓰는 사람').then(function () { toast(whoLabel(v) + ' 쓰게 했어요'); }); }; });
        $$('[data-mean]', box).forEach(function (inp) {
            inp.onchange = function () { var v = inp.value.trim().slice(0, 20) || '스탬프', id = inp.dataset.mean; save(function (x) { x.items.forEach(function (it) { if (it.id === id) it.mean = v; }); }, '스탬프 뜻').then(function () { toast('뜻: ' + v); }); };
        });
        $$('[data-sdel]', box).forEach(function (b) {
            b.onclick = async function () {
                if (!(await confirmBox('이 스탬프를 지울까요? (이미 보낸 건 대화에 남아요)', '지우기'))) return;
                var id = b.dataset.sdel; await save(function (x) { x.items = x.items.filter(function (it) { return it.id !== id; }); }, '스탬프 지우기'); renderSettings();
            };
        });
        $('#sp-add').onclick = function () { pickFiles($('#sp-in'), 'files', p); };
        $('#sp-del').onclick = async function () {
            if (!(await confirmBox('「' + p.name + '」 묶음을 통째로 지울까요? (이미 보낸 건 대화에 남아요)', '지우기'))) return;
            await saveStamps(function (d) { d.packs = d.packs.filter(function (x) { return x.id !== p.id; }); }, '스탬프 묶음 지우기').catch(function (e) { toast(errText(e)); });
            stampOpen = null; renderSettings(); renderStampPanel();
        };
        loadStamps(box);
    }

    // ---------------------------------------------------------------- 테마
    function allThemes() { return Theme.PRESETS.concat((S.theme.mine || []).map(Theme.clean)); }
    function findTheme(id) { return allThemes().filter(function (t) { return t.id === id; })[0]; }
    var darkMQ = matchMedia('(prefers-color-scheme: dark)');
    function currentThemeId() { return darkMQ.matches && S.theme.dark && S.theme.dark !== 'same' ? S.theme.dark : S.theme.use; }
    var emojiURL = {};
    function applyTheme(t) {
        Theme.apply(t || findTheme(currentThemeId()) || Theme.PRESETS[0], assetURL);
        applyFont();
    }

    // ---------------------------------------------------------------- 글씨 (테마와 따로 · theme.json 의 font, fonts)
    //   font = { use: 'system' | 기본 글꼴 이름 | 올린 폰트 id, size }, fonts = [{ id, name, path, size }]
    //   올린 폰트는 암호화해서 data/fonts/ 에. 이 기기엔 풀어서 기억(캐시)해 두고 다음부턴 바로
    var SYS_FONT = Theme.FONTS.system.css, fontLoad = {}, fontReady = {}, fontBytes = {}, kanjiLoad = {}, kanjiReady = {};
    var KANJI = 'U+3005-3007, U+3400-4DBF, U+4E00-9FFF, U+F900-FAFF, U+20000-2FA1F';   // 한자 (々〆〇 포함)
    var FONT_KEYS = ['system', 'thinmulmaru', 'mona12', 'umdot12'];
    function fontConf() { var f = S.theme.font || {}; return { use: f.use || 'system', size: Math.min(22, Math.max(12, +f.size || 16)), kanji: f.kanji || '' }; }
    function myFont(id) { return id ? (S.theme.fonts || []).filter(function (x) { return x.id === id; })[0] : null; }
    function fontFamily(id) { return "'uf_" + id + "', " + SYS_FONT; }
    function fontCacheKey(id) { return siteURL() + '__font/' + id; }
    function applyFont() {
        var f = fontConf(), st = document.documentElement.style;
        st.setProperty('--fs', f.size + 'px');
        var it = Theme.FONTS[f.use] ? null : myFont(f.use), k = myFont(f.kanji), wait = [];
        var main = Theme.FONTS[f.use] ? Theme.FONTS[f.use].css : it && fontReady[it.id] ? fontFamily(it.id) : SYS_FONT;
        st.setProperty('--font', (k && kanjiReady[k.id] ? "'uk_" + k.id + "', " : '') + main);     // 한자만 따로 (맨 앞에)
        if (it && !fontReady[it.id]) wait.push(loadFont(it));
        if (k && !kanjiReady[k.id]) wait.push(loadKanji(k));
        if (wait.length) Promise.all(wait).then(function () { var g = fontConf(); if (g.use === f.use && g.kanji === f.kanji) applyFont(); })
            .catch(function () { toast('폰트를 못 불러왔어요. 잠시 뒤 다시 열어 주세요', 3000); });
    }
    function loadKanji(it) {
        if (kanjiLoad[it.id]) return kanjiLoad[it.id];
        kanjiLoad[it.id] = loadFont(it).then(async function () {
            var ff = new FontFace('uk_' + it.id, fontBytes[it.id].slice(0), { unicodeRange: KANJI });
            await ff.load(); document.fonts.add(ff); kanjiReady[it.id] = true;
        }).catch(function (e) { delete kanjiLoad[it.id]; throw e; });
        return kanjiLoad[it.id];
    }
    function loadFont(it) {
        if (fontLoad[it.id]) return fontLoad[it.id];
        fontLoad[it.id] = (async function () {
            var bytes = null, cache = null;
            try { cache = await caches.open('kyohei-fonts'); var hit = await cache.match(fontCacheKey(it.id)); if (hit) bytes = await hit.arrayBuffer(); } catch (e) {}
            if (!bytes) {
                var txt = await readRaw(it.path); if (!txt) throw new Error('폰트 파일이 없어요');
                var u8 = await Core.unseal(txt);
                bytes = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
                try { if (cache) await cache.put(fontCacheKey(it.id), new Response(bytes.slice(0))); } catch (e) {}
            }
            fontBytes[it.id] = bytes.slice(0);
            var ff = new FontFace('uf_' + it.id, bytes);
            await ff.load(); document.fonts.add(ff); fontReady[it.id] = true;
            return true;
        })().catch(function (e) { delete fontLoad[it.id]; throw e; });
        return fontLoad[it.id];
    }
    async function uploadFont(file) {
        if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) throw new Error('폰트 파일(.ttf .otf .woff .woff2)만 올릴 수 있어요');
        if (file.size > 15 * 1024 * 1024) throw new Error('15MB 이하 폰트만 올릴 수 있어요 (.woff2 가 제일 작아요)');
        var bytes = new Uint8Array(await file.arrayBuffer()), id = uid('f');
        var ff = new FontFace('uf_' + id, bytes.buffer.slice(0));
        try { await ff.load(); } catch (e) { throw new Error('이 파일은 폰트로 열리지 않아요'); }
        document.fonts.add(ff); fontReady[id] = true; fontLoad[id] = Promise.resolve(true); fontBytes[id] = bytes.buffer.slice(0);
        var p = 'data/fonts/' + id + '.enc', sealed = await Core.seal(bytes);
        await Core.api('/contents/' + p, { method: 'PUT', body: { message: '폰트', content: btoa(sealed), branch: 'main' } });
        try { await (await caches.open('kyohei-fonts')).put(fontCacheKey(id), new Response(bytes.buffer.slice(0))); } catch (e) {}
        return { id: id, name: file.name.replace(/\.[^.]+$/, '').slice(0, 40) || '내 폰트', path: p, size: file.size };
    }
    async function deleteFont(it) {
        try {
            var meta = await Core.api('/contents/' + it.path + '?ref=main');
            await Core.api('/contents/' + it.path, { method: 'DELETE', body: { message: '폰트 지우기', sha: meta.sha, branch: 'main' } });
        } catch (e) { if (e.status !== 404) throw e; }
        try { await (await caches.open('kyohei-fonts')).delete(fontCacheKey(it.id)); } catch (e) {}
        delete fontLoad[it.id]; delete fontReady[it.id]; delete fontBytes[it.id]; delete kanjiLoad[it.id]; delete kanjiReady[it.id];
    }
    function loadEmoji() {
        (S.theme.emoji || []).forEach(function (em) {
            if (emojiURL[em.name]) return;
            assetURL(em.path, em.mime).then(function (u) { if (u) { emojiURL[em.name] = u; renderChatSoon(); } });
        });
    }
    function cacheTheme() { try { localStorage.setItem('theme_cache', JSON.stringify(S.theme)); } catch (e) {} }

    // ---------------------------------------------------------------- 글자 → 말풍선 HTML
    function fmt(text) {
        var h = esc(text).replace(/https?:\/\/[^\s<]+[^\s<.,!?)\]'"]/g, function (u) {
            return '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + u + '</a>';
        });
        return h.replace(/:([0-9A-Za-z_가-힣ㄱ-ㅎ-]{1,20}):/g, function (all, n) {
            return emojiURL[n] ? '<img class="text-emoji" alt=":' + n + ':" src="' + emojiURL[n] + '">' : all;
        });
    }
    function avatarHTML(cls) {
        var p = S.conf.ai_photo;
        var inner = p && picURL[p] ? '<img alt="" src="' + picURL[p] + '">' : p ? '<img alt="" data-src="' + esc(p) + '">' : esc(aiName().slice(0, 1));
        return '<span class="av ' + (cls || '') + '">' + inner + '</span>';
    }

    // 한 사람이 같은 분(minute)에 보낸 묶음
    function sameGroup(a, b) { return a && b && a.from === b.from && a.at.slice(0, 16) === b.at.slice(0, 16); }

    // 해석에 카오모지가 빠졌으면 원문 것을 뒤에 붙여 주기 (예: (*´艸`) / ٩(◕‿◕)۶)
    var KAO = /(?:[٩ヾ\\o]|[^\s\p{L}\p{N}、。，,.!?！？…])*[(（][^()（）\n]{1,16}[)）](?:[۶ﻭノﾉシ/o]|[^\s\p{L}\p{N}、。，,.!?！？…(（])*/gu;
    // 해석에서 카오모지 팔(ノ·シ…)이 한글로 읽혀 버린 것 되돌리기: ( ^_^)노 → ( ^_^)ノ
    var KANA_KO = { 'ノ': '노', 'ﾉ': '노', 'シ': '시', 'ｼ': '시', 'ツ': '츠|쓰|쯔', 'ｯ': '츠|쓰', 'ヾ': '[헤해]', 'ゞ': '[헤해]', 'ヽ': '[헤해]' };
    var KAO_ARMS = /[٩ヾヽゞ\\o]{0,2}[(（][^()（）\n가-힣]{1,16}[)）][۶ﻭノﾉシツ\/o♡]{0,2}/g;
    function fixKao(text, tr) {
        tr = String(tr || ''); if (!tr || !text) return tr;
        (String(text).match(KAO_ARMS) || []).forEach(function (k) {
            if (tr.indexOf(k) >= 0 || !Array.from(k).some(function (c) { return KANA_KO[c]; })) return;
            var pat = Array.from(k).map(function (c) { var e = c.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&'); return KANA_KO[c] ? '(?:' + e + '|' + KANA_KO[c] + ')' : e; }).join('');
            tr = tr.replace(new RegExp(pat, 'g'), function () { return k; });
        });
        return tr;
    }
    function trOf(r) {
        var tr = fixKao(r.text, r.tr), add = [];
        (String(r.text || '').match(KAO) || []).forEach(function (k) {
            var mid = k.replace(/^[^(（]*[(（]|[)）][^)）]*$/g, '');
            if (!/[^\p{L}\p{N}\s]/u.test(mid)) return;          // (笑)처럼 글자만 든 괄호는 카오모지 아님
            k = k.trim();
            if (tr.indexOf(k) < 0 && add.indexOf(k) < 0) add.push(k);
        });
        return add.length ? tr.replace(/\s+$/, '') + ' ' + add.join(' ') : tr;
    }

    function bubbleHTML(r, opts) {
        var raw = String(r.text || ''), shown = r.from === 'me' ? stripOOC(raw) : raw, inner, cls = 'bub';
        if (r.kind === 'call') { cls += ' callbub'; inner = callRowHTML(r); }
        else if (r.stamp) { cls += ' stamp'; inner = stampImg(r.stamp, 'stamp-img'); opts = null; }
        else if (r.from === 'me' && !shown && !r.img) { cls += ' chip'; inner = 'OOC'; }
        else if (r.img) {
            cls += ' with-pic';
            inner = '<span class="pic loading ' + (r.land ? 'land' : '') + '"><img alt="보낸 사진" data-src="' + esc(r.img) + '"></span>';
            if (shown) inner += '</div><div class="bub" data-id="' + esc(r.id) + '">' + fmt(shown);
        } else if (r.from === 'ai' && PHOTO_RE.test(raw.trim())) {
            cls += ' with-pic';
            var cap = PHOTO_RE.exec(raw.trim())[1];
            inner = '<span class="pcard ' + (/풍경|노을|하늘|바다|창밖|거리|가로|야경|경기장/.test(cap) ? 'land' : '') + '"><span class="cam">📷</span><span class="cap">' + fmt(cap) + '</span></span>';
        } else if (r.from === 'ai' && r.tr) {               // 일본어 말풍선: 가 = 해석만 / あ = 원문 + 구분선 + 해석
            inner = S.lang === 'ja' ? '<span class="ja">' + fmt(shown) + '</span><span class="tr-sep"></span><span class="tr-ko">' + fmt(trOf(r)) + '</span>' : fmt(trOf(r));
            if (S.lang === 'ja') cls += ' dual';
        } else inner = fmt(shown);
        if (opts && opts.tail) cls += ' tail';
        if (r.re && rqInside(r)) { cls += ' has-rq'; inner = rqHTML(r, true) + '<span class="rq-sep"></span>' + inner; }     // 답장: 원래 메시지 + 흐린 줄 + 내 말 (한 말풍선)
        var rx = r.react ? [r.react.ai, r.react.me].filter(Boolean) : [];
        var rk = r.kind !== 'call' ? rx.join('') : '';      // 반응이 새로 달렸을 때만 뿅 (바로 다시 그려져도 잠깐은 유지)
        if (RXON && rk && (r.id in RXSEEN) && RXSEEN[r.id] !== rk) RXPOP[r.id] = Date.now() + 600;
        var rxNew = RXPOP[r.id] > Date.now();
        RXSEEN[r.id] = rk; if (!RXT) RXT = setTimeout(function () { RXON = true; }, 0);
        if (rk) { cls += ' has-rx'; inner += '<span class="rx' + (rxNew ? ' pop' : '') + '">' + rx.map(esc).join('') + '</span>'; }
        return '<div class="' + cls + '" data-id="' + esc(r.id) + '">' + (r.fav ? '<span class="fav">♥</span>' : '') + inner + '</div>';
    }

    var RXSEEN = {}, RXPOP = {}, RXON = false, RXT = 0;       // 말풍선별로 마지막에 본 반응 (새 반응 뿅 효과용)

    // ---- 답장 (말풍선을 왼쪽으로 쓱 · 꾹 눌러 '답장')
    function rqText(o) {
        if (!o) return '이전 메시지';
        if (o.stamp) return '스탬프 · ' + (o.stamp.mean || '');
        var t = o.from === 'me' ? stripOOC(o.text || '') : o.tr && S.lang === 'ko' ? trOf(o) : String(o.text || '');
        if (o.from === 'ai' && PHOTO_RE.test(String(o.text || '').trim())) return '📷 사진';
        if (o.img) return '📷 사진' + (t ? ' · ' + t : '');
        return t.replace(/\s+/g, ' ').slice(0, 60) || '…';
    }
    function rqName(o) { return !o ? '' : o.from === 'ai' ? aiName() : userName(); }
    function rqInside(r) { return !r.stamp && !r.img && !(r.from === 'ai' && PHOTO_RE.test(String(r.text || '').trim())) && !(r.from === 'me' && !stripOOC(String(r.text || ''))); }
    function rqHTML(r, inside) {
        if (!r.re || (!inside && rqInside(r))) return '';
        var o = findRow(r.re);
        return '<button type="button" class="rq' + (inside ? ' in' : '') + '" data-rq="' + esc(r.re) + '"><b>' + esc(o ? rqName(o) + '에게 답장' : '답장') + '</b><span>' + esc(rqText(o)) + '</span></button>';
    }
    function setReply(id) {
        var o = findRow(id); if (!o || o._pending) return;
        S.replyTo = id;
        var bar = $('#reply-bar');
        bar.innerHTML = '<span class="rb-i">↩</span><div class="rb-b"><b>' + esc(rqName(o)) + '에게 답장</b><span>' + esc(rqText(o)) + '</span></div><button type="button" class="rb-x" aria-label="답장 취소">✕</button>';
        bar.classList.remove('hidden'); play(bar, 'fade-in');
        var ta = $('#input'); if (ta) ta.focus({ preventScroll: true });
    }
    function clearReply() { S.replyTo = null; var bar = $('#reply-bar'); if (bar) { bar.classList.add('hidden'); bar.innerHTML = ''; } }
    function swipeReply(box) {                 // 말풍선을 왼쪽으로 밀었다 놓으면 답장 (카톡처럼)
        var sx = 0, sy = 0, row = null, line = null, mode = '', dx = 0, ic = null;
        box.addEventListener('touchstart', function (e) {
            var b = e.target.closest('.bub:not(.typing)'); mode = ''; row = null;
            if (!b || S.picking || e.touches.length > 1) return;
            row = b.closest('[data-row]'); line = row && $('.line', row); if (!line) { row = null; return; }
            sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; mode = 'wait';
        }, { passive: true });
        box.addEventListener('touchmove', function (e) {
            if (!row || !mode) return;
            var t = e.touches[0]; dx = t.clientX - sx; var dy = t.clientY - sy;
            if (mode === 'wait') {
                if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { mode = ''; return; }
                if (dx > -12 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
                mode = 'drag'; line.style.transition = 'none';
                ic = document.createElement('span'); ic.className = 'sw-ic'; ic.textContent = '↩'; row.appendChild(ic);
            }
            e.preventDefault();
            var x = Math.max(-84, Math.min(0, dx));
            line.style.transform = 'translateX(' + x + 'px)';
            ic.style.opacity = Math.min(1, -x / 56); ic.classList.toggle('on', x <= -56);
        }, { passive: false });
        box.addEventListener('touchend', function () {
            if (mode === 'drag' && line) {
                var go = dx <= -56, l = line, r = row, i = ic;
                l.style.transition = 'transform .2s ease-out'; l.style.transform = '';
                if (i) { i.style.transition = 'opacity .2s'; i.style.opacity = 0; }
                setTimeout(function () { l.style.transition = ''; if (i) i.remove(); }, 220);
                if (go) { if (navigator.vibrate) navigator.vibrate(10); setReply(r.dataset.row); }
            }
            mode = ''; row = null; ic = null;
        }, { passive: true });
    }

    // rows → HTML (채팅 · 보관함 · 편지 답장에 같이 씀)
    function rowsHTML(rows, opts) {
        opts = opts || {};
        var out = [], answered = S.chat.answered_upto || '', lastRead = '';
        if (!opts.noRead && answered) rows.forEach(function (r) { if (r.from === 'me' && r.at <= answered) lastRead = r.id; });   // 읽음은 읽은 것 중 맨 마지막 하나에만
        rows.forEach(function (r, i) {
            var prev = rows[i - 1], next = rows[i + 1];
            if (!opts.noDays && (!prev || prev.at.slice(0, 10) !== r.at.slice(0, 10))) out.push('<div class="day">' + dayLabel(r.at) + '</div>');
            if (r.kind === 'event') {                       // 쿄헤이가 캘린더에 일정을 넣었다는 작은 줄
                out.push('<div class="row sysline" data-row="' + esc(r.id) + '"><button type="button" data-evgo="' + esc(r.ev || '') + '">' + esc(r.text || '📅 일정 추가') + '</button></div>');
                return;
            }
            if (prev && prev.kind === 'event') prev = { from: 'sys', at: prev.at };
            if (next && next.kind === 'event') next = { from: 'sys', at: next.at };
            var newDay = prev && prev.at.slice(0, 10) !== r.at.slice(0, 10);
            var head = r.from === 'ai' && (!prev || prev.from !== 'ai' || newDay);
            var showTime = !sameGroup(r, next);
            var gap = prev && prev.from !== r.from;
            var meta = '';
            var read = lastRead && r.id === lastRead;
            if (showTime || read) meta = '<span class="meta">' + (read ? '<span class="read">읽음</span>' + (showTime ? '<br>' : '') : '') + (showTime ? timeLabel(r.at) : '') + '</span>';
            var retry = r.from === 'me' && S.failed[r.id] && !opts.noRead ? '<button type="button" class="retry" data-retry="1" aria-label="다시 요청">↻</button>' : '';
            out.push('<div class="row ' + r.from + (gap ? ' gap' : '') + '" data-row="' + esc(r.id) + '">' +
                (r.from === 'ai' ? (head ? avatarHTML() : '<span class="av blank"></span>') : '') +
                '<div class="col">' + (head ? '<div class="nm">' + esc(opts.aiLabel || aiName()) + '</div>' : '') + rqHTML(r) +
                '<div class="line">' + bubbleHTML(r, { tail: head || (r.from === 'me' && (!prev || prev.from !== 'me')) }) + meta + retry + '</div>' +
                '</div></div>');
        });
        return out.join('');
    }

    // ---------------------------------------------------------------- 채팅 그리기
    var log = null, renderQueued = false;
    function nearBottom() { return log.scrollHeight - log.scrollTop - log.clientHeight < 120; }
    function toBottom() { log.scrollTop = log.scrollHeight; requestAnimationFrame(function () { log.scrollTop = log.scrollHeight; }); }
    function renderChatSoon() { if (renderQueued) return; renderQueued = true; requestAnimationFrame(function () { renderQueued = false; renderChat(); }); }
    function renderChat(stick) {
        var rows = (S.chat.chat || []).filter(function (r) { return !S.hide[r.id]; }), start = Math.max(0, rows.length - S.shown);
        var wasBottom = stick || nearBottom(), fromBottom = log.scrollHeight - log.scrollTop;
        var html = start > 0 ? '<button type="button" class="more" id="more">▲ 이전 대화 더 보기</button>' : '';
        if (!rows.length) html += '<div class="empty">' + esc(aiName()) + '에게 첫 메시지를 보내 보세요</div>';
        html += rowsHTML(rows.slice(start));
        if (S.running || revealing()) html += '<div class="row ai gap">' + avatarHTML() + '<div class="col"><div class="line"><div class="bub tail"><span class="typing-dots"><i></i><i></i><i></i></span></div></div>' +
            (S.running && S.runAt && Date.now() - S.runAt >= STOP_AFTER ? '<button type="button" class="stop-wait" data-stopwait>답장 안 받을래요</button>' : '') + '</div></div>';
        log.innerHTML = html;
        $$('[data-row]', log).forEach(function (el) {         // 처음 그릴 땐 그냥, 그 뒤에 새로 생긴 말풍선만 톡
            var id = el.dataset.row;
            if (S.seen && !S.seen[id]) el.classList.add('pop');
        });
        if (rows.length) { S.seen = S.seen || {}; rows.forEach(function (r) { S.seen[r.id] = 1; }); }
        if (S.picking) markSel();   // 숨겨 둔 말풍선은 나올 때 톡
        loadPics(log);
        if (wasBottom) toBottom(); else log.scrollTop = log.scrollHeight - fromBottom;
        renderTop();
    }
    function renderTop() {
        $('#top-name').textContent = aiName();
        $('#top-status').textContent = S.running || revealing() ? '입력 중…' : aiStatus();
    }
    // 상태 메시지: 쿄헤이가 바꾼 것(chat.json 의 status)과 내가 설정에서 쓴 것 중 나중 것
    function aiStatus() {
        var st = S.chat.status || {};
        if (st.text && (!S.conf.ai_status || String(st.at || '') > String(S.conf.ai_status_at || ''))) return st.text;
        return S.conf.ai_status || S.conf.ai_full || '';
    }

    // ---------------------------------------------------------------- 쿄헤이 말풍선 하나씩 쪼르르
    // 기다리던 답장이 왔을 때만: 첫 말풍선은 바로, 나머지는 '입력 중' 점을 보여 주다가 글 길이만큼 쉬고 하나씩
    function revealing() { for (var k in S.hide) return true; return false; }
    function adoptNew(data) {
        var before = {}; (S.chat.chat || []).forEach(function (r) { before[r.id] = 1; });
        adopt(data);
        if (!S.seen || document.visibilityState !== 'visible') return;
        var fresh = (S.chat.chat || []).filter(function (r) { return r.from === 'ai' && !before[r.id] && !S.hide[r.id]; });
        fresh.slice(1).forEach(function (r) { S.hide[r.id] = 1; });
        if (fresh.length > 1) revealNext();
    }
    function revealNext() {
        clearTimeout(S.revealT);
        var next = (S.chat.chat || []).filter(function (r) { return S.hide[r.id]; })[0];
        if (!next) { S.hide = {}; return; }
        var len = String(next.text || '').length;
        S.revealT = setTimeout(function () { delete S.hide[next.id]; renderChat(); revealNext(); }, Math.min(1800, Math.max(700, 450 + len * 35)));
    }
    function revealAll() { clearTimeout(S.revealT); if (revealing()) { S.hide = {}; renderChat(); } }
    function adopt(data) {
        if (!data) return;
        data.chat = data.chat || []; data.letters = data.letters || {}; data.notes = data.notes || []; data.events = data.events || []; data.memory = data.memory || { summary: '', upto: '' };
        // 아직 저장 중인 내 말풍선은 남겨 둠
        var ids = {}; data.chat.forEach(function (r) { ids[r.id] = 1; });
        (S.chat.chat || []).forEach(function (r) { if (r._pending && !ids[r.id]) data.chat.push(r); });
        data.chat.sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
        S.chat = data;
        if (S.notesOn) renderNotes();
        if (S.qnaOn) renderQna();
        if (S.tab === 'feed' && S.loaded) renderFeed();
        qnaDot();
        if (S.calOn) renderCal();
        if (S.loaded) callCheck();
    }

    // ---------------------------------------------------------------- 보내기
    async function send(text, img, stp) {
        var m = { id: uid('m'), from: 'me', text: text, at: stamp() };
        if (img) { m.img = img.path; m.land = img.land; }
        if (stp) m.stamp = stp;
        if (S.replyTo && findRow(S.replyTo)) m.re = S.replyTo;
        clearReply();
        var oocOnly = !img && !stp && !stripOOC(text);
        m._pending = true;
        S.chat.chat.push(m);
        renderChat(true);
        var job = Core.modifyJSON(CHAT, EMPTY(), function (d) {
            d.chat = d.chat || [];
            var clean = Object.assign({}, m); delete clean._pending;
            if (!d.chat.some(function (x) { return x.id === m.id; })) d.chat.push(clean);
        }, '메시지').then(function (d) {
            delete m._pending; adopt(d); renderChat();
            if (oocOnly) toast('다음 답부터 반영돼요');
        }).catch(function (e) {
            S.chat.chat = S.chat.chat.filter(function (x) { return x.id !== m.id; });
            renderChat();
            if (text) { var ta = $('#input'); ta.value = text + (ta.value ? '\n' + ta.value : ''); autoGrow(ta); }
            toast('저장 못 했어요: ' + errText(e), 3500);
            throw e;
        });
        S.saving.push(job);
        job.catch(function () {}).then(function () { S.saving = S.saving.filter(function (j) { return j !== job; }); });
        if (!oocOnly) schedule();
    }
    // 마지막으로 보낸 뒤 7초 기다렸다가 답장 요청. 입력 칸에 글을 쓰는 중이면 더 기다림 (20초 넘게 손을 멈추면 그냥 요청)
    var WAIT_SEND = 7000, WAIT_IDLE = 20000;
    function schedule() { clearTimeout(S.timer); S.timer = setTimeout(tryKick, WAIT_SEND); }
    function tryKick() {
        var ta = $('#input');
        if (ta && ta.value.trim() && Date.now() - S.lastType < WAIT_IDLE) { S.timer = setTimeout(tryKick, 1500); return; }
        kick();
    }
    async function kick() {
        clearTimeout(S.timer); S.timer = null;
        if (S.running) { S.again = true; return; }
        var stopped = startWait(true);
        var mine = (S.chat.chat || []).filter(function (r) { return r.from === 'me' && r.kind !== 'call' && r.at > (S.chat.answered_upto || ''); });
        try {
            await Promise.all(S.saving.map(function (j) { return j.catch(function () {}); }));
            var old = S.chat.updated_at;
            var res = await Promise.race([Core.runAI('chat'), stopped]);
            if (res === 'stopped') { /* 세이가 「답장 안 받을래요」 */ }
            else if (res !== 'failure') {
                adoptNew(await Core.reloadUntilChanged(CHAT, EMPTY(), old, res === 'success' ? 6 : 1));
                renderChat();
                if (!answered(mine)) await waitReply(mine);     // 아직 안 보이면 조금 더 지켜보기
            }
            if (S.stopped || answered(mine)) {
                mine.forEach(function (r) { delete S.failed[r.id]; });
            } else {
                mine.forEach(function (r) { S.failed[r.id] = 1; });
                toast('답장을 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4500);
            }
        } catch (e) {
            if (!S.stopped) { mine.forEach(function (r) { S.failed[r.id] = 1; }); toast(errText(e), 3500); }
        }
        endWait();
        if (S.again) { S.again = false; kick(); }
    }

    // ---------------------------------------------------------------- 「답장 안 받을래요」: 3분 넘게 입력 중이면 그만 기다리기
    var STOP_AFTER = 3 * 60 * 1000;
    function startWait(dispatched) {
        S.running = true; S.stopped = false; S.runAt = Date.now(); S.dispAt = dispatched ? S.runAt : 0;
        clearTimeout(S.stopTimer); S.stopTimer = setTimeout(function () { if (S.running) renderChat(); }, STOP_AFTER + 50);
        renderChat();
        return new Promise(function (r) { S.stopFn = function () { r('stopped'); }; });
    }
    function endWait() {
        clearTimeout(S.stopTimer); S.stopFn = null; S.runAt = 0;
        S.running = false; renderChat(); clearNotices();
    }
    async function stopWait() {
        if (!S.running || S.stopped) return;
        if (!(await confirmBox('기다리기를 그만둘까요? 보낸 메시지는 그대로 남고, ' + shortAi() + '는 거기에 답장하지 않아요.', '그만두기'))) return;
        if (!S.running) return;
        var since = S.dispAt;
        S.stopped = true; S.again = false; clearTimeout(S.timer); S.timer = null;
        var last = (S.chat.chat || []).reduce(function (a, r) { return r.from === 'me' && r.kind !== 'call' && r.at > a ? r.at : a; }, '');
        if (S.stopFn) S.stopFn();
        // 이 앱이 보낸 답장 실행이 아직 돌거나 줄 서 있으면 멈추기
        if (since) {
            try {
                ((await Core.api('/actions/workflows/ai.yml/runs?event=workflow_dispatch&per_page=10')).workflow_runs || []).forEach(function (r) {
                    if (r.status !== 'completed' && Date.parse(r.created_at) >= since - 15000) Core.api('/actions/runs/' + r.id + '/cancel', { method: 'POST' }).catch(function () {});
                });
            } catch (e) {}
        }
        // 「이미 답한 걸로」: 예약 실행·다시 열기 때도 이 메시지들엔 답장 안 함
        if (last) {
            S.chat.answered_upto = last > (S.chat.answered_upto || '') ? last : S.chat.answered_upto;
            Core.modifyJSON(CHAT, EMPTY(), function (d) { if (last > (d.answered_upto || '')) d.answered_upto = last; }, '답장 안 받기')
                .then(function (d) { adopt(d); renderChat(); }).catch(function (e) { toast(errText(e)); });
        }
        toast('기다리기를 그만뒀어요', 2500);
    }

    // 내가 보낸 말에 답이 달렸는지 (AI가 answered_upto 를 올려 둠)
    function answered(mine) {
        var last = mine.reduce(function (a, r) { return r.at > a ? r.at : a; }, '');
        return !last || (S.chat.answered_upto || '') >= last;
    }
    // 답장이 늦게 저장되거나 GitHub가 옛 파일을 줄 때: 10초마다 최대 약 6분 더 확인
    async function waitReply(mine) {
        for (var i = 0; i < 36 && !answered(mine) && !S.stopped; i++) {
            await new Promise(function (r) { setTimeout(r, 10000); });
            if (S.stopped) break;
            if (document.visibilityState !== 'visible') { i--; continue; }   // 화면 꺼져 있으면 기다리기만
            try { adoptNew((await Core.readJSON(CHAT, EMPTY())).data); renderChat(); } catch (e) {}
        }
    }

    // 보내자마자 앱을 닫으면 4초 타이머가 못 돌아서 답장 요청이 안 나감 → 화면이 숨을 때 바로 요청
    async function flushOnHide() {
        if (!S.timer || S.running) return;
        clearTimeout(S.timer); S.timer = null;
        try {
            await Promise.all(S.saving.map(function (j) { return j.catch(function () {}); }));
            fetch('https://api.github.com/repos/' + Core.repo() + '/actions/workflows/ai.yml/dispatches', {
                method: 'POST', keepalive: true, cache: 'no-store',
                headers: { Authorization: 'Bearer ' + Core.token(), Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
                body: JSON.stringify({ ref: 'main', inputs: { mode: 'chat' } })
            }).catch(function () {});
        } catch (e) {}
    }
    // 앱을 다시 열었을 때: 답 안 달린 내 말이 있으면 → 답장 담당이 일하는 중이면 기다리고, 아니면 다시 요청
    // ---- 앱이 쿄헤이 깨우기: 깃허브 예약 실행이 한참 멈춰 있으면, 앱을 열었을 때 대신 선톡 실행을 한 번 부탁
    var WAKE_GAP = 25 * 60000, WAKE_EVERY = 20 * 60000;
    async function wakeAI() {
        if (!S.loaded || S.running || S.waking || !Core.token()) return;
        var t = Date.now(), h = new Date().getHours(), day = todayStr();
        if (h < 6) return;                                                           // 새벽엔 안 깨움
        var at = +(localStorage.getItem('wake_at') || 0); if (t - at < WAKE_EVERY) return;
        var rows = (S.chat.chat || []).filter(function (r) { return r.kind !== 'call'; }), last = rows[rows.length - 1];
        var today = rows.filter(function (r) { return (r.at || '').slice(0, 10) === day && (r.at || '').slice(11, 13) >= '06'; });
        var morning = h < 9 && !today.some(function (r) { return r.kind === 'morning' || r.from === 'me'; });
        var nudge = last && last.from === 'ai' && t - Date.parse(last.at) > 90 * 60000;
        var diary = h < 12 && rows.length && !(S.chat.diary || {})[yesterdayStr()];   // 새벽에 못 쓴 어제 일기
        if (!morning && !nudge && !diary) return;                                    // 보낼 일이 없으면 깨우지도 않음
        try {
            var runs = (await Core.api('/actions/workflows/ai.yml/runs?event=schedule&per_page=3')).workflow_runs || [];
            if (runs.some(function (r) { return r.status === 'in_progress' || t - Date.parse(r.created_at) < WAKE_GAP; })) return;   // 예약 실행이 깨어 있으면 그냥 둠
        } catch (e) { return; }
        localStorage.setItem('wake_at', String(t)); S.waking = true;
        var old = S.chat.updated_at;
        try {
            if ((await Core.runAI('nudge', { date: 'app' })) === 'success' && !S.running) adopt(await Core.reloadUntilChanged(CHAT, EMPTY(), old, 3)), renderChat();
        } catch (e) {}
        S.waking = false;
    }
    async function resume() {
        if (!S.loaded || S.running || S.timer || S.saving.length) return;
        var mine = (S.chat.chat || []).filter(function (r) { return r.from === 'me' && r.kind !== 'call' && r.at > (S.chat.answered_upto || ''); });
        if (!mine.some(function (r) { return r.img || r.stamp || stripOOC(r.text || ''); })) return;
        var active;
        try {
            active = ((await Core.api('/actions/workflows/ai.yml/runs?per_page=5')).workflow_runs || [])
                .some(function (r) { return r.status !== 'completed'; });
        } catch (e) { return; }
        if (S.running || S.timer) return;
        if (!active) return kick();
        startWait(false);
        await waitReply(mine);
        if (!S.stopped && !answered(mine)) mine.forEach(function (r) { S.failed[r.id] = 1; });
        endWait();
        if (S.again) { S.again = false; kick(); }
    }

    async function reloadChat(quiet) {
        try {
            var r = await Core.readJSON(CHAT, EMPTY());
            adopt(r.data); renderChat(); if (S.tab === 'letter') renderLetters();
            clearNotices();
        } catch (e) { if (!quiet) toast(errText(e), 3000); }
    }

    // ---------------------------------------------------------------- 채팅방 메뉴 (☰ → 오른쪽에서 밀려 들어옴, 라인처럼)
    function renderChatMenu() {
        var m = $('#cmenu');
        m.innerHTML = '<header class="bar center"><button type="button" class="ibtn back" data-cm="back" aria-label="뒤로">' + ico('back') + '</button>' +
            '<h1 class="title">' + esc(aiName()) + '</h1><span class="ibtn back hidden"></span></header>' +
            '<div class="cm-top">' +
            '<button type="button" data-cm="sub">' + cmIcon('m1', '<span class="cm-i sub-' + S.lang + '">' + (S.lang === 'ko' ? '가' : 'あ') + '</span>') + '<span>자막 ' + (S.lang === 'ko' ? '한국어' : '일본어') + '</span></button>' +
            '<button type="button" data-cm="reload">' + cmIcon('m2', '<span class="cm-i">' + ico('reload') + '</span>') + '<span>새로 고침</span></button>' +
            '<button type="button" data-cm="notify">' + cmIcon('m3', '<span class="cm-i">' + ico('notify') + '</span>') + '<span>알림 설정</span></button></div>' +
            '<div class="menu cm-list">' +
            [['qna', 'qna', '오늘의 질문'], ['notes', 'note', '노트'], ['cal', 'cal', '캘린더'], ['favs', 'heart', '하트 모아 보기'], ['archive', 'archive', '지난 대화'], ['settings', 'gear', '설정']].map(function (x) {
                return '<button type="button" data-cm="' + x[0] + '"><span class="mi">' + ico(x[1]) + '</span><span class="ml">' + x[2] + (x[0] === 'qna' && qnaWaiting() ? '<span class="cm-new"></span>' : '') + '</span><span class="mc">' + ico('chev') + '</span></button>';
            }).join('') + '</div>' +
            '<div class="menu cm-list">' +
            '<button type="button" data-cm="pick"><span class="mi">' + ico('check') + '</span><span class="ml">대화 골라서 지우기</span><span class="mc">' + ico('chev') + '</span></button>' +
            '<button type="button" data-cm="reset" class="cm-danger"><span class="mi">' + ico('trash') + '</span><span class="ml">대화 초기화</span><span class="mc">' + ico('chev') + '</span></button></div>';
    }
    function cmIcon(k, fallback) {        // 카톡 테마에 남는 탭 아이콘이 있으면 그걸로
        var t = findTheme(currentThemeId()), im = t && t.iconImg && t.iconImg[k];
        return im && im.path ? '<span class="cm-i img"><img alt="" data-cmi="' + esc(im.path) + '" data-mime="' + esc(im.mime || 'image/png') + '"></span>' : fallback;
    }
    function openChatMenu() {
        openStampPanel(false); $('#input').blur();
        renderChatMenu();
        var m = $('#cmenu'); m.classList.remove('hidden', 'out'); play(m, 'push-in');
        $$('img[data-cmi]', m).forEach(function (img) { assetURL(img.dataset.cmi, img.dataset.mime).then(function (u) { if (u) img.src = u; }); });
    }
    function closeChatMenu(now) {
        var m = $('#cmenu'); if (m.classList.contains('hidden')) return;
        if (now || S.swipeClose || matchMedia('(prefers-reduced-motion: reduce)').matches) { m.classList.add('hidden'); return; }
        m.classList.add('out'); setTimeout(function () { m.classList.add('hidden'); m.classList.remove('out'); }, 230);
    }

    // ---------------------------------------------------------------- 말풍선 메뉴 (하트 · 수정 · 복사 · 삭제)
    // ---------------------------------------------------------------- 대화 골라서 지우기 · 대화 초기화
    function markSel() {
        $$('[data-row]', log).forEach(function (el) { el.classList.toggle('sel', !!(S.picking && S.sel[el.dataset.row])); });
        var n = Object.keys(S.sel || {}).length, b = $('#sel-del');
        if (b) { b.textContent = n ? n + '개 지우기' : '지우기'; b.disabled = !n; }
    }
    function startPick() {
        S.picking = true; S.sel = {};
        openStampPanel(false); $('#input').blur();
        var bar = $('#selbar');
        if (!bar) { bar = document.createElement('div'); bar.id = 'selbar'; bar.className = 'selbar'; $('#composer').after(bar); }
        bar.innerHTML = '<button type="button" class="btn" id="sel-x">취소</button><span class="sel-t">지울 말풍선을 눌러 고르세요</span><button type="button" class="btn main" id="sel-del" disabled>지우기</button>';
        bar.classList.remove('hidden');
        $('#app').classList.add('picking');
        $('#sel-x').onclick = endPick;
        $('#sel-del').onclick = async function () {
            var ids = Object.keys(S.sel); if (!ids.length) return;
            if (!(await confirmBox('고른 말풍선 ' + ids.length + '개를 지울까요?', '지우기'))) return;
            var gone = {}; ids.forEach(function (id) { gone[id] = 1; });
            S.chat.chat = S.chat.chat.filter(function (x) { return !gone[x.id]; });
            endPick(); renderChat();
            Core.modifyJSON(CHAT, EMPTY(), function (d) { d.chat = (d.chat || []).filter(function (x) { return !gone[x.id]; }); }, '골라서 삭제')
                .then(function (d) { adopt(d); renderChat(); toast(ids.length + '개 지웠어요'); }).catch(function (e) { toast(errText(e)); reloadChat(true); });
        };
        markSel();
    }
    function endPick() {
        S.picking = false; S.sel = {};
        var bar = $('#selbar'); if (bar) bar.classList.add('hidden');
        $('#app').classList.remove('picking'); markSel();
    }
    async function resetChat() {
        var ok = await modal('<div class="f-t">대화 초기화</div><div class="hint" style="margin:6px 0 12px">지금 채팅방의 메시지가 <b>전부</b> 지워지고 되돌릴 수 없어요. 편지와 지난 대화(보관함)는 그대로 남아요.</div>' +
            '<label class="ck-row"><input type="checkbox" id="rs-mem"> ' + esc(shortAi()) + '의 기억(요약)도 같이 지우기</label>' +
            '<div class="hint" style="margin:12px 0 6px">지우려면 아래 칸에 <b>초기화</b>라고 써 주세요.</div><input type="text" class="in" id="rs-in" placeholder="초기화" autocomplete="off">',
            [{ label: '취소', value: null }, { label: '초기화', cls: 'main', value: function (m) { return { word: $('#rs-in', m).value.trim(), mem: $('#rs-mem', m).checked }; } }]);
        if (!ok) return;
        if (ok.word !== '초기화') { toast('「초기화」라고 정확히 써야 지워져요', 2500); return; }
        try {
            adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) {
                d.chat = []; d.answered_upto = ''; delete d.sleep_at;
                if (ok.mem) d.memory = { summary: '', upto: '' };
            }, '대화 초기화'));
            S.seen = {}; S.hide = {}; renderChat(true); toast('대화를 초기화했어요');
        } catch (e) { toast('못 지웠어요: ' + errText(e), 3500); }
    }

    function findRow(id) { return (S.chat.chat || []).filter(function (r) { return r.id === id; })[0]; }
    function patchRow(id, fn, msg) {
        var r = findRow(id); if (r) fn(r); renderChat();
        return Core.modifyJSON(CHAT, EMPTY(), function (d) {
            var x = (d.chat || []).filter(function (y) { return y.id === id; })[0]; if (x) fn(x);
        }, msg).then(function (d) { adopt(d); renderChat(); }).catch(function (e) { toast(errText(e)); reloadChat(true); });
    }
    function bubbleMenu(el) {
        if (S.picking) return;
        var r = findRow(el.dataset.id); if (!r || r._pending) return;
        if (r.kind === 'call') return sheet('통화 기록', [{ label: '✕ 삭제', fn: async function () {
            if (!(await confirmBox('이 통화 기록을 지울까요?', '삭제'))) return;
            S.chat.chat = S.chat.chat.filter(function (x) { return x.id !== r.id; }); renderChat();
            Core.modifyJSON(CHAT, EMPTY(), function (d) { d.chat = (d.chat || []).filter(function (x) { return x.id !== r.id; }); }, '삭제')
                .then(function (d) { adopt(d); renderChat(); }).catch(function (e) { toast(errText(e)); reloadChat(true); });
        } }]);
        sheet(r.stamp ? '스탬프 · ' + r.stamp.mean : stripOOC(r.text) || (r.img ? '사진' : 'OOC'), [
            { label: '↩ 답장', fn: function () { setReply(r.id); } },
            { label: r.fav ? '♡ 하트 빼기' : '♥ 하트', fn: function () { patchRow(r.id, function (x) { if (x.fav) delete x.fav; else x.fav = true; }, '하트'); } },
            r.stamp ? null : { label: '✎ 수정', fn: async function () {
                if (r.from === 'ai' && (r.tr || /[\u3040-\u30ff]/.test(r.text || ''))) {   // 일본어 말풍선: 원문 · 해석을 한 번에 (해석이 빠진 것도)
                    var v = await modal('<div class="f-t">말풍선 고치기</div><div class="hint">일본어 (원문)</div><textarea class="in sm" id="eb-ja">' + esc(r.text || '') + '</textarea>' +
                        '<div class="hint" style="margin-top:8px">한국어 (해석)</div><textarea class="in sm" id="eb-ko">' + esc(r.tr ? trOf(r) : '') + '</textarea>',
                        [{ label: '취소', value: null }, { label: '저장', cls: 'main', value: function (m) { return { ja: $('#eb-ja', m).value.trim(), ko: $('#eb-ko', m).value.trim() }; } }]);
                    if (!v || !v.ja) return;
                    patchRow(r.id, function (x) { x.text = v.ja; if (v.ko) x.tr = v.ko; else delete x.tr; }, '수정');
                    return;
                }
                var t = await editBox('말풍선 고치기', r.text || ''); if (t == null) return;
                patchRow(r.id, function (x) { x.text = t; }, '수정');
            } },
            r.stamp ? null : { label: '⎘ 복사', fn: function () { copy(r.from === 'me' ? stripOOC(r.text) || r.text : r.tr && S.lang === 'ko' ? trOf(r) : r.text); } },
            r.tr && !r.stamp ? { label: S.lang === 'ko' ? 'あ 원문 복사' : '가 해석 복사', fn: function () { copy(S.lang === 'ko' ? r.text : trOf(r)); } } : null,
            { label: '✕ 삭제', fn: async function () {
                if (!(await confirmBox('이 말풍선을 지울까요?', '삭제'))) return;
                S.chat.chat = S.chat.chat.filter(function (x) { return x.id !== r.id; }); renderChat();
                Core.modifyJSON(CHAT, EMPTY(), function (d) { d.chat = (d.chat || []).filter(function (x) { return x.id !== r.id; }); }, '삭제')
                    .then(function (d) { adopt(d); renderChat(); }).catch(function (e) { toast(errText(e)); reloadChat(true); });
            } }
        ].filter(Boolean), { cur: (r.react || {}).me, fn: function (e) {
            patchRow(r.id, function (x) {
                x.react = x.react || {};
                if (x.react.me === e) delete x.react.me; else x.react.me = e;       // 같은 걸 또 누르면 빼기
                if (!x.react.me && !x.react.ai) delete x.react;
            }, '반응');
        } });
    }

    // ---------------------------------------------------------------- 전화 (글자로 통화 · 아이폰 통화 화면처럼)
    //   chat.json calls = [{ id, by: ai|me, at, state: ring|on|end|missed|declined, start, end, upto, lines: [{id, from, text, tr?, at}] }]
    //   채팅에는 { kind: 'call', call: id } 줄이 통화 기록으로 남음. 쿄헤이 말은 GitHub Actions(ai.py call)가 만듦
    var CALL_RING = 2 * 60 * 1000;
    var CI = {
        phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.6 3.2c.5-.1 1 .2 1.2.6l1.6 3.6c.2.5.1 1-.3 1.4L7.5 10.3a11.6 11.6 0 0 0 6.2 6.2l1.5-1.6c.4-.4.9-.5 1.4-.3l3.6 1.6c.5.2.7.7.6 1.2l-.5 2.6c-.1.6-.6 1-1.2 1C10.4 20.8 3.2 13.6 3 5.2c0-.6.4-1.1 1-1.2z"/></svg>',
        speaker: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 9.5h3.2L12 5.3v13.4l-4.8-4.2H4z"/><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.5a8 8 0 0 1 0 11"/></svg>',
        video: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="12.5" height="10" rx="2.5" fill="currentColor"/><path fill="currentColor" d="M16.5 11l4.5-3v8l-4.5-3z"/></svg>',
        mute: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3.5" width="6" height="11" rx="3" fill="currentColor"/><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M6 11.5a6 6 0 0 0 12 0M12 17.5V20.5M4.5 4l15 16"/></svg>',
        add: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M12 5v14M5 12h14"/></svg>',
        keypad: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><circle cx="6" cy="5" r="1.7"/><circle cx="12" cy="5" r="1.7"/><circle cx="18" cy="5" r="1.7"/><circle cx="6" cy="10.5" r="1.7"/><circle cx="12" cy="10.5" r="1.7"/><circle cx="18" cy="10.5" r="1.7"/><circle cx="6" cy="16" r="1.7"/><circle cx="12" cy="16" r="1.7"/><circle cx="18" cy="16" r="1.7"/><circle cx="12" cy="21.3" r="1.7"/></svg>',
        send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M12 19V6M6.5 11.5L12 6l5.5 5.5"/></svg>'
    };
    function callsOf() { return S.chat.calls || []; }
    function callById(id) { return callsOf().filter(function (c) { return c.id === id; })[0] || null; }
    function callState(c) {
        if (!c) return 'end';
        var st = c.state || 'ring';
        return st === 'ring' && Date.now() - Date.parse(c.at) > CALL_RING ? 'missed' : st;
    }
    function callLive() { return callsOf().filter(function (c) { var st = callState(c); return st === 'ring' || st === 'on'; }).pop() || null; }
    function mmss(ms) { var s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60); return (m < 10 ? '0' : '') + m + ':' + (s % 60 < 10 ? '0' : '') + (s % 60); }
    function callDur(c) { return c && c.start && c.end ? mmss(Date.parse(c.end) - Date.parse(c.start)) : ''; }

    // 채팅에 남는 통화 기록 말풍선
    function callRowHTML(r) {
        var c = callById(r.call), st = callState(c), mine = r.from === 'me', t, sub = '';
        if (!c) t = '음성통화';
        else if (st === 'on') { t = '통화 중'; sub = '눌러서 돌아가기'; }
        else if (st === 'ring') { t = mine ? '전화 거는 중…' : '전화가 오고 있어요'; sub = '눌러서 보기'; }
        else if (st === 'missed') t = mine ? '응답 없음' : '부재중 전화';
        else if (st === 'declined') t = mine ? '거절된 통화' : '거절한 통화';
        else if (!c.start) t = '취소된 통화';
        else { t = '음성통화'; sub = callDur(c); }
        var miss = st === 'missed' || st === 'declined' || (c && st === 'end' && !c.start);
        return '<span class="cr' + (miss ? ' miss' : '') + '" data-callrow="' + esc(r.call || '') + '"><span class="cr-i">' + CI.phone + '</span><span class="cr-t"><b>' + esc(t) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span></span>';
    }

    // 저장: 화면엔 바로, chat.json 엔 같은 걸 한 번 더 (그 사이 바뀐 게 있어도 겹치지 않게)
    function callSave(id, fn, msg) {
        var c = callById(id); if (c) fn(c);
        renderCall(); renderChatSoon();
        var job = Core.modifyJSON(CHAT, EMPTY(), function (d) {
            d.calls = d.calls || [];
            var x = d.calls.filter(function (y) { return y.id === id; })[0];
            if (x) fn(x);
        }, msg || '통화').then(function (d) { adopt(d); renderCall(); renderChatSoon(); });
        S.saving.push(job);
        job.catch(function (e) { toast('저장 못 했어요: ' + errText(e), 3000); }).then(function () { S.saving = S.saving.filter(function (j) { return j !== job; }); });
        return job;
    }

    async function startCall() {
        var live = callLive();
        if (live) return openCall(live.id);
        var id = uid('call'), at = stamp();
        var c = { id: id, by: 'me', at: at, state: 'ring', lines: [] };
        var row = { id: 'r' + id, from: 'me', kind: 'call', call: id, text: '', at: at };
        S.chat.calls = callsOf().concat([c]); S.chat.chat.push(row);
        openCall(id); renderChat(true);
        var job = Core.modifyJSON(CHAT, EMPTY(), function (d) {
            d.calls = (d.calls || []).concat([JSON.parse(JSON.stringify(c))]).slice(-30);
            d.chat = d.chat || []; d.chat.push(Object.assign({}, row));
        }, '전화 걸기').then(function (d) { adopt(d); renderCall(); });
        S.saving.push(job);
        job.catch(function () {}).then(function () { S.saving = S.saving.filter(function (j) { return j !== job; }); });
        try { await job; } catch (e) { toast('전화를 못 걸었어요: ' + errText(e), 3500); closeCall(); return; }
        callKick();
    }

    // 쿄헤이 차례: Actions 로 ai.py call 실행 → 새 말 받아 오기
    async function callKick() {
        var id = S.callOpen; if (!id) return;
        if (S.callBusy) { S.callAgain = true; return; }
        clearTimeout(S.callT); S.callT = null;
        var ta0 = $('#cl-in'); if (ta0 && ta0.value.trim() && Date.now() - (S.callTyped || 0) < CALL_IDLE) return callSoon(1500);
        S.callBusy = true; S.callErr = false; renderCall();
        try {
            await Promise.all(S.saving.map(function (j) { return j.catch(function () {}); }));
            var old = S.chat.updated_at;
            var res = await Core.runAI('call', { date: id });
            if (res !== 'failure') adoptNew(await Core.reloadUntilChanged(CHAT, EMPTY(), old, res === 'success' ? 6 : 1));
            var c = callById(id);
            if (res === 'failure' && c && callState(c) === 'on') S.callErr = true;
            if (c && c.by === 'me' && c.state === 'ring' && callState(c) === 'ring') {          // 끝내 안 받음
                callSave(id, function (x) { if (x.state === 'ring') x.state = 'missed'; }, '응답 없음');
            }
        } catch (e) { S.callErr = true; }
        S.callBusy = false; renderCall();
        if (S.callAgain && S.callOpen === id) { S.callAgain = false; callSoon(); }
    }
    // 쿄헤이 차례는 마지막으로 말한 뒤 8초 기다렸다가. 입력 칸에 쓰는 중이면 손을 20초 멈출 때까지 더 기다림
    var CALL_WAIT = 8000, CALL_IDLE = 20000;
    function callSoon(ms) {
        clearTimeout(S.callT);
        S.callT = setTimeout(function () {
            var ta = $('#cl-in');
            if (ta && ta.value.trim() && Date.now() - (S.callTyped || 0) < CALL_IDLE) return callSoon(1500);
            callKick();
        }, ms || CALL_WAIT);
    }

    function callSay() {
        var ta = $('#cl-in'), text = ta && ta.value.trim(), id = S.callOpen, c = callById(id);
        if (!text || !c || callState(c) !== 'on') return;
        ta.value = ''; $('#cl-send').classList.add('off');
        var line = { id: uid('l'), from: 'me', text: text, at: stamp() };
        callSave(id, function (x) { x.lines = x.lines || []; if (!x.lines.some(function (y) { return y.id === line.id; })) x.lines.push(Object.assign({}, line)); }, '통화');
        S.callSeen[line.id] = 1;
        callSoon();
    }
    function callAnswer() {
        var id = S.callOpen;
        callSave(id, function (x) { if (x.state === 'ring') { x.state = 'on'; x.start = stamp(); } }, '전화 받기').then(callKick, function () {});
    }
    function callHang() {
        var id = S.callOpen, c = callById(id); if (!c) return closeCall();
        var st = callState(c);
        if (st === 'ring') callSave(id, function (x) { if (x.state === 'ring') x.state = x.by === 'ai' ? 'declined' : 'end'; }, '전화 끊기');
        else if (st === 'on') callSave(id, function (x) { if (x.state === 'on') { x.state = 'end'; x.end = stamp(); x.end_by = 'me'; } }, '통화 끝')
            .then(function () { callAfter(id); }, function () {});
        S.callBye = Date.now(); renderCall();
        setTimeout(closeCall, 1100);
    }

    function openCall(id) {
        var el = $('#call');
        if (!el) { el = document.createElement('div'); el.id = 'call'; el.className = 'call'; document.body.appendChild(el); bindCall(el); }
        if (S.callOpen !== id) { S.callSeen = {}; S.callOld = {}; el.dataset.sig = ''; (callById(id) || { lines: [] }).lines.forEach(function (l) { S.callSeen[l.id] = 1; }); }
        S.callOpen = id; S.callBye = 0; S.callDone = false;
        el.classList.remove('hidden'); document.documentElement.classList.add('in-call');
        clearInterval(S.callTick); S.callTick = setInterval(callTick, 1000);
        renderCall();
    }
    function closeCall() {
        var el = $('#call'); if (el) { el.classList.add('hidden'); el.dataset.sig = ''; }
        document.documentElement.classList.remove('in-call');
        clearInterval(S.callTick); clearTimeout(S.callT); clearTimeout(S.callRevealT);
        S.callOpen = null; S.callBye = 0; renderChat(); renderPhone();
    }
    function callTick() {
        var c = callById(S.callOpen);
        if (!c) return;
        var st = callState(c);
        if (!S.callBye && (st === 'missed' || st === 'declined' || st === 'end') && !S.callDone) {    // 상대가 끊었거나 안 받음
            S.callDone = true;
            if (st === 'end' && c.start) callAfter(c.id); renderCall(); setTimeout(closeCall, st === 'end' && c.start ? 1600 : 2200); return;
        }
        var t = $('#cl-st'); if (t && st === 'on' && c.start && !S.callBye) t.textContent = mmss(Date.now() - Date.parse(c.start));
    }

    // 새로 온 쿄헤이 말은 한 줄씩 (말하는 속도처럼)
    function callReveal() {
        var c = callById(S.callOpen); if (!c) return;
        var next = (c.lines || []).filter(function (l) { return !S.callSeen[l.id]; })[0];
        if (!next || S.callRevealT) return;
        S.callRevealT = setTimeout(function () { S.callRevealT = null; S.callSeen[next.id] = 1; renderCall(); }, Math.min(2600, 500 + String(next.tr || next.text || '').length * 45));
    }
    function callKo() { return S.callKo != null ? S.callKo : S.lang === 'ko'; }
    function callLineText(l) { return l.tr && callKo() ? (l.from === 'ai' ? trOf(l) : l.tr) : l.text || ''; }

    function renderCall() {
        var el = $('#call'); if (!el || !S.callOpen) return;
        var c = callById(S.callOpen) || { lines: [], state: 'end' }, st = callState(c);
        var incoming = st === 'ring' && c.by === 'ai' && !S.callBye, talking = st === 'on' && !S.callBye;
        var status = S.callBye ? '통화 종료'
            : st === 'ring' ? (c.by === 'ai' ? '휴대전화' : '발신 중…')
            : st === 'on' ? (c.start ? mmss(Date.now() - Date.parse(c.start)) : '연결 중…')
            : st === 'missed' ? (c.by === 'me' ? '응답 없음' : '부재중 전화')
            : st === 'declined' ? '통화 거절됨' : '통화 종료';
        // 틀(배경 · 버튼 · 입력 칸)은 모양이 바뀔 때만 새로 → 글 쓰는 중에 키보드가 내려가지 않게
        var p = S.conf.call_photo || S.conf.ai_photo, sharp = !!S.conf.call_photo && !c.start;
        var sig = (incoming ? 'inc' : talking ? 'on' : 'off') + ':' + p;
        if (el.dataset.sig !== sig) {
            el.dataset.sig = sig;
            var oldBg = el.querySelector('.cl-bg[data-p="' + CSS.escape(p || '') + '"]');      // 같은 사진이면 그대로 두고 흐려지기만
            var bg = p ? (picURL[p] ? '<img alt="" src="' + picURL[p] + '">' : '<img alt="" data-src="' + esc(p) + '">') : '';
            var btn = function (k, label, cls) { return '<button type="button" class="cl-b ' + (cls || '') + '" data-cl="' + k + '"><span class="cl-c">' + CI[k === 'end' ? 'phone' : k] + '</span><small>' + label + '</small></button>'; };
            el.innerHTML = '<div class="cl-bg" data-p="' + esc(p || '') + '">' + bg + '</div>' +
                '<div class="cl-head"><div class="cl-nm">' + esc(aiName()) + '</div><div class="cl-st" id="cl-st"></div></div>' +
                '<div class="cl-mid"></div>' +
                (incoming
                    ? '<div class="cl-inc"><button type="button" class="cl-b" data-cl="decline"><span class="cl-c red">' + CI.phone + '</span><small>거절</small></button>' +
                      '<button type="button" class="cl-b" data-cl="answer"><span class="cl-c green">' + CI.phone + '</span><small>응답</small></button></div>'
                    : (talking ? '<div class="cl-say"><textarea id="cl-in" rows="1" placeholder="말하기…" enterkeyhint="send"></textarea><button type="button" id="cl-send" class="off" data-cl="say" aria-label="말하기">' + CI.send + '</button></div>' : '') +
                      '<div class="cl-grid">' + btn('speaker', '스피커') + btn('video', '영상통화', 'dim') + btn('mute', '소리 끔') +
                      btn('add', '통화 추가', 'dim') + btn('end', '종료', 'end') + btn('keypad', '키패드') + '</div>');
            if (oldBg) el.replaceChild(oldBg, el.querySelector('.cl-bg'));
            loadPics(el);
        }
        el.className = 'call' + (incoming ? ' inc' : '') + (sharp ? ' sharp' : '');
        $('#cl-st').textContent = status;
        $$('[data-cl="speaker"]', el).forEach(function (b) { b.classList.toggle('on', callKo()); });
        $$('[data-cl="mute"]', el).forEach(function (b) { b.classList.toggle('on', !!S.callMute); });
        var shown = (c.lines || []).filter(function (l) { return S.callSeen[l.id]; });
        var waiting = talking && (S.callBusy || shown.length < (c.lines || []).length);
        var mid = el.querySelector('.cl-mid'), sub = mid.querySelector('.cl-sub');
        var keep = !sub || sub.scrollHeight - sub.scrollTop - sub.clientHeight < 40;
        mid.innerHTML = shown.length || waiting || S.callErr ? '<div class="cl-sub">' + shown.map(function (l) {
            return '<div class="cl-l ' + (l.from === 'ai' ? 'ai' : 'me') + (S.callOld[l.id] ? '' : ' new') + '" data-lid="' + esc(l.id) + '">' + esc(callLineText(l)) + '</div>';
        }).join('') + (waiting ? '<div class="cl-l ai cl-prep">준비 중<b>.</b><b>.</b><b>.</b></div>' : '') +
            (S.callErr && !S.callBusy ? '<button type="button" class="cl-err" data-cl="retry">📶 신호가 약해서 못 들었어요 · 다시 듣기</button>' : '') + '</div>' : '';
        shown.forEach(function (l) { S.callOld[l.id] = 1; });
        var nsub = mid.querySelector('.cl-sub'); if (nsub && keep) nsub.scrollTop = nsub.scrollHeight;
        callReveal();
    }
    async function callEdit(lid) {
        var id = S.callOpen, c = callById(id), l = c && (c.lines || []).filter(function (x) { return x.id === lid; })[0];
        if (!l) return;
        var two = !!l.tr || l.from === 'ai';
        var v = await modal('<div class="f-t">' + (l.from === 'ai' ? esc(shortAi()) + ' 말 고치기' : '내 말 고치기') + '</div>' +
            (two ? '<div class="hint">일본어 (원문)</div><textarea class="in sm" id="eb-ja">' + esc(l.text || '') + '</textarea>' +
                   '<div class="hint" style="margin-top:8px">한국어 (해석)</div><textarea class="in sm" id="eb-ko">' + esc(l.tr ? (l.from === 'ai' ? trOf(l) : l.tr) : '') + '</textarea>'
                 : '<textarea class="in sm" id="eb-ja">' + esc(l.text || '') + '</textarea>'),
            [{ label: '삭제', cls: 'danger', value: 'del' }, { label: '취소', value: null },
             { label: '저장', cls: 'main', value: function (m) { var ko = $('#eb-ko', m); return { ja: $('#eb-ja', m).value.trim(), ko: ko ? ko.value.trim() : null }; } }]);
        if (!v) return;
        if (v === 'del') {
            if (!(await confirmBox('이 말을 지울까요?', '삭제'))) return;
            callSave(id, function (x) { x.lines = (x.lines || []).filter(function (y) { return y.id !== lid; }); }, '통화 고치기');
            return;
        }
        if (!v.ja) return;
        callSave(id, function (x) {
            (x.lines || []).forEach(function (y) {
                if (y.id !== lid) return;
                y.text = v.ja;
                if (v.ko) y.tr = v.ko; else if (v.ko === '') delete y.tr;
            });
        }, '통화 고치기');
    }
    function bindCall(el) {
        longPress(el, '.cl-l[data-lid]', function (b) { callEdit(b.dataset.lid); });
        // 보내기 버튼을 눌러도 입력 칸이 포커스를 잃지 않게 (안 그러면 버튼판이 다시 나오면서 버튼이 밀려남 · 키보드도 그대로)
        el.addEventListener('pointerdown', function (e) { if (e.target.closest('#cl-send')) e.preventDefault(); });
        el.addEventListener('mousedown', function (e) { if (e.target.closest('#cl-send')) e.preventDefault(); });
        el.addEventListener('click', function (e) {
            var b = e.target.closest('[data-cl]'); if (!b) return;
            var k = b.dataset.cl;
            if (k === 'end' || k === 'decline') callHang();
            else if (k === 'answer') callAnswer();
            else if (k === 'say') callSay();
            else if (k === 'retry') { S.callErr = false; callKick(); }
            else if (k === 'speaker') { S.callKo = !callKo(); renderCall(); toast(S.callKo ? '가 한국어 해석으로 볼게요' : 'あ 일본어 원문으로 볼게요', 1400); }
            else if (k === 'mute') { S.callMute = !S.callMute; renderCall(); }
            else if (k === 'keypad') { var ta = $('#cl-in'); if (ta) ta.focus(); }
        });
        el.addEventListener('input', function (e) {
            if (e.target.id !== 'cl-in') return;
            S.callTyped = Date.now();
            $('#cl-send').classList.toggle('off', !e.target.value.trim());
            e.target.style.height = 'auto'; e.target.style.height = Math.min(110, e.target.scrollHeight) + 'px';
        });
        el.addEventListener('keydown', function (e) {
            if (e.target.id === 'cl-in' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); callSay(); }
        });
    }
    // 통화 끊고 나면 쿄헤이가 바로 톡 (ai.py call → 끝난 통화면 '통화 뒤 톡'). 채팅엔 「입력 중…」
    async function callAfter(id) {
        if (S.callAfter[id]) return; S.callAfter[id] = 1;
        var c = callById(id);
        if (!c || !c.start || c.after || Date.parse(c.end || stamp()) - Date.parse(c.start) < 30000) return;
        while (S.running) await new Promise(function (r) { setTimeout(r, 2000); });
        var stopped = startWait(true);
        try {
            await Promise.all(S.saving.map(function (j) { return j.catch(function () {}); }));
            var old = S.chat.updated_at;
            var res = await Promise.race([Core.runAI('call', { date: id }), stopped]);
            if (res !== 'stopped' && res !== 'failure') adoptNew(await Core.reloadUntilChanged(CHAT, EMPTY(), old, res === 'success' ? 6 : 1));
        } catch (e) {}
        endWait();
        if (S.again) { S.again = false; kick(); }
    }

    // 끝난 통화 내용 다시 보기 (자막 모양 그대로 · 가/あ 설정 따라감)
    function callLog(c) {
        var sh = $('#sheet'), dur = callDur(c);
        sh.innerHTML = '<div class="sh ctx"><div class="ctx-h"><span class="cr-i">' + CI.phone + '</span><span><b>' + (c.by === 'ai' ? esc(shortAi()) + '에게 온 전화' : esc(shortAi()) + '에게 건 전화') + '</b>' +
            '<small>' + esc(dayLabel(c.at)) + ' ' + esc(timeLabel(c.start || c.at)) + (dur ? ' · ' + dur : '') + '</small></span></div>' +
            '<div class="ctx-l">' + (c.lines || []).map(function (l) {
                return '<div class="cl-l ' + (l.from === 'ai' ? 'ai' : 'me') + '">' + esc(callLineText(l)) + '</div>';
            }).join('') + ((c.lines || []).length ? '' : '<div class="ctx-none">나눈 말이 없어요</div>') + '</div>' +
            '<div class="ctx-b"><button type="button" data-ctx="x">닫기</button><button type="button" class="call-again" data-ctx="call">' + CI.phone + ' 다시 걸기</button></div></div>';
        sh.classList.remove('hidden');
        sh.onclick = function (e) {
            var b = e.target.closest('[data-ctx]');
            if (!b && e.target !== sh) return;
            sh.classList.add('hidden');
            if (b && b.dataset.ctx === 'call') startCall();
        };
    }
    // 쿄헤이가 건 전화가 울리고 있으면 바로 받는 화면
    function callCheck() {
        renderPhone();
        if (S.callOpen) { renderCall(); return; }
        var c = callsOf().filter(function (x) { return x.by === 'ai' && callState(x) === 'ring' && !S.callSkip[x.id]; }).pop();
        if (!c) return;
        S.callSkip[c.id] = 1;
        openCall(c.id);
        try { if (navigator.vibrate) navigator.vibrate([400, 200, 400, 200, 400]); } catch (e) {}
    }
    async function callRowTap(id) {
        var c = callById(id), st = callState(c);
        if (c && (st === 'ring' || st === 'on')) return openCall(id);
        if (c && (c.lines || []).length) return callLog(c);
        if (await confirmBox(shortAi() + '에게 전화할까요?', '📞 걸기')) startCall();
    }

    // 📞 버튼 → 아이폰 전화 앱처럼 (즐겨찾기 · 최근 통화)
    var PI = {
        star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.8l2.75 5.6 6.15.9-4.45 4.35 1.05 6.15L12 16.9l-5.5 2.9 1.05-6.15L3.1 9.3l6.15-.9z"/></svg>',
        clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.2" fill="currentColor"/><path fill="none" stroke="var(--ph-bg)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 6.8V12l3.4 2.2"/></svg>',
        info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.3" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="7.6" r="1.2" fill="currentColor"/><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" d="M12 11v6"/></svg>',
        out: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M7 17L17 7M9 7h8v8"/></svg>',
        inc: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M17 7L7 17M7 9v8h8"/></svg>'
    };
    function phoneWhen(at) {
        var day = at.slice(0, 10), now = new Date(), today = ymd(now);
        if (day === today) return timeLabel(at);
        if (day === ymd(new Date(now.getTime() - 864e5))) return '어제';
        var d = new Date(day + 'T12:00:00'), diff = (new Date(today + 'T12:00:00') - d) / 864e5;
        if (diff < 7) return WEEK[d.getDay()] + '요일';
        return d.getFullYear() + '. ' + (d.getMonth() + 1) + '. ' + d.getDate() + '.';
    }
    function phoneMissed(c) { return c.by === 'ai' && !c.start && callState(c) !== 'ring'; }      // 받지 못했거나 거절한 전화
    function openPhone() {
        var el = $('#phone');
        if (!el) {
            el = document.createElement('div'); el.id = 'phone'; el.className = 'phone'; document.body.appendChild(el);
            el.addEventListener('click', phoneClick);
        }
        S.phoneOn = true; S.phoneEdit = false;
        S.phoneTab = S.phoneTab || 'fav'; S.phoneMiss = S.phoneMiss || false;
        el.classList.remove('hidden'); document.documentElement.classList.add('in-phone'); play(el, 'pop-in');
        renderPhone();
    }
    function closePhone() {
        var el = $('#phone'); if (el) el.classList.add('hidden');
        S.phoneOn = false; document.documentElement.classList.remove('in-phone');
    }
    function renderPhone() {
        var el = $('#phone'); if (!el || !S.phoneOn) return;
        var tab = S.phoneTab, body;
        if (tab === 'fav') {
            body = '<div class="ph-list"><button type="button" class="ph-row" data-ph="call">' + avatarHTML('ph-av') +
                '<span class="ph-t"><b>' + esc(aiName()) + '</b><small>휴대전화</small></span></button></div>';
        } else {
            var list = callsOf().slice().reverse().filter(function (c) { return !S.phoneMiss || phoneMissed(c); });
            body = list.length ? '<div class="ph-list' + (S.phoneEdit ? ' edit' : '') + '">' + list.map(function (c) {
                var st = callState(c), live = st === 'ring' || st === 'on';
                return '<div class="ph-row' + (phoneMissed(c) ? ' miss' : '') + '" data-ph="row" data-id="' + esc(c.id) + '">' +
                    (S.phoneEdit ? '<button type="button" class="ph-del" data-ph="del" aria-label="삭제"></button>' : '') + avatarHTML('ph-av') +
                    '<span class="ph-t"><b>' + esc(aiName()) + '</b><small><i>' + (c.by === 'me' ? PI.out : PI.inc) + '</i>' + (live ? (st === 'on' ? '통화 중' : '울리는 중') : '휴대전화') + '</small></span>' +
                    '<span class="ph-w">' + esc(phoneWhen(c.at)) + '</span>' +
                    (S.phoneEdit ? '' : '<button type="button" class="ph-i" data-ph="info" aria-label="통화 정보">' + PI.info + '</button>') + '</div>';
            }).join('') + '</div>' : '<div class="ph-none">' + (S.phoneMiss ? '부재중 전화 없음' : '최근 통화 없음') + '</div>';
        }
        el.innerHTML = '<div class="ph-top"><button type="button" class="ph-back" data-ph="back" aria-label="뒤로">' + ico('back') + '</button>' +
            (tab === 'rec' ? '<div class="ph-seg"><button type="button" data-ph="all" class="' + (S.phoneMiss ? '' : 'on') + '">모두</button><button type="button" data-ph="miss" class="' + (S.phoneMiss ? 'on' : '') + '">부재중 전화</button></div>' +
                '<button type="button" class="ph-ed" data-ph="edit">' + (S.phoneEdit ? '완료' : '편집') + '</button>' : '<span></span><span></span>') + '</div>' +
            '<h1 class="ph-h">' + (tab === 'fav' ? '즐겨찾기' : '최근 통화') + '</h1>' +
            '<div class="ph-body">' + body + '</div>' +
            '<nav class="ph-tabs"><button type="button" data-ph="fav" class="' + (tab === 'fav' ? 'on' : '') + '">' + PI.star + '<small>즐겨찾기</small></button>' +
            '<button type="button" data-ph="rec" class="' + (tab === 'rec' ? 'on' : '') + '">' + PI.clock + '<small>최근 통화</small></button></nav>';
        loadPics(el);
    }
    function phoneClick(e) {
        var b = e.target.closest('[data-ph]'); if (!b) return;
        var k = b.dataset.ph, row = b.closest('[data-id]'), c = row && callById(row.dataset.id);
        if (k === 'back') return closePhone();
        if (k === 'fav' || k === 'rec') { S.phoneTab = k; S.phoneEdit = false; return renderPhone(); }
        if (k === 'all' || k === 'miss') { S.phoneMiss = k === 'miss'; return renderPhone(); }
        if (k === 'edit') { S.phoneEdit = !S.phoneEdit; return renderPhone(); }
        if (k === 'call') return startCall();
        if (k === 'info') { e.stopPropagation(); if (c) callLog(c); return; }
        if (k === 'del') { e.stopPropagation(); if (c) phoneDel(c); return; }
        if (k === 'row') {
            if (S.phoneEdit || !c) return;
            var st = callState(c);
            if (st === 'ring' || st === 'on') return openCall(c.id);
            startCall();
        }
    }
    // 최근 통화에서 지우면 채팅 속 통화 말풍선도 같이
    function phoneDel(c) {
        var id = c.id, rid = function (x) { return !(x.kind === 'call' && x.call === id); };
        S.chat.calls = callsOf().filter(function (x) { return x.id !== id; });
        S.chat.chat = S.chat.chat.filter(rid);
        renderPhone(); renderChatSoon();
        Core.modifyJSON(CHAT, EMPTY(), function (d) {
            d.calls = (d.calls || []).filter(function (x) { return x.id !== id; });
            d.chat = (d.chat || []).filter(rid);
        }, '통화 기록 삭제').then(function (d) { adopt(d); renderPhone(); renderChatSoon(); }).catch(function (e) { toast(errText(e)); reloadChat(true); });
    }


    // ---------------------------------------------------------------- 검색 · 하트 모아 보기 · 보관함 (겹쳐 뜨는 화면)
    function overlay(title, bodyHTML, search) {
        var o = $('#overlay'); S.notesOn = false; S.calOn = false; S.qnaOn = false;
        o.innerHTML = '<header class="bar center"><button type="button" class="ibtn back" data-close aria-label="뒤로">' + ico('back') + '</button><h1 class="title">' +
            esc(title) + '</h1><span class="ibtn ghost"></span></header>' +
            (search ? '<div class="ov-search"><input type="search" placeholder="찾을 글자" enterkeyhint="search"></div>' : '') + '<div class="list">' + bodyHTML + '</div>';
        o.classList.remove('hidden', 'down'); play(o, 'up-in');
        $('[data-close]', o).onclick = function () { closeOverlay(true); };
        return o;
    }
    function closeOverlay(slide) {
        var o = $('#overlay'); if (S.swipeClose) slide = false;
        if (!slide || matchMedia('(prefers-reduced-motion: reduce)').matches) { o.classList.add('hidden'); o.classList.remove('above'); o.innerHTML = ''; return; }
        o.classList.add('down');
        setTimeout(function () { o.classList.add('hidden'); o.classList.remove('down', 'above'); o.innerHTML = ''; }, 220);
    }
    function jumpTo(id) {
        closeOverlay(); closeChatMenu(true); go('chat');
        var rows = S.chat.chat, idx = rows.findIndex(function (r) { return r.id === id; });
        if (idx < 0) return;
        S.shown = Math.max(S.shown, rows.length - idx + 20);
        renderChat();
        var el = $('.bub[data-id="' + CSS.escape(id) + '"]', log);
        if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(function () { el.classList.remove('flash'); }, 3000); }
    }
    function hitHTML(r, q) {
        var t = r.from === 'me' ? stripOOC(r.text) : r.tr && S.lang === 'ko' ? trOf(r) : String(r.text || '');
        var h = esc(t || (r.stamp ? '(스탬프: ' + r.stamp.mean + ')' : r.img ? '(사진)' : '(OOC)'));
        if (q) h = h.split(esc(q)).join('<mark>' + esc(q) + '</mark>');
        return '<button type="button" class="hit" data-jump="' + esc(r.id) + '"><small>' + (r.from === 'ai' ? esc(aiName()) : '나') + ' · ' +
            dayLabel(r.at) + ' ' + timeLabel(r.at) + '</small>' + h + '</button>';
    }
    function openSearch() {
        var o = overlay('검색', '<div class="empty">글자를 넣어 찾아보세요</div>', true);
        var inp = $('input', o), list = $('.list', o);
        list.onclick = function (e) { var b = e.target.closest('[data-jump]'); if (b) jumpTo(b.dataset.jump); };
        inp.oninput = function () {
            var q = inp.value.trim();
            if (!q) { list.innerHTML = '<div class="empty">글자를 넣어 찾아보세요</div>'; return; }
            var hits = S.chat.chat.filter(function (r) { return (r.from === 'me' ? stripOOC(r.text) : String(r.text || '') + ' ' + (r.tr || '')).toLowerCase().indexOf(q.toLowerCase()) >= 0; }).reverse();
            list.innerHTML = hits.length ? hits.slice(0, 200).map(function (r) { return hitHTML(r, q); }).join('') : '<div class="empty">찾는 말이 없어요</div>';
        };
        setTimeout(function () { inp.focus(); }, 60);
    }
    function openFavs() {
        var favs = S.chat.chat.filter(function (r) { return r.fav; }).reverse();
        var o = overlay('하트 모아 보기', favs.length ? favs.map(function (r) { return hitHTML(r); }).join('') : '<div class="empty">♡ 말풍선을 꾹 눌러 하트를 달아 보세요</div>');
        $('.list', o).onclick = function (e) { var b = e.target.closest('[data-jump]'); if (b) jumpTo(b.dataset.jump); };
    }

    // ---------------------------------------------------------------- 노트 (쿄헤이 혼잣말 메모장 · 세이 노트 · 댓글)
    //   chat.json 의 notes = [{ id, from: 'ai' | 'me', title, body, img?, at, upd, comments: [{ id, from, text, at }] }]
    S.noteBusy = {};
    function noteById(id) { return (S.chat.notes || []).filter(function (n) { return n.id === id; })[0]; }
    function noteWho(f) { return f === 'ai' ? shortAi() : userName(); }
    function openNotes(id) {
        var o = overlay('노트', '');
        S.notesOn = true; S.noteOpen = id || null; S.diaryOpen = null; if (id) S.noteTab = 'memo';
        $('[data-close]', o).onclick = function () {
            if (S.noteOpen || S.diaryOpen) { S.noteOpen = null; S.diaryOpen = null; renderNotes(); $('.list', o).scrollTop = 0; return; }
            S.notesOn = false; closeOverlay(true);
        };
        $('.list', o).onclick = noteClick;
        renderNotes();
    }
    function renderNotes() {
        var o = $('#overlay'); if (!S.notesOn || o.classList.contains('hidden')) { S.notesOn = false; return; }
        if (S.noteTab === 'diary' || S.diaryOpen) return renderDiary(o);
        var list = $('.list', o), n = S.noteOpen && noteById(S.noteOpen);
        if (S.noteOpen && !n) S.noteOpen = null;
        $('.title', o).textContent = n ? (n.title || '노트') : '노트';
        var right = $('.bar > :last-child', o);
        right.outerHTML = n ? '<button type="button" class="ibtn" data-nmenu aria-label="노트 메뉴">⋯</button>' : '<span class="ibtn ghost"></span>';
        var dm = $('[data-nmenu]', o); if (dm) dm.onclick = function () { noteMenu(n.id); };
        if (!n) {
            var ns = (S.chat.notes || []).slice().sort(function (a, b) { var x = a.upd || a.at, y = b.upd || b.at; return x < y ? 1 : x > y ? -1 : 0; });
            list.innerHTML = noteTabs() + '<div class="btns note-new"><button type="button" class="btn main wide" data-nnew>✎ 노트 쓰기</button></div>' +
                (ns.length ? ns.map(function (x) {
                    var c = (x.comments || []).length;
                    return '<button type="button" class="note-item" data-note="' + esc(x.id) + '"><span class="ni-t">' + esc(x.title || '(제목 없음)') + '</span>' +
                        '<span class="ni-b">' + esc(String(x.body || '').replace(/\s+/g, ' ')) + '</span>' +
                        '<span class="ni-m">' + esc(noteWho(x.from)) + ' · ' + esc(dayLabel(x.upd || x.at).replace(/^\d+년 /, '')) + (c ? ' · 💬 ' + c : '') + (x.img ? ' · 📷' : '') + '</span></button>';
                }).join('') : '<div class="empty">아직 노트가 없어요</div>');
            return;
        }
        var cms = n.comments || [], aiN = cms.filter(function (c) { return c.from === 'ai'; }).length, busy = S.noteBusy[n.id];
        var html = '<article class="note"><div class="note-h"><small>' + esc(noteWho(n.from)) + ' · ' + esc(dayLabel(n.at)) + ' ' + esc(timeLabel(n.at)) +
            (n.edited ? ' · 고침 ' + esc(timeLabel(n.edited)) : '') + '</small></div>' +
            (n.img ? '<span class="pic loading note-pic"><img alt="노트 사진" data-src="' + esc(n.img) + '"></span>' : '') +
            '<div class="note-b">' + fmt(n.body || '') + '</div></article>' +
            '<div class="note-cms">' + cms.map(function (c) {
                return '<div class="ncm ' + (c.from === 'ai' ? 'ai' : 'me') + '"><div class="ncm-h"><b>' + esc(noteWho(c.from)) + '</b><small>' + esc(timeLabel(c.at)) + '</small></div>' + cmText(c, fmt(c.text || '')) + cmStampHTML(c) + '</div>';
            }).join('') + '</div>';
        if (busy) html += '<div class="wait"><span class="typing-dots"><i></i><i></i><i></i></span> ' + esc(shortAi()) + ' 댓글 쓰는 중…</div>';
        else if (aiN >= +conf('max_note_replies')) html += '<div class="thread-end">이 노트의 댓글은 여기까지예요</div>';
        else if (cms.length && cms[cms.length - 1].from === 'me') html += '<div class="btns"><button type="button" class="btn small" data-nask>↻ 댓글 다시 요청</button></div>';
        else html += replyBox('note-in', '댓글 쓰기', 'data-ncm');
        list.innerHTML = html;
        loadPics(list); loadStamps(list); cmPendShow();
        var ta = $('#note-in'); if (ta) ta.addEventListener('input', function () { autoGrow(ta); });
    }
    // 쿄헤이 일기 (chat.json 의 diary = { 날짜: { body, at, comments } }) — '잘게' 뒤나 새벽 2시에 하루 한 번 씀. 자막 전환대로 보임
    S.diaryBusy = {};
    function noteTabs() {
        var t = S.noteTab === 'diary' ? 'diary' : 'memo';
        return '<div class="seg note-tabs"><label data-ntab="memo"><input type="radio" name="ntab" value="memo"' + (t === 'memo' ? ' checked' : '') + '><span>📝 메모</span></label>' +
            '<label data-ntab="diary"><input type="radio" name="ntab" value="diary"' + (t === 'diary' ? ' checked' : '') + '><span>📔 일기</span></label></div>';
    }
    function diaryTitle(day) { var d = new Date(day + 'T12:00:00'); return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + WEEK[d.getDay()] + '요일'; }
    function renderDiary(o) {
        var list = $('.list', o), book = S.chat.diary || {}, e = S.diaryOpen && book[S.diaryOpen];
        if (S.diaryOpen && !e) S.diaryOpen = null;
        var right = $('.bar > :last-child', o); right.outerHTML = '<span class="ibtn ghost"></span>';
        if (!e) {
            $('.title', o).textContent = '노트';
            var days = Object.keys(book).sort().reverse();
            list.innerHTML = noteTabs() + (days.length ? days.map(function (d) {
                var x = book[d], c = (x.comments || []).length;
                return '<button type="button" class="note-item" data-diary="' + esc(d) + '"><span class="ni-t">' + esc(diaryTitle(d)) + '</span>' +
                    '<span class="ni-b">' + esc(letterPlain(x.body || '').replace(/\s+/g, ' ')) + '</span>' +
                    '<span class="ni-m">' + esc(shortAi()) + '의 일기' + (c ? ' · 💬 ' + c : '') + '</span></button>';
            }).join('') : '<div class="empty">아직 일기가 없어요<br><small>' + esc(shortAi()) + '가 자러 갈 때 하루 한 번 써요</small></div>');
            return;
        }
        var cms = e.comments || [], aiN = cms.filter(function (c) { return c.from === 'ai'; }).length, busy = S.diaryBusy[S.diaryOpen];
        $('.title', o).textContent = diaryTitle(S.diaryOpen);
        var html = '<article class="paper diary-paper" data-dpaper="' + esc(S.diaryOpen) + '"><div class="pd">' + esc(shortAi()) + '의 일기 · ' + esc(timeLabel(e.at)) + '</div>' + letterHTML(e.body || '') + '</article>' +
            '<div class="note-cms">' + cms.map(function (c) {
                return '<div class="ncm ' + (c.from === 'ai' ? 'ai' : 'me') + '"><div class="ncm-h"><b>' + esc(noteWho(c.from)) + '</b><small>' + esc(timeLabel(c.at)) + '</small></div>' +
                    cmText(c, c.from === 'ai' ? letterHTML(c.text || '') : fmt(c.text || '')) + cmStampHTML(c) + '</div>';
            }).join('') + '</div>';
        if (busy) html += '<div class="wait"><span class="typing-dots"><i></i><i></i><i></i></span> ' + esc(shortAi()) + ' 댓글 쓰는 중…</div>';
        else if (aiN >= +conf('max_note_replies')) html += '<div class="thread-end">이 일기의 댓글은 여기까지예요</div>';
        else if (cms.length && cms[cms.length - 1].from === 'me') html += '<div class="btns"><button type="button" class="btn small" data-dask>↻ 댓글 다시 요청</button></div>';
        else html += replyBox('diary-in', '몰래 댓글 달기', 'data-dcm');
        list.innerHTML = html; loadStamps(list); cmPendShow();
        var ta = $('#diary-in'); if (ta) ta.addEventListener('input', function () { autoGrow(ta); });
    }
    async function askDiary(day) {
        if (!day || S.diaryBusy[day]) return;
        S.diaryBusy[day] = true; renderNotes();
        var old = S.chat.updated_at;
        try {
            var res = await Core.runAI('diary', { date: day });
            if (res === 'success') adopt(await Core.reloadUntilChanged(CHAT, EMPTY(), old));
            else toast('댓글을 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4500);
        } catch (err) { toast(errText(err), 3500); }
        delete S.diaryBusy[day]; renderNotes(); clearNotices();
    }
    async function sendDiaryComment(day) {
        var ta = $('#diary-in'), text = ta ? ta.value.trim() : '', st = cmTake('diary-in'); if ((!text && !st) || !day) return;
        var item = { id: uid('c'), from: 'me', text: text, at: stamp() }; if (st) item.stamp = st;
        $('[data-dcm]').disabled = true;
        try {
            adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) {
                var x = (d.diary || {})[day]; if (!x) throw new Error('일기가 없어요');
                x.comments = x.comments || []; if (!x.comments.some(function (c) { return c.id === item.id; })) x.comments.push(item);
            }, '일기 댓글'));
        } catch (err) { toast(errText(err)); renderNotes(); return; }
        cmStamp = null; askDiary(day);
    }
    // 일기 꾹 누르기: 고치기 · 복사 · 삭제
    function diaryMenu(day) {
        var e = (S.chat.diary || {})[day]; if (!e) return;
        sheet(diaryTitle(day) + ' 일기', [
            { label: '✎ 고치기', fn: async function () {
                var v = await trEdit('일기 고치기', e.body || '');
                if (v == null) return;
                if (!v.trim()) { toast('내용이 비었어요'); return; }
                try {
                    adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) { var x = (d.diary || {})[day]; if (x) { x.body = v; x.edited = stamp(); } }, '일기 고치기'));
                    renderNotes(); toast('일기를 고쳤어요');
                } catch (err) { toast('저장 못 했어요: ' + errText(err), 3500); }
            } },
            { label: '⎘ 복사', fn: function () { copy(letterPlain(e.body || '')); } },
            { label: '✕ 삭제', fn: async function () {
                if (!(await confirmBox('이 일기를 지울까요? 댓글도 같이 사라져요.', '삭제'))) return;
                try {
                    adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) { delete (d.diary || {})[day]; }, '일기 삭제'));
                    if (S.diaryOpen === day) S.diaryOpen = null;
                    renderNotes(); toast('일기를 지웠어요');
                } catch (err) { toast(errText(err)); }
            } }
        ]);
    }
    function noteClick(e) {
        var tb = e.target.closest('[data-ntab]'); if (tb) { if (S.noteTab !== tb.dataset.ntab) { S.noteTab = tb.dataset.ntab; renderNotes(); } return; }
        var dy = e.target.closest('[data-diary]'); if (dy) { S.diaryOpen = dy.dataset.diary; renderNotes(); this.scrollTop = 0; return; }
        if (e.target.closest('[data-dcm]')) return sendDiaryComment(S.diaryOpen);
        if (e.target.closest('[data-dask]')) return askDiary(S.diaryOpen);
        if (e.target.closest('[data-nnew]')) return editNote(null);
        var it = e.target.closest('[data-note]'); if (it) { S.noteOpen = it.dataset.note; renderNotes(); this.scrollTop = 0; return; }
        if (e.target.closest('[data-ncm]')) return sendNoteComment(S.noteOpen);
        if (e.target.closest('[data-nask]')) return askNote(S.noteOpen);
        var pic = e.target.closest('.pic img'); if (pic && pic.src) { var v = $('#viewer'); $('img', v).src = pic.src; v.classList.remove('hidden'); }
    }
    async function editNote(id) {
        var n = id ? noteById(id) : null, img = n ? n.img || '' : '';
        var p = modal('<div class="f-t">' + (n ? '노트 고치기' : '새 노트') + '</div>' +
            '<input type="text" class="in" id="nt-title" placeholder="제목" maxlength="60" value="' + esc(n ? n.title || '' : '') + '">' +
            '<textarea class="in" id="nt-body" placeholder="내용" style="margin-top:8px;min-height:120px">' + esc(n ? n.body || '' : '') + '</textarea>' +
            (!n || n.from === 'me' ? '<div class="nt-pic"><span id="nt-prev"></span><button type="button" class="btn small" id="nt-add">📷 사진</button><button type="button" class="btn small" id="nt-rm">사진 빼기</button>' +
                '<input type="file" id="nt-file" accept="image/*" hidden></div>' : ''),
            [{ label: '취소', value: null }, { label: '저장', cls: 'main', value: function (m) { return { title: $('#nt-title', m).value.trim(), body: $('#nt-body', m).value.trim() }; } }]);
        var m = $('#modal'), prev = $('#nt-prev', m);
        var showPic = function () {
            if (!prev) return;
            prev.innerHTML = img ? '<img alt="" ' + (picURL[img] ? 'src="' + picURL[img] + '"' : 'data-src="' + esc(img) + '"') + '>' : '';
            $('#nt-rm', m).classList.toggle('hidden', !img); if (img) loadPics(prev);
        };
        if (prev) {
            showPic();
            $('#nt-add', m).onclick = function () { $('#nt-file', m).click(); };
            $('#nt-rm', m).onclick = function () { img = ''; showPic(); };
            $('#nt-file', m).onchange = async function (e) {
                var f = e.target.files[0]; e.target.value = ''; if (!f) return;
                var b = $('#nt-add', m); b.disabled = true; b.textContent = '올리는 중…';
                try { var r = await Core.uploadImage(f, 'notes'); picURL[r.path] = r.url; img = r.path; showPic(); }
                catch (err) { toast('사진을 못 올렸어요: ' + errText(err), 3500); }
                b.disabled = false; b.textContent = '📷 사진';
            };
        }
        var v = await p; if (!v) return;
        if (!v.title && !v.body && !img) { toast('제목이나 내용을 써 주세요'); return; }
        var at = stamp(), nid = id || uid('n');
        try {
            adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) {
                d.notes = d.notes || [];
                var x = d.notes.filter(function (y) { return y.id === nid; })[0];
                if (!x) { x = { id: nid, from: 'me', at: at, comments: [] }; d.notes.push(x); }
                x.title = v.title; x.body = v.body; x.upd = at; if (id) x.edited = at;
                if (x.from === 'me') { if (img) x.img = img; else delete x.img; }
            }, id ? '노트 고치기' : '노트 쓰기'));
        } catch (e) { toast('저장 못 했어요: ' + errText(e), 3500); return; }
        S.noteOpen = nid; renderNotes();
        if (!id) askNote(nid);                 // 새 노트 → 쿄헤이가 읽고 댓글
    }
    async function askNote(id) {
        if (!id || S.noteBusy[id]) return;
        S.noteBusy[id] = true; renderNotes();
        var old = S.chat.updated_at;
        try {
            var res = await Core.runAI('note', { date: id });
            if (res === 'success') adopt(await Core.reloadUntilChanged(CHAT, EMPTY(), old));
            else toast('댓글을 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4500);
        } catch (e) { toast(errText(e), 3500); }
        delete S.noteBusy[id]; renderNotes(); clearNotices();
    }
    async function sendNoteComment(id) {
        var ta = $('#note-in'), text = ta ? ta.value.trim() : '', st = cmTake('note-in'); if ((!text && !st) || !id) return;
        var item = { id: uid('c'), from: 'me', text: text, at: stamp() }; if (st) item.stamp = st;
        $('[data-ncm]').disabled = true;
        try {
            adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) {
                var n = (d.notes || []).filter(function (x) { return x.id === id; })[0]; if (!n) throw new Error('노트가 없어요');
                n.comments = n.comments || []; if (!n.comments.some(function (x) { return x.id === item.id; })) n.comments.push(item);
                n.upd = item.at;
            }, '노트 댓글'));
        } catch (e) { toast(errText(e)); renderNotes(); return; }
        cmStamp = null; askNote(id);
    }
    function noteMenu(id) {
        var n = noteById(id); if (!n) return;
        sheet(n.title || '노트', [
            { label: '✎ 고치기', fn: function () { editNote(id); } },
            { label: '⎘ 복사', fn: function () { copy((n.title ? n.title + '\n' : '') + (n.body || '')); } },
            { label: '✕ 삭제', fn: async function () {
                if (!(await confirmBox('이 노트를 지울까요? 댓글도 같이 지워져요.', '삭제'))) return;
                try {
                    adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) { d.notes = (d.notes || []).filter(function (x) { return x.id !== id; }); }, '노트 삭제'));
                    S.noteOpen = null; renderNotes(); toast('노트를 지웠어요');
                } catch (e) { toast(errText(e)); }
            } }
        ]);
    }

    // ---------------------------------------------------------------- 오늘의 질문 (질문 목록 = qna.js · 사귄 날부터 하루에 하나씩)
    //   chat.json 의 qna = { 'YYYY-MM-DD': { n, q, skip?, me: { text, at }, ai: { text, at, model }, comments: [{ id, from, text, at }] } }
    //   둘 다 답해야 서로 답이 보여요. 쿄헤이는 세이 답을 안 보고 먼저 자기 답을 정함
    var QNA_START = '2026-12-10';
    S.qnaBusy = {};
    function qnaBase(day) {
        var a = String(conf('anniv') || '');
        return /^\d{4}-\d{2}-\d{2}$/.test(a) && day >= a ? { n: dayNum(day) - dayNum(a) + 1, ann: true } : { n: dayNum(day) - dayNum(QNA_START) + 1, ann: false };
    }
    function qnaOf(day) {
        var all = S.chat.qna || {}, e = all[day] || {}, b = qnaBase(day), list = window.QNA || [], skip = 0;
        Object.keys(all).forEach(function (d) { if (d <= day) skip += +all[d].skip || 0; });    // 바꾼 질문은 다음 날로 밀리지 않고 건너뜀
        var i = list.length ? ((b.n - 1 + skip) % list.length + list.length) % list.length : 0;
        return { day: day, n: e.n || b.n, ann: b.ann, q: e.q || list[i] || '', e: e };
    }
    function qnaLabel(x) { return x.ann ? x.n + '일차 질문' : '오늘의 질문'; }
    function yesterdayStr() { var d = new Date(todayStr() + 'T12:00:00'); d.setDate(d.getDate() - 1); return ymd(d); }
    function qnaWaiting() { var e = (S.chat.qna || {})[todayStr()]; return !!(window.QNA && window.QNA.length) && !(e && e.me); }
    function qnaDot() { var b = $('#btn-menu'); if (b) b.classList.toggle('dot', qnaWaiting()); }
    function openQna(day) {
        var o = overlay('오늘의 질문', '');
        S.qnaOn = true; S.qnaOpen = day || null;
        $('[data-close]', o).onclick = function () {
            if (S.qnaOpen) { S.qnaOpen = null; renderQna(); $('.list', o).scrollTop = 0; return; }
            S.qnaOn = false; closeOverlay(true);
        };
        $('.list', o).onclick = qnaClick;
        renderQna();
    }
    function qnaAnswers(x) {
        var e = x.e;
        return '<div class="qa-ans me" data-qans="' + x.day + '|me"><b>' + esc(userName()) + '</b><div class="qa-t">' + fmt(e.me.text || '') + '</div></div>' +
            '<div class="qa-ans ai" data-qans="' + x.day + '|ai"><b>' + esc(shortAi()) + '</b><div class="qa-t">' + letterHTML(e.ai.text || '') + '</div></div>';
    }
    function qnaCard(x, yest) {
        var e = x.e, busy = S.qnaBusy[x.day], body;
        if (!e.me) {
            body = '<textarea class="in qa-in" data-qin="' + x.day + '" rows="3" placeholder="' + (yest ? '답을 적어 주세요' : '오늘의 답을 적어 주세요') + '"></textarea>' +
                '<button type="button" class="btn main wide qa-send" data-qsend="' + x.day + '">답변 제출</button>' +
                (yest ? '' : '<button type="button" class="qa-skip" data-qskip="' + x.day + '">다른 질문으로 바꾸기</button>');
        } else if (!e.ai) {
            body = '<div class="qa-lock">🔒 내 답은 저장했어요. ' + esc(shortAi()) + '도 답하면 같이 열려요<br>' +
                (busy ? '<span class="typing-dots"><i></i><i></i><i></i></span> ' + esc(shortAi()) + ' 답 쓰는 중…' : '<button type="button" class="btn small" data-qask="' + x.day + '">↻ ' + esc(shortAi()) + ' 답 다시 요청</button>') + '</div>';
        } else {
            var c = (e.comments || []).length;
            body = qnaAnswers(x) + '<button type="button" class="qa-more" data-qopen="' + x.day + '">💬 ' + (c ? '댓글 ' + c + '개' : '댓글 달기') + '</button>';
        }
        return '<section class="qa-card"><small class="qa-n">' + (yest ? '어제의 질문 · ' : '') + esc(qnaLabel(x)) + '</small>' +
            (yest ? '<small class="qa-sub">어제 질문은 하루 더 열려 있어요</small>' : '') + '<h3>' + esc(x.q) + '</h3>' + body + '</section>';
    }
    function renderQna() {
        var o = $('#overlay'); if (!S.qnaOn || o.classList.contains('hidden')) { S.qnaOn = false; return; }
        var list = $('.list', o), all = S.chat.qna || {}, td = todayStr();
        var keep = {}; $$('[data-qin]', list).forEach(function (t) { if (t.value) keep[t.dataset.qin] = t.value; });   // 쓰던 답은 다시 그려도 남게
        if (S.qnaOpen && !(all[S.qnaOpen] && all[S.qnaOpen].ai)) S.qnaOpen = null;
        if (!S.qnaOpen) {
            $('.title', o).textContent = '오늘의 질문';
            var yd = yesterdayStr(), y = qnaOf(yd);
            var past = Object.keys(all).filter(function (d) { return all[d].me; }).sort().reverse();
            list.innerHTML = (window.QNA ? qnaCard(qnaOf(td)) + (!y.e.me && yd >= QNA_START ? qnaCard(y, true) : '') : '<div class="empty">질문을 못 불러왔어요</div>') +
                '<div class="qa-h">우리 이야기 · ' + past.length + '개의 기록</div>' +
                (past.length ? past.map(function (d) {
                    var x = qnaOf(d);
                    return '<button type="button" class="qa-item" data-qopen="' + d + '"><span class="qa-in-n">' + x.n + (x.ann ? '일차' : '') + '</span><span class="qa-in-q">' + esc(x.q) + '</span><span>' + (x.e.ai ? '💗' : '🔒') + '</span></button>';
                }).join('') : '<div class="empty">아직 답한 질문이 없어요</div>');
            Object.keys(keep).forEach(function (d) { var t = $('[data-qin="' + d + '"]', list); if (t) t.value = keep[d]; });
            $$('[data-qin]', list).forEach(function (t) { t.addEventListener('input', function () { autoGrow(t); }); });
            return;
        }
        var x = qnaOf(S.qnaOpen), cms = x.e.comments || [], aiN = cms.filter(function (c) { return c.from === 'ai'; }).length, busy = S.qnaBusy[x.day];
        $('.title', o).textContent = qnaLabel(x);
        var html = '<section class="qa-card"><small class="qa-n">' + esc(dayLabel(x.day)) + '</small><h3>' + esc(x.q) + '</h3>' + qnaAnswers(x) + '</section>' +
            '<div class="note-cms">' + cms.map(function (c) {
                return '<div class="ncm ' + (c.from === 'ai' ? 'ai' : 'me') + '"' + (c.id ? ' data-qcmid="' + esc(c.id) + '"' : '') + '><div class="ncm-h"><b>' + esc(c.from === 'ai' ? shortAi() : userName()) + '</b><small>' + esc(timeLabel(c.at)) + '</small></div>' +
                    cmText(c, c.from === 'ai' ? letterHTML(c.text || '') : fmt(c.text || '')) + cmStampHTML(c) + '</div>';
            }).join('') + '</div>';
        if (busy) html += '<div class="wait"><span class="typing-dots"><i></i><i></i><i></i></span> ' + esc(shortAi()) + ' 댓글 쓰는 중…</div>';
        else if (aiN >= +conf('max_note_replies')) html += '<div class="thread-end">이 질문의 댓글은 여기까지예요</div>';
        else if (cms.length && cms[cms.length - 1].from === 'me') html += '<div class="btns"><button type="button" class="btn small" data-qask="' + x.day + '">↻ 댓글 다시 요청</button></div>';
        else html += replyBox('qa-cm', '댓글 쓰기', 'data-qcm');
        list.innerHTML = html; loadStamps(list); cmPendShow();
        var ta = $('#qa-cm'); if (ta) ta.addEventListener('input', function () { autoGrow(ta); });
    }
    function qnaClick(e) {
        var b;
        if ((b = e.target.closest('[data-qsend]'))) return qnaSubmit(b.dataset.qsend);
        if ((b = e.target.closest('[data-qskip]'))) return qnaSkip(b.dataset.qskip);
        if ((b = e.target.closest('[data-qask]'))) return askQna(b.dataset.qask);
        if ((b = e.target.closest('[data-qopen]'))) { var en = (S.chat.qna || {})[b.dataset.qopen]; if (en && en.ai) { S.qnaOpen = b.dataset.qopen; renderQna(); this.scrollTop = 0; } else toast(shortAi() + ' 답이 오면 열려요'); return; }
        if (e.target.closest('[data-qcm]')) return qnaComment(S.qnaOpen);
    }
    async function qnaSubmit(day) {
        var ta = $('[data-qin="' + day + '"]'), text = ta ? ta.value.trim() : ''; if (!text) { toast('답을 적어 주세요'); return; }
        var x = qnaOf(day), at = stamp();
        $$('[data-qsend]').forEach(function (b) { b.disabled = true; });
        try {
            adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) {
                d.qna = d.qna || {}; var en = d.qna[day] = d.qna[day] || {};
                if (en.me) return;
                en.q = x.q; en.n = x.n; en.me = { text: text, at: at }; en.comments = en.comments || [];
            }, '오늘의 질문 답'));
        } catch (err) { toast('저장 못 했어요: ' + errText(err), 3500); renderQna(); return; }
        qnaDot(); askQna(day);
    }
    async function qnaSkip(day) {
        if (!(await confirmBox('이 질문 말고 다른 질문으로 바꿀까요?', '바꾸기'))) return;
        try {
            adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) {
                d.qna = d.qna || {}; var en = d.qna[day] = d.qna[day] || {};
                if (en.me) return; delete en.q; en.skip = (+en.skip || 0) + 1;
            }, '오늘의 질문 바꾸기'));
        } catch (err) { toast(errText(err)); }
        renderQna();
    }
    function qnaAnsMenu(key) {          // 답을 꾹 누르면: 복사 · 삭제 (쿄헤이 답은 지우고 다시 받기도)
        var day = key.split('|')[0], who = key.split('|')[1], e = (S.chat.qna || {})[day]; if (!e || !e[who]) return;
        var drop = async function (again) {
            var msg = who === 'ai' ? shortAi() + ' 답을 지울까요? 댓글도 같이 사라져요.' : '내 답을 지울까요? 다시 적을 수 있어요.';
            if (!(await confirmBox(msg, '삭제'))) return;
            try {
                adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) {
                    var x = (d.qna || {})[day]; if (!x) return;
                    delete x[who]; if (who === 'ai') delete x.comments;
                }, '오늘의 질문 답 삭제'));
                renderQna(); qnaDot(); toast('답을 지웠어요');
                if (again) askQna(day);
            } catch (err) { toast(errText(err)); }
        };
        sheet(who === 'ai' ? shortAi() + '의 답' : '내 답', [
            { label: '⎘ 복사', fn: function () { copy(letterPlain(e[who].text || '')); } },
            who === 'ai' && { label: '↻ 지우고 다시 받기', fn: function () { drop(true); } },
            { label: '✕ 삭제', fn: function () { drop(false); } }
        ].filter(Boolean));
    }
    async function askQna(day) {
        if (!day || S.qnaBusy[day]) return;
        S.qnaBusy[day] = true; renderQna();
        var old = S.chat.updated_at;
        try {
            var res = await Core.runAI('qna', { date: day });
            if (res === 'success') adopt(await Core.reloadUntilChanged(CHAT, EMPTY(), old));
            else toast(shortAi() + ' 답을 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4500);
        } catch (err) { toast(errText(err), 3500); }
        delete S.qnaBusy[day]; renderQna(); clearNotices();
    }
    async function qnaComment(day) {
        var ta = $('#qa-cm'), text = ta ? ta.value.trim() : '', st = cmTake('qa-cm'); if ((!text && !st) || !day) return;
        var item = { id: uid('c'), from: 'me', text: text, at: stamp() }; if (st) item.stamp = st;
        $('[data-qcm]').disabled = true;
        try {
            adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) {
                var en = (d.qna || {})[day]; if (!en) throw new Error('질문이 없어요');
                en.comments = en.comments || []; if (!en.comments.some(function (c) { return c.id === item.id; })) en.comments.push(item);
            }, '오늘의 질문 댓글'));
        } catch (err) { toast(errText(err)); renderQna(); return; }
        cmStamp = null; askQna(day);
    }

    // ---------------------------------------------------------------- 캘린더
    //   chat.json 의 events = [{ id, from: 'ai' | 'me', who: 'us'(둘) | 'ai'(쿄헤이) | 'me'(세이), title, date, end?, time?, memo?, at }]
    //   설정 anniv = 사귄 날 (1일). D+ 와 100일·주년 표시
    function evWhoLabel(w) { return w === 'ai' ? shortAi() : w === 'me' ? userName() : '둘'; }
    function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    function todayStr() { return stamp().slice(0, 10); }
    function dayNum(s) { return Math.round(new Date(s + 'T12:00:00').getTime() / 86400000); }
    function evsOn(day) {
        return (S.chat.events || []).filter(function (e) { return e.yearly ? e.date <= day && e.date.slice(5) === day.slice(5) : e.date <= day && day <= (e.end || e.date); })   // yearly = 매년 반복
            .sort(function (a, b) { return (a.time || '') < (b.time || '') ? -1 : 1; });
    }
    function annivOn(day) {                  // 100일 단위 · 주년
        var a = String(conf('anniv') || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || day < a) return '';
        var n = dayNum(day) - dayNum(a) + 1;
        if (day !== a && day.slice(5) === a.slice(5)) return (+day.slice(0, 4) - +a.slice(0, 4)) + '주년';
        return n % 100 === 0 ? n + '일' : day === a ? '1일' : '';
    }
    function dPlus() { var a = String(conf('anniv') || ''); return /^\d{4}-\d{2}-\d{2}$/.test(a) ? dayNum(todayStr()) - dayNum(a) + 1 : null; }
    function openCal(day) {
        var o = overlay('', '');
        S.calOn = true;
        var d = day || todayStr();
        S.cal = { y: +d.slice(0, 4), m: +d.slice(5, 7), sel: day || null };
        o.classList.add('calv');
        o.innerHTML = '<header class="bar cal-bar"><button type="button" class="ibtn" data-close aria-label="닫기">' + ico('close') + '</button>' +
            '<div class="cal-who">' + avatarHTML() + '<b>' + esc(shortAi()) + '</b></div>' +
            '<button type="button" class="ibtn" data-ctoday aria-label="오늘로">' + ico('cal') + '</button></header>' +
            '<div class="cal-wrap"><div class="cal-card"></div></div>' +
            '<button type="button" class="cal-fab" data-cadd aria-label="일정 추가">＋</button><div class="cal-sheet hidden"></div>';
        loadPics(o);
        o.onclick = calClick;
        var startX = 0, startY = 0, card = $('.cal-card', o);
        card.addEventListener('touchstart', function (e) { startX = e.touches[0].clientX; startY = e.touches[0].clientY; }, { passive: true });
        card.addEventListener('touchend', function (e) {
            var dx = e.changedTouches[0].clientX - startX, dy = e.changedTouches[0].clientY - startY;
            if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) calMove(dx < 0 ? 1 : -1);
        }, { passive: true });
        renderCal();
    }
    function calMove(k) { var c = S.cal; c.m += k; if (c.m > 12) { c.m = 1; c.y++; } if (c.m < 1) { c.m = 12; c.y--; } renderCal(); }
    function renderCal() {
        var o = $('#overlay'); if (!S.calOn || o.classList.contains('hidden') || !S.cal) { S.calOn = false; return; }
        var c = S.cal, first = new Date(c.y, c.m - 1, 1), start = new Date(c.y, c.m - 1, 1 - first.getDay());
        var days = new Date(c.y, c.m, 0).getDate(), weeks = Math.ceil((first.getDay() + days) / 7), today = todayStr(), dp = dPlus();
        var html = '<div class="cal-top"><label class="cal-month">' + c.y + '년 ' + c.m + '월 <span class="cal-caret">▾</span>' +
            '<input type="month" id="cal-month" value="' + c.y + '-' + String(c.m).padStart(2, '0') + '"></label>' +
            '<button type="button" class="cal-dp" data-anniv>' + (dp && dp > 0 ? 'D+' + dp + ' 💕' : '💕 사귄 날 정하기') + '</button></div>' +
            '<div class="cal-wd">' + '일월화수목금토'.split('').map(function (w) { return '<span>' + w + '</span>'; }).join('') + '</div>' +
            '<div class="cal-grid" style="grid-template-rows:repeat(' + weeks + ',minmax(78px,1fr))">';
        for (var i = 0; i < weeks * 7; i++) {
            var dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i), ds = ymd(dt), evs = evsOn(ds), an = annivOn(ds);
            var cls = 'cal-c' + (dt.getMonth() !== c.m - 1 ? ' out' : '') + (dt.getDay() === 0 ? ' sun' : '') + (ds === today ? ' today' : '') + (ds === c.sel ? ' sel' : '');
            var bars = (an ? '<i class="evb w-ann">💕 ' + an + '</i>' : '') + evs.slice(0, an ? 2 : 3).map(function (e) {
                return '<i class="evb w-' + esc(e.who || 'us') + (e.end && ds !== e.date ? ' cont' : '') + '">' + esc(e.title || '') + '</i>';
            }).join('') + (evs.length > (an ? 2 : 3) ? '<i class="evb more">+' + (evs.length - (an ? 2 : 3)) + '</i>' : '');
            html += '<button type="button" class="' + cls + '" data-day="' + ds + '"><span class="cn">' + dt.getDate() + '</span>' +
                ((S.chat.letters || {})[ds] ? '<span class="cal-lt">💌</span>' : '') + '<span class="cal-evs">' + bars + '</span></button>';
        }
        $('.cal-card', o).innerHTML = html + '</div>';
        var mi = $('#cal-month'); mi.onchange = function () { var v = this.value; if (/^\d{4}-\d{2}$/.test(v)) { c.y = +v.slice(0, 4); c.m = +v.slice(5, 7); renderCal(); } };
        if (c.sel) renderDay(); else $('.cal-sheet', o).classList.add('hidden');
    }
    function renderDay() {
        var o = $('#overlay'), sh = $('.cal-sheet', o), day = S.cal.sel; if (!sh || !day) return;
        var evs = evsOn(day), an = annivOn(day), lt = (S.chat.letters || {})[day];
        var chats = (S.chat.chat || []).filter(function (r) { return r.at.slice(0, 10) === day && r.kind !== 'event'; });
        var notes = (S.chat.notes || []).filter(function (n) { return (n.at || '').slice(0, 10) === day; });
        var d = new Date(day + 'T12:00:00');
        var html = '<div class="cs-grab" data-cclose></div><div class="cs-h"><b>' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + WEEK[d.getDay()] + '요일</b>' +
            (day !== todayStr() && dPlus() != null && day >= conf('anniv') ? '<small>D+' + (dayNum(day) - dayNum(conf('anniv')) + 1) + '</small>' : '') + '</div><div class="cs-list">';
        if (an) html += '<div class="cs-ev w-ann"><i></i><div><b>💕 사귄 지 ' + esc(an) + '</b></div></div>';
        evs.forEach(function (e) {
            html += '<button type="button" class="cs-ev w-' + esc(e.who || 'us') + '" data-ev="' + esc(e.id) + '"><i></i><div><b>' + esc(e.title || '(제목 없음)') + '</b>' +
                '<small>' + esc(evWhoLabel(e.who)) + (e.yearly ? ' · 🔁 매년' : '') + (e.time ? ' · ' + esc(e.time) : '') + (e.end ? ' · ' + esc(e.date.slice(5).replace('-', '/')) + '~' + esc(e.end.slice(5).replace('-', '/')) : '') +
                (e.from === 'ai' ? ' · ' + esc(shortAi()) + ' 추가' : '') + '</small>' + (e.memo ? '<p>' + esc(e.memo) + '</p>' : '') + '</div></button>';
        });
        if (!an && !evs.length) html += '<div class="cs-empty"><b>일정이 없어요</b><small>＋를 눌러 일정을 만들어 보세요</small></div>';
        if (lt || chats.length || notes.length) {
            html += '<div class="cs-rec">';
            if (lt) html += '<button type="button" data-cletter="' + day + '">💌 이날의 편지</button>';
            if (chats.length) html += '<button type="button" data-cchat="' + esc(chats[0].id) + '">💬 이날 대화 보기 <small>' + chats.length + '</small></button>';
            notes.forEach(function (n) { html += '<button type="button" data-cnote="' + esc(n.id) + '">📝 ' + esc(n.title || '노트') + '</button>'; });
            html += '</div>';
        }
        sh.innerHTML = html + '</div>';
        sh.classList.remove('hidden');
    }
    function calClick(e) {
        var t = e.target, b;
        if (t.closest('[data-close]')) { S.calOn = false; closeOverlay(true); return; }
        if (t.closest('[data-ctoday]')) { var td = todayStr(); S.cal.y = +td.slice(0, 4); S.cal.m = +td.slice(5, 7); S.cal.sel = td; renderCal(); return; }
        if (t.closest('[data-cadd]')) { editEvent(null, S.cal.sel || todayStr()); return; }
        if (t.closest('[data-anniv]')) { setAnniv(); return; }
        if ((b = t.closest('[data-day]'))) { S.cal.sel = S.cal.sel === b.dataset.day ? null : b.dataset.day; renderCal(); return; }
        if (t.closest('[data-cclose]')) { S.cal.sel = null; renderCal(); return; }
        if ((b = t.closest('[data-ev]'))) { editEvent(b.dataset.ev); return; }
        if ((b = t.closest('[data-cletter]'))) { S.calOn = false; closeOverlay(); S.letterOpen = b.dataset.cletter; go('letter'); renderLetters(); return; }
        if ((b = t.closest('[data-cchat]'))) { S.calOn = false; jumpTo(b.dataset.cchat); return; }
        if ((b = t.closest('[data-cnote]'))) { openNotes(b.dataset.cnote); return; }
    }
    async function setAnniv() {
        var v = await modal('<div class="f-t">사귄 날 (1일)</div><div class="hint" style="margin:6px 0 10px">이날이 1일이 돼요. 100일·주년은 캘린더에 자동으로 표시돼요.</div>' +
            '<input type="date" class="in" id="an-in" value="' + esc(conf('anniv') || todayStr()) + '">',
            [{ label: '취소', value: null }, { label: '저장', cls: 'main', value: function (m) { return $('#an-in', m).value; } }]);
        if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
        try { var d = await Core.modifyJSON(CONF, {}, function (x) { x.anniv = v; }, '사귄 날'); S.conf = d; S.draft = clone(d); renderCal(); toast('저장했어요 💕'); }
        catch (e) { toast('저장 못 했어요: ' + errText(e), 3500); }
    }
    async function editEvent(id, day) {
        var e = id ? (S.chat.events || []).filter(function (x) { return x.id === id; })[0] : null;
        if (id && !e) return;
        var who = e ? e.who || 'us' : 'us';
        var seg = [['us', '💗 둘'], ['ai', '🩵 ' + shortAi()], ['me', '🐈 ' + userName()]].map(function (x) {
            return '<label><input type="radio" name="ev-who" value="' + x[0] + '"' + (who === x[0] ? ' checked' : '') + '><span>' + esc(x[1]) + '</span></label>';
        }).join('');
        var btns = [{ label: '취소', value: null }];
        if (e) btns.push({ label: '삭제', value: 'del' });
        btns.push({ label: '저장', cls: 'main', value: function (m) {
            return { title: $('#ev-t', m).value.trim(), who: ($('input[name="ev-who"]:checked', m) || {}).value || 'us', date: $('#ev-d', m).value,
                end: $('#ev-e', m).value, time: $('#ev-tm', m).value, memo: $('#ev-m', m).value.trim(), yearly: $('#ev-y', m).checked };
        } });
        var v = await modal('<div class="f-t">' + (e ? '일정 고치기' : '새 일정') + '</div>' +
            '<input type="text" class="in" id="ev-t" placeholder="제목" maxlength="40" value="' + esc(e ? e.title || '' : '') + '">' +
            '<div class="seg ev-seg">' + seg + '</div>' +
            '<div class="ev-row"><label>날짜<input type="date" class="in" id="ev-d" value="' + esc(e ? e.date : day) + '"></label>' +
            '<label>시간 (없어도 돼요)<input type="time" class="in" id="ev-tm" value="' + esc(e ? e.time || '' : '') + '"></label></div>' +
            '<label class="ev-one">끝나는 날 (며칠 이어질 때만)<input type="date" class="in" id="ev-e" value="' + esc(e ? e.end || '' : '') + '"></label>' +
            '<label class="ev-chk"><input type="checkbox" id="ev-y"' + (e && e.yearly ? ' checked' : '') + '><span>🔁 매년 반복 (생일 · 기념일)</span></label>' +
            '<textarea class="in" id="ev-m" placeholder="메모" style="margin-top:8px">' + esc(e ? e.memo || '' : '') + '</textarea>', btns);
        if (!v) return;
        if (v === 'del') {
            if (!(await confirmBox('이 일정을 지울까요?', '삭제'))) return;
            try { adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) { d.events = (d.events || []).filter(function (x) { return x.id !== id; }); }, '일정 삭제')); toast('일정을 지웠어요'); }
            catch (err) { toast(errText(err)); }
            return;
        }
        if (!v.title) { toast('제목을 써 주세요'); return; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) { toast('날짜를 골라 주세요'); return; }
        var nid = id || uid('ev');
        try {
            adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) {
                d.events = d.events || [];
                var x = d.events.filter(function (y) { return y.id === nid; })[0];
                if (!x) { x = { id: nid, from: 'me', at: stamp() }; d.events.push(x); }
                x.title = v.title; x.who = v.who; x.date = v.date;
                if (v.yearly) x.yearly = true; else delete x.yearly;
                if (v.end && v.end > v.date && !v.yearly) x.end = v.end; else delete x.end;
                if (v.time) x.time = v.time; else delete x.time;
                if (v.memo) x.memo = v.memo; else delete x.memo;
            }, id ? '일정 고치기' : '일정 추가'));
        } catch (err) { toast('저장 못 했어요: ' + errText(err), 3500); return; }
        S.cal.sel = v.date; S.cal.y = +v.date.slice(0, 4); S.cal.m = +v.date.slice(5, 7); renderCal();
    }

    // ---------------------------------------------------------------- 피드 (chat.json 의 feed = { profiles, posts })
    //   계정: kmain 쿄헤이 본계(공개) · ksub 쿄헤이 뒷계(잠금) · me 세이 · 선수 = 설정 → 등장인물 카드 id · fan 팬
    //   글 = { id, acc, text, tr?, photo?, img?, at, reply_to? | quote? | rt?, fan_name?, fan: {likes, rts}?, likes: {계정: 시각}, bm?: 북마크한 시각 }
    //   프로필 = { name, handle, bio, loc, link, joined, avatar, header, pin, following, followers, fol_at, lock }
    S.feedLang = localStorage.getItem('feed_lang') === 'ja' ? 'ja' : 'ko';
    S.feedView = null; S.feedStack = []; S.feedBusy = {}; S.feedTo = null;
    var FEED_EPOCH = '2026-12-10T12:00:00+09:00';
    function feedOf() { var f = S.chat.feed || {}; return { profiles: f.profiles || {}, posts: f.posts || [] }; }
    function castList() { return (S.conf.cast || []).filter(function (c) { return c && c.id; }); }
    function feedPost(id) { return feedOf().posts.filter(function (p) { return p.id === id; })[0]; }
    function feedAccs() { return ['kmain', 'ksub'].concat(castList().map(function (c) { return c.id; }), ['me']); }
    function hashN(s, lo, hi) { var h = 7; String(s).split('').forEach(function (c) { h = (h * 31 + c.charCodeAt(0)) % 1000003; }); return lo + h % (hi - lo + 1); }
    function accInfo(id, p) {
        var pr = feedOf().profiles[id] || {}, d = {}, nc = castList().length;
        if (id === 'kmain') d = { name: conf('ai_full') || shortAi(), handle: 'kyohei_official', following: 38, followers: 52300, grow: 35 };
        else if (id === 'ksub') d = { name: shortAi(), handle: 'kyohei_secret', lock: true, following: 1 + nc, followers: 1 + nc };
        else if (id === 'me') d = { name: userName(), handle: 'sei', lock: true, following: 2 + nc + 9, followers: 1 + nc + 3 };
        else if (id === 'fan') d = { name: (p && p.fan_name) || 'ファン', handle: 'fan', fan: true };
        else {
            var c = castList().filter(function (x) { return x.id === id; })[0];
            d = c ? { name: c.ja || c.name, handle: c.handle || id, following: hashN(id, 60, 240), followers: hashN(id + 'f', 8000, 42000), grow: 12 } : { name: '(지운 사람)', handle: id };
        }
        var since = pr.fol_at || FEED_EPOCH, days = Math.max(0, (Date.now() - new Date(since).getTime()) / 86400000);
        var fol = pr.followers != null && pr.followers !== '' ? +pr.followers : d.followers || 0;
        return { id: id, name: pr.name || d.name, handle: String(pr.handle || d.handle).replace(/^@/, ''), bio: pr.bio || '', loc: pr.loc || '', link: pr.link || '', joined: pr.joined || '',
            avatar: pr.avatar || '', header: pr.header || '', pin: pr.pin || '', lock: pr.lock != null ? !!pr.lock : !!d.lock, fan: !!d.fan,
            following: pr.following != null && pr.following !== '' ? +pr.following : d.following || 0, followers: Math.round(fol + days * (d.grow || 0)) };
    }
    function accColor(id) { var h = 0; String(id).split('').forEach(function (c) { h = (h * 31 + c.charCodeAt(0)) % 360; }); return 'hsl(' + h + ' 55% 82%)'; }
    function feedAv(a, cls) {
        return '<span class="fd-av ' + (cls || '') + '" style="background:' + accColor(a.id + a.name) + '"' + (a.fan ? '' : ' data-facc="' + esc(a.id) + '"') + '>' +
            (a.avatar ? '<img alt="" data-src="' + esc(a.avatar) + '">' : esc(Array.from(String(a.name).replace(/^[\s@#.·_-]+/, ''))[0] || '?')) + '</span>';
    }
    function feedRoot(p) { var seen = {}; while (p && p.reply_to && !seen[p.id]) { seen[p.id] = 1; var q = feedPost(p.reply_to); if (!q) break; p = q; } return p; }
    function feedAgo(at) {
        var m = Math.round((Date.now() - new Date(at).getTime()) / 60000);
        if (m < 1) return '방금'; if (m < 60) return m + '분'; if (m < 60 * 24) return Math.floor(m / 60) + '시간';
        var d = new Date(at); return (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
    }
    function feedGrow(n, at) {                // 팬 반응은 시간이 지나며 조금씩 늘어남
        var h = Math.max(0, (Date.now() - new Date(at).getTime()) / 3600000);
        return Math.round((n || 0) * Math.min(1, 0.12 + 0.88 * (1 - Math.exp(-h / 5))));
    }
    function feedNum(n) { return n >= 10000 ? (Math.round(n / 1000) / 10) + '만' : n >= 1000 ? n.toLocaleString('ko-KR') : String(n || ''); }
    // 답글 맨 앞의 @아이디는 숨김 (실제 트위터처럼). 글 중간의 @아이디는 그대로
    function noLeadMen(p, x) { var y = p.reply_to ? String(x || '').replace(/^(?:\s*@[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*[\s,，、:]*)+/, '') : x; return y && y.trim() ? y : x; }
    function feedText(p) {
        var t = p.text || '';
        var f = function (x) { return menHTML(fmt(noLeadMen(p, x))); };
        if (!p.tr || p.acc === 'me') return '<div class="fp-t">' + f(t) + '</div>';
        var ko = fixKao(t, p.tr);
        return S.feedLang === 'ko' ? '<div class="fp-t">' + f(ko) + '</div>' : '<div class="fp-t">' + f(t) + '</div><div class="fp-ko">' + f(ko) + '</div>';
    }
    function feedCanReply(p) { return !!p; }        // 어디든 답글 가능 (본계 글에 달아도 쿄헤이는 뒷계로만 반응)
    // ---- 멘션 (@아이디)
    function menAccs() { return ['kmain', 'ksub'].concat(castList().map(function (c) { return c.id; })); }
    function menFind(h) {
        h = String(h || '').toLowerCase();
        var ids = menAccs().concat('me');
        for (var i = 0; i < ids.length; i++) if (accInfo(ids[i]).handle.toLowerCase() === h) return ids[i];
        return null;
    }
    function feedMentions(text) {
        var out = [];
        String(text || '').replace(/@([A-Za-z0-9_.]+)/g, function (all, h) { var id = menFind(h.replace(/\.+$/, '')); if (id && id !== 'me' && out.indexOf(id) < 0) out.push(id); });
        return out;
    }
    function menHTML(h) {                     // 글 속 @아이디 → 파란 글씨 (누르면 프로필)
        return h.replace(/(^|[^A-Za-z0-9_\/])@([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)/g, function (all, pre, hd) {
            var id = menFind(hd); return id ? pre + '<span class="fd-men" data-facc="' + esc(id) + '">@' + hd + '</span>' : all;
        });
    }
    function menPicker(ta) {                  // 쓰는 칸에서 @ 치면 계정 목록
        var box = document.createElement('div'); box.className = 'fd-mpick hidden'; ta.insertAdjacentElement('afterend', box);
        var at = -1;
        function upd() {
            var v = ta.value.slice(0, ta.selectionStart), m = /(^|\s)@([A-Za-z0-9_.]*)$/.exec(v);
            if (!m) { box.classList.add('hidden'); return; }
            at = v.length - m[2].length - 1;
            var q = m[2].toLowerCase(), list = menAccs().map(function (id) { return accInfo(id); }).filter(function (a) {
                return !q || a.handle.toLowerCase().indexOf(q) >= 0 || String(a.name).toLowerCase().indexOf(q) >= 0;
            });
            if (!list.length) { box.classList.add('hidden'); return; }
            box.innerHTML = list.map(function (a) {
                return '<button type="button" data-mh="' + esc(a.handle) + '">' + feedAv(a, 'sm') + '<span class="fd-mn"><b>' + esc(a.name) + '</b><small>@' + esc(a.handle) + '</small></span></button>';
            }).join('');
            box.querySelectorAll('[data-facc]').forEach(function (x) { x.removeAttribute('data-facc'); });
            loadPics(box); box.classList.remove('hidden');
        }
        ta.addEventListener('input', upd); ta.addEventListener('click', upd);
        box.addEventListener('mousedown', function (e) { e.preventDefault(); });
        box.addEventListener('click', function (e) {
            var b = e.target.closest('[data-mh]'); if (!b || at < 0) return;
            e.stopPropagation();
            var end = ta.selectionStart, ins = '@' + b.dataset.mh + ' ';
            ta.value = ta.value.slice(0, at) + ins + ta.value.slice(end);
            var c = at + ins.length; ta.focus(); ta.setSelectionRange(c, c);
            box.classList.add('hidden'); ta.dispatchEvent(new Event('input'));
        });
    }
    function feedCanRt(p) { return p.acc !== 'ksub'; }                                     // 잠금 계정 글은 리트윗 안 됨
    function feedCounts(p) {
        var ps = feedOf().posts, f = p.fan || {};
        return {
            re: ps.filter(function (x) { return x.reply_to === p.id; }).length,
            rt: ps.filter(function (x) { return x.rt === p.id; }).length + feedGrow(f.rts, p.at),
            like: Object.keys(p.likes || {}).length + feedGrow(f.likes, p.at),
            myRt: ps.some(function (x) { return x.rt === p.id && x.acc === 'me'; }), myLike: !!(p.likes || {}).me
        };
    }
    function feedBig(p) {                      // 글 하나 크게 (눌러서 들어간 화면)
        var a = accInfo(p.acc, p), q = p.quote ? feedPost(p.quote) : null, c = feedCounts(p), d = p.at;
        return '<article class="fp big" data-fp="' + esc(p.id) + '"><div class="fp-bh">' + feedAv(a) + '<div class="fp-bn"><div class="fp-h"><b>' + esc(a.name) + '</b>' +
            (a.lock ? '<span class="fp-lock">' + ico('lock') + '</span>' : '') + '</div><span class="fp-hd">@' + esc(a.handle) + '</span></div></div>' +
            (p.text ? feedText(p) : '') +
            (p.photo ? '<span class="pcard' + (/풍경|노을|하늘|바다|창밖|거리|야경|경기장|체육관/.test(p.photo) ? ' land' : '') + '"><span class="cam">📷</span><span class="cap">' + fmt(p.photo) + '</span></span>' : '') +
            (p.img ? '<span class="pic loading fp-pic"><img alt="사진" data-src="' + esc(p.img) + '"></span>' : '') +
            (q ? '<div class="fp-q" data-fp="' + esc(q.id) + '"><div class="fp-h">' + feedAv(accInfo(q.acc, q), 'xs') + '<b>' + esc(accInfo(q.acc, q).name) + '</b><span class="fp-hd">@' + esc(accInfo(q.acc, q).handle) + '</span></div>' + (q.text ? feedText(q) : '') + '</div>' : '') +
            '<div class="fp-time">' + esc(timeLabel(d)) + ' · ' + (+d.slice(0, 4)) + '. ' + (+d.slice(5, 7)) + '. ' + (+d.slice(8, 10)) + '.</div>' +
            '<div class="fp-act big"><button type="button" data-fre' + (feedCanReply(p) ? '' : ' disabled') + '>' + ico('reply') + '<span>' + feedNum(c.re) + '</span></button>' +
            '<button type="button" data-frt class="' + (c.myRt ? 'on' : '') + '"' + (feedCanRt(p) ? '' : ' disabled') + '>' + ico('rt') + '<span>' + feedNum(c.rt) + '</span></button>' +
            '<button type="button" data-flike class="' + (c.myLike ? 'on' : '') + '">' + ico('heart') + '<span>' + feedNum(c.like) + '</span></button>' +
            '<button type="button" data-fbm class="' + (p.bm ? 'on' : '') + '" aria-label="북마크">' + ico('bm') + '</button></div></article>';
    }
    function feedCard(p, opt) {
        opt = opt || {};
        var a = accInfo(p.acc, p), q = p.quote ? feedPost(p.quote) : null, c = feedCounts(p);
        var top = opt.rtBy ? '<div class="fp-rt">' + ico('rt') + esc(opt.rtBy) + ' 님이 재게시함</div>' : opt.pinned ? '<div class="fp-rt">📌 메인에 올림</div>' : '';
        return '<article class="fp' + (opt.big ? ' big' : '') + (opt.anc ? ' anc' : '') + '" data-fp="' + esc(p.id) + '">' + top +
            '<div class="fp-row">' + feedAv(a) + '<div class="fp-main"><div class="fp-h"><b>' + esc(a.name) + '</b>' + (a.lock ? '<span class="fp-lock">' + ico('lock') + '</span>' : '') +
            '<span class="fp-hd">@' + esc(a.handle) + ' · ' + esc(feedAgo(p.at)) + '</span></div>' +
            (p.text ? feedText(p) : '') +
            (p.photo ? '<span class="pcard' + (/풍경|노을|하늘|바다|창밖|거리|야경|경기장|체육관/.test(p.photo) ? ' land' : '') + '"><span class="cam">📷</span><span class="cap">' + fmt(p.photo) + '</span></span>' : '') +
            (p.img ? '<span class="pic loading fp-pic"><img alt="사진" data-src="' + esc(p.img) + '"></span>' : '') +
            (q ? '<div class="fp-q" data-fp="' + esc(q.id) + '"><div class="fp-h">' + feedAv(accInfo(q.acc, q), 'xs') + '<b>' + esc(accInfo(q.acc, q).name) + '</b><span class="fp-hd">@' + esc(accInfo(q.acc, q).handle) + ' · ' + esc(feedAgo(q.at)) + '</span></div>' +
                (q.text ? feedText(q) : '') + (q.photo ? '<div class="fp-ko">📷 ' + esc(q.photo) + '</div>' : '') + (q.img ? '<div class="fp-ko">📷 사진</div>' : '') + '</div>' :
                p.quote ? '<div class="fp-q gone">지워진 글이에요</div>' : '') +
            '<div class="fp-act"><button type="button" data-fre' + (feedCanReply(p) ? '' : ' disabled') + '>' + ico('reply') + '<span>' + feedNum(c.re) + '</span></button>' +
            '<button type="button" data-frt class="' + (c.myRt ? 'on' : '') + '"' + (feedCanRt(p) ? '' : ' disabled') + '>' + ico('rt') + '<span>' + feedNum(c.rt) + '</span></button>' +
            '<button type="button" data-flike class="' + (c.myLike ? 'on' : '') + '">' + ico('heart') + '<span>' + feedNum(c.like) + '</span></button>' +
            '<button type="button" data-fbm class="' + (p.bm ? 'on' : '') + '" aria-label="북마크">' + ico('bm') + '</button></div>' +
            '</div></div></article>';
    }
    function feedItem(p, opt) {                // 리트윗이면 원래 글을 "누가 재게시" 와 함께
        if (!p.rt) return feedCard(p, opt);
        var o = feedPost(p.rt); return o ? feedCard(o, { rtBy: accInfo(p.acc, p).name }) : '';
    }
    function feedTop(v) {                     // 위쪽 막대: 첫 화면 = 내 프사 · 다른 화면 = 뒤로 + 제목 · 프로필 = 숨김 (헤더 사진 위에 둥근 버튼)
        var tab = $('#tab-feed');
        tab.classList.toggle('fd-prof-mode', !!(v && v.t === 'acc'));
        $('#feed-back').classList.toggle('hidden', !v);
        var me = $('#feed-me');
        me.classList.toggle('hidden', !!v);
        if (!v) { me.innerHTML = feedAv(accInfo('me'), 'sm') + (notiNew() ? '<i class="fd-dot"></i>' : ''); loadPics(me); }
        $('#feed-title').textContent = !v ? '' : v.t === 'bm' ? '북마크' : v.t === 'post' ? '게시물' : v.t === 'fol' ? accInfo(v.id).name : v.t === 'noti' ? '알림' : '';
        $('#feed-new').classList.toggle('hidden', !!(v && v.t === 'post'));
    }
    function renderFeed() {
        var box = $('#feed'); if (!box) return;
        var v = S.feedView, posts = feedOf().posts, html = '';
        if (v && v.t === 'post' && !feedPost(v.id)) { S.feedView = v = (S.feedStack.pop() || {}).v || null; }
        feedTop(v);
        if (!v) {
            html = S.feedBusy.tick ? '<div class="fd-bar"><span class="typing-dots"><i></i><i></i><i></i></span> 새 소식 불러오는 중…</div>' : '';
            var roots = posts.filter(function (p) { return !p.reply_to; }).slice().reverse();
            html += roots.length ? roots.slice(0, 150).map(function (p) { return feedItem(p); }).join('') : '<div class="empty">아직 글이 없어요<br><small>' + esc(shortAi()) + '와 선수들이 하루에 몇 번씩 글을 올려요</small></div>';
        } else if (v.t === 'bm') {
            var bms = posts.filter(function (p) { return p.bm; }).sort(function (a, b) { return a.bm < b.bm ? 1 : -1; });
            html = bms.length ? bms.map(function (p) { return feedCard(p); }).join('') : '<div class="empty">북마크한 글이 없어요<br><small>글 아래 🔖 를 누르면 여기 모여요</small></div>';
        } else if (v.t === 'acc') {
            html = feedProfile(v.id, posts);
        } else if (v.t === 'fol') {
            html = feedFolList(v.id, v.tab);
        } else if (v.t === 'noti') {
            html = feedNotiList();
        } else {
            var p = feedPost(v.id), root = feedRoot(p) || p, ids = {}; ids[p.id] = 1;
            var anc = [], seen = {}, up = p.reply_to && feedPost(p.reply_to);                  // 위로: 이 글이 답한 글들 (맨 처음 글까지)
            while (up && !seen[up.id]) { seen[up.id] = 1; anc.unshift(up); up = up.reply_to && feedPost(up.reply_to); }
            var thread = posts.filter(function (x) { return x.reply_to === p.id; });   // 아래로: 이 글에 바로 달린 답글만 (그 밑은 눌러서 들어가기)
            thread.forEach(function (x) { ids[x.id] = 1; });
            var tgt = S.feedTo && feedPost(S.feedTo) && ids[S.feedTo] ? feedPost(S.feedTo) : p;
            html = anc.map(function (x) { return feedCard(x, { anc: true }); }).join('') + feedBig(p);
            html += '<div class="fd-th">' + thread.map(function (x) { return feedCard(x); }).join('') + '</div>';
            if (S.feedBusy[root.id]) html += '<div class="wait"><span class="typing-dots"><i></i><i></i><i></i></span> 답글 기다리는 중…</div>';
        }
        box.innerHTML = html;
        loadPics(box);
        feedReplyBar(v && v.t === 'post' && feedCanReply(feedPost(v.id)) ? v.id : null);
    }
    function feedReplyBar(id) {                // 답글 칸: 화면 맨 아래에 붙어 있음 (X 처럼). 같은 글이면 다시 안 그려서 쓰던 글·커서 그대로
        var bar = $('#feed-reply'), tab = $('#tab-feed');
        tab.classList.toggle('fd-post-mode', !!id);
        if (!id) { bar.classList.add('hidden'); bar.innerHTML = ''; S.feedBarFor = null; return; }
        bar.classList.remove('hidden');
        var to = S.feedTo && S.feedTo !== id && feedPost(S.feedTo);
        var toHTML = to ? '<div class="fd-to">@' + esc(accInfo(to.acc, to).handle) + ' 님에게 보내는 답글 <button type="button" data-fto-x>✕</button></div>' : '';
        if (S.feedBarFor === id) { var old = $('.fd-to', bar); if (old) old.remove(); if (toHTML) bar.insertAdjacentHTML('afterbegin', toHTML); return; }
        S.feedBarFor = id;
        bar.innerHTML = toHTML + '<div class="fd-rrow">' + feedAv(accInfo('me'), 'sm') + '<textarea id="fd-in" rows="1" placeholder="답글 게시하기"></textarea><button type="button" class="fd-rsend" id="fd-send">답글</button></div>';
        loadPics(bar);
        var ta = $('#fd-in', bar);
        var sync = function () { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 132) + 'px'; $('#fd-send', bar).classList.toggle('on', !!ta.value.trim()); };
        sync(); ta.addEventListener('input', sync); menPicker(ta);
        ta.addEventListener('focus', function () { $('#app').classList.add('typing'); });
        ta.addEventListener('blur', function () { setTimeout(function () { if (document.activeElement !== ta) $('#app').classList.remove('typing'); }, 150); });
    }
    S.profTab = 'posts';
    function folLists(id) {                    // 앱 속 계정끼리 누가 누구를 팔로우하는지 (나머지는 숫자로만)
        var cast = castList().map(function (c) { return c.id; }), others = cast.filter(function (x) { return x !== id; });
        if (id === 'me') return { following: ['kmain', 'ksub'].concat(cast), followers: ['ksub'].concat(cast) };
        if (id === 'ksub') return { following: ['me'].concat(cast), followers: ['me'].concat(cast) };
        if (id === 'kmain') return { following: cast, followers: ['ksub', 'me'].concat(cast) };
        return { following: ['kmain', 'ksub'].concat(others), followers: ['kmain', 'ksub', 'me'].concat(others) };
    }
    function feedFolList(id, tab) {
        var a = accInfo(id), list = folLists(id)[tab] || [], total = tab === 'following' ? a.following : a.followers, mine = folLists('me').following;
        var rest = Math.max(0, total - list.length);
        return '<div class="fd-ftabs">' + [['followers', '팔로워'], ['following', '팔로잉']].map(function (x) {
            return '<button type="button" data-ftab="' + x[0] + '" class="' + (tab === x[0] ? 'on' : '') + '">' + x[1] + '</button>';
        }).join('') + '</div>' + list.map(function (k) {
            var b = accInfo(k);
            return '<div class="fd-urow" data-facc="' + esc(k) + '">' + feedAv(b) + '<div class="fd-ub"><div class="fd-uh"><div class="fd-un"><b>' + esc(b.name) + '</b>' + (b.lock ? '<span class="fp-lock">' + ico('lock') + '</span>' : '') +
                '</div>' + (k === 'me' ? '' : '<span class="fd-pill sm' + (mine.indexOf(k) >= 0 ? '' : ' dark') + '">' + (mine.indexOf(k) >= 0 ? '팔로잉' : '팔로우') + '</span>') + '</div>' +
                '<div class="fp-hd">@' + esc(b.handle) + '</div>' + (b.bio ? '<div class="fd-ubio">' + fmt(b.bio) + '</div>' : '') + '</div></div>';
        }).join('') + (rest ? '<div class="fd-note">외 ' + feedNum(rest) + '명</div>' : list.length ? '' : '<div class="empty">아직 없어요</div>');
    }
    function feedProfile(id, posts) {
        var a = accInfo(id), mine = posts.filter(function (p) { return p.acc === id; });
        var pin = a.pin && feedPost(a.pin) && feedPost(a.pin).acc === id ? feedPost(a.pin) : null;
        var tabs = [['posts', '게시물'], ['replies', '답글'], ['rts', '재게시'], ['media', '미디어']], t = S.profTab;
        var list = t === 'replies' ? mine.filter(function (p) { return p.reply_to; }) : t === 'rts' ? mine.filter(function (p) { return p.rt; }) :
            t === 'media' ? mine.filter(function (p) { return p.img || p.photo; }) : mine.filter(function (p) { return !p.reply_to && !p.rt && (!pin || p.id !== pin.id); });
        list = list.slice().reverse();
        var link = a.link ? a.link.replace(/^https?:\/\//, '') : '';
        return '<div class="fd-prof"><div class="fd-head"' + (a.header ? '' : ' style="background:' + accColor(a.id + a.name) + '"') + '>' +
            (a.header ? '<span class="pic loading"><img alt="" data-src="' + esc(a.header) + '"></span>' : '') +
            '<button type="button" class="fd-hbtn" data-fback aria-label="뒤로">' + ico('back') + '</button></div>' +
            '<div class="fd-pm">' + feedAv(a, 'big') + '</div>' +
            '<div class="fd-pn"><b>' + esc(a.name) + '</b>' + (a.lock ? '<span class="fp-lock">' + ico('lock') + '</span>' : '') + '</div>' +
            '<div class="fd-ph">@' + esc(a.handle) + '</div>' +
            (a.bio ? '<div class="fd-bio">' + fmt(a.bio) + '</div>' : '') +
            ((a.loc || link || a.joined) ? '<div class="fd-meta">' + (a.loc ? '<span>📍 ' + esc(a.loc) + '</span>' : '') +
                (link ? '<span class="fd-link">🔗 ' + esc(link) + '</span>' : '') + (a.joined ? '<span>📅 ' + esc(a.joined) + '에 가입함</span>' : '') + '</div>' : '') +
            '<div class="fd-fol"><button type="button" data-ffol="following"><b>' + feedNum(a.following) + '</b> 팔로잉</button><button type="button" data-ffol="followers"><b>' + feedNum(a.followers) + '</b> 팔로워</button></div>' +
            '<div class="fd-pbtns">' + (id === 'me' ? '' : '<span class="fd-pill on">팔로잉</span>') + '<button type="button" class="fd-pill" id="fd-edit">프로필 수정</button></div>' +
            (a.lock && id !== 'me' ? '<div class="fd-pc">🔒 ' + esc(userName()) + '와 선수들만 볼 수 있는 계정</div>' : '') +
            '<div class="fd-ptabs">' + tabs.map(function (x) { return '<button type="button" data-ptab="' + x[0] + '" class="' + (t === x[0] ? 'on' : '') + '">' + x[1] + '</button>'; }).join('') + '</div></div>' +
            (t === 'posts' && pin ? feedCard(pin, { pinned: true }) : '') +
            (list.length ? list.map(function (p) { return t === 'replies' ? feedCard(p) : feedItem(p); }).join('') : (t === 'posts' && pin ? '' : '<div class="empty">아직 없어요</div>'));
    }
    function feedGo(v) {
        closeDrawer(); S.feedStack.push({ v: S.feedView, y: $('#feed').scrollTop }); S.feedView = v; S.feedTo = null;
        if (v && v.t === 'acc') S.profTab = 'posts';
        renderFeed(); $('#feed').scrollTop = 0; play($('#feed'), 'push-in');
    }
    function feedBack(noAnim) {
        var last = S.feedStack.pop() || { v: null, y: 0 };
        S.feedView = last.v || null; S.feedTo = null; renderFeed(); $('#feed').scrollTop = last.y || 0;
        if (!noAnim) play($('#feed'), 'pop-in');
    }
    // 옆 메뉴 (왼쪽 위 프사 · 왼쪽 끝에서 오른쪽으로 밀기)
    // 알림: 내가 추가한 계정들(쿄헤이 본계·뒷계·등장인물)이 내 글에 한 반응만. 본 시각은 이 기기에 저장
    function feedNotis() {
        var ps = feedOf().posts, mine = {}, out = [], grp = {};
        ps.forEach(function (p) { if (p.acc === 'me' && !p.rt) mine[p.id] = p; });
        var add = function (kind, at, who, pid, post) {
            if (kind === 'like' || kind === 'rt') {                   // 좋아요·재게시는 글마다 묶어서
                var k = kind + pid, g = grp[k];
                if (!g) { g = grp[k] = { kind: kind, at: at, who: [], pid: pid }; out.push(g); }
                if (g.who.indexOf(who) < 0) g.who.push(who);
                if (at > g.at) g.at = at;
            } else out.push({ kind: kind, at: at, who: [who], pid: pid, post: post });
        };
        ps.forEach(function (p) {
            if (p.acc === 'me' || p.acc === 'fan' || p.fan_name) return;
            if (p.reply_to && mine[p.reply_to]) add('reply', p.at, p.acc, p.id, p);
            else if (!p.rt && new RegExp('@' + accInfo('me').handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9_])', 'i').test((p.text || '') + ' ' + (p.tr || ''))) add('mention', p.at, p.acc, p.id, p);
            if (p.quote && mine[p.quote]) add('quote', p.at, p.acc, p.id, p);
            if (p.rt && mine[p.rt]) add('rt', p.at, p.acc, p.rt);
        });
        Object.keys(mine).forEach(function (id) {
            var l = mine[id].likes || {};
            Object.keys(l).forEach(function (a) { if (a !== 'me' && a !== 'fan') add('like', l[a], a, id); });
        });
        return out.sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 120);
    }
    function notiSeen() { return localStorage.getItem('feed_noti_seen') || ''; }
    function notiNew() { var s = notiSeen(); return feedNotis().filter(function (n) { return n.at > s; }).length; }
    function feedNotiList() {
        var ns = feedNotis(), seen = S.notiSeenAt || '';
        if (!ns.length) return '<div class="empty">아직 알림이 없어요<br><small>내 글에 ' + esc(shortAi()) + '나 등장인물이 반응하면 여기 모여요</small></div>';
        var icon = { reply: ico('reply'), quote: ico('rt'), rt: ico('rt'), like: ico('heart'), mention: '<b class="fn-at">@</b>' };
        return ns.map(function (n) {
            var whos = n.who.map(function (k) { return accInfo(k); }), first = whos[0];
            var names = '<b>' + esc(first.name) + '</b>' + (whos.length > 1 ? ' 님 외 ' + (whos.length - 1) + '명이' : ' 님이');
            var mp = feedPost(n.kind === 'like' || n.kind === 'rt' ? n.pid : (n.post.reply_to || n.post.quote || '')), snip = mp && mp.text ? '<div class="fn-s">' + esc(String(mp.text).slice(0, 80)) + '</div>' : '';
            if (n.kind === 'reply' || n.kind === 'quote' || n.kind === 'mention') {
                return '<div class="fn-row' + (n.at > seen ? ' new' : '') + '" data-fnp="' + esc(n.pid) + '"><div class="fn-i ' + n.kind + '">' + icon[n.kind] + '</div><div class="fn-b">' +
                    '<div class="fn-avs">' + feedAv(first, 'sm') + '</div><div class="fn-t">' + names + ' ' + ({ reply: '답글을 달았어요', quote: '내 글을 인용했어요', mention: '나를 멘션했어요' })[n.kind] + ' · <span class="fp-hd">' + esc(feedAgo(n.at)) + '</span></div>' +
                    (n.post.text ? feedText(n.post) : '') + '</div></div>';
            }
            return '<div class="fn-row' + (n.at > seen ? ' new' : '') + '" data-fnp="' + esc(n.pid) + '"><div class="fn-i ' + n.kind + '">' + icon[n.kind] + '</div><div class="fn-b">' +
                '<div class="fn-avs">' + whos.slice(0, 6).map(function (a) { return feedAv(a, 'sm'); }).join('') + '</div>' +
                '<div class="fn-t">' + names + ' 내 글을 ' + (n.kind === 'like' ? '마음에 들어 해요' : '재게시했어요') + ' · <span class="fp-hd">' + esc(feedAgo(n.at)) + '</span></div>' + snip + '</div></div>';
        }).join('');
    }
    function openDrawer() {
        var d = $('#feed-drawer'), a = accInfo('me');
        $('.fdw-p', d).innerHTML = '<div class="fdw-top">' + feedAv(a, 'md') + '</div><button type="button" class="fdw-me" data-dw="prof"><b>' + esc(a.name) + '</b>' +
            (a.lock ? '<span class="fp-lock">' + ico('lock') + '</span>' : '') + '<small>@' + esc(a.handle) + '</small></button>' +
            '<div class="fd-fol"><button type="button" data-dw="following"><b>' + feedNum(a.following) + '</b> 팔로잉</button><button type="button" data-dw="followers"><b>' + feedNum(a.followers) + '</b> 팔로워</button></div>' +
            '<div class="fdw-menu"><button type="button" data-dw="prof">' + ico('profile') + '<span>프로필</span></button>' +
            '<button type="button" data-dw="noti">' + ico('bell') + '<span>알림</span>' + (notiNew() ? '<i class="fdw-badge">' + Math.min(99, notiNew()) + '</i>' : '') + '</button>' +
            '<button type="button" data-dw="bm">' + ico('bm') + '<span>북마크</span></button>' +
            '<button type="button" data-dw="cast">' + ico('cast') + '<span>등장인물 설정</span></button>' +
            '<button type="button" data-dw="lang">' + ico('sub') + '<span>자막: ' + (S.feedLang === 'ko' ? '한국어' : '일본어 + 한국어') + '</span></button></div>' +
            '<div class="fdw-sep"></div><div class="fdw-menu sm"><button type="button" data-dw="set">' + ico('gear') + '<span>설정</span></button></div>';
        loadPics(d);
        d.classList.remove('hidden'); requestAnimationFrame(function () { d.classList.add('on'); });
    }
    function closeDrawer() {
        var d = $('#feed-drawer'); if (!d || d.classList.contains('hidden')) return;
        d.classList.remove('on'); setTimeout(function () { if (!d.classList.contains('on')) d.classList.add('hidden'); }, 230);
    }
    function drawerClick(e) {
        var d = $('#feed-drawer'), b = e.target.closest('[data-dw], [data-facc]');
        if (!b) { if (e.target === d) closeDrawer(); return; }
        var k = b.dataset.dw || 'prof';
        if (k === 'prof') return feedGo({ t: 'acc', id: 'me' });
        if (k === 'bm') return feedGo({ t: 'bm' });
        if (k === 'noti') { S.notiSeenAt = notiSeen(); var ns = feedNotis(); if (ns.length) localStorage.setItem('feed_noti_seen', ns[0].at); return feedGo({ t: 'noti' }); }
        if (k === 'following' || k === 'followers') return feedGo({ t: 'fol', id: 'me', tab: k });
        if (k === 'lang') { S.feedLang = S.feedLang === 'ko' ? 'ja' : 'ko'; localStorage.setItem('feed_lang', S.feedLang); renderFeed(); openDrawer(); return; }
        closeDrawer();
        if (k === 'cast') { S.setPage = 'cast'; go('settings'); renderSettings(); }
        if (k === 'set') { S.setPage = null; go('settings'); renderSettings(); }
    }
    function swipeDrawer(el) {                 // 왼쪽 끝에서 오른쪽으로 쓱: 첫 화면 = 메뉴 · 다른 화면 = 뒤로 (아이폰처럼 손가락 따라옴)
        var feed = $('#feed'), sx = 0, sy = 0, mode = '', dx = 0;
        el.addEventListener('touchstart', function (e) {
            var t = e.touches[0]; sx = t.clientX; sy = t.clientY; dx = 0;
            mode = sx < 30 && $('#feed-drawer').classList.contains('hidden') && $('#modal').classList.contains('hidden') ? (S.feedView ? 'back' : 'menu') : '';
        }, { passive: true });
        el.addEventListener('touchmove', function (e) {
            if (mode !== 'back' && mode !== 'drag') return;
            var t = e.touches[0]; dx = t.clientX - sx;
            if (mode === 'back') { if (Math.abs(t.clientY - sy) > Math.abs(dx)) { mode = ''; return; } if (dx < 8) return; mode = 'drag'; feed.style.transition = 'none'; }
            e.preventDefault();
            feed.style.transform = 'translateX(' + Math.max(0, dx) + 'px)'; feed.style.boxShadow = '-8px 0 24px rgba(0,0,0,.08)';
        }, { passive: false });
        el.addEventListener('touchend', function (e) {
            var t = e.changedTouches[0], ddx = t.clientX - sx, dy = Math.abs(t.clientY - sy);
            if (mode === 'menu' && ddx > 50 && dy < 60) openDrawer();
            if (mode === 'drag') {
                var go = ddx > Math.min(110, feed.clientWidth * .3);
                feed.style.transition = 'transform .2s ease-out';
                feed.style.transform = go ? 'translateX(100%)' : 'translateX(0)';
                setTimeout(function () {
                    feed.style.transition = 'none'; feed.style.transform = ''; feed.style.boxShadow = '';
                    if (go) { feedBack(true); play(feed, 'pop-in'); }
                    setTimeout(function () { feed.style.transition = ''; }, 30);
                }, 200);
            }
            mode = '';
        }, { passive: true });
        // 첫 화면 맨 위에서 아래로 당겼다 놓으면 새로고침
        var py = 0, pulling = false, pd = 0, ptr = $('#feed-ptr');
        feed.addEventListener('touchstart', function (e) { pulling = !S.feedView && feed.scrollTop <= 0 && e.touches[0].clientX >= 30; py = e.touches[0].clientY; pd = 0; }, { passive: true });
        feed.addEventListener('touchmove', function (e) {
            if (!pulling) return;
            pd = e.touches[0].clientY - py;
            if (pd <= 0 || feed.scrollTop > 0) { pd = 0; feed.style.transform = ''; ptr.style.opacity = 0; return; }
            e.preventDefault();
            var h = Math.min(90, pd * .45);
            feed.style.transition = 'none'; feed.style.transform = 'translateY(' + h + 'px)';
            ptr.style.opacity = Math.min(1, h / 50); ptr.style.transform = 'translateX(-50%) rotate(' + (h * 5) + 'deg)'; ptr.classList.toggle('ready', h >= 55);
        }, { passive: false });
        feed.addEventListener('touchend', function () {
            if (!pulling) return; pulling = false;
            var h = Math.min(90, pd * .45);
            feed.style.transition = 'transform .25s ease-out';
            if (h >= 55) { feed.style.transform = 'translateY(56px)'; ptr.classList.add('spin'); feedRefresh().then(done); }
            else done();
            function done() { feed.style.transform = ''; ptr.style.opacity = 0; ptr.classList.remove('spin', 'ready'); setTimeout(function () { feed.style.transition = ''; }, 260); }
        }, { passive: true });
        var d = $('#feed-drawer'), dsx = 0;
        d.addEventListener('touchstart', function (e) { dsx = e.touches[0].clientX; }, { passive: true });
        d.addEventListener('touchend', function (e) { if (e.changedTouches[0].clientX - dsx < -50) closeDrawer(); }, { passive: true });
    }
    async function feedSave(mut, msg) {
        try {
            adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) { d.feed = d.feed || {}; d.feed.posts = d.feed.posts || []; d.feed.profiles = d.feed.profiles || {}; mut(d.feed); }, msg));
            return true;
        } catch (e) { toast(errText(e), 3500); renderFeed(); return false; }
    }
    async function feedLike(id) {
        var p = feedPost(id); if (!p) return;
        var on = !(p.likes || {}).me, at = stamp();
        p.likes = Object.assign({}, p.likes); if (on) p.likes.me = at; else delete p.likes.me; renderFeed();     // 먼저 보이게
        if (on) document.querySelectorAll('[data-fp="' + id + '"] [data-flike]').forEach(function (b) { b.classList.add('burst'); });   // 좋아요 터짐
        await feedSave(function (f) { var x = f.posts.filter(function (y) { return y.id === id; })[0]; if (!x) return; x.likes = x.likes || {}; if (on) x.likes.me = x.likes.me || at; else delete x.likes.me; }, on ? '피드 좋아요' : '피드 좋아요 취소');
    }
    async function feedBm(id) {
        var p = feedPost(id); if (!p) return;
        var on = !p.bm, at = stamp();
        if (on) p.bm = at; else delete p.bm; renderFeed();
        toast(on ? '북마크에 넣었어요' : '북마크에서 뺐어요');
        await feedSave(function (f) { var x = f.posts.filter(function (y) { return y.id === id; })[0]; if (!x) return; if (on) x.bm = x.bm || at; else delete x.bm; }, '피드 북마크');
    }
    function feedRtMenu(id) {
        var p = feedPost(id); if (!p || !feedCanRt(p)) return;
        var mine = feedOf().posts.filter(function (x) { return x.rt === id && x.acc === 'me'; })[0];
        sheet(null, [
            { label: mine ? '🔁 재게시 취소' : '🔁 재게시', fn: function () {
                var at = stamp(), nid = uid('f');
                feedSave(function (f) {
                    if (mine) f.posts = f.posts.filter(function (x) { return !(x.rt === id && x.acc === 'me'); });
                    else if (!f.posts.some(function (x) { return x.rt === id && x.acc === 'me'; })) f.posts.push({ id: nid, acc: 'me', rt: id, at: at });
                }, mine ? '피드 재게시 취소' : '피드 재게시');
            } },
            feedCanReply(p) ? { label: '✎ 인용하기', fn: function () { feedCompose(id); } } : null
        ].filter(Boolean));
    }
    async function feedCompose(quoteId) {
        var q = quoteId ? feedPost(quoteId) : null, img = '';
        var v = modal('<div class="f-t">' + (q ? '인용하기' : '새 게시물') + '</div><textarea class="in" id="fc-t" placeholder="무슨 일이 일어나고 있나요?" maxlength="280"></textarea>' +
            (q ? '<div class="fp-q">' + '<div class="fp-h"><b>' + esc(accInfo(q.acc, q).name) + '</b></div>' + (q.text ? feedText(q) : '') + '</div>' :
                '<div class="nt-pic"><span id="fc-prev"></span><button type="button" class="btn small" id="fc-add">📷 사진</button><input type="file" id="fc-file" accept="image/*" hidden></div>'),
            [{ label: '취소', value: null }, { label: '게시하기', cls: 'main', value: function (m) { return $('#fc-t', m).value.trim(); } }]);
        var m = $('#modal');
        menPicker($('#fc-t', m));
        if (!q) {
            $('#fc-add', m).onclick = function () { $('#fc-file', m).click(); };
            $('#fc-file', m).onchange = async function (e) {
                var f = e.target.files[0]; e.target.value = ''; if (!f) return;
                var b = $('#fc-add', m); b.disabled = true; b.textContent = '올리는 중…';
                try { var r = await Core.uploadImage(f, 'feed'); picURL[r.path] = r.url; img = r.path; $('#fc-prev', m).innerHTML = '<img alt="" src="' + r.url + '">'; }
                catch (err) { toast('사진을 못 올렸어요: ' + errText(err), 3500); }
                b.disabled = false; b.textContent = '📷 사진';
            };
        }
        var text = await v; if (text == null) return;
        if (!text && !img) { toast('내용을 써 주세요'); return; }
        var p = { id: uid('f'), acc: 'me', text: text, at: stamp(), likes: {} };
        if (img) p.img = img; if (q) p.quote = q.id;
        var men = feedMentions(text); if (men.length) p.mentions = men;
        if (await feedSave(function (f) { if (!f.posts.some(function (x) { return x.id === p.id; })) f.posts.push(p); }, q ? '피드 인용' : '피드 글')) feedAsk(p.id, p.id);
    }
    async function feedReply() {
        var ta = $('#fd-in'), text = ta ? ta.value.trim() : ''; if (!text) return;
        var v = S.feedView, root = feedRoot(feedPost(v.id)); if (!root) return;
        var to = S.feedTo && feedPost(S.feedTo) ? S.feedTo : v.id;
        var p = { id: uid('f'), acc: 'me', text: text, at: stamp(), likes: {}, reply_to: to };
        var men = feedMentions(text); if (men.length) p.mentions = men;
        var sb = $('#fd-send'); sb.disabled = true;
        var ok = await feedSave(function (f) { if (!f.posts.some(function (x) { return x.id === p.id; })) f.posts.push(p); }, '피드 답글');
        sb.disabled = false;
        if (ok) {
            S.feedTo = null; var ti = $('#fd-in'); if (ti) { ti.value = ''; ti.dispatchEvent(new Event('input')); ti.blur(); } renderFeed(); feedAsk(p.id, root.id);
            var fd = $('#feed'); fd.scrollTop = fd.scrollHeight;
        }
    }
    async function feedAsk(id, key) {          // 세이 글·답글·인용 → 쿄헤이(뒷계)·선수들 반응
        if (S.feedBusy[key]) return;
        S.feedBusy[key] = true; renderFeed();
        var old = S.chat.updated_at;
        try {
            var res = await Core.runAI('feed', { date: id });
            if (res === 'success') adopt(await Core.reloadUntilChanged(CHAT, EMPTY(), old));
            else toast('반응을 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4500);
        } catch (e) { toast(errText(e), 3500); }
        delete S.feedBusy[key]; renderFeed(); clearNotices();
    }
    var FEED_PULL_GAP = 30 * 60000;           // 당겨서 새로고침: 마지막으로 새 글이 생긴 뒤 30분 지났을 때만 AI 를 부름 (한도 아끼기)
    async function feedRefresh() {
        try { var r = await Core.readJSON(CHAT, EMPTY()); adopt(r.data); } catch (e) { toast(errText(e), 3000); }
        var ticks = (S.chat.feed || {}).ticks || [], last = ticks.length ? new Date(ticks[ticks.length - 1]).getTime() : 0;
        renderFeed();
        if (Date.now() - last >= FEED_PULL_GAP) feedWake();
    }
    async function feedWake() {
        if (S.feedBusy.tick) return;
        S.feedBusy.tick = true; renderFeed();
        var old = S.chat.updated_at;
        try {
            var res = await Core.runAI('feed', {});
            if (res === 'success') adopt(await Core.reloadUntilChanged(CHAT, EMPTY(), old));
            else toast('새 소식을 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4500);
        } catch (e) { toast(errText(e), 3500); }
        delete S.feedBusy.tick; renderFeed(); clearNotices();
    }
    function feedMenu(id) {
        var p = feedPost(id); if (!p) return;
        var a = accInfo(p.acc, p), items = [{ label: '⎘ 복사', fn: function () { copy(p.tr && S.feedLang === 'ko' ? p.tr : p.text || ''); } }];
        if (!p.reply_to && !p.rt && p.acc !== 'fan') {
            var pinned = accInfo(p.acc).pin === id;
            items.push({ label: pinned ? '📌 메인에서 내리기' : '📌 프로필 메인에 올리기', fn: function () {
                feedSave(function (f) { var pr = f.profiles[p.acc] = Object.assign({}, f.profiles[p.acc]); if (pinned) delete pr.pin; else pr.pin = id; }, '피드 고정');
            } });
        }
        if (p.acc === 'me' && !p.rt) items.push({ label: '✎ 고치기', fn: async function () {     // 내 글 · 내 답글
            var v = await editBox('글 고치기', p.text || ''); if (v == null) return;
            v = v.trim(); if (!v && !p.img) { toast('내용이 비었어요'); return; }
            var men = feedMentions(v);
            feedSave(function (f) { var x = f.posts.filter(function (y) { return y.id === id; })[0]; if (!x) return; x.text = v; if (men.length) x.mentions = men; else delete x.mentions; x.edited = stamp(); }, '피드 글 고치기');
        } });
        if (p.acc !== 'me') items.push({ label: '✎ 고치기', fn: async function () {
            var v = await modal('<div class="f-t">글 고치기</div><div class="hint">일본어</div><textarea class="in sm" id="fe-t">' + esc(p.text || '') + '</textarea>' +
                '<div class="hint" style="margin-top:8px">한국어</div><textarea class="in sm" id="fe-k">' + esc(p.tr || '') + '</textarea>',
                [{ label: '취소', value: null }, { label: '저장', cls: 'main', value: function (m) { return { t: $('#fe-t', m).value.trim(), k: $('#fe-k', m).value.trim() }; } }]);
            if (!v || !v.t) return;
            feedSave(function (f) { var x = f.posts.filter(function (y) { return y.id === id; })[0]; if (!x) return; x.text = v.t; if (v.k) x.tr = v.k; else delete x.tr; x.edited = stamp(); }, '피드 글 고치기');
        } });
        items.push({ label: '✕ 지우기', fn: async function () {
            if (!(await confirmBox('이 글을 지울까요? 달린 답글도 같이 지워져요.', '지우기'))) return;
            feedSave(function (f) {
                var gone = {}; gone[id] = 1; var more = true;
                while (more) { more = false; f.posts.forEach(function (x) { if (!gone[x.id] && (gone[x.reply_to] || gone[x.rt])) { gone[x.id] = 1; more = true; } }); }
                f.posts = f.posts.filter(function (x) { return !gone[x.id]; });
            }, '피드 글 지우기');
        } });
        sheet(a.name + ' · ' + (p.tr && S.feedLang === 'ko' ? p.tr : p.text || ''), items);
    }
    async function feedEditProfile(id) {
        var a = accInfo(id), av = a.avatar, hd = a.header;
        var inp = function (k, ph, val, max, type) { return '<div class="hint">' + ph + '</div><input type="' + (type || 'text') + '" class="in" id="fe-' + k + '" maxlength="' + max + '" value="' + esc(val) + '">'; };
        var v = modal('<div class="f-t">프로필 수정</div>' +
            '<div class="fe-pics"><span class="fe-hd" id="fe-hd"></span><span class="fe-av" id="fe-av"></span></div>' +
            '<div class="btns"><button type="button" class="btn small" data-pick="av">프로필 사진</button><button type="button" class="btn small" data-pick="hd">헤더 사진</button><button type="button" class="btn small" data-pick="x">사진 빼기</button></div>' +
            '<input type="file" id="fe-file" accept="image/*" hidden>' +
            inp('name', '이름', a.name, 40) + inp('handle', '아이디 (@ 뒤)', a.handle, 30) +
            '<div class="hint">소개</div><textarea class="in sm" id="fe-bio" maxlength="160">' + esc(a.bio) + '</textarea>' +
            inp('loc', '📍 위치', a.loc, 40) + inp('link', '🔗 링크', a.link, 80) + inp('joined', '📅 가입일 (예: 2025년 11월)', a.joined, 20) +
            '<div class="fe-row">' + inp('following', '팔로잉', a.following, 9, 'number') + inp('followers', '팔로워', a.followers, 9, 'number') + '</div>' +
            '<label class="fe-lock"><input type="checkbox" id="fe-lock"' + (a.lock ? ' checked' : '') + '> 🔒 잠금 계정 표시</label>',
            [{ label: '취소', value: null }, { label: '저장', cls: 'main', value: function (m) {
                var o = {}; ['name', 'handle', 'bio', 'loc', 'link', 'joined', 'following', 'followers'].forEach(function (k) { o[k] = $('#fe-' + k, m).value.trim(); });
                o.handle = o.handle.replace(/^@/, ''); o.lock = $('#fe-lock', m).checked; return o;
            } }]);
        var m = $('#modal'), which = 'av';
        var show = function () {
            $('#fe-av', m).innerHTML = av ? '<img alt="" ' + (picURL[av] ? 'src="' + picURL[av] + '"' : 'data-src="' + esc(av) + '"') + '>' : '';
            $('#fe-hd', m).innerHTML = hd ? '<img alt="" ' + (picURL[hd] ? 'src="' + picURL[hd] + '"' : 'data-src="' + esc(hd) + '"') + '>' : '';
            loadPics(m);
        };
        show();
        $$('[data-pick]', m).forEach(function (b) {
            b.onclick = function () {
                if (b.dataset.pick === 'x') { av = ''; hd = ''; show(); return; }
                which = b.dataset.pick; $('#fe-file', m).click();
            };
        });
        $('#fe-file', m).onchange = async function (e) {
            var f = e.target.files[0]; e.target.value = ''; if (!f) return;
            try { var r = await Core.uploadImage(f, 'feed'); picURL[r.path] = r.url; if (which === 'av') av = r.path; else hd = r.path; show(); }
            catch (err) { toast('사진을 못 올렸어요: ' + errText(err), 3500); }
        };
        var x = await v; if (!x) return;
        var folChanged = String(x.followers) !== String(a.followers), at = stamp();
        feedSave(function (f) {
            var pr = f.profiles[id] = Object.assign({}, f.profiles[id]);
            ['name', 'handle', 'bio', 'loc', 'link', 'joined'].forEach(function (k) { if (x[k]) pr[k] = x[k]; else delete pr[k]; });
            if (x.following !== '' && String(x.following) !== String(a.following)) pr.following = Math.max(0, Math.round(+x.following) || 0);
            if (folChanged && x.followers !== '') { pr.followers = Math.max(0, Math.round(+x.followers) || 0); pr.fol_at = at; }     // 고친 숫자에서 다시 조금씩 늘어남
            pr.lock = x.lock;
            if (av) pr.avatar = av; else delete pr.avatar;
            if (hd) pr.header = hd; else delete pr.header;
        }, '피드 프로필');
    }
    function feedClick(e) {
        var t = e.target, b, card = t.closest('[data-fp]');
        if (t.closest('#fd-edit')) return feedEditProfile(S.feedView.id);
        if (t.closest('[data-fback]')) return feedBack();
        if ((b = t.closest('[data-ptab]'))) { S.profTab = b.dataset.ptab; renderFeed(); return; }
        if ((b = t.closest('[data-ffol]'))) return feedGo({ t: 'fol', id: S.feedView.id, tab: b.dataset.ffol });
        if ((b = t.closest('[data-ftab]'))) { S.feedView = Object.assign({}, S.feedView, { tab: b.dataset.ftab }); renderFeed(); return; }
        if ((b = t.closest('[data-fnp]')) && !t.closest('[data-facc]')) return feedGo({ t: 'post', id: b.dataset.fnp });
        if (t.closest('#fd-send')) return feedReply();
        if (t.closest('[data-fto-x]')) { S.feedTo = null; renderFeed(); return; }
        if ((b = t.closest('[data-facc]'))) { if (!(S.feedView && S.feedView.t === 'acc' && S.feedView.id === b.dataset.facc)) feedGo({ t: 'acc', id: b.dataset.facc }); return; }
        if (!card) return;
        var id = card.dataset.fp, main = card.closest('article.fp'), pid = main ? main.dataset.fp : id;
        if (t.closest('[data-flike]')) return feedLike(pid);
        if (t.closest('[data-fbm]')) return feedBm(pid);
        if (t.closest('[data-frt]')) return feedRtMenu(pid);
        if (t.closest('[data-fre]')) {
            var p = feedPost(pid); if (!p || !feedCanReply(p)) return;
            if (S.feedView && S.feedView.t === 'post' && pid === S.feedView.id) { var ta = $('#fd-in'); if (ta) ta.focus(); }
            else feedGo({ t: 'post', id: pid });        // 다른 답글에 답하려면 그 답글 화면으로 (답이 어디 달렸는지 헷갈리지 않게)
            return;
        }
        var pic = t.closest('.pic img'); if (pic && pic.src) { var vw = $('#viewer'); $('img', vw).src = pic.src; vw.classList.remove('hidden'); return; }
        if (S.feedView && S.feedView.t === 'post' && S.feedView.id === id && !t.closest('.fp-q')) return;
        feedGo({ t: 'post', id: id });
    }

    // ---------------------------------------------------------------- 탭
    var TABS = ['chat', 'feed', 'letter', 'settings'];
    function go(tab) {
        var changed = S.tab !== tab;
        S.tab = tab;
        if (tab !== 'chat') { openStampPanel(false); closeChatMenu(true); }
        $('#tabs').style.setProperty('--ti', TABS.indexOf(tab));
        if (changed) play($('#tab-' + tab), 'fade-in');
        TABS.forEach(function (t) {
            $('#tab-' + t).classList.toggle('hidden', t !== tab);
            $('#tabs [data-tab="' + t + '"]').classList.toggle('on', t === tab);
        });
        if (history.replaceState) history.replaceState(null, '', '#' + tab);
        if (tab === 'letter') renderLetters();
        if (tab === 'feed') renderFeed();
        if (tab === 'settings') renderSettings();
        if (tab === 'chat') { renderChat(true); }
        updateSavebar();
    }

    // ---------------------------------------------------------------- 편지
    function letterList() { return Object.keys(S.chat.letters || {}).sort().reverse(); }
    var lastLetter = null;
    // 편지 속 [[해석: …]] 나누기 → [{ja, ko}] (해석 없는 부분은 ko 없이)
    var TR_MARK = /\[\[\s*해석\s*[:：]\s*([\s\S]*?)\]\]/g;
    function splitTr(body) {
        var out = [], last = 0, m; body = String(body || ''); TR_MARK.lastIndex = 0;
        while ((m = TR_MARK.exec(body))) {
            var ps = body.slice(last, m.index).replace(/^\s*\n|\s+$/g, '').split(/\n\s*\n/);   // 해석은 바로 앞 문단 것
            ps.slice(0, -1).forEach(function (t) { if (t.trim()) out.push({ ja: t }); });
            out.push({ ja: ps[ps.length - 1], ko: m[1].trim() });
            last = TR_MARK.lastIndex;
        }
        var rest = body.slice(last).replace(/^\s*\n|\s+$/g, '');
        if (rest || !out.length) out.push({ ja: rest });
        return out;
    }
    // 지금 자막 설정대로 보이는 글 (가 = 해석만 / あ = 원문만, 복사·미리보기용)
    function letterPlain(body) {
        return splitTr(body).map(function (p) { return p.ko != null && S.lang === 'ko' ? trOf({ text: p.ja, tr: p.ko }) : p.ja; }).join('\n\n');
    }
    function letterHTML(body) {
        return splitTr(body).map(function (p) {
            if (p.ko == null) return fmt(p.ja);
            var ko = fmt(trOf({ text: p.ja, tr: p.ko }));
            return S.lang === 'ja' ? fmt(p.ja) + '\n<span class="l-ko">' + ko + '</span>' : ko;
        }).join('\n\n');
    }

    function renderLetters() {
        var box = $('#letters'), view = $('#letter-view');
        if (S.letterOpen !== lastLetter) play(S.letterOpen ? view : box, S.letterOpen ? 'push-in' : 'pop-in');
        lastLetter = S.letterOpen;
        if (S.letterOpen) { box.classList.add('hidden'); view.classList.remove('hidden'); $('#letter-back').classList.remove('hidden'); renderLetter(); return; }
        box.classList.remove('hidden'); view.classList.add('hidden'); $('#letter-back').classList.add('hidden');
        $('#letter-title').textContent = '편지함';
        var today = letterDay(), have = (S.chat.letters || {})[today], html = '';
        if (S.letterBusy[today] === 'writing') html += '<div class="wait letter-new"><span class="typing-dots"><i></i><i></i><i></i></span> 편지 쓰는 중… (1~2분)</div>';
        else if (!have) html += '<button type="button" class="btn main wide letter-new" id="btn-letter">💌 오늘 편지 받기</button>';
        var keys = letterList();
        if (!keys.length) html += '<div class="empty">아직 받은 편지가 없어요</div>';
        keys.forEach(function (k) {
            var lt = S.chat.letters[k], n = (lt.replies || []).length;
            html += '<button type="button" class="letter-item" data-letter="' + esc(k) + '"><span class="ld"><span>' + dayLabel(k) + '</span><span>' +
                (n ? '답장 ' + n : '') + (k === today ? ' ♡ 오늘' : '') + '</span></span><span class="lp">' + esc(letterPlain(lt.body)) + '</span></button>';
        });
        box.innerHTML = html;
    }
    function renderLetter() {
        var day = S.letterOpen, lt = (S.chat.letters || {})[day], view = $('#letter-view');
        if (!lt) { S.letterOpen = null; renderLetters(); return; }
        $('#letter-title').textContent = day.slice(5).replace('-', '/') + ' 편지';
        var reps = lt.replies || [], aiReps = reps.filter(function (r) { return r.from === 'ai'; }).length;
        var html = '<div class="paper" data-paper="' + esc(day) + '"><div class="pd">' + dayLabel(day) + '</div>' + letterHTML(lt.body) +
            '<div class="ps">— ' + esc(aiName()) + '</div></div><div class="thread">' +
            rowsHTML([].concat.apply([], reps.map(function (r) {
                var o = Object.assign({}, r, { at: r.at || stamp() }), ps = r.from === 'ai' ? splitTr(r.text || '') : [];
                delete o.stamp;
                if (ps.some(function (p) { return p.ko != null; })) {          // 답글 속 해석 → 채팅처럼 자막
                    o.text = ps.map(function (p) { return p.ja; }).join('\n');
                    o.tr = ps.map(function (p) { return p.ko != null ? p.ko : p.ja; }).join('\n');
                }
                var out = (r.text || '').trim() ? [o] : [];                   // 글 + 스탬프 → 말풍선 두 개
                if (r.stamp) out.push({ id: r.id + '_st', from: r.from, text: '', at: o.at, stamp: r.stamp });
                return out;
            })), { noDays: true, noRead: true }) + '</div>';
        if (S.letterBusy[day] === 'reply') html += '<div class="wait"><span class="typing-dots"><i></i><i></i><i></i></span> 답글 쓰는 중…</div>';
        else if (S.letterBusy[day] === 'writing') html += '<div class="wait">편지 다시 쓰는 중…</div>';
        else if (aiReps >= +conf('max_letter_replies')) html += '<div class="thread-end">이 편지의 답글은 여기까지예요</div>';
        else if (reps.length && reps[reps.length - 1].from === 'me') html += '<div class="btns"><button type="button" class="btn small" id="btn-reask">↻ 답글 다시 요청</button></div>';
        else html += replyBox('reply-in', '답장 쓰기', 'id="btn-reply"');
        view.innerHTML = html;
        loadPics(view); loadStamps(view); cmPendShow();
        var ta = $('#reply-in'); if (ta) ta.addEventListener('input', function () { autoGrow(ta); });
    }
    async function askLetter(day, force) {
        S.letterBusy[day] = 'writing'; renderLetters();
        var old = S.chat.updated_at;
        try {
            var res = await Core.runAI('letter', force ? { date: day, force: 'true' } : { date: day });
            if (res === 'success') adopt(await Core.reloadUntilChanged(CHAT, EMPTY(), old));
            else toast('편지를 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4500);
        } catch (e) { toast(errText(e), 3500); }
        delete S.letterBusy[day]; renderLetters(); clearNotices();
    }
    async function askReply(day) {
        S.letterBusy[day] = 'reply'; renderLetters();
        var old = S.chat.updated_at;
        try {
            var res = await Core.runAI('reply', { date: day });
            if (res === 'success') adopt(await Core.reloadUntilChanged(CHAT, EMPTY(), old));
            else toast('답글을 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4500);
        } catch (e) { toast(errText(e), 3500); }
        delete S.letterBusy[day]; renderLetters(); clearNotices();
    }
    async function sendReply(day) {
        var ta = $('#reply-in'), text = ta.value.trim(), st = cmTake('reply-in'); if (!text && !st) return;
        var item = { id: uid('r'), from: 'me', text: text, at: stamp() }; if (st) item.stamp = st;
        $('#btn-reply').disabled = true;
        try {
            var d = await Core.modifyJSON(CHAT, EMPTY(), function (d) {
                var lt = (d.letters || {})[day]; if (!lt) throw new Error('편지가 없어요');
                lt.replies = lt.replies || []; if (!lt.replies.some(function (x) { return x.id === item.id; })) lt.replies.push(item);
            }, '편지 답장');
            adopt(d);
        } catch (e) { toast(errText(e)); renderLetter(); return; }
        cmStamp = null; askReply(day);
    }
    // 오늘의 질문 댓글 · 편지 답글: 꾹 눌러서 고치기 · 지우기
    function cmList(d, kind, day) {
        if (kind === 'qna') { var e = (d.qna || {})[day]; return e ? (e.comments = e.comments || []) : null; }
        var lt = (d.letters || {})[day]; return lt ? (lt.replies = lt.replies || []) : null;
    }
    function cmRender(kind) { if (kind === 'qna') renderQna(); else renderLetters(); }
    function cmMenu(kind, day, id) {
        var list = cmList(S.chat, kind, day), c = list && list.filter(function (x) { return x.id === id; })[0];
        if (!c) return;
        var save = function (fn, msg) {
            Core.modifyJSON(CHAT, EMPTY(), function (d) { var l = cmList(d, kind, day); if (l) fn(l); }, msg)
                .then(function (d) { adopt(d); cmRender(kind); }).catch(function (e) { toast('저장 못 했어요: ' + errText(e), 3500); });
        };
        var what = kind === 'qna' ? '댓글' : '답글';
        sheet(c.stamp && !c.text ? '스탬프 · ' + (c.stamp.mean || '') : String(c.text || '').replace(/\[\[\s*해석[^\]]*\]\]/g, '').trim(), [
            c.text ? { label: '✎ 고치기', fn: async function () {
                var v = c.from === 'ai' ? await trEdit(what + ' 고치기', c.text) : await editBox(what + ' 고치기', c.text);
                if (v == null) return;
                v = String(v).trim();
                if (!v && !c.stamp) { toast('내용이 비었어요'); return; }
                save(function (l) { l.forEach(function (x) { if (x.id === id) { x.text = v; x.edited = stamp(); } }); }, what + ' 고치기');
            } } : null,
            { label: '✕ 삭제', fn: async function () {
                if (!(await confirmBox('이 ' + what + '을 지울까요?', '삭제'))) return;
                save(function (l) { var i = l.findIndex(function (x) { return x.id === id; }); if (i >= 0) l.splice(i, 1); }, what + ' 삭제');
            } }
        ].filter(Boolean));
    }

    // 문단마다 일본어 · 한국어(해석)를 나란히 고치는 창 → 고친 글 (취소면 null)
    async function trEdit(title, body) {
        var ps = splitTr(body), dual = ps.some(function (p) { return p.ko != null; }) || /[\u3040-\u30ff]/.test(body);   // 해석이 빠진 일본어 글도 한국어 칸을 띄움
        var html = '<div class="f-t">' + esc(title) + '</div>' + (dual ? '<div class="hint">문단마다 위는 일본어(원문), 아래는 한국어(해석)예요.</div>' : '') +
            ps.map(function (p, i) {
                return '<div class="le-p">' + (dual ? '<div class="hint">' + (i + 1) + '번째 문단</div>' : '') +
                    '<textarea class="in sm" data-lja="' + i + '">' + esc(p.ja || '') + '</textarea>' +
                    (dual ? '<textarea class="in sm le-ko" data-lko="' + i + '" placeholder="한국어 해석">' + esc(p.ko || '') + '</textarea>' : '') + '</div>';
            }).join('');
        var v = await modal(html, [{ label: '취소', value: null }, { label: '저장', cls: 'main', value: function (m) {
            return ps.map(function (p, i) {
                var ja = $('[data-lja="' + i + '"]', m).value.trim(), k = $('[data-lko="' + i + '"]', m);
                var ko = k ? k.value.replace(/\]\]/g, ']').trim() : '';
                return !ja ? '' : ja + (ko ? '\n[[해석: ' + ko + ']]' : '');
            }).filter(Boolean).join('\n\n');
        } }]);
        return v;
    }
    async function editLetter(day) {
        var lt = S.chat.letters[day]; if (!lt) return;
        var v = await trEdit('편지 고치기', lt.body);
        if (v == null) return;
        if (!v.trim()) { toast('내용이 비었어요'); return; }
        try {
            adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) { var x = (d.letters || {})[day]; if (x) { x.body = v; x.edited = stamp(); } }, '편지 고치기'));
            renderLetters(); toast('편지를 고쳤어요');
        } catch (e) { toast('저장 못 했어요: ' + errText(e), 3500); }
    }
    function letterMenu(day) {
        var lt = S.chat.letters[day]; if (!lt) return;
        sheet(dayLabel(day) + ' 편지', [
            { label: '↻ 다시 쓰기', fn: async function () { if (await confirmBox('이 편지를 새로 받을까요? 지금 편지와 답장은 사라져요.', '다시 쓰기')) { S.letterOpen = day; askLetter(day, true); } } },
            { label: '✎ 고치기', fn: function () { editLetter(day); } },
            { label: '⎘ 복사', fn: function () { copy(letterPlain(lt.body)); } },
            { label: '✕ 삭제', fn: async function () {
                if (!(await confirmBox('이 편지를 지울까요?', '삭제'))) return;
                try {
                    adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) { delete (d.letters || {})[day]; }, '편지 삭제'));
                    S.letterOpen = null; renderLetters();
                } catch (e) { toast(errText(e)); }
            } }
        ]);
    }

    // ---------------------------------------------------------------- 설정
    var PROMPTS = [
        ['character', '캐릭터 프롬프트', '성격·관계·말투·배경 등 전부 통째로', '', true],
        ['user', '나에 대해', '{ai}이(가) 알아야 할 내 정보 (선택)', ''],
        ['examples', '말투 예시', '이런 식으로 말해 줬으면 하는 예시 (선택)', ''],
        ['rules', '절대 규칙', '절대 하면 안 되는 것 (선택)', ''],
        ['chat', '메시지 쓰는 법', '비우면 기본 문장', '짧은 말풍선 1~3개. 메신저처럼 자연스럽게.'],
        ['letter', '편지 쓰는 법', '비우면 기본 문장', '손편지. 500~900자. 오늘 나눈 이야기를 떠올리며.'],
        ['reply', '답글 쓰는 법', '편지에 단 내 답장에 대한 답글', '짧은 추신. 2~5문장.'],
        ['photo', '사진 규칙', '사진 보내는 척을 아예 끄려면: 사진은 보내지 마.', '아주 가끔, 상황에 어울릴 때만 말풍선 하나를 통째로 (사진: 설명) 형식으로.']
    ];
    var PAGES = {
        profile: ['프로필'], theme: ['테마 · 글씨'], stamps: ['스탬프'], notify: ['알림'], prompt: ['프롬프트'],
        ai: ['AI'], memory: ['기억'], cast: ['등장인물'], archive: ['보관함'], device: ['이 기기']
    };
    var MENU = [['꾸미기', ['theme', 'stamps', 'notify']], ['쿄헤이', ['prompt', 'ai', 'memory', 'cast']], ['대화 · 기기', ['archive', 'device']]];
    function dirtyKeys() {
        var keys = [];
        (function walk(a, b, pre) {
            var ks = {}; Object.keys(a || {}).concat(Object.keys(b || {})).forEach(function (k) { ks[k] = 1; });
            Object.keys(ks).forEach(function (k) {
                var x = (a || {})[k], y = (b || {})[k], p = pre + k;
                if (x && y && typeof x === 'object' && typeof y === 'object' && !Array.isArray(x)) walk(x, y, p + '.');
                else if (JSON.stringify(x == null ? '' : x) !== JSON.stringify(y == null ? '' : y)) keys.push(p);
            });
        })(S.draft, S.conf, '');
        return keys;
    }
    function updateSavebar() { $('#savebar').classList.toggle('hidden', !(S.tab === 'settings' && dirtyKeys().length)); }
    async function saveConf() {
        var keys = dirtyKeys(); if (!keys.length) return;
        if (keys.indexOf('ai_status') >= 0) { S.draft.ai_status_at = stamp(); keys.push('ai_status_at'); }   // 내가 쓴 상태 메시지가 쿄헤이 것보다 나중
        var btn = $('#btn-save'); btn.disabled = true;
        var oldName = String(S.conf.user_name || '').trim(), newName = String(S.draft.user_name || '').trim();
        try {
            var d = await Core.modifyJSON(CONF, {}, function (d) { keys.forEach(function (k) { setp(d, k, clone(getp(S.draft, k))); }); }, '설정');
            S.conf = d; S.draft = clone(d); toast('저장했어요 ♡');
            renderTop(); renderSettings();
            if (oldName && newName && oldName !== newName) await renameUser(oldName, newName).catch(function (e) { toast('예전 대화 속 이름은 못 바꿨어요: ' + errText(e), 3500); });
        } catch (e) { toast('저장 못 했어요: ' + errText(e), 3500); }
        btn.disabled = false; updateSavebar();
    }

    // ---------------------------------------------------------------- 내 이름 바꾸기: 쿄헤이가 쓴 글 속 옛 이름 → 새 이름 (조사도 맞게)
    // [받침 있을 때, 없을 때] — 긴 것부터
    var JOSA = [['이라고', '라고'], ['이라서', '라서'], ['이니까', '니까'], ['이지만', '지만'], ['이에요', '예요'], ['이었', '였'], ['이랑', '랑'],
        ['으로', '로'], ['이여', '여'], ['이면', '면'], ['이든', '든'], ['이나', '나'], ['이', '가'], ['은', '는'], ['을', '를'], ['과', '와'], ['아', '야']];
    var KEEP = ['한테', '에게', '에겐', '께', '씨', '짱', '쨩', '처럼', '보다', '까지', '부터', '하고', '만', '도', '의', '에', '님', '상', '군'];
    function batchim(name) { var c = name.charCodeAt(name.length - 1) - 0xAC00; return c >= 0 && c < 11172 ? c % 28 : 0; }
    function starts(rest, list) { return list.filter(function (w) { return rest.indexOf(w) === 0; }).sort(function (a, b) { return b.length - a.length; })[0]; }
    function renameIn(text, oldN, newN) {
        if (!text || typeof text !== 'string' || text.indexOf(oldN) < 0) return text;
        var oB = batchim(oldN) > 0, nB = batchim(newN), out = '', i = 0, j;
        var isH = function (ch) { return /[가-힣]/.test(ch || ''); };
        var form = function (pair) { return nB ? (nB === 8 && pair[0] === '으로' ? '로' : pair[0]) : pair[1]; };
        while ((j = text.indexOf(oldN, i)) >= 0) {
            out += text.slice(i, j); i = j + oldN.length;
            if (isH(text[j - 1])) { out += oldN; continue; }              // 에세이 같은 다른 낱말 안
            var rest = text.slice(i), all = JOSA.map(function (p) { return p[0]; }).concat(JOSA.map(function (p) { return p[1]; })), w, pair;
            if (oB && rest[0] === '이' && (w = starts(rest.slice(1), JOSA.map(function (p) { return p[1]; })))) {   // 지민이가 (부르는 '이' + 조사)
                pair = JOSA.find(function (p) { return p[1] === w; }); out += newN + form(pair); i += 1 + w.length; continue;
            }
            if (oB && rest[0] === '이' && (w = starts(rest.slice(1), KEEP))) { out += newN + (nB ? '이' : '') + w; i += 1 + w.length; continue; }
            if ((w = starts(rest, all))) {
                pair = JOSA.find(function (p) { return p[0] === w || p[1] === w; }); out += newN + form(pair); i += w.length; continue;
            }
            if ((w = starts(rest, KEEP)) || !isH(rest[0])) { out += newN; continue; }
            out += oldN;                                                  // 세이브 같은 다른 낱말
        }
        return out + text.slice(i);
    }
    function renameRows(rows, o, n) {
        var hit = 0;
        (rows || []).forEach(function (r) {
            if (r.from !== 'ai') return;
            ['text', 'tr'].forEach(function (k) { var v = renameIn(r[k], o, n); if (v !== r[k]) { r[k] = v; hit++; } });
        });
        return hit;
    }
    async function renameUser(o, n) {
        toast('쿄헤이가 쓴 글 속 이름을 바꾸는 중…', 4000);
        var d = await Core.modifyJSON(CHAT, EMPTY(), function (d) {
            renameRows(d.chat, o, n);
            Object.keys(d.letters || {}).forEach(function (k) {
                var lt = d.letters[k]; lt.body = renameIn(lt.body, o, n); renameRows(lt.replies, o, n);
            });
            if (d.memory) d.memory.summary = renameIn(d.memory.summary, o, n);
        }, '이름 바꾸기');
        adopt(d); renderChat(); if (S.tab === 'letter') renderLetters();
        var files = [];
        try { files = await Core.api('/contents/data/archive?ref=main'); } catch (e) {}
        for (var f of files || []) {
            if (!/^chat-\d{4}-\d{2}\.json$/.test(f.name)) continue;
            await Core.modifyJSON('data/archive/' + f.name, { chat: [] }, function (a) { renameRows(a.chat, o, n); }, '이름 바꾸기');
        }
        toast('예전 대화 속 이름도 「' + n + '」(으)로 바꿨어요 ♡', 3000);
    }

    function field(k, label, opts) {
        opts = opts || {};
        var v = getp(S.draft, k), id = 'f-' + k.replace(/\./g, '-');
        if (opts.type === 'lines') v = (v || []).join('\n');
        if (opts.type === 'bool') return '<label class="switch"><span>' + esc(label) + (opts.hint ? '<br><small class="hint">' + esc(opts.hint) + '</small>' : '') + '</span><input type="checkbox" data-k="' + k + '" data-type="bool"' + (v ? ' checked' : '') + '></label>';
        var input;
        if (opts.type === 'select') input = '<select id="' + id + '" data-k="' + k + '">' + opts.options.map(function (o) { return '<option value="' + o[0] + '"' + (String(v || opts.def) === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';
        else if (opts.type === 'text' || opts.type === 'lines') input = '<textarea class="in ' + (opts.big ? 'big' : '') + '" id="' + id + '" data-k="' + k + '" data-type="' + (opts.type || '') + '" placeholder="' + esc(opts.ph || '') + '">' + esc(v || '') + '</textarea>' + (opts.count ? '<div class="count" data-count="' + k + '">' + String(v || '').length + '자</div>' : '');
        else input = '<input id="' + id + '" type="' + (opts.type === 'number' ? 'number' : 'text') + '" data-k="' + k + '" data-type="' + (opts.type || '') + '" value="' + esc(v == null ? '' : v) + '" placeholder="' + esc(opts.ph || '') + '"' + (opts.step ? ' step="' + opts.step + '" inputmode="decimal"' : opts.type === 'number' ? ' inputmode="numeric"' : '') + '>';
        return '<label class="f" for="' + id + '"><span>' + esc(label) + '</span>' + (opts.hint ? '<div class="hint">' + opts.hint + '</div>' : '') + input + '</label>';
    }
    function bindFields(root) {
        $$('[data-k]', root).forEach(function (el) {
            var ev = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
            if (el.tagName === 'TEXTAREA') autoGrow(el);
            el.addEventListener(ev, function () {
                var t = el.dataset.type, v;
                if (t === 'bool') v = el.checked;
                else if (t === 'lines') v = el.value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
                else if (t === 'number') v = el.value === '' ? '' : +el.value;
                else v = el.value;
                setp(S.draft, el.dataset.k, v);
                if (el.tagName === 'TEXTAREA') autoGrow(el);
                var c = $('[data-count="' + el.dataset.k + '"]', root); if (c) c.textContent = el.value.length + '자';
                updateSavebar();
            });
        });
    }

    var lastSetPage = null;
    function renderSettings() {
        var box = $('#settings'), page = S.setPage;
        if (page !== lastSetPage) play(box, page && !lastSetPage ? 'push-in' : !page && lastSetPage ? 'pop-in' : 'fade-in');
        lastSetPage = page;
        $('#set-back').classList.toggle('hidden', !page);
        $('#set-title').textContent = page ? PAGES[page][0] : '설정';
        box.scrollTop = 0;
        if (!page) {
            box.innerHTML = '<button type="button" class="prow" data-page="profile">' + avatarHTML('mid') + '<span class="pn"><b>' + esc(aiName()) + '</b><small>' +
                esc(aiStatus() || '프로필 꾸미기') + '</small></span><span class="mc">' + ico('chev') + '</span></button>' +
                MENU.map(function (g) {
                    return '<div class="menu-h">' + esc(g[0]) + '</div><div class="menu">' + g[1].map(function (k) {
                        return '<button type="button" data-page="' + k + '"><span class="mi">' + ico(k) + '</span><span class="ml">' + esc(PAGES[k][0]) + '</span><span class="mc">' + ico('chev') + '</span></button>';
                    }).join('') + '</div>';
                }).join('');
            loadPics(box);
            return;
        }
        var fn = { profile: pageProfile, theme: pageTheme, stamps: pageStamps, notify: pageNotify, prompt: pagePrompt, ai: pageAI, memory: pageMemory, cast: pageCast, archive: pageArchive, device: pageDevice }[page];
        var ret = fn(box);
        loadPics(box);
        return ret;
    }

    function pageProfile(box) {
        box.innerHTML = '<div class="profile-card">' + avatarHTML('big') + '<div class="btns" style="justify-content:center">' +
            '<button type="button" class="btn small" id="btn-av">프사 바꾸기</button>' + (S.draft.ai_photo ? '<button type="button" class="btn small" id="btn-av-del">프사 지우기</button>' : '') +
            '<input type="file" id="file-av" accept="image/*" hidden></div></div>' +
            '<div class="box"><span class="box-t">통화 배경 사진</span><div class="cbg-row"><span class="cbg-pv">' +
            (S.draft.call_photo ? '<img alt="" ' + (picURL[S.draft.call_photo] ? 'src="' + picURL[S.draft.call_photo] + '"' : 'data-src="' + esc(S.draft.call_photo) + '"') + '>' : '<small>없음</small>') + '</span>' +
            '<div class="cbg-t"><div class="hint">전화가 오거나 걸 때 화면 가득 선명하게 떠요. 통화가 이어지면 흐려져요.' + (S.draft.call_photo ? '' : ' 안 올리면 프사를 흐리게 깔아요.') + '</div><div class="btns">' +
            '<button type="button" class="btn small" id="btn-cbg">' + (S.draft.call_photo ? '사진 바꾸기' : '사진 올리기') + '</button>' +
            (S.draft.call_photo ? '<button type="button" class="btn small" id="btn-cbg-del">지우기</button>' : '') +
            '<input type="file" id="file-cbg" accept="image/*" hidden></div></div></div></div>' +
            '<div class="box"><span class="box-t">프로필</span>' +
            field('ai_name', '이름 (화면·대화에 쓰는 이름)', { ph: '쿄헤이' }) +
            field('ai_full', '전체 이름 (프로필에 작게)', { ph: '사쿠라바 쿄헤이 · 桜庭 恭平' }) +
            field('ai_status', '상태 메시지', { ph: '예) 오늘도 연습 끝 ⚾', hint: (S.chat.status || {}).text && aiStatus() === S.chat.status.text ? '지금 보이는 건 ' + esc(aiName()) + '의 상태 「' + esc(S.chat.status.text) + '」 · 여기에 쓰고 저장하면 내 것으로 바뀌어요' : esc(aiName()) + '도 기분 따라 직접 바꿔요' }) +
            field('user_name', '나를 부르는 이름', { ph: '세이' }) +
            field('timezone', '시간대', { ph: 'Asia/Seoul', hint: '이 기기의 시간대와 같아야 해요' }) + '</div>';
        bindFields(box);
        if (S.draft.ai_photo && S.draft.ai_photo !== S.conf.ai_photo) $('.profile-card .av', box).innerHTML = '<img alt="" data-src="' + esc(S.draft.ai_photo) + '">';
        $('#btn-av').onclick = function () { $('#file-av').click(); };
        $('#file-av').onchange = async function (e) {
            var f = e.target.files[0]; e.target.value = ''; if (!f) return;
            toast('올리는 중…', 6000);
            try { var r = await Core.uploadImage(f, 'profile'); picURL[r.path] = r.url; S.draft.ai_photo = r.path; renderSettings(); updateSavebar(); toast('아래 저장을 눌러 주세요'); }
            catch (err) { toast(errText(err)); }
        };
        var del = $('#btn-av-del'); if (del) del.onclick = function () { S.draft.ai_photo = ''; renderSettings(); updateSavebar(); };
        $('#btn-cbg').onclick = function () { $('#file-cbg').click(); };
        $('#file-cbg').onchange = async function (e) {
            var f = e.target.files[0]; e.target.value = ''; if (!f) return;
            toast('올리는 중…', 6000);
            try { var r = await Core.uploadImage(f, 'profile'); picURL[r.path] = r.url; S.draft.call_photo = r.path; renderSettings(); updateSavebar(); toast('아래 저장을 눌러 주세요'); }
            catch (err) { toast(errText(err)); }
        };
        var cdel = $('#btn-cbg-del'); if (cdel) cdel.onclick = function () { S.draft.call_photo = ''; renderSettings(); updateSavebar(); };
    }

    function pagePrompt(box) {
        box.innerHTML = '<div class="hint">칸 어디서든 <code>{ai}</code> <code>{user}</code>라고 쓰면 이름으로 바뀌어요. <code>{user}이(가)</code>처럼 쓰면 조사도 받침에 맞게 바뀌어요.</div>' +
            PROMPTS.map(function (p) {
                return '<div class="box"><span class="box-t">' + esc(p[1]) + '</span>' + field('prompt.' + p[0], '', { type: 'text', big: p[4], count: true, ph: p[3], hint: esc(p[2]) }) + '</div>';
            }).join('');
        bindFields(box);
    }

    // ---------------------------------------------------------------- 오늘 AI 사용량 (data/usage.json · Actions 가 AI 부를 때마다 적음)
    //   { day: 미국 서부 날짜, keys: { 'GEMINI_API_KEY': { p, models: { 모델: { n, stop: { at, why: 'day'|'min'|'' } | null } } } }, at }
    var USAGE = 'data/usage.json';
    function pacific(d) {        // 무료 한도는 미국 서부 자정에 초기화
        var o = {};
        new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
            .formatToParts(d || new Date()).forEach(function (p) { o[p.type] = p.value; });
        return { day: o.year + '-' + o.month + '-' + o.day, sec: (+o.hour % 24) * 3600 + +o.minute * 60 + +o.second };
    }
    function resetLabel() {
        var p = pacific(), at = stamp(new Date(Date.now() + (86400 - p.sec) * 1000)), left = Math.round((86400 - p.sec) / 60);
        return timeLabel(at) + ' (' + (left >= 60 ? Math.floor(left / 60) + '시간 ' : '') + (left % 60) + '분 뒤)';
    }
    function keyLabel(k) {
        var m = /^(GEMINI|VERTEX)_API_KEY(?:_(\d))?$/.exec(k);
        return m ? (m[1] === 'VERTEX' ? 'Vertex' : 'AI Studio') + ' ' + (m[2] || 1) + '번 키' : k;
    }
    function usageHTML(u) {
        var today = u && u.day === pacific().day, keys = today ? Object.keys(u.keys || {}) : [];
        var order = function (k) { return (/^VERTEX/.test(k) ? 0 : 10) + (+(/_(\d)$/.exec(k) || [0, 1])[1]); };
        keys.sort(function (a, b) { return order(a) - order(b); });
        var total = 0, totalNo = 0;
        var rows = keys.map(function (k) {
            var ms = u.keys[k].models || {}, names = Object.keys(ms), n = 0, no = 0, worst = '';
            var lines = names.map(function (m) {
                var x = ms[m] || {}, st = x.stop, tag;
                n += x.n || 0; no += x.no || 0;
                var soft = st && (st.why === 'min' || st.why === 'busy');
                if (!st) tag = '<span class="us-ok">🟢 사용 중</span>';
                else if (soft) tag = '<span class="us-min">🟡 ' + (st.why === 'busy' ? '붐빔' : '잠깐 막힘') + ' ' + esc(timeLabel(st.at)) + '</span>';
                else tag = '<span class="us-stop">' + (st.why === 'day' ? '🔴 오늘 끝' : st.why === 'free' ? '💳 무료 불가' : '⛔ 막힘') + ' ' + esc(timeLabel(st.at)) + '</span>';
                if (st && (!soft || !worst)) worst = soft ? 'min' : 'stop';
                return '<div class="us-m"><span class="us-name">' + esc(m) + '</span><b>' + (x.n || 0) + '번' + (x.no ? '<small class="us-no">거절 ' + x.no + '</small>' : '') + '</b>' + tag + '</div>';
            }).join('');
            total += n; totalNo += no;
            return '<div class="us-key' + (worst ? ' ' + worst : '') + '"><div class="us-kh"><b>' + esc(keyLabel(k)) + '</b><small>' + n + '번' + (no ? ' · 거절 ' + no : '') + '</small></div>' + lines + '</div>';
        }).join('');
        return '<div class="us-sum"><b>' + (total ? '오늘 ' + total + '번 불렀어요' : '오늘은 아직 안 불렀어요') + (totalNo ? '<small class="us-no">거절 ' + totalNo + '번</small>' : '') + '</b><small>다음 초기화 ' + esc(resetLabel()) + '</small></div>' + rows +
            '<div class="hint">우리 앱이 직접 센 숫자라 구글 쪽 숫자와 조금 다를 수 있어요.<br>거절 = 구글이 받아 주지 않은 횟수 (붐빔도 하루 한도에 같이 들어가요. 붐빈 키는 30분 동안 뒤로 미뤄요)<br>🔴 오늘 끝 = 구글이 하루 한도가 찼다고 알려 줌<br>🟡 잠깐 막힘 = 1분 한도라 조금 뒤 풀려요<br>🟡 붐빔 = 구글 서버에 사람이 많아서 잠깐 거절 (몇 분 뒤 다시)<br>💳 무료 불가 = 무료 키로는 못 쓰는 모델 (오늘은 건너뛰어요)<br>⛔ 막힘 = 구글이 이유를 안 알려 줌<br>한 번 성공하면 다시 🟢로 바뀌어요.</div>';
    }
    async function loadUsage(box) {
        var el = $('#usage', box); if (!el) return;
        try {
            var u = (await Core.readJSON(USAGE, null)).data;
            if (el.isConnected) el.innerHTML = usageHTML(u);
        } catch (e) { if (el.isConnected) el.innerHTML = '<div class="hint">사용량을 못 읽었어요 (' + esc(errText(e)) + ')</div>'; }
    }

    function pageAI(box) {
        var think = [['off', '끄기'], ['low', '낮음'], ['medium', '보통'], ['high', '높음']];
        box.innerHTML = '<div class="box"><span class="box-t">오늘 사용량</span><div id="usage"><div class="hint">불러오는 중…</div></div></div>' +
            '<div class="box"><span class="box-t">대화 상황</span>' +
            field('scene', '쿄헤이랑 어디서 말하는 느낌일까요?', { type: 'select', def: 'mix', options: [
                ['mix', '알아서 섞기 — 같이 있으면 옆에서, 떨어져 있으면 메신저로'],
                ['together', '같이 있음 — 늘 옆에서 말하듯이'],
                ['messenger', '메신저 — 떨어져서 연락하는 사이']],
                hint: '알아서 섞기는 대화 흐름(나 집 왔어, 학교야 같은 말)을 보고 쿄헤이가 정해요.' }) +
            field('ja', '일본어는 얼마나 쓸까요?', { type: 'select', def: 'all', options: [
                ['all', '전부 일본어 — 말풍선마다 한국어 해석을 따로 받아요'],
                ['half', '반반 — 짧은 말·리액션은 일본어, 긴 얘기는 한국어'],
                ['some', '감정 표현만 — 부끄러운 말만 일본어']],
                hint: '채팅방 ☰ → 자막 전환으로 「가」(해석만) / 「あ」(원문 + 해석)를 바꿔 볼 수 있어요.' }) + '</div>' +
            '<div class="box"><span class="box-t">연결</span>' +
            field('provider', '어디로 AI를 부를까요?', { type: 'select', def: 'both', options: [['vertex', 'Vertex AI (익스프레스 모드 키)'], ['aistudio', 'Google AI Studio (Gemini API 키)'], ['both', '둘 다 — Vertex 먼저, 막히면 AI Studio']],
                hint: 'Vertex 키는 Secret <code>VERTEX_API_KEY</code>, AI Studio 키는 <code>GEMINI_API_KEY</code>에 넣어요. 키는 사이트에 절대 저장되지 않아요.' }) + '</div>' +
            '<div class="box"><span class="box-t">모델</span><div class="hint">한 줄에 하나, 위에서부터 시도해요. 이름이 틀리거나 한도가 차면 다음 줄로. AI Studio 모델 목록(또는 Vertex Model Garden)에서 이름을 복사해 넣으세요.</div>' +
            field('models.main', '편지용', { type: 'lines', ph: '예) 편지에 쓸 큰 모델 이름' }) +
            field('models.light', '메시지·답글·기억용', { type: 'lines', ph: '예) 메시지에 쓸 빠른 모델 이름' }) + '</div>' +
            '<div class="box"><span class="box-t">생각 단계</span><div class="hint">높을수록 깊지만 느리고 무료 한도를 빨리 써요.</div>' +
            field('think.chat', '메시지', { type: 'select', def: 'high', options: think }) + field('think.letter', '편지', { type: 'select', def: 'high', options: think }) + '</div>' +
            '<div class="box"><span class="box-t">답장</span>' +
            field('temperature', '창의성 (0~2)', { type: 'number', step: '0.05', ph: '0.95' }) +
            field('max_bubbles', '말풍선 최대 개수 (1~8)', { type: 'number', ph: '4' }) +
            field('one_sentence', '말풍선 하나에 한 문장씩', { type: 'bool' }) +
            field('max_chat_replies_per_day', '하루 답장 한도', { type: 'number', ph: '60' }) +
            field('max_letter_replies', '편지 하나에 답글 한도', { type: 'number', ph: '5' }) +
            field('max_note_replies', '노트 하나에 댓글 한도', { type: 'number', ph: '5' }) + '</div>' +
            '<div class="box"><span class="box-t">기억 · 읽을 대화</span>' +
            field('memory_every', '기억 정리 주기 (메시지 N개마다)', { type: 'number', ph: '40' }) +
            field('memory_chars', '기억 길이 (자)', { type: 'number', ph: '600' }) +
            field('history', '읽을 대화: 최근 N개', { type: 'number', ph: '30' }) +
            field('history_days', '읽을 대화: 최근 N일', { type: 'number', step: '0.5', ph: '3' }) + '</div>';
        bindFields(box);
        loadUsage(box);
    }

    // 등장인물 카드 (설정 → 등장인물) — 피드에서 선수들을 연기할 때만 읽음. 나중에 단톡방에서도 그대로 씀
    var CAST_FIELDS = [['name', '이름 (한국어)', '', 40], ['ja', '일본어 이름', '', 40], ['rel', '쿄헤이와의 관계', '예) 같은 팀 동기, 룸메이트', 200],
        ['persona', '성격', '한두 줄이면 충분해요', 400], ['speech', '말투', '반말/존댓말, 1인칭, 자주 쓰는 말 등', 400], ['examples', '예시 대사', '2~3개 (캐붕 막는 데 제일 효과가 커요!)', 600]];
    function pageCast(box) {
        var cs = castList();
        box.innerHTML = '<div class="hint">피드에 나오는 선수들이에요. 여기 적힌 내용만 보고 연기해서, 말투랑 예시 대사를 자세히 적을수록 캐릭터가 안 무너져요. ' +
            esc(shortAi()) + '는 프롬프트 설정을 그대로 써요.</div>' +
            '<div class="box">' + (cs.length ? cs.map(function (c) {
                return '<button type="button" class="cast-it" data-cast="' + esc(c.id) + '"><b>' + esc(c.name || c.ja) + '</b>' + (c.ja && c.name ? '<small>' + esc(c.ja) + '</small>' : '') +
                    '<span>' + esc(c.rel || c.persona || '') + '</span></button>';
            }).join('') : '<div class="hint">아직 없어요</div>') + '</div>' +
            (cs.length < 8 ? '<div class="btns"><button type="button" class="btn main" id="cast-add">＋ 등장인물 추가</button></div>' : '');
        $$('[data-cast]', box).forEach(function (b) { b.onclick = function () { editCast(b.dataset.cast); }; });
        if ($('#cast-add', box)) $('#cast-add', box).onclick = function () { editCast(null); };
    }
    async function editCast(id) {
        var c = id ? castList().filter(function (x) { return x.id === id; })[0] || {} : {};
        var btns = [{ label: '취소', value: null }];
        if (id) btns.push({ label: '지우기', cls: 'danger', value: 'del' });
        btns.push({ label: '저장', cls: 'main', value: function (m) { var o = {}; CAST_FIELDS.forEach(function (f) { o[f[0]] = $('[data-cf="' + f[0] + '"]', m).value.trim(); }); return o; } });
        var v = await modal('<div class="f-t">' + (id ? '등장인물 고치기' : '새 등장인물') + '</div>' + CAST_FIELDS.map(function (f) {
            var big = f[3] > 100;
            return '<div class="hint" style="margin-top:8px">' + esc(f[1]) + '</div>' + (big ? '<textarea class="in sm" data-cf="' + f[0] + '" maxlength="' + f[3] + '" placeholder="' + esc(f[2]) + '">' + esc(c[f[0]] || '') + '</textarea>' :
                '<input type="text" class="in" data-cf="' + f[0] + '" maxlength="' + f[3] + '" placeholder="' + esc(f[2]) + '" value="' + esc(c[f[0]] || '') + '">');
        }).join(''), btns);
        if (!v) return;
        if (v === 'del' && !(await confirmBox('이 등장인물을 지울까요? 피드에 쓴 글은 남아요.', '지우기'))) return;
        if (v !== 'del' && !v.name && !v.ja) { toast('이름을 써 주세요'); return; }
        var nid = id || uid('c');
        try {
            var d = await Core.modifyJSON(CONF, {}, function (x) {
                var list = (x.cast || []).filter(function (y) { return y && y.id; });
                if (v === 'del') list = list.filter(function (y) { return y.id !== nid; });
                else { var cur = list.filter(function (y) { return y.id === nid; })[0]; if (!cur) { cur = { id: nid }; list.push(cur); } CAST_FIELDS.forEach(function (f) { cur[f[0]] = v[f[0]]; }); }
                x.cast = list;
            }, '등장인물');
            S.conf = d; S.draft.cast = clone(d.cast); toast(v === 'del' ? '지웠어요' : '저장했어요 ♡'); renderSettings(); updateSavebar();
        } catch (e) { toast('저장 못 했어요: ' + errText(e), 3500); }
    }
    function pageMemory(box) {
        var m = S.chat.memory || {}, upto = m.upto || '';
        var since = (S.chat.chat || []).filter(function (r) { return r.at > upto && (r.from === 'ai' || stripOOC(r.text) || r.img || r.stamp); }).length;
        var left = Math.max(0, +conf('memory_every') - since);
        var logs = (S.chat.memory_log || []).slice().reverse();
        box.innerHTML = '<div class="box"><span class="box-t">📌 절대 기억</span><div class="hint">기념일·생일·약속·좋아하는 것처럼 절대 잊으면 안 되는 걸 적어 두세요. ' + esc(aiName()) +
            '이(가) 답장·선톡·편지·댓글·일기·피드를 쓸 때 매번 읽어요. 자동 정리가 절대 건드리지 않아요. (1000자까지)</div>' +
            '<textarea class="in big" id="memfix-in" maxlength="1000" placeholder="예) 우리 사귄 날: 3월 14일&#10;세이 생일: 8월 2일&#10;세이는 오이를 싫어함">' + esc(S.chat.memory_fixed || '') + '</textarea>' +
            '<div class="memfix-n hint" id="memfix-n"></div>' +
            '<div class="btns"><button type="button" class="btn main" id="btn-memfix-save">절대 기억 저장</button></div></div>' +
            '<div class="box"><span class="box-t">지금 기억</span><div class="hint">' + esc(aiName()) + '이(가) 대화할 때 참고하는 기억이에요. 직접 고쳐도 돼요. 다음 정리까지 메시지 ' + left + '개.' +
            (m.at ? '<br>마지막 정리: ' + dayLabel(m.at) + ' ' + timeLabel(m.at) + (m.edited ? ' · 직접 고침' : '') : '') + '</div>' +
            '<textarea class="in big" id="mem-in" placeholder="(아직 없음)">' + esc(m.summary || '') + '</textarea>' +
            '<div class="btns"><button type="button" class="btn main" id="btn-mem-save">기억 저장</button><button type="button" class="btn" id="btn-mem-run">' +
            (S.memBusy ? '정리 중…' : '지금 다시 정리') + '</button></div></div>' +
            '<div class="box memlog"><span class="box-t">지난 기억</span>' + (logs.length ? logs.map(function (x) {
                return '<details><summary>' + (x.at ? dayLabel(x.at) + ' ' + timeLabel(x.at) : '예전 기억') + '</summary><pre>' + esc(x.summary) + '</pre></details>';
            }).join('') : '<div class="hint">아직 없어요</div>') + '</div>';
        var ta = $('#mem-in'); autoGrow(ta); ta.oninput = function () { autoGrow(ta); };
        var fx = $('#memfix-in'), fxn = function () { autoGrow(fx); $('#memfix-n').textContent = fx.value.length + ' / 1000자'; };
        fxn(); fx.oninput = fxn;
        $('#btn-memfix-save').onclick = async function () {
            var v = fx.value.slice(0, 1000).trim();
            try {
                adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) { d.memory_fixed = v; }, '절대 기억 수정'));
                toast('절대 기억을 저장했어요 📌');
            } catch (e) { toast('저장 못 했어요: ' + errText(e), 3500); }
        };
        $('#btn-mem-save').onclick = async function () {
            var v = ta.value;
            try {
                adopt(await Core.modifyJSON(CHAT, EMPTY(), function (d) { d.memory = Object.assign({}, d.memory || {}, { summary: v, edited: true }); }, '기억 수정'));
                toast('기억을 저장했어요');
            } catch (e) { toast(errText(e)); }
        };
        $('#btn-mem-run').onclick = async function () {
            if (S.memBusy) return;
            S.memBusy = true; renderSettings();
            var old = S.chat.updated_at;
            try {
                var res = await Core.runAI('memory');
                if (res === 'success') { adopt(await Core.reloadUntilChanged(CHAT, EMPTY(), old)); toast('기억을 다시 정리했어요'); }
                else toast('정리를 못 했어요. Actions 기록을 확인해 주세요', 4000);
            } catch (e) { toast(errText(e)); }
            S.memBusy = false; if (S.setPage === 'memory') renderSettings();
        };
    }

    async function pageArchive(box) {
        box.innerHTML = '<div class="wait">불러오는 중…</div>';
        var files = [];
        try { files = (await Core.api('/contents/data/archive?ref=main')) || []; }
        catch (e) { if (e.status !== 404) { box.innerHTML = '<div class="empty">' + esc(errText(e)) + '</div>'; return; } }
        var months = files.map(function (f) { return f.name; }).filter(function (n) { return /^chat-\d{4}-\d{2}\.json$/.test(n); }).sort().reverse();
        box.innerHTML = '<div class="hint">지난달까지의 대화가 달마다 보관돼요 (읽기 전용).</div>' + (months.length ? '<div class="menu">' + months.map(function (n) {
            var ym = n.slice(5, 12);
            return '<button type="button" data-month="' + esc(n) + '"><span class="mi">' + ico('book') + '</span><span class="ml">' + ym.slice(0, 4) + '년 ' + (+ym.slice(5)) + '월</span><span class="mc">' + ico('chev') + '</span></button>';
        }).join('') + '</div>' : '<div class="empty">아직 보관된 달이 없어요</div>');
        box.onclick = async function (e) {
            var b = e.target.closest('[data-month]'); if (!b) return;
            try {
                var r = await Core.readJSON('data/archive/' + b.dataset.month, { chat: [] });
                var o = overlay(b.dataset.month.slice(5, 12) + ' 보관함', '<div class="log" style="padding:0">' + rowsHTML(r.data.chat || [], { noRead: true }) + '</div>');
                loadPics(o);
            } catch (err) { toast(errText(err)); }
        };
    }

    function pageDevice(box) {
        var key = Core.keyText();
        box.innerHTML = '<div class="box"><span class="box-t">저장소</span><div>' + esc(Core.repo()) + '</div>' +
            '<div class="btns"><a class="btn small" href="https://github.com/' + esc(Core.repo()) + '/actions" target="_blank" rel="noopener">Actions 기록 열기</a>' +
            '<button type="button" class="btn small" id="btn-refresh">앱 새로 고침</button></div></div>' +
            '<div class="box"><span class="box-t">GitHub 토큰</span><div class="hint">이 기기에만 저장돼요. 만료되면 새로 만들어 여기 넣어 주세요.</div>' +
            '<input type="password" id="tok-in" placeholder="github_pat_…" autocomplete="off"><div class="btns"><button type="button" class="btn main" id="btn-tok">토큰 바꾸기</button><button type="button" class="btn danger" id="btn-tok-del">토큰 지우기</button></div></div>' +
            '<div class="box"><span class="box-t">열쇠 (VAULT_KEY)</span><div class="hint">모든 대화를 여는 열쇠예요. 잃어버리면 대화를 못 열어요. 메모장에 따로 보관하세요.</div>' +
            '<div class="keybox masked" id="key-show">' + esc(key || '(없음)') + '</div><div class="btns"><button type="button" class="btn small" id="btn-key-copy">복사</button></div>' +
            '<input type="password" id="key-in" placeholder="다른 열쇠로 바꾸기 (붙여넣기)" autocomplete="off" style="margin-top:12px"><div class="btns"><button type="button" class="btn" id="btn-key">열쇠 바꾸기</button></div></div>';
        $('#btn-refresh').onclick = function () { location.reload(); };
        $('#key-show').onclick = function () { this.classList.toggle('masked'); };
        $('#btn-key-copy').onclick = function () { copy(key); };
        $('#btn-tok').onclick = async function () {
            var v = $('#tok-in').value.trim(); if (!v) return;
            var old = Core.token(); Core.token(v);
            try { await Core.api(''); toast('토큰을 바꿨어요'); $('#tok-in').value = ''; reloadAll(); }
            catch (e) { Core.token(old); toast('이 토큰으로 저장소를 못 열어요: ' + errText(e), 3500); }
        };
        $('#btn-tok-del').onclick = async function () { if (await confirmBox('이 기기에서 토큰을 지울까요?', '지우기')) { Core.token(''); location.reload(); } };
        $('#btn-key').onclick = async function () {
            var v = $('#key-in').value.trim(); if (!v) return;
            var old = Core.keyText(); Core.keyText(v);
            try { await Core.readJSON(CONF, {}); toast('열쇠를 바꿨어요'); reloadAll(); renderSettings(); }
            catch (e) { Core.keyText(old); toast(errText(e)); }
        };
    }

    // ---------------------------------------------------------------- 카톡 테마(.ktheme) 가져오기
    //   .ktheme = 이름만 바꾼 zip. 안에 KakaoTalkTheme.css 와 Images/*.png (@2x·@3x)
    //   그림은 이 기기에서 다시 그려서(깨끗하게) 암호화해 올림. 안 맞는 건 기본 테마(딸기우유 초코)로 채움
    async function unzipIndex(buf) {
        var v = new DataView(buf), end = -1;
        for (var i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
        if (end < 0) throw new Error('압축 파일이 아니에요 (.ktheme 맞나요?)');
        var n = v.getUint16(end + 10, true), p = v.getUint32(end + 16, true), out = {};
        for (var k = 0; k < n && p + 46 <= buf.byteLength; k++) {
            if (v.getUint32(p, true) !== 0x02014b50) break;
            var nl = v.getUint16(p + 28, true), el = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true);
            var name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nl));
            var base = name.split('/').pop().toLowerCase();
            if (base && !/(^|\/)__MACOSX\//.test(name) && !/^\._/.test(base) && !(v.getUint16(p + 8, true) & 1)) {
                out[base] = { method: v.getUint16(p + 10, true), csize: v.getUint32(p + 20, true), usize: v.getUint32(p + 24, true), off: v.getUint32(p + 42, true) };
            }
            p += 46 + nl + el + cl;
        }
        return out;
    }
    async function unzipRead(buf, e) {
        if (!e || e.usize > 20 * 1024 * 1024) return null;                 // 너무 큰 건 안 읽음
        var v = new DataView(buf);
        if (v.getUint32(e.off, true) !== 0x04034b50) return null;
        var start = e.off + 30 + v.getUint16(e.off + 26, true) + v.getUint16(e.off + 28, true);
        var raw = new Uint8Array(buf, start, e.csize);
        if (e.method === 0) return raw;
        if (e.method !== 8) return null;
        if (typeof DecompressionStream === 'undefined') throw new Error('이 기기에선 압축을 못 풀어요 (iOS 16.4 이상 필요)');
        var out = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
        return out.length > 20 * 1024 * 1024 ? null : out;
    }
    function parseKCSS(text) {
        var out = {}, re = /([A-Za-z0-9_-]+)\s*\{([^}]*)\}/g, m;
        text = text.replace(/\/\*[\s\S]*?\*\//g, '');
        while ((m = re.exec(text))) {
            var box = out[m[1]] = out[m[1]] || {};
            m[2].split(';').forEach(function (d) {
                var i = d.indexOf(':'); if (i < 0) return;
                box[d.slice(0, i).trim().toLowerCase()] = d.slice(i + 1).trim();
            });
        }
        return out;
    }
    function kColor(v) {
        if (!v) return null;
        var m = /#([0-9a-f]{3,8})\b/i.exec(v);
        if (m) {
            var h = m[1];
            if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map(function (c) { return c + c; }).join('');
            return h.length >= 6 ? '#' + h.slice(0, 6).toLowerCase() : null;
        }
        m = /rgba?\(\s*(\d+)\D+(\d+)\D+(\d+)/i.exec(v);
        return m ? '#' + [m[1], m[2], m[3]].map(function (x) { return Math.min(255, +x).toString(16).padStart(2, '0'); }).join('') : null;
    }
    function kImage(v) {          // "'chatroomBubbleSend01.png' 20px 20px" → { name, nums: [20, 20] }
        if (!v) return null;
        var m = /['"]([^'"]+)['"]/.exec(v); if (!m) return null;
        var rest = v.slice(m.index + m[0].length), nums = [], r = /(-?\d+(?:\.\d+)?)\s*px/g, x;
        while ((x = r.exec(rest))) nums.push(+x[1]);
        return { name: m[1], nums: nums };
    }
    function kNums(v) { var r = /(-?\d+(?:\.\d+)?)\s*px/g, x, out = []; while (v && (x = r.exec(v))) out.push(+x[1]); return out; }
    function lum(hex) {
        var c = [1, 3, 5].map(function (i) { var v = parseInt(hex.substr(i, 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    }
    function ink(bgHex) { return lum(bgHex) > 0.33 ? '#111111' : '#ffffff'; }

    // 배경 그림 속 캐릭터 오려 내기: 바탕색과 확 다른 진한 선이 모인 가장 큰 덩어리를 찾아서 그 둘레만
    //   (도트·무늬처럼 흩어진 작은 점은 무시. 덩어리가 없거나 너무 크면(무늬가 꽉 찬 그림) 포기)
    async function cutCharacter(bmp) {
        try {
            var S0 = 300, sc = S0 / Math.max(bmp.width, bmp.height), w = Math.round(bmp.width * sc), h = Math.round(bmp.height * sc);
            var c = document.createElement('canvas'); c.width = w; c.height = h;
            var ctx = c.getContext('2d'); ctx.drawImage(bmp, 0, 0, w, h);
            var d = ctx.getImageData(0, 0, w, h).data, count = {}, best = null;
            for (var i = 0; i < d.length; i += 16) {             // 바탕색 = 가장 흔한 색
                var key = (d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4);
                count[key] = (count[key] || 0) + 1; if (!best || count[key] > count[best]) best = key;
            }
            var bg = best.split(',').map(function (v) { return +v * 16 + 8; });
            var diff = function (j) { return Math.abs(d[j] - bg[0]) + Math.abs(d[j + 1] - bg[1]) + Math.abs(d[j + 2] - bg[2]); };
            var C = 10, gw = Math.ceil(w / C), gh = Math.ceil(h / C), cells = {};
            for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
                var j = (y * w + x) * 4;
                if (d[j + 3] > 100 && diff(j) > 150) { var k = Math.floor(x / C) + ',' + Math.floor(y / C); cells[k] = (cells[k] || 0) + 1; }
            }
            var on = {}; Object.keys(cells).forEach(function (k) { if (cells[k] >= 3) on[k] = 1; });
            var seen = {}, top = [];
            Object.keys(on).forEach(function (k0) {
                if (seen[k0]) return;
                var st = [k0], comp = []; seen[k0] = 1;
                while (st.length) {
                    var a = st.pop(), p = a.split(',').map(Number); comp.push(p);
                    for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) {
                        var b = (p[0] + dx) + ',' + (p[1] + dy); if (on[b] && !seen[b]) { seen[b] = 1; st.push(b); }
                    }
                }
                if (comp.length > top.length) top = comp;
            });
            if (top.length < 8) return null;
            var xs = top.map(function (p) { return p[0]; }), ys = top.map(function (p) { return p[1]; });
            var bx = Math.min.apply(0, xs), by = Math.min.apply(0, ys), bw = Math.max.apply(0, xs) - bx + 1, bh = Math.max.apply(0, ys) - by + 1;
            if (bw * bh > gw * gh * 0.5 || bw >= gw - 1) return null;          // 그림 전체에 퍼진 무늬
            var f = 1 / sc, pad = 6;
            var X = Math.max(0, Math.floor(bx * C * f) - pad), Y = Math.max(0, Math.floor(by * C * f) - pad);
            var X2 = Math.min(bmp.width, Math.ceil((bx + bw) * C * f) + pad), Y2 = Math.min(bmp.height, Math.ceil((by + bh) * C * f) + pad);
            var o = document.createElement('canvas'); o.width = X2 - X; o.height = Y2 - Y;
            var oc = o.getContext('2d'); oc.drawImage(bmp, X, Y, o.width, o.height, 0, 0, o.width, o.height);
            var od = oc.getImageData(0, 0, o.width, o.height), q = od.data;
            for (var m = 0; m < q.length; m += 4) {             // 바탕색 → 투명 (가장자리는 살짝 남겨 부드럽게)
                var df = Math.abs(q[m] - bg[0]) + Math.abs(q[m + 1] - bg[1]) + Math.abs(q[m + 2] - bg[2]);
                if (df < 24) q[m + 3] = 0; else if (df < 60) q[m + 3] = Math.round(q[m + 3] * (df - 24) / 36);
            }
            oc.putImageData(od, 0, 0);
            return await new Promise(function (r) { o.toBlob(r, 'image/png'); });
        } catch (e) { return null; }
    }

    async function importKTheme(file, progress) {
        if (file.size > 40 * 1024 * 1024) throw new Error('파일이 너무 커요 (40MB까지)');
        var buf = await file.arrayBuffer(), idx = await unzipIndex(buf);
        var cssBytes = idx['kakaotalktheme.css'] && await unzipRead(buf, idx['kakaotalktheme.css']);
        if (!cssBytes) throw new Error('KakaoTalkTheme.css 가 없어요. 아이폰용 .ktheme 파일인지 확인해 주세요');
        var css = parseKCSS(new TextDecoder().decode(cssBytes)), g = function (sel, k) { return (css[sel] || {})[k]; };

        // 그림 찾기: 'a.png' → Images/a@3x.png (배율 3) → a@2x.png (2) → a.png (1)
        async function pick(ref, fallback) {
            var name = ((ref && ref.name) || fallback || '').replace(/\.png$/i, '').toLowerCase();
            if (!name) return null;
            var tries = [[name + '@3x.png', 3], [name + '@2x.png', 2], [name + '.png', 1]];
            for (var i = 0; i < tries.length; i++) {
                var e = idx[tries[i][0]]; if (!e) continue;
                var bytes = await unzipRead(buf, e); if (!bytes) continue;
                var blob = new Blob([bytes], { type: 'image/png' });
                try { var bmp = await createImageBitmap(blob); } catch (err) { continue; }   // 그림이 아니면 건너뜀
                return { blob: blob, bmp: bmp, s: tries[i][1], nums: (ref && ref.nums) || [] };
            }
            return null;
        }
        var steps = 0, total = 0;
        async function put(img, kind, max) {
            progress(++steps, total);
            var a = await uploadAsset(new File([img.blob], 'k.png', { type: 'image/png' }), kind, max);
            return a;
        }
        function sample(img, x, y) {        // 말풍선 그림에서 색 하나 뽑기
            var c = document.createElement('canvas'); c.width = img.bmp.width; c.height = img.bmp.height;
            var ctx = c.getContext('2d'); ctx.drawImage(img.bmp, 0, 0);
            var d = ctx.getImageData(Math.min(c.width - 1, Math.max(0, Math.round(x))), Math.min(c.height - 1, Math.max(0, Math.round(y))), 1, 1).data;
            return d[3] < 40 ? null : '#' + [d[0], d[1], d[2]].map(function (v) { return v.toString(16).padStart(2, '0'); }).join('');
        }

        // 1) 필요한 그림 모으기
        var bg = await pick(kImage(g('BackgroundStyle-ChatRoom', '-ios-background-image')), 'chatroomBgImage');
        var sides = {};
        for (var side of [['me', 'MessageCellStyle-Send', 'chatroomBubbleSend'], ['ai', 'MessageCellStyle-Receive', 'chatroomBubbleReceive']]) {
            var r1 = kImage(g(side[1], '-ios-background-image')), r2 = kImage(g(side[1], '-ios-group-background-image'));
            var i1 = await pick(r1, side[2] + '01'), i2 = await pick(r2, side[2] + '02');
            if (i1) sides[side[0]] = { i1: i1, i2: i2, pad: kNums(g(side[1], '-ios-title-edgeinsets')), pad2: kNums(g(side[1], '-ios-group-title-edgeinsets')) };
        }
        var TAB = { chat: ['chats'], feed: ['view', 'now', 'openchat'], letter: ['friends', 'find', 'browse'], settings: ['more'] }, icons = {};
        for (var tab of Object.keys(TAB)) {
            for (var key of TAB[tab]) {
                var cap = key[0].toUpperCase() + key.slice(1);
                var nI = await pick(kImage(g('TabBarStyle-Main', '-ios-' + key + '-normal-icon-image')), 'maintabIco' + cap);
                if (!nI) continue;
                icons[tab] = { n: nI, key: key, on: await pick(kImage(g('TabBarStyle-Main', '-ios-' + key + '-selected-icon-image')), 'maintabIco' + cap + 'Selected') };
                break;
            }
        }
        var usedKey = {}, extra = [];                    // 탭에 안 쓴 아이콘 → 채팅방 메뉴 위쪽 버튼용
        Object.keys(icons).forEach(function (tb) { usedKey[icons[tb].key] = 1; });
        for (var xk of ['find', 'openchat', 'browse', 'shopping', 'view', 'now', 'calls', 'friends', 'chats', 'more']) {
            if (usedKey[xk] || extra.length >= 3) continue;
            var xc = xk[0].toUpperCase() + xk.slice(1);
            var xI = await pick(kImage(g('TabBarStyle-Main', '-ios-' + xk + '-normal-icon-image')), 'maintabIco' + xc);
            if (xI) extra.push(xI);
        }
        total = (bg ? 1 : 0) + Object.keys(sides).reduce(function (a, k) { return a + 1 + (sides[k].i2 ? 1 : 0); }, 0) +
            Object.keys(icons).reduce(function (a, k) { return a + 1 + (icons[k].on ? 1 : 0); }, 0);

        // 2) 색 읽기 (없으면 기본 테마 색)
        var base = Theme.PRESETS[0], c = clone(base.c);
        var set = function (k, v) { if (v) c[k] = v; };
        var chatBg = kColor(g('BackgroundStyle-ChatRoom', 'background-color'));
        var mainBg = kColor(g('MainViewStyle-Primary', 'background-color'));
        set('bg', chatBg || mainBg);
        set('bar', mainBg || chatBg);
        set('panel', mainBg || chatBg);
        set('tab', kColor(g('TabBarStyle-Main', 'background-color')) || kColor(g('InputBarStyle-Chat', 'background-color')) || mainBg);
        set('text', kColor(g('MainViewStyle-Primary', '-ios-text-color')) || kColor(g('HeaderStyle-Main', '-ios-text-color')));
        set('sub', kColor(g('MainViewStyle-Primary', '-ios-description-text-color')) || kColor(g('HeaderStyle-Main', '-ios-tab-text-color')));
        set('meText', kColor(g('MessageCellStyle-Send', '-ios-text-color')));
        set('aiText', kColor(g('MessageCellStyle-Receive', '-ios-text-color')));
        var sendBg = kColor(g('InputBarStyle-Chat', '-ios-send-normal-background-color')), sendFg = kColor(g('InputBarStyle-Chat', '-ios-send-normal-foreground-color'));
        var inputBg = kColor(g('InputBarStyle-Chat', 'background-color'));
        set('accent', sendBg && sendBg !== inputBg ? sendBg : sendFg);
        ['me', 'ai'].forEach(function (k) {
            var x = sides[k]; if (!x) return;
            var n = x.i1.nums, sx = n[0] != null ? n[0] : x.i1.bmp.width / x.i1.s / 2, sy = n[1] != null ? n[1] : x.i1.bmp.height / x.i1.s / 2;
            set(k, sample(x.i1, sx * x.i1.s, sy * x.i1.s));
        });
        var dark = lum(c.bg) < 0.18;
        c.line = dark ? '#0b0b14' : '#222222';
        c.meLine = c.aiLine = c.line;
        c.accentText = ink(c.accent);
        if (!kColor(g('MessageCellStyle-Send', '-ios-text-color'))) c.meText = ink(c.me);
        if (!kColor(g('MessageCellStyle-Receive', '-ios-text-color'))) c.aiText = ink(c.ai);
        if (!kColor(g('MainViewStyle-Primary', '-ios-text-color')) && dark) { c.text = '#f5f5f7'; c.sub = '#a0a0aa'; }
        c.shadow = dark ? '#000000' : base.c.shadow;
        if (dark) { c.p1 = c.p2 = c.p3 = c.sub; }

        // 3) 그림 올리기 (암호화)
        var name = String(g('ManifestStyle', '-kakaotalk-theme-name') || '').replace(/^['"]|['"]$/g, '').trim() || file.name.replace(/\.[^.]+$/, '');
        var t = { id: uid('t'), base: 'candy', name: ('카톡 · ' + name).slice(0, 30), deco: '♡', font: base.font, fs: base.fs, icons: 'pixel', kakao: true, dark: dark,
            pattern: chatBg || bg ? 'plain' : base.pattern, bubble: 'round', c: c, bgImg: null, iconImg: {}, iconImgOn: {}, bubbleImg: null };
        if (bg) { var a = await put(bg, 'bg'); t.bgImg = { path: a.path, mime: a.mime, fit: 'cover' }; }
        if (sides.me && sides.ai) {
            t.bubbleImg = {};
            for (var k of ['me', 'ai']) {
                var x = sides[k], s = x.i1.s, w = x.i1.bmp.width / s, h = x.i1.bmp.height / s, n = x.i1.nums;
                var up1 = await put(x.i1, 'raw', 1024), up2 = x.i2 ? await put(x.i2, 'raw', 1024) : up1;
                var pad = x.pad.length === 4 ? x.pad : [10, 12, 8, 12];
                t.bubbleImg[k] = { img1: up1, img2: up2, w: w, h: h, sx: n[0] != null ? n[0] : Math.floor(w / 2), sy: n[1] != null ? n[1] : Math.floor(h / 2), s: s, pad: pad };
                if (x.i2) {         // 이어지는 말풍선(02)은 02 그림 자기 크기·늘어나는 점·여백으로
                    var s2 = x.i2.s, w2 = x.i2.bmp.width / s2, h2 = x.i2.bmp.height / s2, n2 = x.i2.nums;
                    Object.assign(t.bubbleImg[k], { w2: w2, h2: h2, s2: s2, sx2: n2[0] != null ? n2[0] : Math.floor(w2 / 2), sy2: n2[1] != null ? n2[1] : Math.floor(h2 / 2),
                        pad2: x.pad2.length === 4 ? x.pad2 : pad });
                }
            }
            t.bubble = 'image';
        }
        for (var tb of Object.keys(icons)) {
            t.iconImg[tb] = await put(icons[tb].n, 'icon', 192);
            if (icons[tb].on) t.iconImgOn[tb] = await put(icons[tb].on, 'icon', 192);
        }
        total += extra.length;
        for (var xi = 0; xi < extra.length; xi++) t.iconImg['m' + (xi + 1)] = await put(extra[xi], 'icon', 192);
        // 잠금 화면 그림: 입력 칸 그림 하나 → 알림 버튼 / 제일 큰 그림 → 비어 있는 화면
        var pass = Object.keys(idx).filter(function (k) { return /passcode/.test(k) && /\.png$/.test(k); })
            .map(function (k) { return k.replace(/(@[23]x)?\.png$/, ''); }).filter(function (k, i, a) { return a.indexOf(k) === i; });
        var bullet = pass.filter(function (k) { return /code0?1/.test(k) && /select/.test(k); })[0] || pass.filter(function (k) { return /code0?1/.test(k); })[0];
        var bullImg = bullet && await pick(null, bullet);
        if (bullImg) { total++; t.iconImg.m3 = await put(bullImg, 'icon', 192); }
        // 잠금 화면 배경 속 캐릭터만 오려서 → 비어 있는 화면 그림
        var pbg = await pick(kImage(g('BackgroundStyle-Passcode', '-ios-background-image')), 'passcodeBgImage');
        if (pbg) {
            var cut = await cutCharacter(pbg.bmp);
            if (cut) { total++; t.emptyImg = await put({ blob: cut }, 'icon', 480); }
        }
        var keep = Theme.clean(t);
        var ok = await saveTheme(function (d) { d.mine = (d.mine || []).concat([keep]); d.use = keep.id; }, '카톡 테마 가져오기');
        if (!ok) throw new Error('테마를 저장하지 못했어요');
        return { theme: keep, found: { bg: !!bg, bubble: !!t.bubbleImg, icons: Object.keys(icons).length } };
    }

    // ---------------------------------------------------------------- 설정 → 테마
    var editing = null;      // 꾸미는 중인 테마 (저장 전)
    function themeCard(t, on) {
        return '<button type="button" class="tcard' + (on ? ' on' : '') + '" data-theme="' + esc(t.id) + '" style="' + esc(Theme.previewStyle(t)) + '">' +
            (t.kakao ? '<span class="badge">카톡</span>' : t.dark ? '<span class="badge">다크</span>' : '') +
'<span class="tp"><i class="a">안녕 ' + esc(t.deco || '♡') + '</i><i class="m">응!</i></span>' +
            '<span class="tn"><span>' + esc(t.name) + '</span><span>' + (on ? '✓' : '') +
            (isMine(t.id) ? '<span class="tdel" role="button" aria-label="테마 지우기" data-tdel="' + esc(t.id) + '">✕</span>' : '') + '</span></span></button>';
    }
    function isMine(id) { return (S.theme.mine || []).some(function (x) { return x.id === id; }); }
    function themePaths(o, out) {           // 테마 안의 그림 파일 경로 모으기
        out = out || [];
        if (o && typeof o === 'object') Object.keys(o).forEach(function (k) {
            if (k === 'path' && typeof o[k] === 'string' && /^data\//.test(o[k])) out.push(o[k]); else themePaths(o[k], out);
        });
        return out;
    }
    async function deleteTheme(id) {
        var t = (S.theme.mine || []).filter(function (x) { return x.id === id; })[0]; if (!t) return;
        if (!(await confirmBox('「' + t.name + '」 테마를 지울까요? 이 테마의 그림 파일도 같이 지워져요.', '지우기'))) return;
        toast('테마 지우는 중…', 60000);
        var ok = await saveTheme(function (d) {
            d.mine = (d.mine || []).filter(function (x) { return x.id !== id; });
            if (d.use === id) d.use = 'candy';
            if (d.dark === id) d.dark = 'same';
        }, '테마 지우기');
        if (!ok) return;
        var keep = JSON.stringify(S.theme.mine || []);          // 다른 테마가 같이 쓰는 그림은 남기기
        var gone = themePaths(t).filter(function (p, i, a) { return a.indexOf(p) === i && keep.indexOf('"' + p + '"') < 0; });
        for (var i = 0; i < gone.length; i++) {
            try {
                var meta = await Core.api('/contents/' + gone[i] + '?ref=main');
                await Core.api('/contents/' + gone[i], { method: 'DELETE', body: { message: '테마 그림 지우기', sha: meta.sha, branch: 'main' } });
            } catch (e) { /* 이미 없으면 그냥 넘어가기 */ }
        }
        toast('테마를 지웠어요'); renderSettings();
    }
    async function saveTheme(mutate, msg) {
        try {
            var d = await Core.modifyJSON(THEME, { use: 'candy', dark: 'night', mine: [], emoji: [] }, mutate, msg || '테마');
            S.theme = Object.assign({ use: 'candy', dark: 'night', mine: [], emoji: [] }, d);
            cacheTheme(); applyTheme(); loadEmoji();
            return true;
        } catch (e) { toast('저장 못 했어요: ' + errText(e)); return false; }
    }
    function pageTheme(box) {
        if (editing) return themeEditor(box);
        var cur = S.theme.use, F = fontConf();
        var fontRow = function (id, name, extra, mine) {
            return '<div class="font-row"><button type="button" class="fn" data-font="' + esc(id) + '" style="font-family:' + esc(Theme.FONTS[id] ? Theme.FONTS[id].css : fontFamily(id)) + '">' +
                esc(name) + (extra ? '<small>' + esc(extra) + '</small>' : '') + '</button>' + (F.use === id ? '<span class="ck">✓</span>' : '') +
                (mine ? '<button type="button" class="fdel" data-fdel="' + esc(id) + '" aria-label="지우기">✕</button>' : '') + '</div>';
        };
        box.innerHTML = '<div class="box"><span class="box-t">글씨</span><div class="fonts">' +
            FONT_KEYS.map(function (k) { return fontRow(k, Theme.FONTS[k].name); }).join('') +
            (S.theme.fonts || []).map(function (it) { return fontRow(it.id, it.name, (it.size / 1048576).toFixed(1) + 'MB', true); }).join('') + '</div>' +
            '<div class="btns"><button type="button" class="btn small" id="btn-font-up">＋ 폰트 파일 올리기</button></div>' +
            '<input type="file" id="file-font" accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2,application/font-woff,application/x-font-ttf,application/octet-stream" hidden>' +
            '<div class="hint">.ttf · .otf · .woff · .woff2 (15MB까지). 암호화해서 저장하고, 한 번 받은 폰트는 기기에 기억해 둬요.</div>' +
            '<label class="f" style="margin-top:16px"><span>한자 폰트</span><select id="kanji-sel"><option value="">따로 안 정하기</option>' +
            (S.theme.fonts || []).map(function (it) { return '<option value="' + esc(it.id) + '"' + (F.kanji === it.id ? ' selected' : '') + '>' + esc(it.name) + '</option>'; }).join('') + '</select></label>' +
            '<div class="btns"><button type="button" class="btn small" id="btn-kanji-up">＋ 한자 폰트 올리기</button></div>' +
            '<input type="file" id="file-kanji" accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2,application/font-woff,application/x-font-ttf,application/octet-stream" hidden>' +
            '<div class="hint">한자만 이 폰트로 보여요. 한글·가나·영어는 위에서 고른 글씨 그대로예요.</div>' +
            '<label class="f" style="margin-top:16px"><span>글씨 크기 <b id="fs-v">' + F.size + '</b>px</span><div class="fs-row"><small style="font-size:12px">가</small>' +
            '<input type="range" id="fs-in" min="12" max="22" step="1" value="' + F.size + '"><small style="font-size:20px">가</small></div></label>' +
            '<div class="font-sample">안녕, ' + esc(conf('user_name')) + '! 오늘 하루는 어땠어? (*´꒳`*)<br>あーもう、会いたい。 ABC 123 ♡</div></div>' +
            '<div class="box"><span class="box-t">테마</span><div class="hint">누르면 바로 바뀌어요.</div>' +
            '<div class="tgrid">' + allThemes().map(function (t) { return themeCard(t, t.id === cur); }).join('') + '</div>' +
            '<div class="btns"><button type="button" class="btn main" id="btn-kt">카톡 테마(.ktheme) 불러오기</button><button type="button" class="btn" id="btn-t-edit">지금 테마 꾸미기</button></div>' +
            '<input type="file" id="file-kt" hidden>' +
            '<div class="hint">아이폰용 카톡 테마 파일을 고르면 배경·말풍선·탭 아이콘 그림과 색을 읽어서 새 테마로 만들어요. 그림은 암호화해서 저장돼요.</div></div>' +
            '<div class="box"><span class="box-t">다크 모드</span><label class="f"><span>기기가 다크 모드일 때</span><select id="t-dark"><option value="same">지금 테마 그대로</option>' +
            allThemes().map(function (t) { return '<option value="' + esc(t.id) + '"' + (S.theme.dark === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>'; }).join('') + '</select></label></div>' +
            '<div class="box"><span class="box-t">GIF 이모지</span><div class="hint">메시지에 <code>:이름:</code>이라고 쓰면 그림으로 보여요 (예: <code>:하트:</code>). 쿄헤이도 같은 이름을 쓰면 그림이 돼요.</div>' +
            '<div class="emojis">' + (S.theme.emoji || []).map(function (em, i) {
                return '<span class="emoji-item">' + (emojiURL[em.name] ? '<img alt="" src="' + emojiURL[em.name] + '">' : '') + ':' + esc(em.name) + ': <button type="button" data-emdel="' + i + '" aria-label="지우기">✕</button></span>';
            }).join('') + '</div><div class="f-row" style="margin-top:12px"><input type="text" id="em-name" placeholder="이름 (예: 하트)"><button type="button" class="btn" id="btn-em">그림 고르기</button></div>' +
            '<input type="file" id="file-em" accept="image/*" hidden></div>';
        $('#t-dark').value = S.theme.dark || 'same';
        var setFont = function (patch) { S.theme.font = Object.assign(fontConf(), patch); applyFont(); };
        $('#fs-in').oninput = function () { setFont({ size: +this.value }); $('#fs-v').textContent = this.value; };
        $('#fs-in').onchange = function () { var v = +this.value; saveTheme(function (d) { d.font = Object.assign({}, d.font || {}, { size: v }); }, '글씨 크기'); };
        $('#btn-font-up').onclick = function () { $('#file-font').click(); };
        $('#file-font').onchange = async function (e) {
            var f = e.target.files[0]; e.target.value = ''; if (!f) return;
            var btn = $('#btn-font-up'); btn.disabled = true;
            toast('폰트 올리는 중… (큰 파일은 조금 걸려요)', 120000);
            try {
                var it = await uploadFont(f);
                S.theme.fonts = (S.theme.fonts || []).concat([it]); setFont({ use: it.id });
                await saveTheme(function (d) { d.fonts = (d.fonts || []).concat([it]); d.font = Object.assign({}, d.font || {}, { use: it.id }); }, '폰트 올리기');
                toast('「' + it.name + '」 글씨로 바꿨어요 ♡', 2500); renderSettings();
            } catch (err) { toast('못 올렸어요: ' + errText(err), 4000); btn.disabled = false; }
        };
        $('#kanji-sel').onchange = function () {
            var v = this.value; setFont({ kanji: v });
            saveTheme(function (d) { d.font = Object.assign({}, d.font || {}, { kanji: v }); }, '한자 폰트');
        };
        $('#btn-kanji-up').onclick = function () { $('#file-kanji').click(); };
        $('#file-kanji').onchange = async function (e) {
            var f = e.target.files[0]; e.target.value = ''; if (!f) return;
            var btn = $('#btn-kanji-up'); btn.disabled = true;
            toast('폰트 올리는 중… (큰 파일은 조금 걸려요)', 120000);
            try {
                var it = await uploadFont(f);
                S.theme.fonts = (S.theme.fonts || []).concat([it]); setFont({ kanji: it.id });
                await saveTheme(function (d) { d.fonts = (d.fonts || []).concat([it]); d.font = Object.assign({}, d.font || {}, { kanji: it.id }); }, '한자 폰트 올리기');
                toast('한자를 「' + it.name + '」 글씨로 바꿨어요 ♡', 2500); renderSettings();
            } catch (err) { toast('못 올렸어요: ' + errText(err), 4000); btn.disabled = false; }
        };
        $('#btn-kt').onclick = function () { $('#file-kt').click(); };
        $('#file-kt').onchange = async function (e) {
            var f = e.target.files[0]; e.target.value = ''; if (!f) return;
            var btn = $('#btn-kt'); btn.disabled = true;
            toast('테마 파일 여는 중…', 60000);
            try {
                var r = await importKTheme(f, function (i, n) { toast('테마 그림 올리는 중… ' + i + ' / ' + n, 60000); });
                var miss = [];
                if (!r.found.bg) miss.push('배경');
                if (!r.found.bubble) miss.push('말풍선');
                if (r.found.icons < 3) miss.push('탭 아이콘 ' + (3 - r.found.icons) + '개');
                toast('「' + r.theme.name + '」 테마를 입었어요 ♡' + (miss.length ? ' (' + miss.join('·') + ' 자리는 기본 테마로 채웠어요)' : ''), 4500);
                renderSettings();
            } catch (err) { toast('못 불러왔어요: ' + errText(err), 4500); btn.disabled = false; }
        };
        box.onclick = async function (e) {
            var fb = e.target.closest('[data-font]');
            if (fb) {
                var fid = fb.dataset.font; S.theme.font = Object.assign(fontConf(), { use: fid }); applyFont(); renderSettings();
                saveTheme(function (d) { d.font = Object.assign({}, d.font || {}, { use: fid }); }, '글씨'); return;
            }
            var fd = e.target.closest('[data-fdel]');
            if (fd) {
                var it = (S.theme.fonts || []).filter(function (x) { return x.id === fd.dataset.fdel; })[0];
                if (!it || !(await confirmBox('「' + it.name + '」 폰트를 지울까요?', '지우기'))) return;
                try {
                    await deleteFont(it);
                    await saveTheme(function (d) {
                        d.fonts = (d.fonts || []).filter(function (x) { return x.id !== it.id; });
                        if ((d.font || {}).use === it.id) d.font.use = 'system';
                        if ((d.font || {}).kanji === it.id) d.font.kanji = '';
                    }, '폰트 지우기');
                    toast('폰트를 지웠어요'); renderSettings();
                } catch (err) { toast('못 지웠어요: ' + errText(err), 3500); }
                return;
            }
            var td = e.target.closest('[data-tdel]');
            if (td) { e.stopPropagation(); deleteTheme(td.dataset.tdel); return; }
            var c = e.target.closest('[data-theme]');
            if (c) { var id = c.dataset.theme; S.theme.use = id; applyTheme(); renderSettings(); saveTheme(function (d) { d.use = id; }); return; }
            var del = e.target.closest('[data-emdel]');
            if (del) { var em = S.theme.emoji[+del.dataset.emdel]; if (em && await confirmBox(':' + em.name + ': 이모지를 지울까요?', '지우기')) { await saveTheme(function (d) { d.emoji = (d.emoji || []).filter(function (x) { return x.name !== em.name; }); }); renderSettings(); } }
        };
        $('#t-dark').onchange = function () { var v = this.value; S.theme.dark = v; applyTheme(); saveTheme(function (d) { d.dark = v; }); };
        $('#btn-t-edit').onclick = function () {
            var t = clone(findTheme(S.theme.use) || Theme.PRESETS[0]);
            if (!(S.theme.mine || []).some(function (m) { return m.id === t.id; })) { t.base = t.id; t.id = uid('t'); t.name = t.name + ' (내 꾸밈)'; t.iconImg = {}; t.iconImgOn = {}; }
            editing = t; renderSettings();
        };
        $('#btn-em').onclick = function () {
            var n = $('#em-name').value.trim().replace(/:/g, '');
            if (!/^[0-9A-Za-z_가-힣ㄱ-ㅎ-]{1,20}$/.test(n)) { toast('이름은 한글·영어·숫자로 20자까지'); return; }
            $('#file-em').click();
        };
        $('#file-em').onchange = async function (e) {
            var f = e.target.files[0]; e.target.value = ''; if (!f) return;
            var n = $('#em-name').value.trim().replace(/:/g, '');
            toast('올리는 중…', 8000);
            try {
                var a = await uploadAsset(f, 'emoji');
                await saveTheme(function (d) { d.emoji = (d.emoji || []).filter(function (x) { return x.name !== n; }); d.emoji.push({ name: n, path: a.path, mime: a.mime }); }, '이모지');
                delete emojiURL[n]; loadEmoji(); toast('이모지를 넣었어요 :' + n + ':'); renderSettings();
            } catch (err) { toast(errText(err), 3000); }
        };
    }
    function themeEditor(box) {
        var t = editing, c = t.c;
        var COLORS = [['bg', '배경'], ['p1', '무늬 1'], ['p2', '무늬 2'], ['p3', '무늬 3'], ['bar', '위 막대'], ['tab', '아래 탭'], ['panel', '카드'], ['line', '테두리'],
            ['text', '글자'], ['sub', '흐린 글자'], ['accent', '포인트'], ['accentText', '포인트 글자'], ['me', '내 말풍선'], ['meText', '내 글자'], ['meLine', '내 테두리'],
            ['ai', '쿄헤이 말풍선'], ['aiText', '쿄헤이 글자'], ['aiLine', '쿄헤이 테두리'], ['shadow', '그림자']];
        var chips = function (key, map) {
            return '<div class="chips" data-chips="' + key + '">' + Object.keys(map).map(function (k) { return '<button type="button" data-v="' + k + '" class="' + (t[key] === k ? 'on' : '') + '">' + esc(map[k]) + '</button>'; }).join('') + '</div>';
        };
        var bubbles = {}; Object.keys(Theme.BUBBLES).forEach(function (k) { if (k !== 'image' || t.bubbleImg) bubbles[k] = Theme.BUBBLES[k]; });
        var iconRow = function (tab, label) {
            var im = (t.iconImg || {})[tab];
            return '<div class="iconrow"><span class="ip" data-ip="' + tab + '">' + Theme.icon(t.icons, tab) + '</span><span class="il">' + label + (im ? ' · 내 그림' : '') + '</span>' +
                '<button type="button" class="btn small" data-icup="' + tab + '">그림</button>' + (im ? '<button type="button" class="btn small" data-icdel="' + tab + '">✕</button>' : '') + '</div>';
        };
        box.innerHTML = '<div class="hint">바꾸는 대로 바로 보여요. 다 꾸미면 맨 아래 <b>테마 저장</b>. 글씨는 테마 화면의 「글씨」에서 바꿔요.</div>' +
            '<div class="box"><span class="box-t">이름</span><input type="text" id="te-name" value="' + esc(t.name) + '"></div>' +
            '<div class="box"><span class="box-t">말풍선 모양</span>' + chips('bubble', bubbles) + '</div>' +
            '<div class="box"><span class="box-t">배경</span>' + chips('pattern', Theme.PATTERNS) +
            '<div class="hint" style="margin-top:14px">내 사진을 배경으로 (움직이는 GIF도 OK · 무늬 위에 깔려요)</div><div class="btns"><button type="button" class="btn small" id="te-bg">' + (t.bgImg ? '배경 사진 바꾸기' : '배경 사진 고르기') + '</button>' +
            (t.bgImg ? '<button type="button" class="btn small" id="te-bg-fit">' + (t.bgImg.fit === 'tile' ? '바둑판 → 꽉 차게' : '꽉 차게 → 바둑판') + '</button><button type="button" class="btn small danger" id="te-bg-del">배경 사진 빼기</button>' : '') + '</div></div>' +
            '<div class="box"><span class="box-t">색</span><div class="cgrid">' + COLORS.map(function (x) {
                return '<label><input type="color" data-color="' + x[0] + '" value="' + (/^#[0-9a-f]{6}$/i.test(c[x[0]]) ? c[x[0]] : '#ffffff') + '">' + x[1] + '</label>';
            }).join('') + '</div></div>' +
            '<div class="box"><span class="box-t">아래 탭 아이콘</span>' + chips('icons', Theme.ICONSETS) + '<div style="margin-top:14px">' +
            iconRow('chat', '채팅') + iconRow('feed', '피드') + iconRow('letter', '편지') + iconRow('settings', '설정') + '</div><div class="hint">PNG(투명 배경)나 GIF를 올리면 그 그림이 아이콘이 돼요.</div></div>' +
            '<input type="file" id="te-file" accept="image/*" hidden>' +
            '<div class="btns"><button type="button" class="btn" id="te-cancel">취소</button><button type="button" class="btn main" id="te-save">테마 저장</button>' +
            ((S.theme.mine || []).some(function (m) { return m.id === t.id; }) ? '<button type="button" class="btn danger" id="te-del">이 테마 지우기</button>' : '') + '</div>';
        var live = function () { applyTheme(t); };
        live();
        $('#te-name').oninput = function () { t.name = this.value; };
        $$('[data-chips]', box).forEach(function (g) {
            g.onclick = function (e) {
                var b = e.target.closest('[data-v]'); if (!b) return;
                t[g.dataset.chips] = b.dataset.v; $$('button', g).forEach(function (x) { x.classList.toggle('on', x === b); }); live();
                if (g.dataset.chips === 'icons') $$('[data-ip]', box).forEach(function (ip) { ip.innerHTML = Theme.icon(t.icons, ip.dataset.ip); });
            };
        });
        $$('[data-color]', box).forEach(function (inp) { inp.oninput = function () { c[inp.dataset.color] = inp.value; live(); }; });
        var upFor = null;
        $('#te-bg').onclick = function () { upFor = 'bg'; $('#te-file').click(); };
        var fit = $('#te-bg-fit'); if (fit) fit.onclick = function () { t.bgImg.fit = t.bgImg.fit === 'tile' ? 'cover' : 'tile'; live(); renderSettings(); };
        var bdel = $('#te-bg-del'); if (bdel) bdel.onclick = function () { t.bgImg = null; live(); renderSettings(); };
        $$('[data-icup]', box).forEach(function (b) { b.onclick = function () { upFor = b.dataset.icup; $('#te-file').click(); }; });
        $$('[data-icdel]', box).forEach(function (b) { b.onclick = function () { delete t.iconImg[b.dataset.icdel]; if (t.iconImgOn) delete t.iconImgOn[b.dataset.icdel]; live(); renderSettings(); }; });
        $('#te-file').onchange = async function (e) {
            var f = e.target.files[0]; e.target.value = ''; if (!f || !upFor) return;
            toast('올리는 중…', 8000);
            try {
                var a = await uploadAsset(f, upFor === 'bg' ? 'bg' : 'icon');
                if (upFor === 'bg') t.bgImg = { path: a.path, mime: a.mime, fit: (t.bgImg && t.bgImg.fit) || 'cover' };
                else { t.iconImg = t.iconImg || {}; t.iconImg[upFor] = a; if (t.iconImgOn) delete t.iconImgOn[upFor]; }
                toast('올렸어요. 테마 저장을 눌러야 남아요'); live(); renderSettings();
            } catch (err) { toast(errText(err), 3000); }
        };
        $('#te-cancel').onclick = function () { editing = null; applyTheme(); renderSettings(); };
        $('#te-save').onclick = async function () {
            var keep = Theme.clean(t);
            if (await saveTheme(function (d) {
                d.mine = (d.mine || []).filter(function (m) { return m.id !== keep.id; }); d.mine.push(keep); d.use = keep.id;
            }, '테마 꾸미기')) { editing = null; toast('테마를 저장했어요 ♡'); renderSettings(); }
        };
        var tdel = $('#te-del'); if (tdel) tdel.onclick = async function () {
            if (!(await confirmBox('이 테마를 지울까요?', '지우기'))) return;
            if (await saveTheme(function (d) { d.mine = (d.mine || []).filter(function (m) { return m.id !== t.id; }); if (d.use === t.id) d.use = 'candy'; if (d.dark === t.id) d.dark = 'night'; })) { editing = null; renderSettings(); }
        };
    }

    // ---------------------------------------------------------------- 설정 → 알림 (웹 푸시)
    function pushSupport() {
        var standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
        var ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        if (ios && !standalone) return 'Safari 공유 버튼(□↑) → <b>홈 화면에 추가</b>로 앱을 설치한 뒤, 홈 화면의 쿄헤이 아이콘으로 열어서 켜 주세요. (iOS 16.4 이상)';
        if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return '이 브라우저는 알림을 지원하지 않아요.';
        return '';
    }
    function deviceName() {
        var u = navigator.userAgent;
        return /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Mac/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : '기기';
    }
    async function loadPush() { try { S.push = (await Core.readJSON(PUSH, { subs: [] })).data || { subs: [] }; } catch (e) { S.push = { subs: [] }; } return S.push; }
    async function pageNotify(box) {
        box.innerHTML = '<div class="wait">불러오는 중…</div>';
        var p = await loadPush(), why = pushSupport(), mine = localStorage.getItem('push_endpoint') || '';
        var here = (p.subs || []).some(function (s) { return s.endpoint === mine; }) && 'Notification' in window && Notification.permission === 'granted';
        if (S.setPage !== 'notify') return;
        box.innerHTML = '<div class="hint">' + esc(aiName()) + '의 답장·편지·답글이 저장되면 GitHub Actions가 이 폰으로 알림을 보내요. 알림 내용은 기기별로 암호화돼서 가요.</div>' +
            '<div class="box"><span class="box-t">1. 알림 열쇠</span>' + (p.vapid_public
                ? '<div class="ok">✓ 알림 열쇠가 있어요</div><div class="hint">알림 비밀 키를 잃어버렸거나 처음부터 다시 하고 싶을 때만 새로 만드세요. (모든 기기를 다시 등록해야 해요)</div><div class="btns"><button type="button" class="btn small" id="btn-vapid">새로 만들기</button></div>'
                : '<div class="hint">처음 한 번만: 알림 열쇠를 만들고, 나오는 <b>알림 비밀 키</b>를 GitHub Secret <code>VAPID_PRIVATE_KEY</code>에 넣어요.</div><div class="btns"><button type="button" class="btn main" id="btn-vapid">알림 열쇠 만들기</button></div>') +
            '<div id="vapid-out"></div></div>' +
            '<div class="box"><span class="box-t">2. 이 기기</span>' + (why ? '<div class="hint warn">' + why + '</div>'
                : here ? '<div class="ok">✓ 이 기기는 알림을 받아요</div><div class="btns"><button type="button" class="btn small" id="btn-ptest">이 기기 알림 확인</button><button type="button" class="btn small danger" id="btn-poff">이 기기 알림 끄기</button></div>'
                    : '<div class="btns"><button type="button" class="btn main" id="btn-pon"' + (p.vapid_public ? '' : ' disabled') + '>🔔 이 기기에서 알림 받기</button></div>' + (p.vapid_public ? '' : '<div class="hint">먼저 1번을 해 주세요</div>')) + '</div>' +
            '<div class="box"><span class="box-t">3. 옵션</span><label class="switch"><span>알림에 내용 미리 보기<br><small class="hint">끄면 "새 메시지가 왔어요"만 보여요</small></span><input type="checkbox" id="p-prev"' + (p.preview !== false ? ' checked' : '') + '></label>' +
            '<div class="f-t">등록된 기기</div><ul class="devices">' + ((p.subs || []).map(function (s, i) {
                return '<li><span>' + esc(s.device || '기기') + (s.endpoint === mine ? ' (이 기기)' : '') + '<br><small class="hint">' + (s.at ? dayLabel(s.at) : '') + '</small></span><button type="button" class="btn small" data-sdel="' + i + '">빼기</button></li>';
            }).join('') || '<li><span class="hint">아직 없어요</span></li>') + '</ul></div>';
        var on = $('#btn-pon'); if (on) on.onclick = pushOn;
        var off = $('#btn-poff'); if (off) off.onclick = pushOff;
        var test = $('#btn-ptest'); if (test) test.onclick = async function () {
            var reg = await navigator.serviceWorker.ready;
            reg.showNotification(aiName(), { body: '알림이 잘 보여요 ♡ (이 기기 확인용)', icon: 'icons/icon2-192.png', tag: 'test' });
        };
        $('#btn-vapid').onclick = makeVapid;
        $('#p-prev').onchange = function () { var v = this.checked; Core.modifyJSON(PUSH, { subs: [] }, function (d) { d.preview = v; }, '알림 설정').then(function (d) { S.push = d; toast('저장했어요'); }).catch(function (e) { toast(errText(e)); }); };
        box.onclick = async function (e) {
            var b = e.target.closest('[data-sdel]'); if (!b) return;
            var s = p.subs[+b.dataset.sdel]; if (!s || !(await confirmBox((s.device || '기기') + ' 알림을 뺄까요?', '빼기'))) return;
            try { S.push = await Core.modifyJSON(PUSH, { subs: [] }, function (d) { d.subs = (d.subs || []).filter(function (x) { return x.endpoint !== s.endpoint; }); }, '알림 기기 빼기'); renderSettings(); }
            catch (err) { toast(errText(err)); }
        };
    }
    async function makeVapid() {
        if (S.push && S.push.vapid_public && !(await confirmBox('알림 열쇠를 새로 만들면 지금 등록된 기기가 모두 풀리고, Secret VAPID_PRIVATE_KEY도 새 값으로 바꿔야 해요. 할까요?', '새로 만들기'))) return;
        try {
            var kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
            var pub = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
            var priv = (await crypto.subtle.exportKey('jwk', kp.privateKey)).d;
            S.push = await Core.modifyJSON(PUSH, { subs: [] }, function (d) { d.vapid_public = pub; d.site = siteURL(); d.subs = []; if (d.preview == null) d.preview = true; }, '알림 열쇠');
            localStorage.removeItem('push_endpoint');
            await renderSettings();
            var out = $('#vapid-out');
            if (out) out.innerHTML = '<div class="f-t" style="margin-top:14px"><b>알림 비밀 키</b> — 지금 한 번만 보여요</div><div class="keybox" id="vapid-priv">' + esc(priv) + '</div>' +
                '<div class="btns"><button type="button" class="btn small" id="btn-vcopy">복사</button></div>' +
                '<ol class="hint"><li>GitHub 저장소 → Settings → Secrets and variables → Actions</li><li>New repository secret → 이름 <code>VAPID_PRIVATE_KEY</code>, 값 = 위 키 → Add secret</li><li>그다음 2번 "이 기기에서 알림 받기"</li></ol>';
            var vc = $('#btn-vcopy'); if (vc) vc.onclick = function () { copy(priv); };
        } catch (e) { toast(errText(e)); }
    }
    async function pushOn() {
        var perm = await Notification.requestPermission();          // 버튼 누른 바로 그때 물어봐야 함 (iOS)
        if (perm !== 'granted') { toast('알림이 꺼져 있어요. 아이폰 설정 → 알림 → 쿄헤이에서 켜 주세요', 4500); return; }
        try {
            var p = S.push || await loadPush();
            var reg = await navigator.serviceWorker.ready;
            var want = Core.unb64(p.vapid_public), sub = await reg.pushManager.getSubscription();
            if (sub) {
                var have = sub.options && sub.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
                if (!have || Core.b64(have) !== Core.b64(want)) { await sub.unsubscribe(); sub = null; }
            }
            if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
            var j = sub.toJSON();
            S.push = await Core.modifyJSON(PUSH, { subs: [] }, function (d) {
                d.subs = (d.subs || []).filter(function (s) { return s.endpoint !== j.endpoint; });
                d.subs.push({ endpoint: j.endpoint, keys: j.keys, device: deviceName(), at: stamp() });
                d.site = d.site || siteURL();
            }, '알림 기기 등록');
            localStorage.setItem('push_endpoint', j.endpoint);
            toast('이제 답장이 오면 알려 줄게요 🔔', 3000);
            renderSettings();
        } catch (e) { toast('알림 등록 실패: ' + errText(e), 4000); }
    }
    async function pushOff() {
        try {
            var reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription(), ep = localStorage.getItem('push_endpoint');
            if (sub) { ep = sub.endpoint; await sub.unsubscribe(); }
            S.push = await Core.modifyJSON(PUSH, { subs: [] }, function (d) { d.subs = (d.subs || []).filter(function (s) { return s.endpoint !== ep; }); }, '알림 기기 빼기');
            localStorage.removeItem('push_endpoint'); toast('이 기기 알림을 껐어요'); renderSettings();
        } catch (e) { toast(errText(e)); }
    }
    async function clearNotices() {          // 앱을 보고 있으면 쌓인 알림·배지 정리
        if (document.visibilityState !== 'visible') return;
        try {
            if (navigator.clearAppBadge) navigator.clearAppBadge();
            if ('serviceWorker' in navigator) {
                var reg = await navigator.serviceWorker.getRegistration();
                if (reg) (await reg.getNotifications()).forEach(function (n) { n.close(); });
            }
        } catch (e) { /* 지원 안 하는 기기 */ }
    }

    // ---------------------------------------------------------------- 처음 설정 (설치 마법사)
    function showSetup(msg) {
        $('#app').classList.add('hidden');
        var el = $('#setup'); el.classList.remove('hidden');
        var hasTok = !!Core.token();
        el.innerHTML = '<div class="mb"><div class="sb">' +
            '<h2>어서 와요</h2>' +
            '<div class="step">' + (hasTok ? '2 / 2 · 열쇠' : '1 / 2 · GitHub 토큰') + '</div>' + (msg ? '<div class="hint warn">' + esc(msg) + '</div>' : '') +
            '<div id="setup-body"></div></div></div>';
        if (!hasTok) setupToken(); else setupKey();
    }
    function setupToken() {
        $('#setup-body').innerHTML = '<ol><li>GitHub 프사 → Settings → Developer settings → Personal access tokens → <b>Fine-grained tokens</b> → Generate new token</li>' +
            '<li>Repository access: Only select repositories → <b>' + esc(Core.repo()) + '</b></li><li>Permissions: <b>Contents</b>, <b>Actions</b> 둘 다 Read and write</li><li>Generate → 복사해서 아래에 붙여넣기</li></ol>' +
            '<input type="password" id="su-tok" placeholder="github_pat_…" autocomplete="off"><div class="btns"><button type="button" class="btn main wide" id="su-tok-ok">확인</button></div>';
        $('#su-tok-ok').onclick = async function () {
            var v = $('#su-tok').value.trim(); if (!v) return;
            this.disabled = true; Core.token(v);
            try { await Core.api(''); showSetup(); }
            catch (e) { Core.token(''); this.disabled = false; toast('저장소를 못 열어요: ' + errText(e), 3500); }
        };
    }
    async function setupKey() {
        var body = $('#setup-body'); body.innerHTML = '<div class="wait">확인 중…</div>';
        var exists = false;
        try { var r = await Core.api('/contents/data/config.json?ref=main', { raw: true }); exists = r.ok; if (r.status === 401 || r.status === 403) { Core.token(''); return showSetup('토큰 권한을 확인해 주세요'); } }
        catch (e) { exists = false; }
        if (exists) {
            body.innerHTML = '<div class="hint">이미 쓰던 저장소예요. 처음 기기에서 만든 <b>열쇠</b>를 붙여 넣어 주세요.</div><input type="password" id="su-key" placeholder="열쇠 붙여넣기" autocomplete="off">' +
                '<div class="btns"><button type="button" class="btn main wide" id="su-key-ok">확인</button></div><div class="btns"><button type="button" class="btn small" id="su-back">토큰 다시 넣기</button></div>';
            $('#su-key-ok').onclick = async function () {
                var v = $('#su-key').value.trim(); if (!v) return;
                Core.keyText(v);
                try { await Core.readJSON(CONF, {}); $('#setup').classList.add('hidden'); start(); }
                catch (e) { Core.keyText(''); toast(errText(e)); }
            };
        } else {
            var key = Core.newKey();
            body.innerHTML = '<div class="hint">대화를 잠글 <b>열쇠</b>예요. 이 열쇠가 있어야 대화를 열 수 있어요.</div><div class="keybox">' + esc(key) + '</div>' +
                '<div class="btns"><button type="button" class="btn" id="su-copy">복사</button></div><ol><li>GitHub 저장소 → Settings → Secrets and variables → Actions → <b>New repository secret</b></li>' +
                '<li>Name: <code>VAULT_KEY</code>, Secret: 위 열쇠 → Add secret</li><li><b>메모장 등에 따로 보관</b>하세요. 잃어버리면 대화를 못 열어요.</li></ol>' +
                '<label class="switch"><span>Secret에 넣고 따로 보관했어요</span><input type="checkbox" id="su-done"></label>' +
                '<div class="btns"><button type="button" class="btn main wide" id="su-key-ok" disabled>시작하기</button></div><div class="btns"><button type="button" class="btn small" id="su-back">토큰 다시 넣기</button></div>';
            $('#su-copy').onclick = function () { copy(key); };
            $('#su-done').onchange = function () { $('#su-key-ok').disabled = !this.checked; };
            $('#su-key-ok').onclick = async function () {
                this.disabled = true; Core.keyText(key);
                try {
                    await Core.modifyJSON(CONF, {}, function (d) { var o = clone(DEFAULT_CONF); Object.keys(d || {}).forEach(function (k) { o[k] = d[k]; }); return o; }, '처음 설정');
                    $('#setup').classList.add('hidden'); S.setPage = 'profile'; await start('settings');
                    toast('이름·프롬프트·모델부터 저장해 주세요 ♡', 3500);
                } catch (e) { Core.keyText(''); this.disabled = false; toast(errText(e), 3500); }
            };
        }
        $('#su-back').onclick = function () { Core.token(''); showSetup(); };
    }

    // ---------------------------------------------------------------- 시작
    async function reloadAll() {
        var res = await Promise.all([Core.readJSON(CONF, {}), Core.readJSON(CHAT, EMPTY()), Core.readJSON(THEME, null).catch(function () { return { data: null }; }),
            Core.readJSON(STAMPS, null).catch(function () { return { data: null }; })]);
        S.stamps = Object.assign({ packs: [] }, res[3].data || {});
        S.conf = res[0].data || {}; S.draft = clone(S.conf);
        adopt(res[1].data);
        if (res[2].data) { S.theme = Object.assign({ use: 'candy', dark: 'night', mine: [], emoji: [] }, res[2].data); cacheTheme(); }
        applyTheme(); loadEmoji();
    }
    async function start(tab) {
        if (!Core.token() || !Core.keyText()) return showSetup();
        $('#app').classList.remove('hidden');
        try { await reloadAll(); }
        catch (e) {
            if (e.code || e.status === 401 || e.status === 403) {
                if (e.code === 'badkey' || e.code === 'nokey') Core.keyText('');
                if (e.status === 401 || e.status === 403 || e.code === 'notoken') Core.token('');
                return showSetup(errText(e));
            }
            toast(errText(e), 3500);
        }
        S.loaded = true;
        go(tab || (location.hash || '#chat').slice(1).replace(/[^a-z]/g, '') || 'chat');
        if (TABS.indexOf(S.tab) < 0) go('chat');
        clearNotices();
        resume();
        callCheck();
        wakeAI();
    }

    // 아이폰 키보드: 보이는 높이에 맞춰 화면 크기 조절 (입력창이 키보드에 안 가려지게)
    function fitViewport() {
        var vv = window.visualViewport; if (!vv) return;
        var root = document.documentElement.style;
        var f = function () {
            root.setProperty('--app-h', vv.height + 'px');
            root.setProperty('--app-top', vv.offsetTop + 'px');
            if (S.tab === 'chat' && document.activeElement === $('#input')) toBottom();
            placePreview();
        };
        vv.addEventListener('resize', f); vv.addEventListener('scroll', f); f();
    }

    // 옛 화면(index.html)이 캐시에 남아 새 코드랑 섞이면 → 한 번만 새로 받아오기
    function stalePage() {
        if ($('#cmenu') && $('#btn-menu') && $('#btn-stamp') && $('#stamp-panel')) return false;
        var last = +(sessionStorage.getItem('stale_reload') || 0);
        if (Date.now() - last < 60000) return false;          // 방금 했으면 무한 반복 막기
        sessionStorage.setItem('stale_reload', String(Date.now()));
        location.replace(location.pathname + '?v=' + Date.now() + location.hash);
        return true;
    }

    // 시작하다 터지면 하얀 화면 대신 안내 띄우기
    function showCrash(e) {
        var d = document.createElement('div');
        d.style.cssText = 'position:fixed;inset:0;z-index:99;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;background:#fff;color:#333;font:15px/1.5 sans-serif;text-align:center';
        d.innerHTML = '<div>화면을 여는 중에 문제가 생겼어요 (｡•́︿•̀｡)<br>새로 고침을 눌러 주세요</div>' +
            '<button type="button" style="padding:10px 22px;border:0;border-radius:20px;background:#f4c6d7;font:inherit">새로 고침</button>' +
            '<small style="color:#999;word-break:break-all"></small>';
        d.querySelector('small').textContent = String(e && (e.message || e) || '').slice(0, 200);
        d.querySelector('button').onclick = function () { location.replace(location.pathname + '?v=' + Date.now()); };
        document.body.appendChild(d);
    }

    function init() {
        if (stalePage()) return;
        try { init0(); } catch (e) { console.error(e); showCrash(e); }
    }

    function init0() {
        log = $('#log');
        try { var tc = JSON.parse(localStorage.getItem('theme_cache') || 'null'); if (tc) S.theme = Object.assign(S.theme, tc); } catch (e) {}
        applyTheme();
        darkMQ.addEventListener && darkMQ.addEventListener('change', function () { applyTheme(); });
        fitViewport();
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('sw.js', { scope: './' }).catch(function () {});
            navigator.serviceWorker.addEventListener('message', function (e) { if (e.data && e.data.type === 'open' && S.loaded) { go(e.data.tab === 'letter' || e.data.tab === 'feed' ? e.data.tab : 'chat'); reloadChat(true); } });
        }

        // 탭
        $('#tabs').onclick = function (e) {
            var b = e.target.closest('[data-tab]'); if (!b) return;
            if (b.dataset.tab === S.tab) { if (S.tab === 'settings') { S.setPage = null; editing = null; stampOpen = null; applyTheme(); renderSettings(); } if (S.tab === 'letter') { S.letterOpen = null; renderLetters(); } if (S.tab === 'feed') { S.feedView = null; S.feedStack = []; renderFeed(); $('#feed').scrollTop = 0; } }
            go(b.dataset.tab);
        };

        // 채팅
        var ta = $('#input');
        var sendBtn = $('#btn-send');
        var sendState = updateSend;
        ta.addEventListener('input', function () {
            autoGrow(ta); sendState(); placePreview(); S.lastType = Date.now();
            if (S.timer && !ta.value.trim()) schedule();          // 쓰던 걸 다 지웠으면 다시 7초
        });
        ta.addEventListener('focus', function () { openStampPanel(false, true); $('#app').classList.add('typing'); setTimeout(toBottom, 300); });
        ta.addEventListener('blur', function () { setTimeout(function () { if (document.activeElement !== ta) $('#app').classList.remove('typing'); }, 150); });
        ta.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && !isTouch()) { e.preventDefault(); $('#composer').requestSubmit(); }
        });
        $('#composer').onsubmit = function (e) {
            e.preventDefault();
            var v = ta.value.replace(/\s+$/, ''), st = !!stampSel; if (!v.trim() && !st) return;
            if (st) sendStamp();                                    // 카톡처럼: 고른 스탬프 먼저, 그다음 글
            if (!v.trim()) return;
            ta.value = ''; autoGrow(ta); sendState();
            if (isTouch()) ta.focus();
            send(v).catch(function () {});
        };
        $('#btn-send').addEventListener('mousedown', function (e) { e.preventDefault(); });     // 보내도 키보드 안 내려가게
        $('#btn-photo').onclick = function () { $('#file-photo').click(); };
        $('#btn-stamp').addEventListener('mousedown', function (e) { e.preventDefault(); });
        $('#btn-stamp').onclick = function () { openStampPanel(); };
        $('#stamp-panel').onclick = function (e) {
            var t = e.target.closest('[data-sptab]');
            if (t) { localStorage.setItem('stamp_tab', t.dataset.sptab); clearStampSel(); renderStampPanel(); $('#stamp-panel .sp-grid').scrollTop = 0; return; }
            var b = e.target.closest('[data-st]'); if (b) pickStamp(b.dataset.st);
        };
        $('#stamp-preview').onclick = function (e) {
            if (e.target.closest('.pv-x')) { clearStampSel(); return; }
            sendStamp();
        };
        $('#file-photo').onchange = async function (e) {
            var f = e.target.files[0]; e.target.value = ''; if (!f) return;
            toast('사진 올리는 중…', 10000);
            try {
                var r = await Core.uploadImage(f, 'chat'); picURL[r.path] = r.url;
                var cap = ta.value.trim(); ta.value = ''; autoGrow(ta); sendState();
                toast('보냈어요'); send(cap, r).catch(function () {});
            } catch (err) { toast('사진을 못 올렸어요: ' + errText(err), 3500); }
        };
        log.addEventListener('scroll', function () {
            if (log.scrollTop < 60 && (S.chat.chat || []).length > S.shown) { S.shown += 200; renderChat(); }
        });
        var lastTap = { id: '', t: 0 };
        log.addEventListener('click', function (e) {
            if (e.target.closest('[data-stopwait]')) stopWait();
            var cr = e.target.closest('[data-callrow]'); if (cr && !S.picking) callRowTap(cr.dataset.callrow);
        });
        log.addEventListener('click', function (e) {           // 골라서 지우기: 말풍선 줄을 누르면 골라짐
            if (!S.picking || e.target.closest('#more')) return;
            var row = e.target.closest('[data-row]'); if (!row) return;
            e.stopPropagation(); e.preventDefault();
            var id = row.dataset.row; if (S.sel[id]) delete S.sel[id]; else S.sel[id] = 1; markSel();
        }, true);
        log.addEventListener('click', function (e) {
            var eg = e.target.closest('[data-evgo]');
            if (eg && !S.picking) { var ev = (S.chat.events || []).filter(function (x) { return x.id === eg.dataset.evgo; })[0]; openCal(ev ? ev.date : null); return; }
            if (e.target.closest('#more')) { S.shown += 200; renderChat(); return; }
            var rq = e.target.closest('[data-rq]'); if (rq && !S.picking) { jumpTo(rq.dataset.rq); return; }
            if (e.target.closest('[data-retry]')) { var row = e.target.closest('[data-row]'); if (row) { S.failed = {}; renderChat(); kick(); } return; }
            var st = e.target.closest('img.stamp-img[data-stamp]');
            if (st && st.src && !S.picking) { replayStamp(st); return; }
            var pic = e.target.closest('.pic img'); if (pic && pic.src) { var v = $('#viewer'); $('img', v).src = pic.src; v.classList.remove('hidden'); return; }
            var chip = e.target.closest('.bub.chip');
            if (chip) {                                     // OOC 칩 두 번 누르면 원문 수정
                var now = Date.now();
                if (lastTap.id === chip.dataset.id && now - lastTap.t < 400) {
                    var r = findRow(chip.dataset.id);
                    if (r) editBox('OOC 원문', r.text || '').then(function (t) { if (t != null) patchRow(r.id, function (x) { x.text = t; }, '수정'); });
                    lastTap = { id: '', t: 0 };
                } else lastTap = { id: chip.dataset.id, t: now };
            }
        });
        longPress(log, '.bub:not(.typing)', bubbleMenu);
        swipeReply(log);
        swipeBack();
        $('#reply-bar').addEventListener('click', function (e) { if (e.target.closest('.rb-x')) clearReply(); else if (S.replyTo) jumpTo(S.replyTo); });
        $('#viewer').onclick = function () { this.classList.add('hidden'); };
        $('#btn-search').onclick = openSearch;
        $('#btn-call').onclick = openPhone;
        $('#btn-menu').onclick = openChatMenu;
        $('#cmenu').onclick = function (e) {
            var b = e.target.closest('[data-cm]'); if (!b) return;
            var k = b.dataset.cm;
            if (k === 'back') return closeChatMenu();
            if (k === 'sub') { S.lang = S.lang === 'ko' ? 'ja' : 'ko'; localStorage.setItem('sub_lang', S.lang); renderChatMenu(); $$('#cmenu img[data-cmi]').forEach(function (img) { assetURL(img.dataset.cmi, img.dataset.mime).then(function (u) { if (u) img.src = u; }); }); renderChat(); renderLetters(); if (S.letterOpen) renderLetter(); toast(S.lang === 'ko' ? '자막: 한국어' : '자막: 일본어 원문 + 해석'); return; }
            if (k === 'favs' || k === 'notes' || k === 'qna' || k === 'cal') {     // 메뉴 위에 겹쳐 열기 → 뒤로가기 하면 메뉴로
                if (k === 'favs') openFavs(); else if (k === 'notes') openNotes(); else if (k === 'qna') openQna(); else openCal();
                $('#overlay').classList.add('above');
                return;
            }
            closeChatMenu(true);
            if (k === 'reload') { reloadChat(); toast('새로 읽었어요'); }
            else if (k === 'pick') startPick();
            else if (k === 'reset') resetChat();
            else { S.setPage = k === 'settings' ? null : k; stampOpen = null; go('settings'); renderSettings(); }
        };
        $('#who').onclick = function () { S.setPage = 'profile'; go('settings'); };

        // 댓글 스탬프: 고르기 · 빼기 · 다시 재생
        document.addEventListener('click', function (e) {
            var b = e.target.closest('[data-cmst]'); if (b) { cmPicker(b.dataset.cmst); return; }
            if (e.target.closest('.cm-pend .pv-x')) { cmStamp = null; cmPendShow(); return; }
            var st = e.target.closest('img.cm-stamp[src], .cm-pend img[src], #letter-view img.stamp-img[src]'); if (st) replayStamp(st);
        });

        // 피드
        $('#feed').addEventListener('click', feedClick);
        longPress($('#feed'), 'article.fp', function (el) { feedMenu(el.dataset.fp); });
        $('#feed-back').onclick = feedBack;
        $('#feed-new').onclick = function () { feedCompose(null); };
        $('#feed-reply').addEventListener('click', function (e) {
            if (e.target.closest('#fd-send')) return feedReply();
            if (e.target.closest('[data-fto-x]')) { S.feedTo = null; renderFeed(); }
        });
        $('#feed-me').onclick = openDrawer;
        $('#feed-drawer').addEventListener('click', drawerClick);
        swipeDrawer($('#tab-feed'));

        // 편지
        $('#letters').addEventListener('click', function (e) {
            if (e.target.closest('#btn-letter')) { askLetter(letterDay(), false); return; }
            var it = e.target.closest('[data-letter]'); if (it) { S.letterOpen = it.dataset.letter; renderLetters(); $('#letter-view').scrollTop = 0; }
        });
        longPress($('#letters'), '[data-letter]', function (el) { letterMenu(el.dataset.letter); });
        longPress($('#letter-view'), '.paper', function (el) { letterMenu(el.dataset.paper); });
        longPress($('#letter-view'), '.thread .bub[data-id]', function (el) { if (S.letterOpen) cmMenu('letter', S.letterOpen, el.dataset.id.replace(/_st$/, '')); });
        longPress($('#overlay'), '.diary-paper[data-dpaper], [data-diary]', function (el) { if (S.notesOn) diaryMenu(el.dataset.dpaper || el.dataset.diary); });
        longPress($('#overlay'), '.qa-ans[data-qans]', function (el) { if (S.qnaOn) qnaAnsMenu(el.dataset.qans); });
        longPress($('#overlay'), '.ncm[data-qcmid]', function (el) { if (S.qnaOn && S.qnaOpen) cmMenu('qna', S.qnaOpen, el.dataset.qcmid); });
        $('#letter-view').addEventListener('click', function (e) {
            if (e.target.closest('#btn-reply')) sendReply(S.letterOpen);
            if (e.target.closest('#btn-reask')) askReply(S.letterOpen);
        });
        $('#letter-back').onclick = function () { S.letterOpen = null; renderLetters(); };

        // 설정
        $('#settings').addEventListener('click', function (e) {
            var b = e.target.closest('[data-page]'); if (b && !S.setPage) { S.setPage = b.dataset.page; renderSettings(); }
        });
        $('#set-back').onclick = function () {
            if (editing) { editing = null; applyTheme(); renderSettings(); return; }
            if (stampOpen) { stampOpen = null; play($('#settings'), 'pop-in'); renderSettings(); return; }
            S.setPage = null; renderSettings();
        };
        $('#btn-save').onclick = saveConf;
        $('#btn-revert').onclick = function () { S.draft = clone(S.conf); renderSettings(); updateSavebar(); };

        // 돌아왔을 때 다시 읽기
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'hidden') { revealAll(); return flushOnHide(); }
            if (S.loaded && !S.running) reloadChat(true).then(resume).then(wakeAI);
            clearNotices();
        });
        window.addEventListener('pagehide', flushOnHide);
        window.addEventListener('beforeunload', function (e) { if (S.saving.length) { e.preventDefault(); e.returnValue = ''; } });

        start();
    }

    document.addEventListener('DOMContentLoaded', init);
})();
