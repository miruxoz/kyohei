/* ==========================================================================
   theme.js — 着せかえ(갈아입히기) 테마
   - 테마 한 세트 = 글꼴 + 색 + 배경 무늬(또는 내 사진) + 말풍선 모양 + 하단 탭 아이콘
   - 무늬·아이콘은 전부 여기서 그린 오리지널 도트 그림 (외부 캐릭터 없음)
   - Theme.apply(theme, resolveImage) 로 화면에 입힘. resolveImage(path, mime) → Promise<blob 주소>
   ========================================================================== */
(function (g) {
    'use strict';

    // ---------------------------------------------------------------- 글꼴
    var FONTS = {
        thinmulmaru: { name: 'ThinMulmaru (얇은 물마루)', css: "'ThinMulmaru', 'Mona12', sans-serif" },
        mona12: { name: 'Mona12', css: "'Mona12', 'ThinMulmaru', sans-serif" },
        umdot12: { name: 'Umdot12', css: "'Umdot12', 'Mona12', sans-serif" },
        system: { name: '기본 (아이폰 글씨)', css: "-apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Noto Sans KR', 'Hiragino Sans', sans-serif" }
    };

    var BUBBLES = {
        sticker: '스티커 (흰 테두리 + 그림자)',
        round: '말랑 (꼬리 달린 둥근 말풍선)',
        square: '네모 창 (옛날 홈페이지 창)',
        pixel: '도트 (계단 모서리)',
        dashed: '점선 편지지',
        image: '카톡 테마 말풍선 그림'
    };

    var PATTERNS = {
        candy: '별·하트·야구공 도트',
        hearts: '하트 도트',
        gingham: '깅엄 체크',
        dots: '물방울',
        stripe: '캔디 줄무늬',
        clouds: '도트 구름',
        stars: '밤하늘 별',
        plain: '무늬 없음'
    };

    var ICONSETS = { pixel: '도트 아이콘', line: '얇은 선 아이콘', heart: '하트 도트 아이콘' };

    // ---------------------------------------------------------------- 기본 테마 (전부 오리지널)
    //   c: bg 배경 · p1~p3 무늬 색 · bar 위 막대 · tab 아래 탭 · panel 카드 · line 테두리 · text 글자 · sub 흐린 글자
    //      accent 포인트 · accentText 포인트 위 글자 · me/meText/meLine 내 말풍선 · ai/aiText/aiLine 상대 말풍선 · shadow 그림자
    var PRESETS = [
        {
            id: 'candy', name: '딸기우유 초코', deco: '♡', font: 'thinmulmaru', fs: 15, bubble: 'sticker', pattern: 'candy', icons: 'pixel',
            c: { bg: '#fff8ec', p1: '#f3a6c8', p2: '#9fd3f2', p3: '#6b4433', bar: '#fbd9e8', tab: '#fffdf8', panel: '#fffdf8',
                line: '#2a1f1d', text: '#111111', sub: '#8a7b78', accent: '#ef8fbf', accentText: '#111111',
                me: '#f8c8dd', meText: '#111111', meLine: '#2a1f1d', ai: '#ffffff', aiText: '#111111', aiLine: '#2a1f1d', shadow: '#c9a99a' }
        },
        {
            id: 'soda', name: '소다 하늘', deco: '☁', font: 'mona12', fs: 15, bubble: 'round', pattern: 'clouds', icons: 'pixel',
            c: { bg: '#cfeaf8', p1: '#ffffff', p2: '#f6b9d3', p3: '#8cc6ea', bar: '#e9f6fd', tab: '#ffffff', panel: '#ffffff',
                line: '#1f2a33', text: '#111111', sub: '#6f8796', accent: '#77bfe8', accentText: '#111111',
                me: '#bfe6fb', meText: '#111111', meLine: '#1f2a33', ai: '#ffffff', aiText: '#111111', aiLine: '#1f2a33', shadow: '#9cc8e0' }
        },
        {
            id: 'choco', name: '초코 체크', deco: '✦', font: 'umdot12', fs: 15, bubble: 'square', pattern: 'gingham', icons: 'pixel',
            c: { bg: '#fff6e6', p1: '#c79a80', p2: '#f3b5cf', p3: '#6b4433', bar: '#f1dccb', tab: '#fffaf1', panel: '#fffaf1',
                line: '#2b1d17', text: '#111111', sub: '#8d7465', accent: '#b98466', accentText: '#ffffff',
                me: '#ecd6c4', meText: '#111111', meLine: '#2b1d17', ai: '#fffdf8', aiText: '#111111', aiLine: '#2b1d17', shadow: '#b08f7b' }
        },
        {
            id: 'strawberry', name: '딸기 물방울', deco: '❀', font: 'thinmulmaru', fs: 15, bubble: 'dashed', pattern: 'dots', icons: 'heart',
            c: { bg: '#fde4ef', p1: '#ffffff', p2: '#f5b8d2', p3: '#a9d8f3', bar: '#ffffff', tab: '#ffffff', panel: '#fffafc',
                line: '#2a1d22', text: '#111111', sub: '#9a7f8a', accent: '#ee92bf', accentText: '#111111',
                me: '#ffffff', meText: '#111111', meLine: '#e17fae', ai: '#fff6d9', aiText: '#111111', aiLine: '#c99a6e', shadow: '#f0b6cf' }
        },
        {
            id: 'mint', name: '민트 캔디', deco: '✧', font: 'mona12', fs: 15, bubble: 'pixel', pattern: 'stripe', icons: 'pixel',
            c: { bg: '#e9f8f1', p1: '#c6eedd', p2: '#f6c3d9', p3: '#5f9e86', bar: '#d6f3e7', tab: '#fbfffd', panel: '#fbfffd',
                line: '#18261f', text: '#111111', sub: '#6d8b7e', accent: '#7fd1ae', accentText: '#111111',
                me: '#c9f0de', meText: '#111111', meLine: '#18261f', ai: '#ffffff', aiText: '#111111', aiLine: '#18261f', shadow: '#9dcdb8' }
        },
        {
            id: 'night', name: '별밤 (다크)', deco: '☆', font: 'thinmulmaru', fs: 15, bubble: 'sticker', pattern: 'stars', icons: 'pixel', dark: true,
            c: { bg: '#1d2140', p1: '#fff1a8', p2: '#f6b6d3', p3: '#9fd3f2', bar: '#262b52', tab: '#20244a', panel: '#262b52',
                line: '#0b0d22', text: '#f5f3ff', sub: '#a6a9cf', accent: '#f3a6c8', accentText: '#111111',
                me: '#f6bfd8', meText: '#111111', meLine: '#0b0d22', ai: '#343a6e', aiText: '#f5f3ff', aiLine: '#0b0d22', shadow: '#0b0d22' }
        }
    ];

    // ---------------------------------------------------------------- 도트 그림
    //   글자 하나 = 한 칸. 팔레트에 없는 글자(.)는 빈칸. 가로로 이어진 칸은 하나로 합쳐 그림
    function pix(rows, pal, s, ox, oy) {
        var out = '';
        rows.forEach(function (r, y) {
            var x = 0;
            while (x < r.length) {
                var ch = r[x], w = 1;
                while (x + w < r.length && r[x + w] === ch) w++;
                if (pal[ch]) out += '<rect x="' + ((ox || 0) + x * s) + '" y="' + ((oy || 0) + y * s) + '" width="' + (w * s) + '" height="' + s + '" fill="' + pal[ch] + '"/>';
                x += w;
            }
        });
        return out;
    }

    var SPRITE = {
        star: ['..a..', '.aaa.', 'aaaaa', '.aaa.', '.a.a.'],
        heart: ['.aa.aa.', 'aaaaaaa', 'aaaaaaa', '.aaaaa.', '..aaa..', '...a...'],
        ball: ['..oooo..', '.owwwwo.', 'orwwwwro', 'owrwwrwo', 'owrwwrwo', 'orwwwwro', '.owwwwo.', '..oooo..'],
        spark: ['.a.', 'aaa', '.a.'],
        dot: ['a'],
        cloud: ['....aaa.....', '..aaaaaaa...', '.aaaaaaaaaa.', 'aaaaaaaaaaaa', '.aaaaaaaaaa.']
    };

    function svgURL(w, h, inner, bg) {
        var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h +
            '" shape-rendering="crispEdges">' + (bg ? '<rect width="100%" height="100%" fill="' + bg + '"/>' : '') + inner + '</svg>';
        return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
    }

    function ball(c, x, y) { return pix(SPRITE.ball, { o: c.p3, w: '#ffffff', r: '#e2566f' }, 2, x, y); }

    var MAKE = {
        candy: function (c) {
            return [128, pix(SPRITE.heart, { a: c.p1 }, 2, 8, 10) + pix(SPRITE.star, { a: c.p2 }, 2, 70, 6) +
                ball(c, 38, 56) + pix(SPRITE.star, { a: c.p1 }, 2, 100, 54) + pix(SPRITE.heart, { a: c.p2 }, 2, 84, 100) +
                pix(SPRITE.spark, { a: c.p3 }, 2, 16, 96) + pix(SPRITE.spark, { a: c.p1 }, 2, 112, 26) +
                pix(SPRITE.dot, { a: c.p3 }, 2, 52, 30) + pix(SPRITE.dot, { a: c.p2 }, 2, 6, 66) + pix(SPRITE.dot, { a: c.p1 }, 2, 60, 112)];
        },
        hearts: function (c) {
            return [72, pix(SPRITE.heart, { a: c.p1 }, 2, 6, 8) + pix(SPRITE.heart, { a: c.p2 }, 2, 42, 44) +
                pix(SPRITE.dot, { a: c.p3 }, 2, 50, 14) + pix(SPRITE.dot, { a: c.p3 }, 2, 14, 54)];
        },
        gingham: function (c) {
            return [32, '<rect x="0" y="0" width="16" height="32" fill="' + c.p1 + '" opacity=".28"/>' +
                '<rect x="0" y="0" width="32" height="16" fill="' + c.p1 + '" opacity=".28"/>' +
                pix(SPRITE.heart, { a: c.p2 }, 1, 20, 21)];
        },
        dots: function (c) {
            return [40, '<circle cx="10" cy="10" r="5" fill="' + c.p1 + '"/><circle cx="30" cy="30" r="5" fill="' + c.p1 + '"/>' +
                pix(SPRITE.dot, { a: c.p2 }, 2, 29, 9) + pix(SPRITE.dot, { a: c.p3 }, 2, 9, 29)];
        },
        stripe: function (c) {
            return [36, '<rect x="0" y="0" width="12" height="36" fill="' + c.p1 + '"/>' +
                pix(SPRITE.spark, { a: c.p2 }, 2, 21, 6) + pix(SPRITE.dot, { a: c.p3 }, 2, 23, 26)];
        },
        clouds: function (c) {
            return [140, pix(SPRITE.cloud, { a: c.p1 }, 3, 8, 14) + pix(SPRITE.cloud, { a: c.p1 }, 3, 78, 84) +
                pix(SPRITE.star, { a: c.p2 }, 2, 96, 24) + pix(SPRITE.spark, { a: c.p3 }, 2, 26, 104) +
                pix(SPRITE.heart, { a: c.p2 }, 2, 40, 60) + pix(SPRITE.dot, { a: c.p1 }, 2, 120, 60)];
        },
        stars: function (c) {
            return [140, pix(SPRITE.star, { a: c.p1 }, 2, 14, 18) + pix(SPRITE.spark, { a: c.p2 }, 2, 80, 10) +
                pix(SPRITE.star, { a: c.p3 }, 2, 96, 76) + pix(SPRITE.spark, { a: c.p1 }, 2, 40, 96) +
                pix(SPRITE.heart, { a: c.p2 }, 2, 54, 50) + pix(SPRITE.dot, { a: c.p1 }, 2, 120, 40) +
                pix(SPRITE.dot, { a: c.p3 }, 2, 10, 70) + pix(SPRITE.dot, { a: c.p2 }, 2, 110, 124) + pix(SPRITE.dot, { a: c.p1 }, 2, 70, 130)];
        },
        plain: function () { return null; }
    };

    function patternCSS(kind, c) {
        var r = (MAKE[kind] || MAKE.candy)(c);
        if (!r) return 'none';
        return svgURL(r[0], r[0], r[1]);
    }

    // ---------------------------------------------------------------- 하단 탭 아이콘 (currentColor = 선, .f = 채움)
    var ICON_PIX = {
        chat: ['..ooooooooo..', '.offfffffffo.', 'offfffffffffo', 'offoffoffoffo', 'offfffffffffo', '.offfffffffo.',
            '..oofooooooo.', '...ofo.......', '...oo........'],
        letter: ['ooooooooooooo', 'oofffffffffoo', 'ofofffffffofo', 'offofffffoffo', 'offfofffofffo',
            'offffofoffffo', 'offfffofffffo', 'offfffffffffo', 'ooooooooooooo'],
        feed: ['......oooo...', '.....offffo..', '....offwfffoo', '....offfffo..', '.oooffffffo..', 'offffffffffo.', '.offffffffffo',
            '..offfffffffo', '...offffffo..', '....oooooo...', '.....o..o....'],
        settings: ['.....ooo.....', '.oo..ofo..oo.', '.ofooofooofo.', '..offfffffo..', '.ooffoooffoo.', 'offfo...offfo',
            'offfo...offfo', 'offfo...offfo', '.ooffoooffoo.', '..offfffffo..', '.ofooofooofo.', '.oo..ofo..oo.', '.....ooo.....']
    };
    var ICON_HEART = {
        chat: ['..ooo.ooo..', '.offfofffo.', 'offwffffffo', 'offfffffffo', 'offfffffffo', '.offfffffo.', '..offfffo..', '...offfo...', '....ofo....', '.....o.....'],
        letter: ['ooooooooooo', 'oofffffffoo', 'ofofffffofo', 'offofffoffo', 'offfofofffo', 'offffoffffo', 'offfffffffo', 'ooooooooooo'],
        feed: ['.....ooo...', '....offfo..', '...offwfoo.', '...offffo..', 'oooofffffo.', 'offfffffffo', '.offffffffo', '..offfffffo', '...oooooo..', '....o..o...'],
        settings: ['oo.......oo', 'ofoo...oofo', 'offfo.offfo', 'offffoffffo', 'offfooofffo', 'offo.o.offo', 'ooo.ofo.ooo', '....ofo....', '....o.o....']
    };

    function pixIcon(rows) {
        var w = rows[0].length, h = rows.length, s = 2;
        return '<svg class="ico" viewBox="0 0 ' + (w * s) + ' ' + (h * s) + '" shape-rendering="crispEdges" aria-hidden="true">' +
            pix(rows, { o: 'currentColor' }, s) + '<g class="f">' + pix(rows, { f: 'currentColor' }, s) + '</g>' +
            pix(rows, { w: '#fff' }, s) + '</svg>';
    }
    var LINE = {
        chat: '<path d="M4 5h16v11H10l-4 3v-3H4z"/><path d="M8 10.5h.01M12 10.5h.01M16 10.5h.01" stroke-width="2.2" stroke-linecap="round"/>',
        letter: '<rect x="3.5" y="6" width="17" height="12"/><path d="M3.5 6.5l8.5 6.5 8.5-6.5"/>',
        feed: '<path d="M5.5 13.5c0-4.2 2.9-7.5 6.8-7.5 2.4 0 4 1.1 5 2.9l2.7 1.1-2.6 1.1c-.2 4.6-3.4 7.4-7.6 7.4H4c1-.9 1.5-2.2 1.5-5z"/><path d="M14.6 9v.01" stroke-width="2.4" stroke-linecap="round"/>',
        settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>'
    };
    function icon(set, tab) {
        if (set === 'line') return '<svg class="ico line" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">' + LINE[tab] + '</svg>';
        return pixIcon((set === 'heart' ? ICON_HEART : ICON_PIX)[tab]);
    }

    // ---------------------------------------------------------------- 그 밖 도트 그림 (꾸밈용)
    function sprite(name, color, s) {
        var rows = SPRITE[name], pal = name === 'ball' ? { o: color || '#6b4433', w: '#fff', r: '#e2566f' } : { a: color || 'currentColor' };
        s = s || 2;
        return '<svg class="spr" width="' + (rows[0].length * s) + '" height="' + (rows.length * s) + '" shape-rendering="crispEdges" aria-hidden="true">' +
            pix(rows, pal, s) + '</svg>';
    }

    // ---------------------------------------------------------------- 입히기
    var HEX = /^#[0-9a-f]{3,8}$/i;
    function clean(t) {                       // 저장된 테마에 이상한 값이 섞여도 안전하게
        var base = PRESETS.filter(function (p) { return p.id === t.base; })[0] || PRESETS[0];
        var c = {};
        Object.keys(base.c).forEach(function (k) { c[k] = HEX.test((t.c || {})[k]) ? t.c[k] : base.c[k]; });
        return {
            id: t.id, name: String(t.name || '내 테마').slice(0, 30), deco: String(t.deco || base.deco || '♡').slice(0, 2),
            font: FONTS[t.font] ? t.font : base.font, fs: Math.min(20, Math.max(11, +t.fs || base.fs)),
            bubble: BUBBLES[t.bubble] && (t.bubble !== 'image' || cleanBubbleImg(t.bubbleImg)) ? t.bubble : base.bubble, pattern: PATTERNS[t.pattern] ? t.pattern : base.pattern,
            icons: ICONSETS[t.icons] ? t.icons : base.icons, c: c, base: t.base || base.id, dark: !!t.dark,
            bgImg: t.bgImg && t.bgImg.path ? { path: String(t.bgImg.path), mime: String(t.bgImg.mime || ''), fit: t.bgImg.fit === 'tile' ? 'tile' : 'cover' } : null,
            iconImg: t.iconImg || {}, iconImgOn: t.iconImgOn || {},
            emptyImg: t.emptyImg && t.emptyImg.path ? { path: String(t.emptyImg.path), mime: String(t.emptyImg.mime || '') } : null,
            bubbleImg: cleanBubbleImg(t.bubbleImg), kakao: !!t.kakao
        };
    }

    // 카톡 테마 말풍선 그림: 늘어나는 점(sx, sy)·크기(w, h)는 포인트 단위, s = 그림 배율(@2x → 2), pad = 글자 여백 [위, 왼, 아래, 오른]
    //   01 = 첫 말풍선(꼬리) · 02 = 이어지는 말풍선. 02 는 숫자가 따로 (w2, h2, sx2, sy2, s2, pad2)
    function cleanSide(x) {
        if (!x || !x.img1 || !x.img1.path) return null;
        var n = function (v, d) { if (v == null || v === '') return d; v = +v; return isFinite(v) && v >= 0 && v < 2000 ? v : d; };
        var img = function (i) { return i && i.path ? { path: String(i.path), mime: String(i.mime || 'image/png') } : null; };
        var pads = function (p, d) { return Array.isArray(p) && p.length === 4 ? p.map(function (v) { return n(v, 10); }) : d; };
        var pad = pads(x.pad, [10, 12, 8, 12]);
        var out = { img1: img(x.img1), img2: img(x.img2) || img(x.img1), w: n(x.w, 40), h: n(x.h, 35), sx: n(x.sx, 20), sy: n(x.sy, 17), s: n(x.s, 2) || 2, pad: pad };
        if (x.w2 != null && x.h2 != null) {
            out.w2 = n(x.w2, out.w); out.h2 = n(x.h2, out.h); out.sx2 = n(x.sx2, Math.floor(out.w2 / 2)); out.sy2 = n(x.sy2, Math.floor(out.h2 / 2));
            out.s2 = n(x.s2, out.s) || out.s; out.pad2 = pads(x.pad2, pad);
        }
        return out;
    }
    function cleanBubbleImg(b) {
        if (!b) return null;
        var me = cleanSide(b.me), ai = cleanSide(b.ai);
        return me && ai ? { me: me, ai: ai } : null;
    }
    function bubbleVars(w, h, sx, sy, s, pad) {     // border-image 로 9조각 늘리기
        var top = sy, left = sx, right = Math.max(0, w - sx - 1), bottom = Math.max(0, h - sy - 1);
        return {
            slice: [top * s, right * s, bottom * s, left * s].map(Math.round).join(' '),
            bw: [top, right, bottom, left].map(function (v) { return v + 'px'; }).join(' '),
            pad: [pad[0], pad[3], pad[2], pad[1]].map(function (v) { return v + 'px'; }).join(' '),
            minw: w + 'px', minh: h + 'px'
        };
    }
    function measure(url) {
        return new Promise(function (r) { var im = new Image(); im.onload = function () { r([im.naturalWidth, im.naturalHeight]); }; im.onerror = function () { r(null); }; im.src = url; });
    }
    // 말풍선 그림에서 눈에 보이는 테두리가 시작하는 곳 (투명한 여백 폭, 포인트) → 스탬프를 말풍선 줄에 맞추려고
    function edge(url, s, fromRight) {
        return new Promise(function (r) {
            var im = new Image();
            im.onload = function () {
                try {
                    var w = im.naturalWidth, h = im.naturalHeight, c = document.createElement('canvas');
                    c.width = w; c.height = h; var ctx = c.getContext('2d'); ctx.drawImage(im, 0, 0);
                    var d = ctx.getImageData(0, Math.floor(h / 2), w, 1).data;
                    for (var i = 0; i < w; i++) {
                        var x = fromRight ? w - 1 - i : i;
                        if (d[x * 4 + 3] > 60) return r(Math.min(30, i / (s || 2)));
                    }
                    r(0);
                } catch (e) { r(0); }
            };
            im.onerror = function () { r(0); };
            im.src = url;
        });
    }
    // 02 숫자: 저장돼 있으면 그대로, 옛날에 가져온 테마면 그림 크기를 재서 가운데를 늘림
    async function second(x, url) {
        if (x.w2 != null) return bubbleVars(x.w2, x.h2, x.sx2, x.sy2, x.s2, x.pad2);
        if (x.img2.path === x.img1.path) return bubbleVars(x.w, x.h, x.sx, x.sy, x.s, x.pad);
        var m = await measure(url); if (!m) return bubbleVars(x.w, x.h, x.sx, x.sy, x.s, x.pad);
        var w = m[0] / x.s, h = m[1] / x.s;
        return bubbleVars(w, h, Math.floor(w / 2), Math.floor(h / 2), x.s, x.pad);
    }

    // 그림 맨 위 띠(가운데 부분)의 평균 색
    function topColor(url) {
        return new Promise(function (res) {
            var im = new Image();
            im.onload = function () {
                try {
                    var w = im.naturalWidth, h = im.naturalHeight, c = document.createElement('canvas');
                    c.width = 40; c.height = 4;
                    var ctx = c.getContext('2d');
                    ctx.drawImage(im, w * 0.1, 0, w * 0.8, Math.max(1, h * 0.02), 0, 0, 40, 4);
                    var d = ctx.getImageData(0, 0, 40, 4).data, r = 0, g = 0, b = 0, n = 0;
                    for (var i = 0; i < d.length; i += 4) { if (d[i + 3] < 128) continue; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
                    if (!n) return res(null);
                    res('#' + [r, g, b].map(function (v) { return Math.round(v / n).toString(16).padStart(2, '0'); }).join(''));
                } catch (e) { res(null); }
            };
            im.onerror = function () { res(null); };
            im.src = url;
        });
    }

    var applySeq = 0;
    function apply(t, resolveImage) {
        t = clean(t);
        var root = document.documentElement, st = root.style, seq = ++applySeq;
        Object.keys(t.c).forEach(function (k) { st.setProperty('--' + k, t.c[k]); });
        st.setProperty('--font', FONTS[t.font].css);
        st.setProperty('--fs', t.fs + 'px');
        st.setProperty('--pattern', patternCSS(t.pattern, t.c));
        st.setProperty('--bg-img', 'none');
        root.dataset.bubble = t.bubble === 'image' ? 'round' : t.bubble;   // 그림이 다 오면 image 로
        root.dataset.bgfit = t.bgImg ? t.bgImg.fit : '';
        root.dataset.dark = t.dark ? '1' : '';
        root.style.colorScheme = t.dark ? 'dark' : 'light';
        // 맨 위 시계 줄 색: 배경 색 → 배경 그림이 있으면 그림 맨 위쪽 색
        var meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', t.c.bg);
        document.querySelectorAll('[data-deco]').forEach(function (el) { el.textContent = t.deco; });
        st.setProperty('--empty-img', 'none'); root.dataset.empty = '';      // 비어 있을 때 띄우는 큰 그림 (카톡 잠금 화면 그림)
        if (t.emptyImg && resolveImage) {
            resolveImage(t.emptyImg.path, t.emptyImg.mime).then(function (u) {
                if (!u || seq !== applySeq) return;
                st.setProperty('--empty-img', 'url("' + u + '")'); root.dataset.empty = '1';
            }).catch(function () {});
        }
        if (t.bgImg && resolveImage) {
            resolveImage(t.bgImg.path, t.bgImg.mime).then(function (u) {
                if (!u || seq !== applySeq) return;
                st.setProperty('--bg-img', 'url("' + u + '")');
                return topColor(u).then(function (col) { if (col && meta && seq === applySeq) meta.setAttribute('content', col); });
            }).catch(function () {});
        }
        // 카톡 테마 말풍선 그림
        if (t.bubble === 'image' && t.bubbleImg && resolveImage) {
            var sides = [['me', t.bubbleImg.me], ['ai', t.bubbleImg.ai]];
            Promise.all(sides.map(function (x) {
                return Promise.all([resolveImage(x[1].img1.path, x[1].img1.mime), resolveImage(x[1].img2.path, x[1].img2.mime)]);
            })).then(async function (urls) {
                if (seq !== applySeq || !urls.every(function (u) { return u[0] && u[1]; })) return;
                for (var i = 0; i < sides.length; i++) {
                    var x = sides[i][1], k = '--kb-' + sides[i][0] + '-';
                    var v1 = bubbleVars(x.w, x.h, x.sx, x.sy, x.s, x.pad), v2 = await second(x, urls[i][1]);
                    if (seq !== applySeq) return;
                    st.setProperty(k + 'img1', 'url("' + urls[i][0] + '")');
                    st.setProperty(k + 'img2', 'url("' + urls[i][1] + '")');
                    Object.keys(v1).forEach(function (n) { st.setProperty(k + n, v1[n]); st.setProperty(k + n + '2', v2[n]); });
                    st.setProperty(k + 'edge', (await edge(urls[i][1], x.s2 || x.s, sides[i][0] === 'me')) + 'px');
                }
                root.dataset.bubble = 'image';
            }).catch(function () {});
        }
        // 탭 아이콘 (카톡 테마는 눌린 그림도 따로)
        ['chat', 'feed', 'letter', 'settings'].forEach(function (tab) {
            var box = document.querySelector('#tabs [data-tab="' + tab + '"] .icon');
            if (!box) return;
            var im = t.iconImg[tab], on = t.iconImgOn[tab];
            if (tab === 'feed' && !im) im = t.iconImg.m1 || t.iconImg.m2 || t.iconImg.m3;     // 예전에 받은 카톡 테마: 탭에 안 쓴 아이콘 중 하나로 (양옆과 안 겹침)
            box.innerHTML = icon(t.icons, tab);
            if (im && im.path && resolveImage) {
                Promise.all([resolveImage(im.path, im.mime), on && on.path ? resolveImage(on.path, on.mime) : '']).then(function (u) {
                    if (!u[0] || seq !== applySeq) return;
                    box.innerHTML = '<img class="ico img off' + (u[1] ? ' has-on' : '') + '" alt="" src="' + u[0] + '">' +
                        (u[1] ? '<img class="ico img on" alt="" src="' + u[1] + '">' : '');
                }).catch(function () {});
            }
        });
        return t;
    }

    // 테마 고르기 화면의 작은 미리보기 (배경 + 말풍선 두 개)
    function previewStyle(t) {
        t = clean(t);
        return '--bg:' + t.c.bg + ';--pattern:' + patternCSS(t.pattern, t.c).replace(/"/g, "'") + ';--me:' + t.c.me + ';--ai:' + t.c.ai +
            ';--meLine:' + t.c.meLine + ';--aiLine:' + t.c.aiLine + ';--meText:' + t.c.meText + ';--aiText:' + t.c.aiText + ';--bar:' + t.c.bar +
            ';--line:' + t.c.line + ';--font:' + FONTS[t.font].css.replace(/"/g, "'") + ';--shadow:' + t.c.shadow;
    }

    g.Theme = {
        PRESETS: PRESETS, FONTS: FONTS, BUBBLES: BUBBLES, PATTERNS: PATTERNS, ICONSETS: ICONSETS,
        apply: apply, clean: clean, icon: icon, sprite: sprite, previewStyle: previewStyle, patternCSS: patternCSS
    };
})(window);
