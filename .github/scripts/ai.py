"""AI 캐릭터 메시지 · 편지 · 답글 · 기억 만들기 (GitHub Actions에서 실행)

  python ai.py chat   --out p.json                 # 내가 보낸 메시지에 답장
  python ai.py letter [--date D] [--force] --out p.json   # 오늘의 편지 (하루 한 통)
  python ai.py reply  --date D --out p.json        # 편지에 단 내 답장에 답글
  python ai.py memory --out p.json                 # 기억 지금 바로 다시 정리
  python ai.py nudge  [--force] --out p.json       # 선톡 (예약 실행으로 한 시간에 한 번 깨어나서 보낼지 판단 · 아침 6~8시엔 아침 인사)
  python ai.py apply  p.json                       # 만든 결과를 최신 data/chat.json 에 덧붙임 (두 번 해도 같음)
  python ai.py qna    --date D --out p.json        # 오늘의 질문: {user} 답 뒤에 쿄헤이 답 · 댓글에 답댓
  python ai.py diary  [--date D] --out p.json      # 쿄헤이 일기 (날짜 없으면 오늘 것 · 있으면 그 일기 댓글에 답댓)
  python ai.py usage  u.json                       # 이번에 AI 부른 횟수·한도 막힘을 data/usage.json 에 더함 (USAGE_OUT 에 모인 것)

필요한 Secret: GEMINI_API_KEY (서브 키 GEMINI_API_KEY_2 ~ _4 는 있으면 한도 찰 때 차례로), VAULT_KEY
  Vertex AI(익스프레스 모드 API 키)를 쓰면 VERTEX_API_KEY (~ _4). 어느 쪽을 쓸지는 설정 → AI → 연결 (config.json 의 provider)
공개 저장소의 Actions 기록은 누구나 볼 수 있으니 대화 내용은 절대 print 하지 않음.
"""
import argparse
import random
import base64
import hashlib
import itertools
import unicodedata
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, date
from zoneinfo import ZoneInfo

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
STORE = 'data/chat.json'
CONFIG = 'data/config.json'
STAMPS = 'data/stamps.json'
USAGE = 'data/usage.json'
ARCHIVE = 'data/archive/'
KEEP_DAYS = 90
TXT = 'ENC1.'

# ---------------------------------------------------------------- 암호화 (core.js 와 같은 방식)
#   파일 내용 = "ENC1." + base64( iv 12바이트 + AES-256-GCM 암호문 )


def _aes():
    k = ''.join((os.environ.get('VAULT_KEY') or '').split())
    if not k:
        sys.exit('VAULT_KEY 가 없어요. 저장소 Settings → Secrets and variables → Actions 에 넣어 주세요.')
    raw = base64.b64decode(k + '=' * (-len(k) % 4))
    if len(raw) != 32:
        sys.exit('VAULT_KEY 모양이 틀려요 (설정 화면에서 만든 열쇠를 그대로 넣어 주세요).')
    return AESGCM(raw)


def seal(data: bytes) -> str:
    iv = os.urandom(12)
    return TXT + base64.b64encode(iv + _aes().encrypt(iv, data, None)).decode()


def unseal(text: str) -> bytes:
    text = text.strip()
    if not text.startswith(TXT):
        return text.encode()          # 아직 안 잠긴 파일 (처음 한 번)
    raw = base64.b64decode(text[len(TXT):])
    return _aes().decrypt(raw[:12], raw[12:], None)


def path(p):
    return os.path.join(ROOT, p)


def load(p, fallback):
    try:
        with open(path(p), encoding='utf-8') as f:
            return json.loads(unseal(f.read()).decode('utf-8'))
    except FileNotFoundError:
        return fallback


def write(p, data):
    os.makedirs(os.path.dirname(path(p)), exist_ok=True)
    with open(path(p), 'w', encoding='utf-8') as f:
        f.write(seal(json.dumps(data, ensure_ascii=False, indent=1).encode('utf-8')))


def write_plain(p, data):        # 패치 파일 (러너 임시 폴더, 저장소에 안 올라감)
    with open(p, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False)


# ---------------------------------------------------------------- 시간
TZ = ZoneInfo('Asia/Seoul')
WEEK = '월화수목금토일'


def now():
    return datetime.now(TZ)


def stamp(t=None):
    return (t or now()).isoformat(timespec='seconds')


def new_id(prefix):
    return prefix + format(int(time.time() * 1000), 'x') + os.urandom(2).hex()


def letter_day(t=None):
    """새벽 5시 전은 아직 '어제' 밤"""
    return ((t or now()) - timedelta(hours=5)).strftime('%Y-%m-%d')


def date_label(day):
    d = datetime.strptime(day, '%Y-%m-%d')
    return f'{d.year}년 {d.month}월 {d.day}일 {WEEK[d.weekday()]}요일'


def clip(s, n):
    s = (s or '').strip()
    return s if len(s) <= n else s[:n] + '…'


# ---------------------------------------------------------------- 설정 (data/config.json — 설정 화면에서 고침)
DEFAULTS = {
    'ai_name': 'AI', 'user_name': '나', 'timezone': 'Asia/Seoul', 'scene': 'mix', 'ja': 'all',
    'prompt': {},
    'models': {'main': [], 'light': []},
    'think': {'chat': 'high', 'letter': 'high'},
    'temperature': 0.95,
    'max_bubbles': 4,
    'one_sentence': False,
    'max_chat_replies_per_day': 60,
    'max_letter_replies': 5,
    'max_note_replies': 5,
    'anniv': '',
    'memory_every': 40,
    'memory_chars': 600,
    'history': 30,
    'history_days': 3,
}


def C(cfg, k):
    v = cfg.get(k)
    return DEFAULTS[k] if v in (None, '', []) else v


def P(cfg, k, d=''):
    return str((cfg.get('prompt') or {}).get(k) or d).strip()


def models(cfg, kind):
    m = (cfg.get('models') or {})
    out = [x.strip() for x in (m.get(kind) or []) + (m.get('light') if kind == 'main' else m.get('main') or []) if x and x.strip()]
    out = list(dict.fromkeys(out))
    if not out:
        sys.exit('설정 → AI 에 모델 이름을 한 줄 이상 넣어 주세요.')
    return out


def think(cfg, kind):
    v = str((cfg.get('think') or {}).get(kind) or 'high').lower()
    return v if v in ('off', 'low', 'medium', 'high') else 'high'


OOC = []
OOC_RE = re.compile(r'\*\s*OOC\s*[:：]\s*([\s\S]*?)\s*\*', re.I)

PROMPT_PARTS = [('character', ''), ('user', '{user}에 대해'), ('examples', '말투 예시'), ('rules', '절대 규칙')]


JOSA = [('이(가)', '이', '가'), ('은(는)', '은', '는'), ('을(를)', '을', '를'), ('와(과)', '과', '와'), ('아(야)', '아', '야')]


def fix_josa(s):
    """하루이(가) → 하루가, 지민이(가) → 지민이 (받침 따라)"""
    for pat, yes, no in JOSA:
        s = re.sub(r'([가-힣])' + re.escape(pat),
                   lambda m: m.group(1) + (yes if (ord(m.group(1)) - 0xAC00) % 28 else no), s)
    return s


def names(cfg, s):
    return fix_josa(s.replace('{ai}', C(cfg, 'ai_name')).replace('{user}', C(cfg, 'user_name')))


SCENES = {      # 설정 → AI → 대화 상황
    'messenger': '- 지금은 {ai}이(가) {user}와(과) 휴대폰 메신저로 대화하는 상황이야.\n',
    'together': '- {ai}와(과) {user}는 함께 일상을 보내는 사이고, 지금은 같은 공간에서 옆 사람한테 말하듯이 대화하는 상황이야.\n',
    'mix': ('- {ai}와(과) {user}는 함께 일상을 보내는 사이야. 대화 흐름을 보고 지금 같이 있는지 떨어져 있는지 판단해서 말해.\n'
            '- 같이 있을 때(집 등 같은 공간)는 옆 사람한테 말하듯이, 떨어져 있을 때(학교·일·훈련·외출 등)는 메신저로 연락하듯이.\n'
            '- 어느 쪽인지 애매하면 최근 대화 흐름을 따라가.\n'),
}


def system_prompt(cfg):
    parts = []
    for k, title in PROMPT_PARTS:
        v = P(cfg, k)
        if v:
            parts.append((names(cfg, title) + '\n' if title else '') + names(cfg, v))
    parts.append(names(cfg, '형식 규칙\n' + SCENES.get(C(cfg, 'scene'), SCENES['mix']) +
                       '- 행동 묘사(*…*, (웃음) 같은 괄호, 일본어로 쓴 (〜するフリ) 같은 괄호 지문도)는 쓰지 말고, 실제로 하는 말만 써. 행동은 말 속에서 자연스럽게 드러내 (예: 이리 와 / 무거워, 저리 가).\n'
                       '- 아래 [대화] 안의 [시각] 표시는 참고용이야. 답에는 시각을 붙이지 마.'))
    if OOC:
        parts.append(names(cfg, '{user}의 지시 (OOC · 대화 밖에서 남긴 지시. 여기에 대답하거나 언급하지 말고, 모든 답에 그대로 따를 것. 서로 겹치면 나중 것 우선)\n')
                     + '\n'.join(f'- {t}' for t in OOC))
    return '\n\n'.join(parts)


# ---------------------------------------------------------------- Gemini 호출 (모델 차례로 · 키 차례로)
KEY_NAMES = ['GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3', 'GEMINI_API_KEY_4']
VERTEX_NAMES = ['VERTEX_API_KEY', 'VERTEX_API_KEY_2', 'VERTEX_API_KEY_3', 'VERTEX_API_KEY_4']
PROVIDER = 'aistudio'               # aistudio | vertex | both (Vertex 먼저, 막히면 AI Studio) — main() 에서 설정값으로
URLS = {'aistudio': 'https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent',
        'vertex': 'https://aiplatform.googleapis.com/v1/publishers/google/models/{}:generateContent'}
SAFETY = [{'category': c, 'threshold': 'BLOCK_ONLY_HIGH'} for c in (
    'HARM_CATEGORY_HARASSMENT', 'HARM_CATEGORY_HATE_SPEECH', 'HARM_CATEGORY_DANGEROUS_CONTENT', 'HARM_CATEGORY_SEXUALLY_EXPLICIT')]
SPENT = set()
USED = []                           # 이번 실행에서 AI 부른 기록 (키 '이름'·모델·성공/막힘만. 키 값·대화 내용은 안 담김)
NO_THINK = set()
NO_MINIMAL = set()


def api_keys():
    out = []
    for prov in {'vertex': ['vertex'], 'both': ['vertex', 'aistudio']}.get(PROVIDER, ['aistudio']):
        for n in (VERTEX_NAMES if prov == 'vertex' else KEY_NAMES):
            k = os.environ.get(n, '').strip()
            if k and k not in [x for _, x, _ in out]:
                out.append((n, k, prov))
    if not out:
        need = {'vertex': 'VERTEX_API_KEY', 'both': 'VERTEX_API_KEY 나 GEMINI_API_KEY'}.get(PROVIDER, 'GEMINI_API_KEY')
        sys.exit(f'{need} 가 없어요. 저장소 Settings → Secrets and variables → Actions 에 넣어 주세요.')
    return out


def used(name, model, prov, ok, why=''):
    """설정 → AI 의 '오늘 사용량' 용. 실패로 끝나도 남게 부를 때마다 바로 파일에 씀"""
    USED.append({'k': name, 'p': prov, 'm': model, 'ok': ok, 'why': why, 'at': stamp()})
    if os.environ.get('USAGE_OUT'):
        write_plain(os.environ['USAGE_OUT'], USED)


def quota_kind(msg):
    """429 이유: free = 무료 키로는 못 쓰는 모델(한도 0) · day = 하루 한도 · min = 1분 한도 · busy = 구글 서버가 붐빔(잠깐)"""
    m = msg.lower()
    if 'quotavalue=0' in m.replace(' ', '') or re.search(r'limit:\s*0\b', m):
        return 'free'
    if 'perday' in m:
        return 'day'
    if 'perminute' in m:
        return 'min'
    if 'try again later' in m or 'resource exhausted' in m or 'high demand' in m or 'overloaded' in m:
        return 'busy'
    return ''


def skip_free():
    """오늘(미국 서부 날짜) '무료 불가'로 막힌 키·모델은 처음부터 건너뜀 (괜히 기다리지 않게)"""
    if SKIP_LOADED:
        return
    SKIP_LOADED.append(1)
    try:
        u = load(USAGE, {}) or {}
    except Exception:
        return
    if u.get('day') != datetime.now(PACIFIC).strftime('%Y-%m-%d'):
        return
    for k, v in (u.get('keys') or {}).items():
        for m, x in (v.get('models') or {}).items():
            st = (x or {}).get('stop') or {}
            if st.get('why') == 'free':
                SPENT.add((k, m))
            if st.get('why') == 'busy':
                try:
                    BUSY[(k, m)] = datetime.fromisoformat(st['at']).timestamp()
                except Exception:
                    pass
            if (x or {}).get('ok_at'):
                OK_AT[(k, m)] = x['ok_at']


SKIP_LOADED = []
BUSY_REST = 30 * 60     # 붐빔을 받은 키는 30분 동안 뒤로 미룸 (거절도 하루 한도를 깎으니까)
BUSY, OK_AT = {}, {}    # (키 이름, 모델) → 마지막 붐빔 시각(초) / 마지막 성공 시각


def key_order(keys, model):
    """이 모델에 쓸 키 순서: 서비스(Vertex · AI Studio) 순서는 그대로, 그 안에서 최근 붐빈 키는 뒤로, 마지막으로 성공한 키부터"""
    prov_rank = {}
    for _, _, p in keys:
        prov_rank.setdefault(p, len(prov_rank))
    out = sorted(keys, key=lambda x: OK_AT.get((x[0], model), ''), reverse=True)
    rest = lambda x: 1 if time.time() - BUSY.get((x[0], model), 0) < BUSY_REST else 0
    return sorted(out, key=lambda x: (prov_rank[x[2]], rest(x)))


PACIFIC = ZoneInfo('America/Los_Angeles')     # 무료 한도는 미국 서부 자정에 초기화


def add_usage(u, events):
    """u = { day: 미국 서부 날짜, keys: { 키이름: { p, models: { 모델: { n, stop: {at, why} | None } } } }, at }"""
    u = u if isinstance(u, dict) else {}
    for e in events:
        try:
            d = datetime.fromisoformat(e['at']).astimezone(PACIFIC).strftime('%Y-%m-%d')
        except Exception:
            continue
        if d < (u.get('day') or ''):
            continue
        if d > (u.get('day') or ''):
            u = {'day': d, 'keys': {}}
        k = u['keys'].setdefault(e['k'], {'p': e.get('p') or '', 'models': {}})
        m = k['models'].setdefault(e['m'], {'n': 0, 'stop': None})
        if e.get('ok'):
            m['n'] += 1
            m['stop'] = None
            m['ok_at'] = max(m.get('ok_at') or '', e['at'])
        else:
            m['stop'] = {'at': e['at'], 'why': e.get('why') or ''}
            m['no'] = m.get('no', 0) + 1           # 구글이 거절한 횟수 (붐빔도 하루 한도에 들어가는 듯)
        u['at'] = max(u.get('at') or '', e['at'])
    return u


BUDGET = int(os.environ.get('AI_BUDGET') or 240)   # 전체 기다리는 시간(초). 넘으면 바로 실패로 끝냄


def explain(raw):
    """에러 본문(JSON)에서 이유와 한도 숫자만 뽑음. 키·대화 내용은 안 담김"""
    try:
        err = json.loads(raw).get('error') or {}
    except Exception:
        return re.sub(r'AIza[\w-]{20,}', '***', raw[:700])
    out = [str(err.get('status') or ''), str(err.get('message') or '')[:700]]
    for d in err.get('details') or []:
        for v in d.get('violations') or []:
            q = ' '.join(f'{k}={v[k]}' for k in ('quotaId', 'quotaMetric', 'quotaValue') if v.get(k))
            if q: out.append(f'[한도 {q}]')
        if d.get('retryDelay'): out.append(f'[다시 시도까지 {d["retryDelay"]}]')
        if d.get('reason'): out.append(f'[{d["reason"]}]')
    return re.sub(r'AIza[\w-]{20,}', '***', ' '.join(x for x in out if x))


def gemini(model_list, system, prompt, max_tokens=4096, temperature=0.95, think_level='high', images=None, wait=150):
    """위 모델부터 써 봄. 한도(429)면 바로 다음 키, 모델 이름이 틀렸거나(404) 막히면 다음 모델. 전체 BUDGET 초 넘으면 끝"""
    if os.environ.get('AI_MOCK'):       # 테스트용: 실제 호출 없이
        return os.environ['AI_MOCK'], 'mock'
    keys = api_keys()
    skip_free()
    body = {
        'systemInstruction': {'parts': [{'text': system}]},
        'contents': [{'role': 'user', 'parts': [{'text': prompt}] + [{'inlineData': {'mimeType': m, 'data': d}} for m, d in images or []]}],
        'generationConfig': {'temperature': temperature, 'maxOutputTokens': max_tokens},
        'safetySettings': SAFETY,
    }
    errors = []
    deadline = time.time() + BUDGET

    def note(line):
        errors.append(line)
        print('[실패] ' + line, flush=True)

    for model in model_list:
        skip = False
        body['generationConfig'].pop('thinkingConfig', None)
        level = 'minimal' if think_level == 'off' else think_level     # 안 보내면 모델이 알아서 오래 생각함 → '끄기'는 가장 적게
        if level == 'minimal' and model in NO_MINIMAL:
            level = 'low'
        if model not in NO_THINK:
            body['generationConfig']['thinkingConfig'] = {'thinkingLevel': level}
        order = [x for x in key_order(keys, model) if (x[0], model) not in SPENT]
        for ki, (name, key, prov) in enumerate(order):
            if skip:
                break
            if (name, model) in SPENT:
                continue
            last = ki == len(order) - 1
            for attempt in range(3):
                left = deadline - time.time()
                if left < 15:
                    sys.exit('AI 호출 실패 (시간 초과로 그만둠)\n' + '\n'.join(errors))
                t0 = time.time()
                req = urllib.request.Request(
                    URLS[prov].format(model),
                    data=json.dumps(body).encode(), method='POST',
                    headers={'Content-Type': 'application/json', 'x-goog-api-key': key})
                try:
                    with urllib.request.urlopen(req, timeout=min(wait, left)) as r:
                        data = json.load(r)
                    u = data.get('usageMetadata') or {}       # 숫자만 (내용 없음)
                    print(f'[시간] {model} · {name}: {time.time() - t0:.0f}초 · 생각 {think_level}→{(body["generationConfig"].get("thinkingConfig") or {}).get("thinkingLevel", "없음")} · '
                          f'입력 {u.get("promptTokenCount", "?")} / 생각 {u.get("thoughtsTokenCount", 0)} / 답 {u.get("candidatesTokenCount", "?")} 토큰')
                    cand = (data.get('candidates') or [{}])[0]
                    text = ''.join(p.get('text', '') for p in (cand.get('content') or {}).get('parts') or [] if not p.get('thought')).strip()
                    used(name, model, prov, True)       # 빈 응답도 한도는 쓰니까 셈
                    OK_AT[(name, model)] = stamp()
                    if text:
                        print(f'[모델] {model} · {name}')
                        return text, model
                    note(f'{model} · {name}: 빈 응답 ({cand.get("finishReason") or data.get("promptFeedback")})')
                    skip = True
                    break
                except urllib.error.HTTPError as e:
                    msg = explain(e.read().decode(errors='replace'))
                    note(f'{model} · {name}: HTTP {e.code} ({time.time() - t0:.0f}초) {msg}')
                    if e.code == 400 and body['generationConfig'].get('thinkingConfig', {}).get('thinkingLevel') == 'minimal' and 'think' in msg.lower():
                        body['generationConfig']['thinkingConfig'] = {'thinkingLevel': 'low'}   # minimal 을 모르는 모델 → low 로 다시
                        NO_MINIMAL.add(model)
                        continue
                    if e.code == 400 and 'thinkingConfig' in body['generationConfig'] and 'think' in msg.lower():
                        del body['generationConfig']['thinkingConfig']      # 이 모델은 thinkingLevel 을 모름 → 빼고 다시
                        NO_THINK.add(model)
                        continue
                    if e.code == 400 and 'api key' in msg.lower():
                        SPENT.add((name, model))
                        break
                    if e.code in (400, 404):         # 이 서비스에선 안 되는 모델 → 같은 서비스 키는 건너뜀
                        SPENT.update((n, model) for n, _, p in keys if p == prov)
                        break
                    if e.code == 429:                # 한도 → 기다리지 않고 바로 다음 키
                        used(name, model, prov, False, quota_kind(msg))
                        SPENT.add((name, model))
                        break
                    if e.code in (500, 503):
                        used(name, model, prov, False, 'busy')     # 구글 서버가 붐빔 → 🟡 (거절도 한도를 깎으니 같은 키로 또 두드리지 않음)
                        BUSY[(name, model)] = time.time()
                        if last and attempt == 0:                   # 남은 키가 없을 때만 같은 키로 한 번 더
                            time.sleep(3)
                            continue
                        if last:
                            skip = True
                        break
                    if e.code in (401, 403):
                        SPENT.add((name, model))
                    break
                except Exception as e:           # 시간 초과 등 → 같은 서비스 키로 이 모델은 다시 안 기다림
                    note(f'{model} · {name}: {type(e).__name__} ({time.time() - t0:.0f}초) {str(e)[:200]}')
                    SPENT.update((n, model) for n, _, p in keys if p == prov)
                    break
    sys.exit('AI 호출 실패\n' + '\n'.join(errors))


# ---------------------------------------------------------------- 저장소 읽기
def load_store():
    s = load(STORE, {}) or {}
    s.setdefault('chat', [])
    s.setdefault('letters', {})
    s.setdefault('notes', [])
    s.setdefault('events', [])
    s.setdefault('qna', {})
    s.setdefault('diary', {})
    s.setdefault('feed', {'profiles': {}, 'posts': []})
    s.setdefault('memory', {'summary': '', 'upto': ''})
    OOC[:] = [m.strip() for r in s['chat'] if r.get('from') == 'me'
              for m in OOC_RE.findall(str(r.get('text') or '')) if m.strip()]
    s.setdefault('calls', [])
    CALLS.clear()
    CALLS.update({c['id']: c for c in s['calls'] if c.get('id')})
    view = []                       # AI 에게 보여 줄 땐 OOC 를 뺀 대화 (지시만 있던 메시지는 없는 걸로)
    for r in s['chat']:
        t = re.sub(r'[ \t]{2,}', ' ', OOC_RE.sub(' ', str(r.get('text') or ''))).strip()
        if r.get('from') == 'me' and not t and not r.get('img') and not r.get('stamp') and r.get('kind') != 'call':
            continue
        view.append(dict(r, text=t))
    s['view'] = view
    return s


CALLS = {}


def who(cfg, r):
    return C(cfg, 'ai_name') if r['from'] == 'ai' else C(cfg, 'user_name')


def history(store, cfg, n=None, days=None):
    n = n or int(C(cfg, 'history'))
    days = days if days is not None else float(C(cfg, 'history_days'))
    cut = (now() - timedelta(days=days)).isoformat()
    rows = [r for r in store['view'] if r['at'] >= cut][-n:]
    if not rows:                    # 며칠 쉬었다 와도 마지막 몇 마디는 보이게
        rows = store['view'][-6:]
    ROW_BY_ID.clear()
    ROW_BY_ID.update({r['id']: r for r in store['view']})
    HIST_REFS.clear()                # 세이 말풍선에 #번호 → 쿄헤이가 [[답장: #번호]] 로 콕 집어 답할 수 있게
    k = 0
    for r in rows:
        if r['from'] == 'me' and r.get('kind') != 'call':
            k += 1
            HIST_REFS[str(k)] = r['id']
    back = {v: f'#{k}' for k, v in HIST_REFS.items()}
    return '\n'.join(history_line(cfg, r, back.get(r['id'])) for r in rows)


ROW_BY_ID, HIST_REFS = {}, {}
REPLY_MARK = re.compile(r'\s*\[\[\s*답장\s*[:：]\s*#?\s*(\d+)\s*\]\]\s*')
REPLY_RULE = ('- 답장 표시는 보통은 쓰지 마. {user}이(가) 여러 개를 연달아 보냈는데 그중 앞쪽 것이나 예전 얘기를 콕 집어 답해야 헷갈리지 않을 때만, '
              '그 말풍선 맨 앞에 [[답장: #번호]]를 붙일 수 있어 (번호는 대화에서 {user} 말 앞에 붙은 #번호, 한 번에 하나만). '
              '{user}의 가장 마지막 메시지(#{last})에는 절대 붙이지 마 — 그건 그냥 답하면 돼.\n')
REPLY_EVERY = 5         # 쿄헤이가 답장 표시를 쓴 뒤 이만큼 답을 주고받기 전엔 또 못 씀


def reply_ok(store):
    """쿄헤이 답장 표시를 쓸 수 있는 때인가 (마지막으로 쓴 뒤 답 REPLY_EVERY 번 지났나)"""
    ai = [r for r in store['chat'] if r.get('from') == 'ai']
    last = max((r['at'] for r in ai if r.get('re')), default='')
    return len({r['at'] for r in ai if r['at'] > last}) >= REPLY_EVERY if last else True


def reply_guard(store, rows):
    """답장 표시 정리: 세이 마지막 메시지엔 떼고, 한 번에 하나만, 자주 못 쓰게"""
    last_me = next((r['id'] for r in reversed(store['view']) if r['from'] == 'me'), None)
    ok, used = reply_ok(store), False
    for r in rows:
        if not r.get('re'):
            continue
        if not ok or used or r['re'] == last_me:
            del r['re']
        else:
            used = True
    return rows


def quote_of(cfg, r):
    """답장한 원래 말풍선을 짧게 (AI 가 읽는 대화용)"""
    o = ROW_BY_ID.get(r.get('re') or '')
    if not o:
        return ''
    body = ('(사진) ' if o.get('img') else '') + (f"(스탬프: {o['stamp'].get('mean') or '?'}) " if o.get('stamp') else '') + str(o.get('tr') or o.get('text') or '')
    return f"(↪ {who(cfg, o)}의 '{clip(body.strip(), 40)}'에 대한 답장) "


REACTS = ['❤️', '😂', '👍', '😮', '😢', '😡']
REACT_MARK = re.compile(r'\s*\[\[\s*반응\s*[:：]\s*#?\s*(\d+)\s*([^\]]*?)\s*\]\]\s*')
REACT_RULE = ('- 아주 가끔, {user}의 말풍선에 이모지 반응을 달고 싶으면 답 맨 마지막 줄에 [[반응: #번호 이모지]]를 붙여 '
              '(이모지는 딱 하나. 화면엔 그 말풍선 귀퉁이에 작게 달려). 남발하지 마. '
              '이모지는 그 말풍선 내용에 딱 맞는 걸 골라. 예: 웃기면 🤣 😂, 귀여우면 🥺 🫶, 놀라우면 😳 👀, 맛있는 거면 🤤 😋, '
              '힘든 얘기면 🫂 🥲, 잘했으면 👏 🎉, 장난이면 😏 🙄, 무서우면 😱, 졸리면 😴, 응원이면 💪 🔥. '
              '❤️ 는 정말 설레는 말에만 아껴 쓰고, 대화에 보이는 네가 최근에 단 반응과 같은 이모지는 피해. '
              '대화에 ⟪반응: …⟫ 으로 보이는 건 둘이 서로 말풍선에 남긴 반응이야.\n')


def one_emoji(e):
    """이모지 하나뿐이면 그대로 (글자·숫자가 섞였거나 너무 길면 None). 피부색·합친 이모지(👩‍❤️‍👨)·국기도 됨"""
    if not e or len(e) > 12:
        return None
    cats = [unicodedata.category(ch) for ch in e]
    if not any(c == 'So' for c in cats) and not all(0x1F1E6 <= ord(ch) <= 0x1F1FF for ch in e):
        return None
    if any(c[0] in 'LNPZ' and ch not in '\u200d' for c, ch in zip(cats, e)):
        return None
    if all(0x1F1E6 <= ord(ch) <= 0x1F1FF for ch in e):          # 국기 = 글자 두 개가 한 이모지
        return e if len(e) == 2 else None
    heads = sum(1 for i, (c, ch) in enumerate(zip(cats, e)) if c == 'So' and (i == 0 or e[i - 1] != '\u200d'))
    return e if heads == 1 else None             # 여러 개 이어 쓴 건 안 받음


def take_reacts(text):
    """[[반응: #번호 이모지]] → [{id, e}] (아는 번호 · 정해진 이모지만)"""
    text = join_tags(text)
    out = []
    for n, e in REACT_MARK.findall(text):
        e = e.strip()
        hit = next((x for x in REACTS if e and (e == x or e.replace('\ufe0f', '') == x.replace('\ufe0f', ''))), None) or one_emoji(e)
        if hit and HIST_REFS.get(n) and not any(o['id'] == HIST_REFS[n] for o in out):
            out.append({'id': HIST_REFS[n], 'e': hit})
    return REACT_MARK.sub('\n', text).strip(), out


def history_line(cfg, r, ref=None):
    line = history_line_(cfg, r, ref)
    rx = r.get('react') or {}
    got = [f"{C(cfg, 'user_name')} {rx['me']}" if rx.get('me') else '', f"{C(cfg, 'ai_name')} {rx['ai']}" if rx.get('ai') else '']
    got = [x for x in got if x]
    return line + (f" ⟪반응: {', '.join(got)}⟫" if got else '')


def history_line_(cfg, r, ref=None):
    t = f"[{r['at'][5:16].replace('T', ' ')}] {who(cfg, r)}{' ' + ref if ref else ''}: " + (quote_of(cfg, r) if r.get('re') else '')
    if r.get('img'):
        return t + f"(사진을 보냄{' — 아래 첨부' if r.get('_new') else ''}) {r.get('text') or ''}".rstrip()
    if r.get('stamp'):
        return t + f"(스탬프: {r['stamp'].get('mean') or '?'})"
    if r.get('kind') == 'event':
        return t + (r.get('text') or '')
    if r.get('kind') == 'call':
        return t + call_summary(cfg, CALLS.get(r.get('call') or ''), r)
    return t + (r.get('text') or '') + (f" [[해석: {r['tr']}]]" if r.get('tr') else '')


def fixed_memory(store):
    """📌 절대 기억: 세이가 직접 적는 칸. 기억 정리가 절대 안 건드림"""
    return str(store.get('memory_fixed') or '').strip()[:1500]


def memory(store):
    fx, sm = fixed_memory(store), store['memory'].get('summary') or ''
    if not fx:
        return sm or '(아직 없음)'
    return (f"[📌 절대 기억 — 세이가 직접 적은 것. 언제나 사실로 여기고 절대 잊거나 어기지 마]\n{fx}\n\n"
            f"[그 밖의 기억]\n{sm or '(아직 없음)'}")


def row_text(r):
    if r.get('kind') == 'call':
        return call_summary(None, CALLS.get(r.get('call') or ''), r)
    if r.get('stamp'):
        return f"(스탬프: {r['stamp'].get('mean') or '?'})"
    return r.get('text') or ('(사진)' if r.get('img') else '')


# ---------------------------------------------------------------- 답을 말풍선으로
PHOTO = re.compile(r'\(\s*사진\s*[:：]\s*([^()]+?)\s*\)')
STAMP = re.compile(r'\(\s*스탬프\s*[:：]\s*([^()]+?)\s*\)')
STAMP_RULE = ('- 아주 가끔(대화 몇 번에 한 번 정도), 기분을 표현하기 딱 좋을 때만 스탬프를 보낼 수 있어. '
              '그때는 말풍선 하나를 통째로 (스탬프: 뜻) 형식으로 써. 일본어로 말할 때도 이 표시만은 한국어 그대로 쓰고 [[해석]]은 붙이지 마. 뜻은 이 중에서만: {list}')


JA_MARK = re.compile(r'[(（]\s*(スタンプ|スナップ|すたんぷ|ステッカー|stamp|写真|しゃしん|photo)\s*[:：]\s*([^()（）]+?)\s*[)）]', re.I)


ACTION_CH = re.compile(r'[ぁ-ゖァ-ヺ一-龯가-힣]')


def is_action(t):
    """말풍선 하나가 통째로 괄호 지문인가 — (スローモーションで倒れ込むフリ) · (웃으며). 카오모지는 글자가 거의 없어서 안 걸림"""
    m = re.fullmatch(r'[(（]([^()（）]+)[)）]', t.strip())
    return bool(m) and not special(t.strip()) and len(ACTION_CH.findall(m.group(1))) >= 3


def fix_marks(text):
    """일본어로 쓴 스탬프·사진 표시 → 한국어 표시로. (スタンプ:デヘッ) [[해석: (스탬프: 데헷)]] 이면 해석 쪽 한국어 뜻을 씀"""
    out = []
    for l in text.split('\n'):
        m = TR_MARK.search(l)
        if m and JA_MARK.search(l):
            k = STAMP.search(m.group(1)) or PHOTO.search(m.group(1))
            if k:
                out.append(k.group(0))
                continue
        if is_action(TR_MARK.sub('', l)):            # 괄호 지문 줄은 해석째 버림
            continue
        l = JA_MARK.sub(lambda x: f"({'사진' if x.group(1) in ('写真', 'しゃしん') or x.group(1).lower() == 'photo' else '스탬프'}: {x.group(2)})", l)
        if m and special(TR_MARK.sub('', l).strip()):
            l = TR_MARK.sub('', l)                  # 스탬프 줄에 붙은 해석은 버림
        out.append(l)
    return '\n'.join(out)


def special(p):
    p = REPLY_MARK.sub(' ', p).strip()
    return PHOTO.fullmatch(p) or STAMP.fullmatch(p)


def ai_stamps():
    """쿄헤이가 쓸 수 있는 스탬프 (묶음이 '쿄헤이만' 또는 '둘 다')"""
    try:
        packs = (load(STAMPS, None) or {}).get('packs') or []
    except Exception:
        return []
    return [it for p in packs if p.get('who') in ('ai', 'both') for it in p.get('items') or [] if it.get('path')]


def stamp_rule(cfg, stamps):
    means = list(dict.fromkeys(str(it.get('mean') or '').strip() for it in stamps if str(it.get('mean') or '').strip()))[:80]
    return names(cfg, STAMP_RULE.replace('{list}', ', '.join(means))) + '\n' if means else ''


def pick_stamp(stamps, mean):
    mean = mean.strip()
    same = [it for it in stamps if str(it.get('mean') or '').strip() == mean]
    near = same or [it for it in stamps if mean and (mean in str(it.get('mean') or '') or str(it.get('mean') or '') in mean)]
    return random.choice(near) if near else None


CM_STAMP_RULE = ('- 아주 가끔, 기분을 표현하기 딱 좋을 때만 댓글 맨 끝에 (스탬프: 뜻)을 한 줄로 따로 붙일 수 있어 (글 없이 스탬프만 달아도 돼). '
                 '일본어로 쓸 때도 이 표시만은 한국어 그대로 쓰고 [[해석]]은 붙이지 마. 뜻은 이 중에서만: {list}')
CM_STAMP_GOT = '- {user}이(가) 스탬프를 달았으면 (스탬프: 뜻) 으로 보여. 그 스탬프의 뜻(기분)에 맞춰 반응해.'


def cm_line(cfg, c):
    """댓글·답장 한 줄. 스탬프는 (스탬프: 뜻) 으로"""
    t = str(c.get('text') or '').strip()
    if c.get('stamp'):
        t = (t + ' ' if t else '') + f"(스탬프: {c['stamp'].get('mean') or '?'})"
    return f"{who(cfg, c)}: {t}"


def cm_focus(cfg, cms):
    """답댓은 마지막 댓글에 — 스탬프만 보냈으면 그 기분에 바로 반응하게 콕 집어 줌"""
    c = cms[-1] if cms else None
    if not c or c.get('from') != 'me':
        return ''
    out = '- 앞의 글·답 내용을 다시 길게 얘기하지 말고, {user}의 마지막 댓글에 바로 답해.\n'
    if c.get('stamp'):
        mean = str(c['stamp'].get('mean') or '').strip() or '?'
        if str(c.get('text') or '').strip():
            out += f"- {{user}}이(가) 마지막 댓글에 '{mean}' 스탬프도 같이 붙였어. 그 기분까지 같이 받아 줘.\n"
        else:
            out += (f"- {{user}}이(가) 방금 글 없이 '{mean}' 스탬프만 보냈어. 바로 위 네 말을 보고 보인 반응이야. "
                    "이 기분에 바로 반응해 (삐지거나 화났으면 달래 주고, 웃으면 같이 웃고, 하트면 설레하고).\n")
    return names(cfg, out)


CM_STYLE = ('- 댓글은 편지가 아니야. 문단을 나누지 말고 빈 줄 없이 한 덩어리로 써.\n'
            '- 위 댓글들에서 네가 이미 쓴 흐름·끝맺음·말버릇을 되풀이하지 마 (예: 매번 놀리고 나서 「~하니까 귀여워 💙」로 끝내기). 매번 다르게, 지금 댓글에 딱 맞게.\n'
            '- 이모지·카오모지는 안 붙여도 돼. 붙이더라도 댓글 하나에 하나까지.\n')
CM_TR = ('- 일본어로 쓸 때는 댓글 전체 맨 끝에 [[해석: 댓글 전체의 한국어 해석]]을 한 번만 붙여. '
         '해석에도 원문의 이모지와 카오모지를 그대로 붙이고, 위의 한국어 말투 규칙을 지켜.')


def cm_stamped(cms):
    """바로 앞 내 댓글(쿄헤이 쪽)에 스탬프를 붙였나 → 이번엔 스탬프 안 씀"""
    last = next((c for c in reversed(cms or []) if c.get('from') == 'ai'), None)
    return bool(last and last.get('stamp'))


def cm_stamps(cms):
    return [] if cm_stamped(cms) else ai_stamps()


def cm_stamp_rule(cfg, stamps, cms=None):
    if cm_stamped(cms):
        return names(cfg, CM_STYLE) + '- 바로 앞 네 댓글에 스탬프를 붙였으니 이번엔 스탬프 쓰지 마.\n' + fix_josa(names(cfg, CM_STAMP_GOT)) + '\n' + cm_focus(cfg, cms or [])
    means = list(dict.fromkeys(str(it.get('mean') or '').strip() for it in stamps if str(it.get('mean') or '').strip()))[:80]
    got = fix_josa(names(cfg, CM_STAMP_GOT))
    return names(cfg, CM_STYLE) + (names(cfg, CM_STAMP_RULE.replace('{list}', ', '.join(means))) + '\n' if means else '') + got + '\n' + cm_focus(cfg, cms or [])


def take_stamp(text, stamps):
    """댓글 속 (스탬프: 뜻) → 진짜 스탬프 하나 (맞는 게 없으면 표시만 지움)"""
    text = fix_marks(text)
    got = None
    for m in STAMP.finditer(text):
        it = pick_stamp(stamps, m.group(1))
        if it:
            got = {'path': it['path'], 'mime': it.get('mime') or 'image/png', 'mean': it.get('mean') or ''}
            break
    text = STAMP.sub('', text)
    text = '\n'.join(l for l in text.split('\n') if not re.fullmatch(r'\s*\[\[\s*해석\s*[:：]?\s*\]\]\s*', l))
    return re.sub(r'\n{3,}', '\n\n', text).strip(), got


def cm_item(prefix, text, st, model):
    item = {'id': new_id(prefix), 'from': 'ai', 'text': text, 'at': stamp(), 'model': model}
    if st:
        item['stamp'] = st
    return item


def make_rows(cfg, text, at, model, stamps, extra=None):
    """AI 답 → 말풍선 rows. (스탬프: 뜻) 줄은 스탬프로 (맞는 게 없으면 뺌)"""
    out = []
    for b, tr in bubbles(cfg, text):
        m = REPLY_MARK.search(b)
        re_id = HIST_REFS.get(m.group(1)) if m else None
        b = REPLY_MARK.sub(' ', b).strip()
        if tr:
            tr = REPLY_MARK.sub(' ', tr).strip() or None
        if not b:
            continue
        row = dict({'id': new_id('a'), 'from': 'ai', 'text': b, 'at': at, 'model': model}, **(extra or {}))
        if re_id:
            row['re'] = re_id
        m = STAMP.fullmatch(b)
        if m:
            it = pick_stamp(stamps, m.group(1))
            if not it:
                continue
            row['text'] = ''
            row['stamp'] = {'path': it['path'], 'mime': it.get('mime') or 'image/png', 'mean': it.get('mean') or ''}
        elif tr:
            row['tr'] = fix_kao(b, tr)
        out.append(row)
    return out or [dict({'id': new_id('a'), 'from': 'ai', 'text': '…', 'at': at, 'model': model}, **(extra or {}))]
PHOTO_RULE = ('- 아주 가끔(대화 여러 번에 한 번 정도), 상황에 어울릴 때만 사진을 보낼 수 있어. '
              '그때는 말풍선 하나를 통째로 (사진: 무엇을 찍은 사진인지 짧은 설명) 형식으로 써. 괄호는 사진에만 써.')
SENT_END = re.compile(r'(?<=[.!?…~])\s+(?=\S)')


TR_MARK = re.compile(r'\s*\[\[\s*해석\s*[:：]\s*([^\]]+?)\s*\]\]')
TR_TOKEN = re.compile(r'\s*⁅(\d+)⁆')
KANA = re.compile(r'[\u3040-\u30ff]')
HANGUL = re.compile(r'[가-힣]')
KAOMOJI = re.compile(r'\([^()\n가-힣]{1,24}\)')          # 한글 낱말이 없는 짧은 괄호 = 카오모지 (*´꒳`*)
TR_RULE = ('- 일본어로 된 말풍선을 보낼 때는 그 줄 맨 끝에 [[해석: 한국어 해석]]을 붙여. '
           '이 표시는 {user} 화면에 안 보이고 따로 저장돼. 괄호로 해석을 따로 쓰지 마. 해석에도 원문에 있는 이모지와 카오모지를 같은 자리에 그대로 붙여.')


STATUS_MARK = re.compile(r'\s*\[\[\s*상태\s*[:：]\s*([^\]]*?)\s*\]\]')
SLEEP_MARK = re.compile(r'\s*\[\[\s*잠\s*\]\]')
STATUS_RULE = ('- 네 기분이나 지금 하는 일이 바뀌었을 때만, 답 맨 마지막 줄에 [[상태: 새 상태 메시지]]를 붙여 (메신저 프로필 상태 메시지, 20자 이내). '
               '이건 말풍선으로 안 보이고 프로필만 조용히 바뀌어. 바뀐 게 없으면 붙이지 마. 지금 상태 메시지: 「{status}」')
SLEEP_RULE = '- {user}이(가) 이제 자러 간다고 하면(잘게, 잘자, 자러 갈게 같은 말) 답 맨 마지막 줄에 [[잠]]을 붙여. 이것도 화면에 안 보여.'


def take_tags(text):
    """[[상태: …]] [[잠]] 표시를 떼어 냄 → (남은 글, 새 상태 또는 None, 잠 여부)"""
    text = join_tags(text)
    st = [m.strip() for m in STATUS_MARK.findall(text) if m.strip()]
    sleep = bool(SLEEP_MARK.search(text))
    text = REACT_MARK.sub('\n', text)          # 반응 표시는 채팅 답장에서만 씀 (다른 데선 그냥 지움)
    text = SLEEP_MARK.sub('', STATUS_MARK.sub('', text))
    return text, (clip(st[-1].strip('「」"'), 40) if st else None), sleep


NOTE_MARK = re.compile(r'\s*\[\[\s*노트\s*[:：]\s*([^|｜\]\n]+?)\s*[|｜]\s*([^\]]+?)\s*\]\]')
NOTE_RULE = ('- 아주 가끔(정말 남겨 둘 만한 게 생겼을 때만, 대부분의 답에는 붙이지 마) 네 혼잣말 메모장에 노트를 남길 수 있어: '
             '답 맨 마지막 줄에 [[노트: 제목 | 내용]]. {user}는 채팅에선 이걸 못 보고, 나중에 노트장을 열어야 몰래 볼 수 있어.\n'
             '  노트는 한국어로, {user}에게 하는 말이 아니라 네 혼잣말 반말 메모야 (~할 것, ~해야지, ~일 텐데). '
             '할 일·계획(예: 주변 사람에게 시킬 일), {user} 관찰 기록(먹은 것·안 먹은 것·좋아하는 것), 다짐 같은 것. '
             '제목은 짧게, 내용은 1~3문장, 네 성격이 드러나게.\n'
             '  노트는 메모장이지 일기장이 아니야: 애정 표현·감상(귀여워서 심장이…, 보고 싶다 같은 것)은 채팅으로 하고 노트엔 쓰지 마.\n'
             '  새 노트가 기본이야: 아래 노트장에 있는 노트와 주제가 조금이라도 다르면 꼭 새 제목으로 새 노트를 써 '
             '(두루뭉술한 노트 하나에 이것저것 모으지 마. 제목만 봐도 무슨 메모인지 알게).\n'
             '  덧붙이기는 예외야: 같은 목록을 이어 쓸 때만(예: 사 갈 것 목록에 하나 더) 그 노트 제목을 똑같이 쓰고 내용엔 새로 덧붙일 문장만 써 '
             '(앞에 있던 내용을 다시 쓰지 마. 이미 적힌 것과 같은 얘기면 아예 붙이지 마).')


def take_notes(text):
    """[[노트: 제목 | 내용]] 을 떼어 냄 → (남은 글, [(제목, 내용)])"""
    found = [(clip(t.strip(), 40), b.strip()) for t, b in NOTE_MARK.findall(text) if t.strip() and b.strip()]
    return NOTE_MARK.sub('', text), found[:2]


def notes_ctx(store, cfg):
    ns = sorted(store.get('notes') or [], key=lambda n: n.get('upd') or n.get('at') or '')[-15:]
    if not ns:
        return '(없음)'
    out = []
    for n in ns:
        mine = '네 노트' if n.get('from') == 'ai' else C(cfg, 'user_name') + ' 노트'
        body = clip(re.sub(r'\s+', ' ', n.get('body') or ''), 600 if n.get('from') == 'ai' else 200)   # 네 노트는 거의 다 보여야 같은 말 안 되풀이함
        out.append(f"- [{mine}] {n.get('title') or '(제목 없음)'}: {body}")
    return '\n'.join(out)


NOTE_PER_DAY = 2                 # 쿄헤이 새 노트는 하루 2번까지
NOTE_ADD_PER_DAY = 1             # 있던 노트에 덧붙이기는 하루 1번까지 (따로 셈)
NOTE_GAP = timedelta(hours=3)    # 같은 노트에 덧붙이는 건 3시간에 한 번
NOTE_SENT = re.compile(r'(?<=[.!?。！？…~])\s+|\n+')


def note_patch(found, at, model):
    return [{'title': t, 'body': b, 'at': at, 'model': model} for t, b in found]


EVENT_MARK = re.compile(r'\s*\[\[\s*일정\s*[:：]\s*([^|｜\]\n]+?)\s*[|｜]\s*([^|｜\]\n]+?)\s*(?:[|｜]\s*([^\]\n]*?)\s*)?\]\]')
EVENT_DAY = re.compile(r'(\d{4})-(\d{1,2})-(\d{1,2})(?:\s*~\s*(\d{4})-(\d{1,2})-(\d{1,2}))?(?:\s+(\d{1,2}):(\d{2}))?')
EVENT_RULE = ('- 대화 중에 날짜가 정해진 약속·계획이 생기거나, 네 일정(경기·캠프·원정·훈련 등)이나 {user}의 일정(시험·여행 등)이 나오면 '
              '캘린더에 넣을 수 있어: 답 맨 마지막 줄에 [[일정: YYYY-MM-DD | 제목 | 종류]]. '
              '종류는 둘(같이 하는 일) / 나(네 일정) / {user}({user} 일정) 중 하나. 시간이 정해졌으면 날짜 뒤에 HH:MM, '
              '며칠 이어지면 YYYY-MM-DD~YYYY-MM-DD. 아래 일정에 이미 있는 건 다시 넣지 마. 날짜가 확실할 때만.')
EV_KIND = {'둘': 'us', '우리': 'us', '나': 'ai', '쿄헤이': 'ai'}


def take_events(text, cfg):
    """[[일정: 날짜 | 제목 | 종류]] 를 떼어 냄 → (남은 글, [일정])"""
    out = []
    for d, title, kind in EVENT_MARK.findall(text):
        m = EVENT_DAY.search(d)
        if not m or not title.strip():
            continue
        try:
            day = date(int(m[1]), int(m[2]), int(m[3])).isoformat()
            end = date(int(m[4]), int(m[5]), int(m[6])).isoformat() if m[4] else ''
        except ValueError:
            continue
        k = (kind or '').strip()
        ev = {'date': day, 'title': clip(title.strip(), 40),
              'who': EV_KIND.get(k) or ('me' if k and (k == C(cfg, 'user_name') or k in ('너', '세이')) else 'us')}
        if end and end > day:
            ev['end'] = end
        if m[7]:
            ev['time'] = f'{int(m[7]):02d}:{m[8]}'
        out.append(ev)
    return EVENT_MARK.sub('', text), out[:3]


def anniv_line(cfg):
    a = str(C(cfg, 'anniv') or '')
    try:
        n = (now().date() - date.fromisoformat(a)).days + 1
    except ValueError:
        return ''
    return f"오늘은 {C(cfg, 'user_name')}와(과) 사귄 지 {n}일째 (D+{n}).\n" if n > 0 else ''


def events_ctx(store, cfg):
    today = now().date()
    till = (today + timedelta(days=14)).isoformat()
    t0 = today.isoformat()
    who_l = {'us': '둘', 'ai': '네 일정', 'me': C(cfg, 'user_name') + ' 일정'}
    evs = [e for e in store.get('events') or [] if not e.get('yearly') and (e.get('end') or e.get('date') or '') >= t0 and (e.get('date') or '') <= till]
    yearly = [e for e in store.get('events') or [] if e.get('yearly') and re.fullmatch(r'\d{4}-\d{2}-\d{2}', e.get('date') or '')]
    for e in yearly:                                    # 매년 반복 → 앞으로 2주 안에 돌아오면 그 해 날짜로
        for y in (today.year, today.year + 1):
            d = f"{y}{e['date'][4:]}"
            if e['date'] <= d and t0 <= d <= till:
                evs.append(dict(e, date=d))
    evs.sort(key=lambda e: (e.get('date') or '', e.get('time') or ''))
    lines = [f"- {e['date'][5:]}{'~' + e['end'][5:] if e.get('end') else ''}{' ' + e['time'] if e.get('time') else ''} "
             f"[{who_l.get(e.get('who'), '둘')}] {e.get('title') or ''}{' (매년)' if e.get('yearly') else ''}" for e in evs[:20]]
    try:
        start = date.fromisoformat(str(C(cfg, 'anniv') or ''))
        for k in [100 * i for i in range(1, 31)]:
            d = start + timedelta(days=k - 1)
            if t0 <= d.isoformat() <= till:
                lines.append(f'- {d.isoformat()[5:]} 사귄 지 {k}일')
        for y in range(1, 11):
            d = start.replace(year=start.year + y)
            if t0 <= d.isoformat() <= till:
                lines.append(f'- {d.isoformat()[5:]} {y}주년')
    except ValueError:
        pass
    every = ', '.join(f"{e['date'][5:]} {e.get('title') or ''}" for e in sorted(yearly, key=lambda e: e['date'][5:]))
    return (fix_josa(anniv_line(cfg)) + ('\n'.join(lines) or '(앞으로 2주 일정 없음)') +
            (f'\n(매년 챙기는 날: {every})' if every else ''))


def event_patch(store, cfg, evs, at, model):
    """일정 + 채팅방에 띄울 '📅 일정 추가' 줄"""
    have = {(e.get('date'), re.sub(r'\s+', '', e.get('title') or '')) for e in store.get('events') or []}
    adds, rows = [], []
    for e in evs:
        if (e['date'], re.sub(r'\s+', '', e['title'])) in have:
            continue
        e = dict(e, id=new_id('ev'), from_='ai', at=at, model=model)
        e['from'] = e.pop('from_')
        adds.append(e)
        md = f"{int(e['date'][5:7])}/{int(e['date'][8:10])}"
        rows.append({'id': new_id('a'), 'from': 'ai', 'kind': 'event', 'ev': e['id'], 'at': at, 'model': model,
                     'text': f"📅 일정 추가: {md}{' ' + e['time'] if e.get('time') else ''} {e['title']}"})
    return adds, rows


def cur_status(store, cfg):
    st = store.get('status') or {}
    if st.get('text') and (not cfg.get('ai_status') or str(st.get('at') or '') > str(cfg.get('ai_status_at') or '')):
        return st['text']
    return cfg.get('ai_status') or '(없음)'


JA_RULES = {      # 설정 → AI → 일본어 비율
    'all': ('- 말풍선은 전부 일본어로 써. 그리고 말풍선마다 그 줄 맨 끝에 [[해석: 한국어 해석]]을 붙여. '
            '이 표시는 따로 저장돼서 {user}에게 한국어 자막으로 보여. 괄호로 해석을 따로 쓰지 마. 해석에도 원문에 있는 이모지와 카오모지를 같은 자리에 그대로 붙여 '
            '(카오모지 속 ノ·シ 같은 가나도 번역하지 말고 글자 그대로).\n'
            '- 해석은 {user}가 읽는 {ai}의 한국어 대사야. 위의 한국어 말투 규칙(반말, 자연스러운 구어체, 호칭, 금지 표현)을 해석에도 똑같이 지켜. '
            '君은 "너"로 옮기지 말고 {user} 이름으로 옮겨.'),
    'half': ('- 짧은 말·리액션·애정 표현은 일본어로, 길게 설명하는 얘기는 한국어로 써.\n' + TR_RULE +
             '\n- 해석은 위의 한국어 말투 규칙(반말, 호칭, 금지 표현)을 똑같이 지켜.'),
    'some': TR_RULE,
}


KAO_FIND = re.compile(r'[٩ヾ\\o]?[(（][^()（）\n가-힣]{1,16}[)）][۶ﻭノﾉ/o♡]?')
KAO_PLAIN = re.compile(r'[\sA-Za-z0-9ぁ-ゖァ-ヺー一-龯、。,.!?！？:：]')
KAO_ARMS = re.compile(r'[٩ヾヽゞ\\o]{0,2}[(（][^()（）\n가-힣]{1,16}[)）][۶ﻭノﾉシツ/o♡]{0,2}')


KANA_KO = {'ノ': '노', 'ﾉ': '노', 'シ': '시', 'ｼ': '시', 'ツ': '츠|쓰|쯔', 'ｯ': '츠|쓰', 'ヾ': '[헤해]', 'ゞ': '[헤해]', 'ヽ': '[헤해]'}   # 카오모지 팔이 한글로 읽혀 버린 것


def fix_kao(text, tr):
    """해석에서 카오모지 속 가나가 한글로 바뀐 것 되돌리기: ( ^_^)ノ → ( ^_^)노 (X) → ( ^_^)ノ"""
    if not tr or not text:
        return tr
    for k in set(KAO_ARMS.findall(text)):
        if not any(ch in KANA_KO for ch in k) or k in tr:
            continue
        pat = ''.join(f"(?:{re.escape(ch)}|{KANA_KO[ch]})" if ch in KANA_KO else re.escape(ch) for ch in k)
        tr = re.sub(pat, lambda m: k, tr)
    return tr


def kao_rule(store, n=30):
    """최근 쿄헤이 말풍선에서 쓴 카오모지를 세서 '또 쓰지 마'로 알려 줌 (규칙만으론 자기가 뭘 썼는지 몰라서)"""
    seen = {}
    for r in [r for r in store['view'] if r.get('from') == 'ai' and not r.get('stamp') and not r.get('img')][-n:]:
        for k in KAO_FIND.findall(r.get('text') or ''):
            if KAO_PLAIN.sub('', k.strip('(（)）٩ヾ\\o۶ﻭノﾉ/♡')):     # 괄호 안이 기호여야 카오모지 ((笑) · (사진…) 은 빼고)
                seen[k] = seen.get(k, 0) + 1
    if not seen:
        return ''
    top = sorted(seen.items(), key=lambda x: -x[1])[:8]
    return ('- 최근 네 말풍선에서 쓴 카오모지: ' + ', '.join(f'{k} {c}번' for k, c in top) +
            '. 이번엔 이 카오모지들을 다시 쓰지 마. 카오모지는 꼭 어울릴 때만 쓰고, 쓸 거면 지금 기분에 맞는 새로운 걸로 (안 써도 돼).\n')


def tr_rule(cfg):
    return names(cfg, JA_RULES.get(C(cfg, 'ja'), JA_RULES['all']))


def take_tr(text, trs, ja_all=False):
    """일본어 말풍선의 해석을 떼어 trs 에 모으고, 그 자리에 ⁅번호⁆ 표시만 남김.
    ja_all: 전부 일본어로 쓰는 설정이면, 해석 표시 없이 바로 다음 줄에 한국어만 따로 쓴 것도 그 줄의 해석으로"""
    lines = text.split('\n')
    out = []
    only = lambda x: bool(TR_MARK.search(x)) and not TR_MARK.sub('', x).strip()     # [[해석]] 만 있는 줄
    queue = None                                     # 해석만 있는 줄이 이어질 때 붙일 일본어 줄들
    for li, l in enumerate(lines):
        if l.strip() and not only(l):
            queue = None
        tr = None
        m = TR_MARK.search(l)
        if ja_all and not m and HANGUL.search(l) and not KANA.search(KAOMOJI.sub('', l)) and not special(l.strip()) and not JA_MARK.search(l):
            prev = next((i for i in range(len(out) - 1, -1, -1) if out[i].strip()), None)
            if prev is not None and KANA.search(out[prev]) and not TR_TOKEN.search(out[prev]) and not special(REPLY_MARK.sub('', out[prev]).strip()):
                trs.append(l.strip())
                out[prev] += f' ⁅{len(trs) - 1}⁆'
                continue
        if m:
            tr, l = m.group(1), TR_MARK.sub('', l)
        elif KANA.search(l):                       # 옛 방식: 会いたい。(보고 싶어.)
            m = re.search(r'\s*[(（]([^()（）]*[가-힣][^()（）]*)[)）]\s*$', l)
            if m and KANA.search(l[:m.start()]):
                tr, l = m.group(1), l[:m.start()]
        else:                                       # 해석만 다음 줄에 (보고 싶어.)
            m = re.fullmatch(r'\s*[(（]([^()（）]*[가-힣][^()（）]*)[)）]\s*', l)
            prev = next((i for i in range(len(out) - 1, -1, -1) if out[i].strip()), None)
            if m and not special(l.strip()) and prev is not None and KANA.search(out[prev]) and not TR_TOKEN.search(out[prev]):
                trs.append(m.group(1).strip())
                out[prev] += f' ⁅{len(trs) - 1}⁆'
                continue
        if tr and l.strip():
            trs.append(tr.strip())
            l = l.rstrip() + f' ⁅{len(trs) - 1}⁆'
        elif tr:                                    # [[해석]] 만 한 줄에 → 해석 없는 바로 위 일본어 줄에. k 줄을 몰아 썼으면 위의 k 줄에 차례로
            if queue is None:
                k = sum(1 for _ in itertools.takewhile(lambda x: not x.strip() or only(x), lines[li:]) if _.strip())
                last = max([i for i, x in enumerate(out) if TR_TOKEN.search(x)] or [-1])
                cands = [i for i in range(last + 1, len(out)) if KANA.search(KAOMOJI.sub('', out[i]))
                         and not special(REPLY_MARK.sub('', out[i]).strip())]
                queue = cands[-k:]
            i = queue.pop(0) if queue else None
            if i is not None:
                trs.append(tr.strip())
                out[i] += f' ⁅{len(trs) - 1}⁆'
                continue
        out.append(l)
    return '\n'.join(out)


def clean(text):
    keep = []                                       # 카오모지 안의 * 는 행동 묘사가 아님 → 잠깐 숨겨 둠
    text = KAOMOJI.sub(lambda m: keep.append(m.group(0)) or f'⁽{len(keep) - 1}⁾', text)
    text = re.sub(r'\*[^*\n]+\*', '', text)
    text = re.sub(r'⁽(\d+)⁾', lambda m: keep[int(m.group(1))] if int(m.group(1)) < len(keep) else m.group(0), text)
    lines = []
    for l in text.split('\n'):
        t = l.strip()
        if re.fullmatch(r'\([^()]*\)', t) and not special(t) and HANGUL.search(t):    # (웃음) 같은 행동 표시 줄
            continue
        t = re.sub(r'^\[[0-9: \-]+\]\s*', '', t)                      # [11-28 14:30] 같은 시각 표시
        lines.append(t)
    return '\n'.join(lines).strip()


TAG_SPAN = re.compile(r'\[\[[^\[\]]*\]\]')


def strip_acts(text):
    """*행동 묘사* 지우기. 카오모지 속 별표( *´艸｀)나 [[해석]] 표시 안은 건드리지 않음 (둘을 이어서 통째로 지우던 문제)"""
    keep = []
    hold = lambda m: keep.append(m.group(0)) or f'⁽{len(keep) - 1}⁾'
    text = KAOMOJI.sub(hold, TAG_SPAN.sub(hold, text))
    text = re.sub(r'\*[^*\n]+\*', '', text)
    for _ in range(3):                       # 표시 안에 카오모지가 들어 있으면 두 겹
        text = re.sub(r'⁽(\d+)⁾', lambda m: keep[int(m.group(1))] if int(m.group(1)) < len(keep) else m.group(0), text)
    return text


def join_tags(text):
    """[[해석: …]] 같은 표시 안에서 줄을 바꿨으면 한 줄로 (줄 단위로 읽어서 갈라지면 표시를 못 알아봄)"""
    return TAG_SPAN.sub(lambda m: re.sub(r'\s*\n\s*', ' ', m.group(0)), text)


def bubbles(cfg, text):
    """→ [(말풍선 글, 해석 또는 None)]"""
    text = join_tags(text)
    limit = int(C(cfg, 'max_bubbles'))
    name = re.escape(C(cfg, 'ai_name'))
    trs = []
    text = PHOTO.sub(lambda m: f'\n(사진: {m.group(1).strip()})\n', clean(take_tr(fix_marks(text), trs, C(cfg, 'ja') == 'all')))
    text = STAMP.sub(lambda m: f'\n(스탬프: {m.group(1).strip()})\n', text)
    parts, mark = [], ''
    for p in re.split(r'\n+', text):
        p = re.sub(rf'^{name}\s*[:：]\s*', '', p.strip()).strip().strip('"“”').strip()
        if p and not REPLY_MARK.sub('', p).strip():   # [[답장: #n]] 만 남은 줄은 다음 말풍선에 붙임
            mark = p.strip()
            continue
        if p:
            parts.append((mark + ' ' + p).strip() if mark else p)
            mark = ''
    if C(cfg, 'one_sentence'):      # 말풍선 하나에 한 문장
        out = []
        for p in parts:
            out += [p] if special(p) else [x.strip() for x in SENT_END.split(p) if x.strip()]
        parts = out
    while len(parts) > limit:       # 넘치면 뒤에서부터 옆 말풍선과 합침 (말이 잘리지 않게, 사진은 따로)
        i = next((i for i in range(len(parts) - 1, 0, -1)
                  if not special(parts[i]) and not special(parts[i - 1])), None)
        if i is None:
            parts = parts[:limit]
            break
        parts[i - 1:i + 1] = [parts[i - 1] + ' ' + parts[i]]
    out = []
    for p in parts:                                 # ⁅번호⁆ → 해석으로. 표시만 남은 조각은 앞 말풍선에 붙임
        ids = [int(x) for x in TR_TOKEN.findall(p)]
        p = TR_TOKEN.sub('', p).strip()
        tr = ' / '.join(trs[i] for i in ids if i < len(trs)) or None
        if not p:
            if tr and out:
                out[-1] = (out[-1][0], ' / '.join(x for x in (out[-1][1], tr) if x))
            continue
        out.append((p, tr))
    return out or [('…', None)]


# ---------------------------------------------------------------- 내 메시지에 답장
def new_photos(store, pending):
    out = []
    for r in store['view']:
        if r.get('img') and r['id'] in pending:
            r['_new'] = True
            try:
                with open(path(r['img']), encoding='utf-8') as f:
                    out.append(('image/jpeg', base64.b64encode(unseal(f.read())).decode()))
            except OSError:
                print('[사진 못 읽음]')
    return out[-3:]


def make_chat(store, cfg):
    upto = store.get('answered_upto') or ''
    pending = [r for r in store['view'] if r['from'] == 'me' and r['at'] > upto and r.get('kind') != 'call']
    if not pending:
        print('답할 메시지가 없어요.')
        return None
    t = now()
    day = t.strftime('%Y-%m-%d')
    today = len({r['at'] for r in store['chat'] if r['from'] == 'ai' and r['at'][:10] == day})
    if today >= int(C(cfg, 'max_chat_replies_per_day')):
        print('오늘 답장 한도를 넘었어요.')
        return None
    imgs = new_photos(store, {r['id'] for r in pending})
    stamps = ai_stamps()
    feed = feed_ctx(store, cfg)
    u = C(cfg, 'user_name')
    prompt = (fix_josa(f"지금은 {date_label(day)} {t.strftime('%H:%M')}. {u}이(가) 메시지를 보냈어. 이어서 답장해.\n\n") +
              f"# 기억 (지금까지 알게 된 것)\n{memory(store)}\n\n"
              f"# 최근 편지\n{clip((store['letters'].get(max(store['letters'] or [''])) or {}).get('body'), 400) or '(없음)'}\n\n"
              f"# 노트장\n{notes_ctx(store, cfg)}\n\n"
              f"# 일정 (오늘부터 2주)\n{events_ctx(store, cfg)}\n\n" +
              (f"# 피드 (너희 SNS · 최근 하루)\n{feed}\n\n" if feed else '') +
              f"# 대화 (마지막이 방금 온 메시지)\n{history(store, cfg)}\n\n"
              f"# 쓰는 법\n{names(cfg, P(cfg, 'chat', '짧은 말풍선 1~3개. 메신저처럼 자연스럽게.'))}\n" +
              (names(cfg, FEED_SIDE) if feed else '') +
              f"- 말풍선마다 줄을 바꿔. 메시지 본문만, 최대 {C(cfg, 'max_bubbles')}줄.\n"
              f"{tr_rule(cfg)}\n"
              f"{kao_rule(store)}"
              f"{names(cfg, STATUS_RULE.replace('{status}', cur_status(store, cfg)))}\n"
              f"{names(cfg, SLEEP_RULE)}\n"
              f"{names(cfg, NOTE_RULE)}\n"
              f"{names(cfg, EVENT_RULE)}\n"
              f"{stamp_rule(cfg, stamps)}"
              f"{names(cfg, REPLY_RULE.replace('{last}', str(len(HIST_REFS)))) if reply_ok(store) and len(HIST_REFS) > 1 else ''}"
              f"{names(cfg, CALL_RULE) if call_ok(store) else ''}"
              f"{names(cfg, REACT_RULE) if HIST_REFS else ''}"
              f"{names(cfg, P(cfg, 'photo', PHOTO_RULE))}")
    if imgs:
        prompt += fix_josa(f'\n- {u}이(가) 사진을 보냈어 (첨부). 사진을 직접 보고 그 내용에 맞게 반응해.')
    text, model = gemini(models(cfg, 'light'), system_prompt(cfg), prompt, temperature=float(C(cfg, 'temperature')),
                         think_level=think(cfg, 'chat'), images=imgs, wait=60)   # 메시지는 1분 넘게 붙잡고 있지 않음
    text, reacts = take_reacts(text)
    text, status, sleep = take_tags(text)
    text, ring = take_call(text)
    text, found = take_notes(text)
    text, evs = take_events(text, cfg)
    at = stamp()
    patch = {'chat': reply_guard(store, make_rows(cfg, text, at, model, stamps)),
             'answered_upto': max(r['at'] for r in pending)}
    if reacts:
        patch['react'] = reacts
    if ring and call_ok(store) and not sleep:
        ring_patch(patch, stamp(now() + timedelta(seconds=2)))
    if evs:
        patch['events_add'], ev_rows = event_patch(store, cfg, evs, at, model)
        patch['chat'] += ev_rows
    if found:
        patch['notes_add'] = note_patch(found, at, model)
    if status:
        patch['status'] = {'text': status, 'at': at}
    if sleep:
        patch['sleep'] = at
    mem = make_memory(store, cfg, extra_chat=patch['chat'])
    if mem:
        patch['memory'] = mem
    return patch


# ---------------------------------------------------------------- 선톡 (예약 실행: 아침 6시 ~ 밤 12시, 한 시간에 한 번 깨어남)
NUDGE_MAX = 3          # 하루 선톡 (이어지는 얘기 · 생각났어 · 일상)
POKE_MAX = 3           # 하루 답장 재촉 (따로 셈)
QUIET = (0, 6)         # 0시 ~ 6시는 안 보냄
WAKE = 8               # '잘게' 하면 다음 날 아침 8시까지 아무것도 안 보냄
GAP = timedelta(hours=1, minutes=30)      # 마지막 대화 뒤로 이만큼 지나야 선톡 고민 시작
NUDGE_AFTER = (90, 150)   # 마지막 말 뒤 1시간 30분 ~ 2시간 30분 사이 어딘가에 보낼 시각을 미리 정해 둠 (분)


def nudge_due(last):
    """마지막 말마다 정해지는 선톡 시각. 같은 말이면 늘 같은 시각이라 따로 저장 안 해도 됨.
    그 시각이 지난 뒤 처음 깨어날 때 보냄 (깃허브가 예약 실행을 건너뛰어도 다음에 바로)"""
    seed = int(hashlib.sha256(f"{last.get('id')}|{last.get('at')}".encode()).hexdigest(), 16)
    lo, hi = NUDGE_AFTER
    return datetime.fromisoformat(last['at']) + timedelta(minutes=lo + seed % (hi - lo + 1))
MORNING = (6, 9)       # 아침 인사: 6시 ~ 8시대 (예약 실행이 늦으면 9시 전까지는 늦게라도)
MORNING_SURE = (7, 45) # 이 시각이 지나도록 안 보냈으면 무조건 보냄. 그 전엔 뽑기로 (매일 시간이 조금씩 다르게)


def morning_due(store, t, app=False):
    """'go' = 아침 인사 보낼 차례 · 'wait' = 아침 인사 전이라 일반 선톡도 쉼 · None = 아침 인사 상관없음. 하루 한 번 · 세이가 먼저 일어나서 말 걸었으면 건너뜀 · '잘게' 막힘·대화 중 규칙은 무시"""
    if not (MORNING[0] <= t.hour < MORNING[1]):
        return None
    day = t.strftime('%Y-%m-%d')
    today = [r for r in store['chat'] if r.get('at', '')[:10] == day and r['at'][11:13] >= f'{QUIET[1]:02d}']
    if any(r.get('kind') == 'morning' for r in today):
        return None
    if any(r.get('from') == 'me' for r in today):
        print('아침 인사 안 함 (먼저 일어나서 말 걸었음)')
        return None
    if app or (t.hour, t.minute) >= MORNING_SURE or random.random() < 0.13:     # 앱이 깨웠으면 바로 (세이가 이미 깨어 있음)     # 15분마다 깨어나니까 (30분마다 35%와 비슷하게)
        return 'go'
    return 'wait'


def sleep_until(at):
    t = datetime.fromisoformat(at)
    wake = t.replace(hour=WAKE, minute=0, second=0, microsecond=0)
    return wake if t.hour < WAKE else wake + timedelta(days=1)


def side_ctx(store, cfg, since, n=8):
    """채팅 말고 다른 곳(노트·일기·오늘의 질문·편지)에서 마지막 채팅 뒤로 오간 것. 선톡 대기 시간엔 안 침"""
    got = []

    def add(at, where, c):
        if not at or at <= since:
            return
        t = TR_MARK.sub('', str(c.get('text') or '')).strip()
        if c.get('stamp'):
            t = (t + ' ' if t else '') + f"(스탬프: {c['stamp'].get('mean') or '?'})"
        if t:
            got.append((at, f"[{where}] {who(cfg, c)}: {clip(t, 160)}"))
    for nt in store.get('notes') or []:
        w = f"노트 '{nt.get('title') or '제목 없음'}'"
        if nt.get('from') == 'me':
            add(nt.get('at'), w, {'from': 'me', 'text': '새 노트를 씀 — ' + (nt.get('body') or '')})
        for c in nt.get('comments') or []:
            add(c.get('at'), w + ' 댓글', c)
    for d, e in (store.get('diary') or {}).items():
        for c in e.get('comments') or []:
            add(c.get('at'), f'{date_label(d)} 네 일기 댓글', c)
    for d, e in (store.get('qna') or {}).items():
        w = f"오늘의 질문 '{e.get('q') or ''}'"
        if e.get('me'):
            add(e['me'].get('at'), w + ' 답', dict(e['me'], **{'from': 'me'}))
        for c in e.get('comments') or []:
            add(c.get('at'), w + ' 댓글', c)
    for d, lt in (store.get('letters') or {}).items():
        for r in lt.get('replies') or []:
            add(r.get('at'), f'{date_label(d)} 편지 답장', r)
    got.sort()
    return '\n'.join(x for _, x in got[-n:])


SIDE_RULE = ('- 위 "채팅 말고 다른 곳"에 {user}이(가) 남긴 게 있으면, 그걸 봤다는 듯 자연스럽게 이어서 말해도 좋아 '
             '(예: 아까 질문에 단 댓글 봤어 ㅋㅋ). 재촉할 때라면 거기엔 쓰면서 채팅 답은 안 해 준다고 귀엽게 투정 부려도 돼.\n')


def make_nudge(store, cfg, force=False, app=False):
    t = now()
    rows = [r for r in store['view'] if r.get('kind') != 'call']

    def skip(why):
        print(f'선톡 안 함 ({why})')         # 대화 내용은 안 찍음
        return None
    if not rows:
        return skip('대화 없음')
    mo = None if force else morning_due(store, t, app)
    if mo == 'wait':
        return skip('아침 인사 다음 차례에')
    kind = 'morning' if mo == 'go' else None
    if kind is None:
        if not force and QUIET[0] <= t.hour < QUIET[1]:
            return skip('시간대')
        last = rows[-1]
        if last['from'] == 'me':
            return skip('답장 기다리는 중')
        if not force:
            sa = store.get('sleep_at')
            last_me = max((r['at'] for r in rows if r['from'] == 'me'), default='')
            woke = last_me > stamp(datetime.fromisoformat(sa) + timedelta(minutes=20)) if sa else True
            if sa and not woke and t < sleep_until(sa):
                return skip('쉬는 중')
            if datetime.fromisoformat(last['at']) > t - GAP:
                return skip('아직 대화 중')
        tail = []                                        # 내 마지막 말 뒤로 쿄헤이가 보낸 것들
        for r in reversed(rows):
            if r['from'] == 'me':
                break
            tail.insert(0, r)
        if any(r.get('kind') == 'poke' for r in tail):
            return skip('재촉은 한 번만')
        asked = any(r.get('kind') in ('nudge', 'morning') for r in tail) or any(re.search(r'[?？]', r.get('text') or '') for r in tail[-3:])
        kind = 'poke' if asked else 'nudge'
        day = t.strftime('%Y-%m-%d')
        sent = len({r['at'] for r in store['chat'] if r.get('kind') == kind and r['at'][:10] == day})
        if not force and sent >= (POKE_MAX if kind == 'poke' else NUDGE_MAX):
            return skip('오늘 횟수 다 씀')
        if not force and t < nudge_due(last):
            return skip('보낼 시각 전 · ' + nudge_due(last).strftime('%H:%M') + '에')
    last, day = rows[-1], t.strftime('%Y-%m-%d')      # 아침 인사일 땐 위 판단을 건너뛰니까 여기서 다시
    u = C(cfg, 'user_name')
    stamps = ai_stamps()
    hours = max(1, int((t - datetime.fromisoformat(last['at'])).total_seconds() // 3600))
    side = side_ctx(store, cfg, last['at'])
    feed = feed_ctx(store, cfg)
    if kind == 'morning':
        what = ("아침 인사를 네가 먼저 보내. 막 일어났거나 아침 준비·아침 훈련 가는 길처럼 지금 시각에 네가 하고 있을 법한 느낌으로.\n"
                "- 어젯밤 마지막 대화를 자연스럽게 이어 가도 좋아 (예: 잘 잤어? 꿈에 나 나왔어? 같은 것).\n"
                "- 오늘 일정이 있으면 살짝 챙겨 줘. 매일 같은 인사 되풀이하지 말고 그날그날 다르게.")
    elif kind == 'poke':
        what = ("네가 마지막에 보낸 말에 {user}이(가) 아직 답이 없어. 살짝 서운하거나 궁금한 마음으로 답장을 조르는 짧은 메시지를 보내. "
                "예) 응? 답장 줘 🥺 — 매번 같은 말 말고 지금 상황에 맞게.")
    else:
        what = ("셋 중 지금 상황에 가장 자연스러운 하나를 골라서 먼저 말을 걸어.\n"
                "  1) 아까 나눈 대화에서 이어지는 얘기\n"
                "  2) 뭔가를 보거나 하다가 {user} 생각이 났다는 얘기 (예: 뭐 해? ○○ 봤는데 {user} 생각났어~)\n"
                "  3) 네 일상 — 지금 시각에 네가 하고 있을 법한 일, 설정에 나오는 주변 사람들 사이에서 방금 있었던 소소한 일\n"
                "- 지금 시각에 어울리게 (아침이면 막 일어난 느낌 등). 최근 대화와 같은 말 되풀이하지 않기.")
    prompt = (fix_josa(f"지금은 {date_label(day)} {t.strftime('%H:%M')}. 마지막 대화 뒤로 {hours}시간쯤 지났어. " +
                       (f"이번엔 네가 먼저 {u}에게 메시지를 보내.\n\n" if C(cfg, 'scene') == 'messenger' else
                        f"이번엔 네가 먼저 {u}에게 말을 걸어 (같이 있으면 옆에서, 떨어져 있으면 메시지로).\n\n")) +
              f"# 기억 (지금까지 알게 된 것)\n{memory(store)}\n\n"
              f"# 노트장\n{notes_ctx(store, cfg)}\n\n"
              f"# 일정 (오늘부터 2주 · 오늘이나 내일 일정이 있으면 그 얘기도 좋아)\n{events_ctx(store, cfg)}\n\n"
              f"# 대화 (마지막이 가장 최근)\n{history(store, cfg)}\n\n" +
              (f"# 채팅 말고 다른 곳에서 (마지막 대화 뒤로)\n{side}\n\n" if side else '') +
              (f"# 피드 (너희 SNS · 최근 하루)\n{feed}\n\n" if feed else '') +
              f"# 이번에 보낼 것\n{names(cfg, what)}\n" + (names(cfg, SIDE_RULE) if side else '') + (names(cfg, FEED_SIDE) if feed else '') + "\n"
              f"# 쓰는 법\n{names(cfg, P(cfg, 'chat', '짧은 말풍선 1~3개. 메신저처럼 자연스럽게.'))}\n"
              f"- 말풍선마다 줄을 바꿔. 메시지 본문만, 최대 {C(cfg, 'max_bubbles')}줄.\n"
              f"{tr_rule(cfg)}\n"
              f"{kao_rule(store)}"
              f"{names(cfg, STATUS_RULE.replace('{status}', cur_status(store, cfg)))}\n"
              f"{names(cfg, NOTE_RULE)}\n"
              f"{names(cfg, EVENT_RULE)}\n"
              f"{stamp_rule(cfg, stamps)}"
              f"{names(cfg, P(cfg, 'photo', PHOTO_RULE))}")
    text, model = gemini(models(cfg, 'light'), system_prompt(cfg), prompt, temperature=float(C(cfg, 'temperature')),
                         think_level=think(cfg, 'chat'), wait=60)
    text, status, _ = take_tags(text)
    text, found = take_notes(text)
    text, evs = take_events(text, cfg)
    at = stamp()
    patch = {'chat': reply_guard(store, make_rows(cfg, text, at, model, stamps, {'kind': kind}))}
    if evs:
        patch['events_add'], ev_rows = event_patch(store, cfg, evs, at, model)
        patch['chat'] += ev_rows
    if found:
        patch['notes_add'] = note_patch(found, at, model)
    if status:
        patch['status'] = {'text': status, 'at': at}
    print('선톡 만듦 (' + {'poke': '재촉', 'morning': '아침 인사'}.get(kind, '선톡') + ')')
    return patch


# ---------------------------------------------------------------- 편지 · 답글
LETTER_TR = ('- 일본어로 쓴 문단마다 그 문단 바로 다음 줄에 [[해석: 그 문단의 한국어 해석]]을 붙여. '
             '해석에도 원문의 이모지와 카오모지를 그대로 붙이고, 위의 한국어 말투 규칙을 지켜.')


def make_letter(store, cfg, day, force):
    if day in store['letters'] and not force:
        print('오늘 편지는 이미 있어요.')
        return None
    u = C(cfg, 'user_name')
    prev = sorted(k for k in store['letters'] if k < day)[-1:]
    prompt = (f"오늘은 {date_label(day)}. 하루를 마무리하며 {u}에게 오늘의 편지를 써 줘.\n\n"
              f"# 기억\n{memory(store)}\n\n"
              f"# 일정\n{events_ctx(store, cfg)}\n\n"
              f"# 지난 편지 (같은 말 되풀이하지 않기)\n{''.join(clip(store['letters'][k]['body'], 500) for k in prev) or '(없음)'}\n\n"
              f"# 오늘 주고받은 메시지\n{history(store, cfg, n=40, days=1) or '(없음)'}\n\n"
              f"# 쓰는 법\n{names(cfg, P(cfg, 'letter', '손편지. 500~900자. 오늘 나눈 이야기를 떠올리며.'))}\n{names(cfg, LETTER_TR)}\n- 편지 본문만 출력.")
    body, model = gemini(models(cfg, 'main'), system_prompt(cfg), prompt, max_tokens=8192,
                         temperature=float(C(cfg, 'temperature')), think_level=think(cfg, 'letter'))
    body = strip_acts(body).strip()
    patch = {'letter': {'date': day, 'body': body, 'at': stamp(), 'model': model, 'replies': []}, 'force': force}
    mem = make_memory(store, cfg, letter=(day, body))
    if mem:
        patch['memory'] = mem
    return patch


def make_reply(store, cfg, day):
    lt = store['letters'].get(day)
    if not lt:
        sys.exit('그 날 편지가 없어요.')
    reps = lt.get('replies') or []
    if not reps or reps[-1]['from'] != 'me':
        print('답할 답장이 없어요.')
        return None
    if sum(1 for r in reps if r['from'] == 'ai') >= int(C(cfg, 'max_letter_replies')):
        print('이 편지에는 답글을 더 달지 않아요.')
        return None
    thread = '\n'.join(cm_line(cfg, r) for r in reps)
    stamps = cm_stamps(reps)
    prompt = (fix_josa(f"{date_label(day)}에 네가 쓴 편지와, {C(cfg, 'user_name')}이(가) 거기에 단 답장이야. 마지막 답장에 답글을 써.\n\n") +
              f"# 네 편지\n{lt['body']}\n\n# 답장\n{thread}\n\n"
              f"# 쓰는 법\n{names(cfg, P(cfg, 'reply', '짧은 추신. 2~5문장.'))}\n{names(cfg, CM_TR)}\n- 본문만.\n" + cm_stamp_rule(cfg, stamps, reps))
    text, model = gemini(models(cfg, 'light'), system_prompt(cfg), prompt,
                         temperature=float(C(cfg, 'temperature')), think_level=think(cfg, 'letter'))
    text, st = take_stamp(strip_acts(text).strip(), stamps)
    if not text and not st:
        return None
    return {'reply': {'date': day, 'item': cm_item('r', text, st, model)}}


# ---------------------------------------------------------------- 노트 댓글 ({user} 노트에 댓글 · {user} 댓글에 답댓)
def make_note(store, cfg, nid):
    note = next((n for n in store['notes'] if n.get('id') == nid), None)
    if not note:
        sys.exit('그 노트가 없어요.')
    cms = note.get('comments') or []
    u = C(cfg, 'user_name')
    if cms and cms[-1].get('from') == 'me':
        what = fix_josa(f'{u}이(가) 단 마지막 댓글에 답댓을 달아.')
    elif note.get('from') == 'me' and not any(c.get('from') == 'ai' for c in cms):
        what = fix_josa(f'{u}이(가) 쓴 이 노트를 읽고 댓글을 달아.')
    else:
        print('달 댓글이 없어요.')
        return None
    if sum(1 for c in cms if c.get('from') == 'ai') >= int(C(cfg, 'max_note_replies')):
        print('이 노트에는 댓글을 더 달지 않아요.')
        return None
    owner = '네가 혼자 쓴 메모 (원래 ' + u + '에게 보여 주려던 게 아님)' if note.get('from') == 'ai' else fix_josa(f'{u}이(가) 쓴 노트')
    thread = '\n'.join(cm_line(cfg, c) for c in cms) or '(아직 없음)'
    stamps = cm_stamps(cms)
    t = now()
    prompt = (f"지금은 {date_label(t.strftime('%Y-%m-%d'))} {t.strftime('%H:%M')}.\n\n"
              f"# 기억\n{memory(store)}\n\n"
              f"# 최근 대화\n{history(store, cfg, n=12) or '(없음)'}\n\n"
              f"# 노트 ({owner})\n제목: {note.get('title') or '(없음)'}\n{note.get('body') or ''}"
              + ('\n(사진도 붙어 있음)' if note.get('img') else '') + "\n\n"
              f"# 댓글\n{thread}\n\n"
              f"# 이번에 쓸 것\n{what}\n"
              f"- 평소 채팅하듯 {u}에게 하는 말로, 한국어로만. 1~3문장, 댓글 본문만.\n"
              "- 네 혼잣말 메모를 들켰다면 그에 맞게 (당황하거나, 뻔뻔하거나, 네 성격대로).\n" + cm_stamp_rule(cfg, stamps, cms))
    text, model = gemini(models(cfg, 'light'), system_prompt(cfg), prompt,
                         temperature=float(C(cfg, 'temperature')), think_level=think(cfg, 'chat'))
    text, _, _ = take_tags(text)
    text, _ = take_notes(text)
    text = EVENT_MARK.sub('', text)
    text, st = take_stamp(text, stamps)
    text = TR_MARK.sub('', strip_acts(text)).strip()
    if not text and not st:
        return None
    return {'note_comment': {'note': nid, 'item': cm_item('c', text, st, model)}}


# ---------------------------------------------------------------- 오늘의 질문 (chat.json 의 qna = { 날짜: { n, q, me, ai, comments } })
def make_qna(store, cfg, day):
    e = (store.get('qna') or {}).get(day)
    if not e or not e.get('q'):
        sys.exit('그 날 질문이 없어요.')
    u = C(cfg, 'user_name')
    t = now()
    head = (f"지금은 {date_label(t.strftime('%Y-%m-%d'))} {t.strftime('%H:%M')}.\n\n"
            f"# 기억\n{memory(store)}\n\n"
            f"# 최근 대화\n{history(store, cfg, n=12) or '(없음)'}\n\n")
    rule = (f"{names(cfg, LETTER_TR)}\n- 본문만. 행동 묘사(*…*)나 따옴표 없이.\n"
            "- 스탬프·사진·[[상태]]·[[노트]]·[[일정]] 표시는 여기선 쓰지 마." + "\n" + kao_rule(store))
    if not e.get('ai'):
        if not e.get('me'):
            print('아직 답이 없어요.')
            return None
        prompt = (head + f"# 오늘의 질문 (커플 문답 앱이 너와 {u}에게 똑같이 낸 질문)\n{e['q']}\n\n"
                  f"# 이번에 쓸 것\n이 질문에 대한 네 답. {u}의 답은 아직 못 봤어 — 따라 하지 말고 네 진짜 생각을 솔직하게.\n"
                  f"- 질문의 '나·내가'는 답하는 너 자신이야 (예: '내가 동물로 태어났다면' → 네가 무슨 동물일지). '상대'라고 나오면 {u}를 말하는 거야.\n"
                  f"- 인사·안부·'나는 벌써 답했어' 같은 앱 얘기 없이 바로 질문에 대한 답부터. {u}에게 말하듯 써도 되고, 문답 앱에 적는 느낌이어도 돼.\n"
                  f"- 1~3문단, 짧고 진심 있게. 네 성격대로 (장난, 쑥스러움, 뻔뻔함 다 좋아).\n" + rule)
        text, model = gemini(models(cfg, 'light'), system_prompt(cfg), prompt,
                             temperature=float(C(cfg, 'temperature')), think_level=think(cfg, 'chat'))
        text = strip_acts(text).strip()
        return {'qna': {'day': day, 'ai': {'text': text, 'at': stamp(), 'model': model}}} if text else None
    cms = e.get('comments') or []
    if not cms or cms[-1].get('from') != 'me':
        print('달 댓글이 없어요.')
        return None
    if sum(1 for c in cms if c.get('from') == 'ai') >= int(C(cfg, 'max_note_replies')):
        print('이 질문에는 댓글을 더 달지 않아요.')
        return None
    thread = '\n'.join(cm_line(cfg, c) for c in cms)
    stamps = cm_stamps(cms)
    rule = rule.replace(names(cfg, LETTER_TR), names(cfg, CM_TR)).replace('스탬프·사진', '사진') + '\n' + cm_stamp_rule(cfg, stamps, cms)
    prompt = (head + f"# 오늘의 질문\n{e['q']}\n\n# 네 답\n{e['ai'].get('text') or ''}\n\n"
              f"# {u}의 답\n{(e.get('me') or {}).get('text') or ''}\n\n# 댓글\n{thread}\n\n"
              f"# 이번에 쓸 것\n{fix_josa(u + '이(가) 단 마지막 댓글')}에 답댓. 평소 채팅하듯 1~3문장.\n" + rule)
    text, model = gemini(models(cfg, 'light'), system_prompt(cfg), prompt,
                         temperature=float(C(cfg, 'temperature')), think_level=think(cfg, 'chat'))
    text, st = take_stamp(strip_acts(text).strip(), stamps)
    if not text and not st:
        return None
    return {'qna': {'day': day, 'comment': cm_item('c', text, st, model)}}


# ---------------------------------------------------------------- 쿄헤이 일기 (chat.json 의 diary = { 날짜: { body, at, model, comments } })
#   '잘게' 하면 그 답장 뒤에 바로 · 새벽 2시까지 안 자면 2시 예약 실행 때 알아서. 하루 한 번
DIARY_CUT = 6          # 새벽 6시 전은 전날로 침 (새벽 1시에 쓰는 일기 = 어제 일기 · 새벽 예약 실행이 늦어져도 오늘 일기로 안 씀)
DIARY_LATE = 2         # 새벽 2시 넘으면 '잘게' 없어도 씀
DIARY_CATCHUP = 12     # 새벽에 못 썼으면 아침 6시 ~ 낮 12시 전에 늦게라도 어제 일기


def diary_day(t=None):
    return ((t or now()) - timedelta(hours=DIARY_CUT)).strftime('%Y-%m-%d')


def make_diary(store, cfg, day):
    book = store.get('diary') or {}
    e = book.get(day)
    u = C(cfg, 'user_name')
    rule = (f"{names(cfg, LETTER_TR)}\n- 본문만. 행동 묘사(*…*)나 따옴표 없이.\n"
            "- 스탬프·사진·[[상태]]·[[노트]]·[[일정]] 표시는 여기선 쓰지 마.\n" + kao_rule(store))
    if e:                                            # 이미 있으면: {user} 댓글에 답댓
        cms = e.get('comments') or []
        if not cms or cms[-1].get('from') != 'me':
            print('오늘 일기는 이미 있어요.')
            return None
        if sum(1 for c in cms if c.get('from') == 'ai') >= int(C(cfg, 'max_note_replies')):
            print('이 일기에는 댓글을 더 달지 않아요.')
            return None
        thread = '\n'.join(cm_line(cfg, c) for c in cms)
        stamps = cm_stamps(cms)
        rule = rule.replace(names(cfg, LETTER_TR), names(cfg, CM_TR)).replace('스탬프·사진', '사진') + '\n' + cm_stamp_rule(cfg, stamps, cms)
        prompt = (fix_josa(f"{date_label(day)}에 네가 혼자 쓴 일기를 {u}이(가) 몰래 보고 댓글을 달았어.\n\n") +
                  f"# 네 일기\n{e.get('body') or ''}\n\n# 댓글\n{thread}\n\n"
                  f"# 이번에 쓸 것\n{fix_josa(u + '이(가) 단 마지막 댓글')}에 답댓. 일기를 들킨 네 성격대로 (당황, 뻔뻔, 쑥스러움). 평소 채팅하듯 1~3문장.\n" + rule)
        text, model = gemini(models(cfg, 'light'), system_prompt(cfg), prompt,
                             temperature=float(C(cfg, 'temperature')), think_level=think(cfg, 'chat'))
        text, st = take_stamp(strip_acts(text).strip(), stamps)
        return {'diary_comment': {'day': day, 'item': cm_item('c', text, st, model)}} if text or st else None
    rows = [r for r in store['view'] if diary_day(datetime.fromisoformat(r['at'])) == day]
    prev = sorted(k for k in book if k < day)[-1:]
    talk = '\n'.join(history_line(cfg, r) for r in rows[-60:]) or '(오늘은 연락이 없었음)'
    prompt = (fix_josa(f"오늘은 {date_label(day)}. 하루를 마무리하며 네 일기장에 오늘 일기를 써. "
                       f"{u}이(가) 나중에 몰래 볼 수도 있지만, 너는 아무도 안 본다고 생각하고 솔직하게.\n\n") +
              f"# 기억\n{memory(store)}\n\n"
              f"# 일정\n{events_ctx(store, cfg)}\n\n"
              f"# 지난 일기 (같은 말 되풀이하지 않기)\n{''.join(clip(book[k].get('body') or '', 400) for k in prev) or '(없음)'}\n\n"
              f"# 오늘 {u}와 주고받은 메시지\n{talk}\n\n"
              f"# 쓰는 법\n"
              f"- {u}에게 하는 말이 아니라 네 혼잣말 일기야 (독백, ~했다 / ~했지 / ~려나 같은 말투).\n"
              f"- 오늘 {u}와 있었던 일 중 마음에 남은 것, {u}한테는 말 안 한 속마음, 네 쪽 하루(설정에 맞는 일상·주변 사람들).\n"
              f"- 오늘 {u}와 연락이 없었으면 짧게 2~4문장 (예: 오늘은 연락이 없었다… 같은 느낌으로, 네 성격대로).\n"
              f"- 연락이 있었으면 300~600자. 날짜·제목 없이 본문만.\n" + rule)
    body, model = gemini(models(cfg, 'light'), system_prompt(cfg), prompt, max_tokens=6144,
                         temperature=float(C(cfg, 'temperature')), think_level=think(cfg, 'letter'))
    body = strip_acts(body).strip()
    return {'diary': {'day': day, 'body': body, 'at': stamp(), 'model': model}} if body else None


# ---------------------------------------------------------------- 피드 (chat.json 의 feed = { profiles, posts, ticks })
#   계정: kmain = 쿄헤이 본계(공개) · ksub = 쿄헤이 뒷계(잠금, 세이·선수들만) · me = 세이 · 선수 = 설정 → 등장인물 카드 id · fan = 이름 없는 팬
#   글 = { id, acc, text(일본어), tr(한국어), photo?, at, reply_to? | quote? | rt?, fan_name?, fan: {likes, rts}?, likes: {계정: 시각} }
FEED_KEEP_DAYS = 120
FEED_MAX = 800
FEED_TICKS = 3                         # 하루에 피드가 저절로 움직이는 횟수 (선톡 예약 실행 때 같이)
FEED_HOURS = (9, 24)
FEED_GAP = timedelta(hours=3, minutes=30)
FEED_AI_DAY = 3                        # 쿄헤이 새 글 하루 최대 (본계 + 뒷계)


def cast_list(cfg):
    return [c for c in (cfg.get('cast') or []) if isinstance(c, dict) and c.get('id') and (c.get('name') or c.get('ja'))]


def feed_of(store):
    f = store.get('feed') or {}
    f.setdefault('posts', [])
    f.setdefault('profiles', {})
    return f


def acc_label(cfg, acc, p=None):
    u = C(cfg, 'user_name')
    if acc == 'kmain':
        return '쿄헤이 본계(공개)'
    if acc == 'ksub':
        return '쿄헤이 뒷계(잠금)'
    if acc == 'me':
        return u
    if acc == 'fan':
        return '팬 ' + str((p or {}).get('fan_name') or '')
    c = next((x for x in cast_list(cfg) if x['id'] == acc), None)
    return (c.get('name') or c.get('ja')) if c else acc


def feed_root(posts, p):
    seen = set()
    while p and p.get('reply_to') and p['id'] not in seen:
        seen.add(p['id'])
        p = next((x for x in posts if x['id'] == p['reply_to']), None) or p
        if p.get('id') in seen:
            break
    return p


def feed_chain(posts, p):
    """p 와 p 가 답한 글들 (맨 처음 글까지)"""
    out, seen = [], set()
    while p and p.get('id') not in seen:
        seen.add(p.get('id'))
        out.append(p)
        p = next((x for x in posts if x['id'] == p.get('reply_to')), None) if p.get('reply_to') else None
    return out


def feed_secret(posts, p):
    """세이나 뒷계가 끼어 있는 글 (잠금 계정이라 팬은 못 보고, 본계는 반응하면 안 됨)"""
    return any(x.get('acc') in ('ksub', 'me') for x in feed_chain(posts, p))


def feed_public(posts, p):
    """팬이 볼 수 있는 글인가 (쿄헤이 본계 · 선수 계정 글과 그 답글 — 세이·뒷계 답글 밑은 제외)"""
    return not feed_secret(posts, p)


FEED_HANDLES = {'kmain': 'kyohei_official', 'ksub': 'kyohei_secret', 'me': 'sei'}     # 앱의 기본 아이디와 같게


def feed_handle(store, cfg, acc):
    pr = (feed_of(store).get('profiles') or {}).get(acc) or {}
    c = next((x for x in cast_list(cfg) if x['id'] == acc), None) or {}
    return str(pr.get('handle') or c.get('handle') or FEED_HANDLES.get(acc) or acc).lstrip('@')


def feed_handles(store, cfg):
    ids = ['kmain', 'ksub', 'me'] + [c['id'] for c in cast_list(cfg)]
    return '\n'.join(f"- {acc_label(cfg, a)} (who: {a}) = @{feed_handle(store, cfg, a)}" for a in ids)


def cast_cards(cfg):
    out = []
    for c in cast_list(cfg):
        bits = [f"id: {c['id']}", f"이름: {c.get('name') or ''}" + (f" ({c['ja']})" if c.get('ja') else '')]
        for k, lab in (('rel', '쿄헤이와'), ('persona', '성격'), ('speech', '말투'), ('examples', '예시 대사')):
            if str(c.get(k) or '').strip():
                bits.append(f"{lab}: {clip(str(c[k]).strip(), 400)}")
        out.append('- ' + ' | '.join(bits))
    return '\n'.join(out) or '(아직 없음 — 선수는 등장시키지 마)'


def feed_lines(store, cfg, posts, n=30):
    """최근 피드를 #번호 와 함께 (AI 가 '어느 글에' 를 번호로 고르게)"""
    allp = feed_of(store)['posts']
    shown = [p for p in posts if not p.get('rt')][-n:]
    refs, out = {}, []
    for i, p in enumerate(shown, 1):
        refs[f'#{i}'] = p['id']
    back = {v: k for k, v in refs.items()}
    for p in shown:
        t = datetime.fromisoformat(p['at'])
        head = f"{back[p['id']]} {t.strftime('%m/%d %H:%M')} [{acc_label(cfg, p['acc'], p)}]"
        if p.get('reply_to'):
            head += f" → {back.get(p['reply_to'], '(예전 글)')}에 답글"
        if p.get('quote'):
            head += f" → {back.get(p['quote'], '(예전 글)')} 인용"
        body = clip(str(p.get('text') or ''), 160) + (f" (사진: {p['photo']})" if p.get('photo') else '') + (' (사진)' if p.get('img') else '')
        likes = [acc_label(cfg, a) for a in (p.get('likes') or {}) if a != 'fan']
        rts = [acc_label(cfg, x['acc']) for x in allp if x.get('rt') == p['id']]
        tail = (f" ♡{', '.join(likes)}" if likes else '') + (f" 🔁{', '.join(rts)}" if rts else '')
        out.append(f"{head}: {body}{tail}")
    return '\n'.join(out) or '(아직 글 없음)', refs


FEED_RULE = '''# 계정과 규칙
- kmain = {ai} 본계. 프로 선수로서 팬들도 보는 공개 계정. 경기·훈련·팀·밥·일상, 팬에게 인사 같은 글. {user} 얘기나 연애 티는 절대 내지 마 (팬들은 아직 몰라).
  본계도 존댓말(です·ます) 말고 {ai} 평소 성격 그대로 반말(タメ口)로 써. tr 한국어도 반말.
- {ai}(kmain·ksub)는 팬 글이나 팬 답글엔 답글을 달지 마.
- {ai}가 선수들(등장인물)한테 쓰는 답글·인용은 담백하게: 짧고 무심하게, 친구끼리 툭툭 던지는 말투로. 이모지·카오모지는 거의 쓰지 마. 다정한 말이나 애교는 {user}한테만.
- ksub = {ai} 뒷계. 잠금 계정이라 {user}와 선수들(등장인물)만 봐. 속마음, {user} 얘기, 투정, 혼잣말 다 돼. {user}에게 답글은 무조건 ksub 로.
- 선수들 계정(등장인물 id)도 공개 계정이야. 거기서도 {user}와 {ai}의 연애 얘기는 하지 마. 놀리는 건 ksub 글의 답글에서만.
- me = {user}. {user}의 글이나 행동은 절대 지어내지 마.
- {user} 글, {user} 답글, 또는 {user}가 끼어 있는 스레드엔 kmain 은 아무 반응도 하지 마 (답글·좋아요·인용·리트윗 전부). {ai}의 반응은 무조건 ksub 로.
- 멘션은 "@아이디" 로 (아래 아이디 목록). {user}를 멘션하는 건 ksub 에서만.
- fan = 이름 없는 팬. 공개 글(kmain·선수 글)에만 답글을 달 수 있어. ksub·{user} 글이나 그 밑 답글엔 못 달아. name 에 일본 팬다운 닉네임 (매번 새로, 다양하게).
- 팬들은 한 명 한 명 다른 사람이야. 말투·길이·나이대·텐션을 전부 다르게: 정중한 존댓말 팬, 반말로 친근한 팬, 이모지·느낌표 범벅인 팬, 한 단어 감탄만 하는 팬,
  배구 기술 얘기하는 고인물 팬, 오타쿠 말투, 사투리, 서툰 일본어를 쓰는 해외 팬, 짧은 드립 치는 팬 등. 같은 표현(お疲れ様です! 같은 것)을 여러 팬이 되풀이하지 마.
  tr 도 그 팬 말투 그대로 살려서 (존댓말 팬은 존댓말, 반말 팬은 반말).
- 등장인물 카드에 없는 사람은 이름을 붙여서 지어내지 마. 선수들은 카드의 성격·말투를 꼭 지켜.
- 글은 짧게 (1~3문장, 140자 이내). 실제 SNS처럼 자연스럽게. 해시태그는 가끔만.
- text 는 일본어. tr 은 그 글의 자연스러운 한국어 (번역투 말고 그 사람 말투를 살려서, 이모지·카오모지는 그대로).
- 사진 글은 아주 가끔만: "photo" 에 무슨 사진인지 한국어로 짧게.

# 쓰는 형식
JSON 배열 하나만 써. 다른 말은 쓰지 마. 항목마다 do 는 post · reply · quote · rt · like 중 하나.
[
 {{"do":"post","who":"kmain","text":"…","tr":"…","photo":"(선택)"}},
 {{"do":"reply","who":"선수id","to":"#3","text":"…","tr":"…"}},
 {{"do":"reply","who":"fan","name":"닉네임","to":"new1","text":"…","tr":"…"}},
 {{"do":"quote","who":"ksub","to":"#5","text":"…","tr":"…"}},
 {{"do":"rt","who":"선수id","to":"new1"}},
 {{"do":"like","who":"ksub","to":"#2"}},
 {{"do":"reply","who":"선수id","to":"#4","key":"a","text":"…","tr":"…"}},
 {{"do":"reply","who":"ksub","to":"a","text":"…","tr":"…"}}
]
- to 는 위 피드의 #번호, 또는 이번에 새로 쓴 post 의 순서(new1, new2 …).
- 이번에 쓴 답글에 이어서 답글을 달고 싶으면 그 답글에 "key"(짧은 영문 이름)를 붙이고 to 에 그 key 를 써. 이어 달기는 한 번까지만 (답글의 답글까지).
'''


def feed_ask(store, cfg, what, kind, images=None):
    posts = feed_of(store)['posts']
    lines, refs = feed_lines(store, cfg, posts)
    t = now()
    u = C(cfg, 'user_name')
    prompt = (f"지금은 {date_label(t.strftime('%Y-%m-%d'))} {t.strftime('%H:%M')}. 너는 SNS 피드 속 사람들을 연기해. "
              f"{C(cfg, 'ai_name')} 캐릭터는 위 설정 그대로야.\n\n"
              f"# 기억\n{memory(store)}\n\n"
              f"# 일정 (오늘부터 2주)\n{events_ctx(store, cfg)}\n\n"
              f"# 최근 채팅 (참고만 — 피드엔 이 대화를 그대로 옮기지 마)\n{history(store, cfg, n=16) or '(없음)'}\n\n"
              f"# 등장인물 (선수들)\n{cast_cards(cfg)}\n\n"
              f"# 아이디\n{feed_handles(store, cfg)}\n\n"
              f"# 지금까지 피드 (마지막이 가장 최근)\n{lines}\n\n"
              + names(cfg, FEED_RULE).format() +
              f"\n# 이번에 할 것\n{names(cfg, what)}\n" + kao_rule(store))
    text, model = gemini(models(cfg, 'light'), system_prompt(cfg), prompt, max_tokens=6144,
                         temperature=float(C(cfg, 'temperature')), think_level=think(cfg, 'chat'), images=images)
    return feed_build(store, cfg, text, refs, model, kind)


def feed_json(text):
    a, b = text.find('['), text.rfind(']')
    if a < 0 or b <= a:
        return []
    raw = text[a:b + 1]
    for s in (raw, re.sub(r',\s*([\]}])', r'\1', raw)):
        try:
            v = json.loads(s)
            return [x for x in v if isinstance(x, dict)] if isinstance(v, list) else []
        except ValueError:
            continue
    return []


def fan_base(acc):
    if acc == 'kmain':
        return {'likes': random.randint(1200, 7000), 'rts': random.randint(80, 700)}
    return {'likes': random.randint(250, 2600), 'rts': random.randint(15, 260)}


def feed_build(store, cfg, text, refs, model, kind):
    """AI 가 쓴 JSON → 피드 패치. 규칙에 어긋나는 건 고치거나 버림"""
    posts = feed_of(store)['posts']
    byid = {p['id']: p for p in posts}
    cast = {c['id'] for c in cast_list(cfg)}
    ok_who = {'kmain', 'ksub', 'fan'} | cast
    at = stamp()
    add, likes, new = [], [], []
    keyed, depth = {}, {}                             # 이번에 쓴 답글에 이어 달기: key → 글 · 이번 안에서 몇 단계째인지

    def target(to):
        to = str(to or '').strip()
        if to in refs:
            return byid.get(refs[to])
        m = re.fullmatch(r'new(\d+)', to)
        if m and 0 < int(m.group(1)) <= len(new):
            return new[int(m.group(1)) - 1]
        return keyed.get(to)
    for x in feed_json(text):
        do, who = str(x.get('do') or ''), str(x.get('who') or '').strip()
        if who not in ok_who or do == 'post' and kind == 'reply':
            continue
        txt = TR_MARK.sub('', str(x.get('text') or '')).strip()
        tr = fix_kao(txt, str(x.get('tr') or '').strip())
        tgt = target(x.get('to')) if do != 'post' else None
        if do != 'post' and not tgt:
            continue
        allp = posts + add
        if do in ('reply', 'quote') and tgt:
            if who == 'fan' and not feed_public(allp, tgt):
                continue
        if who in ('kmain', 'ksub') and do == 'reply' and tgt.get('acc') == 'fan':
            continue                                  # 쿄헤이는 팬한테 답글 안 씀
        if who == 'kmain' and do in ('reply', 'quote', 'like', 'rt') and feed_secret(allp, tgt):
            who = 'ksub'                              # 세이가 끼어 있으면 본계는 가만히, 뒷계로만
        if do == 'like':
            if who != 'fan' and who not in ((tgt.get('likes') or {})):
                likes.append([tgt['id'], who, at])
            continue
        if do == 'rt':
            if who == 'fan' or tgt.get('acc') in ('ksub', 'me') or tgt.get('rt') or any(p.get('rt') == tgt['id'] and p['acc'] == who for p in allp):
                continue
            add.append({'id': new_id('f'), 'acc': who, 'rt': tgt['id'], 'at': at})
            continue
        if do not in ('post', 'reply', 'quote') or not txt:
            continue
        lv = depth.get(tgt['id'], 0) + 1 if do == 'reply' else 0
        if lv > 2:                                    # 이번에 새로 단 답글에 이어 달기는 한 번까지
            continue
        if do == 'quote' and (who == 'fan' or tgt.get('acc') == 'ksub' and who != 'ksub'):
            continue
        p = {'id': new_id('f'), 'acc': who, 'text': clip(txt, 280), 'at': at, 'likes': {}, 'model': model}
        if tr and tr != txt:
            p['tr'] = clip(tr, 280)
        if do == 'reply':
            p['reply_to'] = tgt['id']
        if do == 'quote':
            p['quote'] = tgt['id']
        if who == 'fan':
            p['fan_name'] = clip(str(x.get('name') or 'ファン'), 24)
        ph = str(x.get('photo') or '').strip()
        if ph and do == 'post':
            p['photo'] = clip(ph, 80)
        if (who == 'kmain' or who in cast) and do != 'reply':
            p['fan'] = fan_base(who)
        add.append(p)
        if do == 'post':
            new.append(p)
        if do == 'reply':
            depth[p['id']] = lv
            k = str(x.get('key') or '').strip()
            if k and k not in refs and not re.fullmatch(r'new\d+', k):
                keyed[k] = p
    if not add and not likes:
        print('피드에 올릴 게 없어요.')
        return None
    # 한꺼번에 만든 것들을 몇 분씩 띄워서 (전부 같은 시각이면 어색해서) — 순서는 그대로, 미래로는 안 감
    times, cur = [], now()
    for _ in range(len(add) + len(likes)):
        times.append(stamp(cur))
        cur -= timedelta(minutes=random.randint(1, 3), seconds=random.randint(0, 59)) if kind == 'tick' else timedelta(seconds=random.randint(3, 20))
    times.reverse()
    for x, ts in zip(add + likes, times):
        if isinstance(x, list):
            x[2] = ts
        else:
            x['at'] = ts
    out = {'add': add, 'likes': likes}
    if kind == 'tick':
        out['tick'] = at
    print(f'피드 만듦 (글 {len(add)} · 좋아요 {len(likes)})')     # 내용은 안 찍음
    return {'feed': out}


def feed_due(store, t):
    f = feed_of(store)
    if not (FEED_HOURS[0] <= t.hour < FEED_HOURS[1]):
        return False
    ticks = [x for x in f.get('ticks') or [] if x[:10] == t.strftime('%Y-%m-%d')]
    if len(ticks) >= FEED_TICKS:
        return False
    last = max(f.get('ticks') or [''])
    if last and t - datetime.fromisoformat(last) < FEED_GAP:
        return False
    return random.random() < 0.5 or t.hour >= 21 and not ticks


def make_feed(store, cfg):
    """예약 실행 때: 쿄헤이·선수 새 글 + 서로 반응 + 팬 답글"""
    t = now()
    posts = feed_of(store)['posts']
    day = t.strftime('%Y-%m-%d')
    mine = sum(1 for p in posts if p['acc'] in ('kmain', 'ksub') and not p.get('reply_to') and not p.get('rt') and p['at'][:10] == day)
    u = C(cfg, 'user_name')
    what = ('- ' + ('{ai} 새 글 1개 (본계든 뒷계든 지금 기분·상황에 맞는 쪽. 가끔은 둘 다 써도 돼).' if mine < FEED_AI_DAY
                    else '{ai} 새 글은 오늘 충분히 썼으니 이번엔 쓰지 마.') + '\n'
            '- 선수들(등장인물)이 있으면 그중 0~2명이 자기 글을 1개씩. 아무도 안 써도 돼.\n'
            '- 방금 쓴 글들이나 최근 글에 서로 반응: 선수들·{ai}의 답글·인용·좋아요·리트윗 몇 개 (너무 많지 않게).\n'
            '- 공개 글(본계·선수 글)엔 팬 답글 1~3개.\n'
            '- 최근 {user} 글 중 아직 {ai}이(가) 좋아요 안 누른 게 있으면 ksub 로 좋아요.\n'
            '- 지금 시각·요일·일정에 맞게. 최근 글과 같은 얘기 되풀이하지 마.')
    return feed_ask(store, cfg, what, 'tick')


def make_feed_reply(store, cfg, pid):
    """세이가 글 · 답글 · 인용을 쓰면: 쿄헤이(뒷계)와 선수들이 반응"""
    posts = feed_of(store)['posts']
    p = next((x for x in posts if x['id'] == pid), None)
    if not p or p.get('acc') != 'me':
        print('반응할 글이 없어요.')
        return None
    _, refs = feed_lines(store, cfg, posts)
    ref = next((k for k, v in refs.items() if v == pid), None)
    if not ref:
        print('반응할 글이 없어요.')
        return None
    u = C(cfg, 'user_name')
    if p.get('reply_to'):
        parent = next((x for x in posts if x['id'] == p['reply_to']), None) or {}
        pa = parent.get('acc')
        who = 'ksub' if pa in ('kmain', 'ksub', 'me', 'fan', None) else pa
        what = (f"- {{user}}이(가) {ref}에 답글을 달았어. 그 답글을 받은 사람({acc_label(cfg, who)}, who: {who})이 {ref}에 답글을 달아. "
                "그 스레드에 있는 사람이나 다른 선수(등장인물)가 최대 2명까지 더 끼어들어도 돼 (자연스러울 때만, 0명도 괜찮아).\n"
                f"- 누가 끼어들어 {ref}에 답했으면, 그 끼어든 답글에 {{ai}}(ksub)나 다른 사람이 한 번 더 이어서 답글을 달아도 돼 (key 로 이어 달기 · 자연스러울 때만).\n"
                + ("" if who == 'ksub' else
                   f"- 만약 {ref} 내용이 {{ai}} 이야기(욕·흉·칭찬·놀리기·이름 부르기·둘 사이 이야기 등)라면 {{ai}}도 ksub 로 {ref}에 꼭 끼어들어 답글을 달아. "
                   "(끼어드는 2명과 별개). 그 반응은 캐릭터 설정대로 자연스럽게.\n") +
                "- 좋아요도 자연스럽게.")
    elif p.get('quote'):
        q = next((x for x in posts if x['id'] == p['quote']), None) or {}
        who = 'ksub' if q.get('acc') in ('kmain', 'ksub', 'me', None) else q['acc']
        what = (f"- {{user}}이(가) 글을 인용해서 {ref}을(를) 썼어. 원래 글 주인({acc_label(cfg, who)}, who: {who})이 {ref}에 답글이나 좋아요로 반응해.\n"
                "- 다른 선수가 끼어들어도 되고 안 그래도 돼.")
    else:
        what = (f"- {{user}}이(가) 방금 새 글 {ref}을(를) 썼어. {{ai}}은(는) ksub 로 {ref}에 답글을 달고 좋아요도 눌러.\n"
                "- 선수들(등장인물) 중 0~2명이 답글이나 좋아요로 반응해도 돼 (선수들은 둘 사이를 알아).\n- 팬은 못 봐.")
    cast = {c['id'] for c in cast_list(cfg)}
    men = []
    for m in p.get('mentions') or []:                 # 세이가 @로 부른 사람은 꼭 대답 (본계를 불러도 뒷계로)
        m = 'ksub' if m in ('kmain', 'ksub') else m
        if (m == 'ksub' or m in cast) and m not in men:
            men.append(m)
    if men:
        what += ('\n- {user}이(가) ' + ref + '에서 ' + ', '.join(f"{acc_label(cfg, m)}(who: {m})" for m in men) +
                 '을(를) 멘션해서 불렀어. 불린 사람은 꼭 ' + ref + '에 답글을 달아 (끼어드는 인원과 별개).' +
                 (' 본계를 불렀어도 {ai}은(는) ksub 로만 답해.' if 'kmain' in (p.get('mentions') or []) else ''))
    what += '\n- 새 글(post)은 쓰지 마. 반응만.'
    imgs = []
    if p.get('img'):                                  # 세이가 붙인 사진은 직접 보고 반응
        try:
            with open(path(p['img']), encoding='utf-8') as f:
                imgs.append(('image/jpeg', base64.b64encode(unseal(f.read())).decode()))
            what += f"\n- {{user}}이(가) {ref}에 붙인 사진을 첨부했어. 사진을 직접 보고 그 내용에 맞게 반응해."
        except OSError:
            print('[사진 못 읽음]')
    return feed_ask(store, cfg, what, 'reply', imgs)


def feed_ctx(store, cfg, hours=24):
    """채팅·선톡 때 참고: 요즘 피드에서 쿄헤이가 쓴 글과 세이가 한 것"""
    posts = feed_of(store)['posts']
    since = stamp(now() - timedelta(hours=hours))
    out = []
    for p in posts:
        if p['at'] > since and p['acc'] in ('kmain', 'ksub', 'me') and not p.get('rt'):
            kind = '답글' if p.get('reply_to') else '인용' if p.get('quote') else '글'
            out.append((p['at'], f"[{acc_label(cfg, p['acc'])} {kind}] {clip(TR_MARK.sub('', str(p.get('text') or '')), 100)}"))
        if p['at'] > since and p['acc'] == 'me' and p.get('rt'):
            o = next((x for x in posts if x['id'] == p['rt']), {})
            out.append((p['at'], f"[{C(cfg, 'user_name')}] {acc_label(cfg, o.get('acc'), o)} 글을 리트윗: {clip(str(o.get('text') or ''), 60)}"))
        for a, at in (p.get('likes') or {}).items():
            if a == 'me' and at > since and p['acc'] in ('kmain', 'ksub'):
                out.append((at, f"[{C(cfg, 'user_name')}] {acc_label(cfg, p['acc'])} 글에 좋아요: {clip(str(p.get('text') or ''), 60)}"))
    out.sort()
    return '\n'.join(x for _, x in out[-10:])


FEED_SIDE = ('- 위 "피드"는 너희 SNS야. {user}이(가) 네 글에 좋아요·답글을 했거나 글을 올렸으면, 채팅에서 은근히 아는 척해도 좋아 '
             '(매번은 말고, 자연스러울 때만). 본계 글은 팬들도 보는 공개 글이라는 걸 기억해.\n')


# ---------------------------------------------------------------- 기억 (메시지 N개마다 · 편지 쓸 때 · 버튼)
def make_memory(store, cfg, extra_chat=(), letter=None, force=False):
    m = store['memory']
    upto = m.get('upto') or ''
    rows = [r for r in store['view'] if r['at'] > upto] + list(extra_chat)
    if not force and len(rows) < int(C(cfg, 'memory_every')) and not letter:
        return None
    if not rows and not letter:
        return None
    convo = '\n'.join(f"[{r['at'][5:16].replace('T', ' ')}] {who(cfg, r)}: {row_text(r)}" for r in rows[-200:])
    lt = f"\n\n# 오늘 쓴 편지\n{letter[1]}" if letter else ''
    u, a = C(cfg, 'user_name'), C(cfg, 'ai_name')
    prompt = (fix_josa(f"아래는 기존 기억과 그 뒤로 나눈 대화야. {a}이(가) {u}와(과) 대화할 때 참고할 기억을 ") +
              f"{C(cfg, 'memory_chars')}자 안쪽으로 다시 정리해 줘.\n"
              f"- {u}에 대해 새로 알게 된 사실, 요즘 상태, 약속·앞으로 있을 일(날짜 포함), 둘 사이에 있었던 중요한 일 위주.\n"
              "- 오래되고 덜 중요한 건 과감히 빼. 기존 기억에 사람이 직접 고친 내용은 존중해.\n"
              "- 짧은 문장 목록으로, 대화에 실제로 나온 것만. 지어내지 마.\n" +
              (f"- 아래 '절대 기억'은 따로 늘 보관되니까 같은 내용은 다시 적지 마 (글자 수 아끼기). 절대 기억과 어긋나는 내용도 적지 마.\n\n"
               f"# 절대 기억 (참고만 · 고치지 마)\n{fixed_memory(store)}\n\n" if fixed_memory(store) else "\n") +
              f"# 기존 기억\n{m.get('summary') or '(없음)'}\n\n# 새 대화\n{convo or '(없음)'}{lt}")
    try:
        summary, _ = gemini(models(cfg, 'light'), '너는 대화 기록을 간결하게 정리하는 비서야.', prompt, temperature=0.3, think_level='low')
    except SystemExit:
        print('[기억 정리 건너뜀]')
        return None
    last = max([r['at'] for r in rows] or [upto])
    return {'summary': summary.strip(), 'upto': last, 'at': stamp()}


# ---------------------------------------------------------------- 전화 (글자로 통화 · 자막처럼)
#   chat.json calls = [{ id, by: ai|me, at(건 시각), state: ring|on|end|missed|declined, start, end, upto, lines: [{id, from, text, tr?, at}] }]
#   채팅에는 { kind: 'call', call: id } 줄이 하나 남음 (통화 기록)
CALL_MARK = re.compile(r'\s*\[\[\s*전화\s*\]\]\s*')
HANG_MARK = re.compile(r'\s*\[\[\s*끊기\s*\]\]\s*')
ME_TR = re.compile(r'\s*\[\[\s*번역\s*[:：]\s*#?(\d+)\s*[|｜]\s*([^\]]+?)\s*\]\]\s*')
CALL_RULE = ('- 아주 가끔, 대화 흐름상 정말 목소리가 듣고 싶을 때나 {user}이(가) 전화하자고 할 때만, 답 맨 마지막 줄에 [[전화]]를 붙이면 '
             '네가 {user}에게 전화를 걸게 돼 (화면에 안 보임). 그때는 「지금 전화할게」처럼 말해 두면 자연스러워. 남발하지 마.')
CALL_RING = timedelta(minutes=2)       # 이만큼 안 받으면 부재중
CALL_GAP = timedelta(hours=3)          # 쿄헤이가 먼저 거는 전화 사이 간격
CALL_PER_DAY = 2


def call_state(c):
    """ring 인데 2분 넘게 안 받았으면 missed 로 봄"""
    if not c:
        return 'end'
    st = c.get('state') or 'ring'
    if st == 'ring' and c.get('at') and datetime.fromisoformat(c['at']) < now() - CALL_RING:
        return 'missed'
    return st


def call_mins(c):
    try:
        sec = (datetime.fromisoformat(c['end']) - datetime.fromisoformat(c['start'])).total_seconds()
    except (KeyError, TypeError, ValueError):
        return 0
    return max(1, round(sec / 60))


def call_summary(cfg, c, r=None):
    """대화 기록에 넣을 통화 한 줄: (📞 통화 12분 — 세이: … / 쿄헤이: …)"""
    if not c:
        return '(📞 통화)'
    u = C(cfg, 'user_name') if cfg else '세이'
    a = C(cfg, 'ai_name') if cfg else '쿄헤이'
    caller = a if c.get('by') == 'ai' else u
    st = call_state(c)
    if st in ('missed', 'declined'):
        return fix_josa(f"(📞 {caller}이(가) 전화를 걸었지만 {'거절됨' if st == 'declined' else '받지 않음'})")
    if st == 'ring':
        return fix_josa(f'(📞 {caller}이(가) 전화 거는 중)')
    if not c.get('start'):
        return fix_josa(f'(📞 {caller}이(가) 건 전화 · 연결 안 됨)')
    lines = c.get('lines') or []
    talk = ' / '.join(f"{a if x['from'] == 'ai' else u}: {x.get('tr') or x.get('text') or ''}" for x in lines)
    head = fix_josa(f"📞 {caller}이(가) 건 전화 ") + (f'{call_mins(c)}분' if st == 'end' else '통화 중')
    if len(talk) > 900:                 # 길면 끝부분을 남김 (어떻게 끝났는지가 더 중요)
        talk = '…' + talk[-900:].lstrip()
    return f"({head}{' — ' + talk if talk else ''})"


def call_ok(store):
    """쿄헤이가 먼저 전화를 걸어도 되는 때인가"""
    t = now()
    if QUIET[0] <= t.hour < QUIET[1]:
        return False
    mine = [c for c in store.get('calls') or [] if c.get('by') == 'ai' and c.get('at')]
    if any(call_state(c) in ('ring', 'on') for c in store.get('calls') or []):
        return False
    if any(datetime.fromisoformat(c['at']) > t - CALL_GAP for c in mine):
        return False
    return sum(1 for c in mine if c['at'][:10] == t.strftime('%Y-%m-%d')) < CALL_PER_DAY


def take_call(text):
    return CALL_MARK.sub('\n', text).strip(), bool(CALL_MARK.search(text))


def ring_patch(patch, at):
    cid = new_id('call')
    patch['call_new'] = {'id': cid, 'by': 'ai', 'at': at, 'state': 'ring', 'lines': []}
    patch.setdefault('chat', []).append({'id': 'r' + cid, 'from': 'ai', 'kind': 'call', 'call': cid, 'text': '', 'at': at})
    print('전화 검')


CALL_HOW = ('# 통화하는 법\n'
            '- 지금은 메신저가 아니라 전화 통화 중이야. 입으로 말하듯이 짧게, 한 번에 1~3마디. 마디마다 줄을 바꿔.\n'
            '- 이모지·카오모지·스탬프·사진·괄호 지문은 쓰지 마. 「…」 「ㅎ」 같은 말끝, 웃음, 머뭇거림은 자연스럽게 섞어도 돼.\n'
            '- {user} 말에 바로 반응해. 혼자 길게 떠들지 마.\n'
            '- {user}이(가) 끊자고 하거나 인사를 마쳐서 통화가 정말 끝날 때, 또는 네가 어쩔 수 없이 끊어야 할 때만 맨 마지막 줄에 [[끊기]]를 붙여. 아쉬우면 조금 붙잡아도 돼.\n')


AFTER_MIN = 30          # 이만큼(초) 넘게 통화했으면 끊은 뒤 쿄헤이가 톡을 보냄


def make_after(store, cfg, c):
    """통화 끊고 나서 바로 보내는 톡 (매번 · 짧은 통화엔 안 보냄)"""
    if c.get('after'):
        print('통화 뒤 톡은 이미 보냈어요.')
        return None
    try:
        sec = (datetime.fromisoformat(c['end']) - datetime.fromisoformat(c['start'])).total_seconds()
    except (KeyError, TypeError, ValueError):
        sec = 0
    if sec < AFTER_MIN or not any(x['from'] == 'me' for x in c.get('lines') or []):
        print('통화 뒤 톡 안 보냄 (너무 짧은 통화)')
        return {'call_after': {'id': c['id'], 'at': stamp()}}
    t = now()
    day = t.strftime('%Y-%m-%d')
    today = len({r['at'] for r in store['chat'] if r['from'] == 'ai' and r['at'][:10] == day})
    if today >= int(C(cfg, 'max_chat_replies_per_day')):
        print('오늘 답장 한도를 넘었어요.')
        return None
    stamps = ai_stamps()
    u = C(cfg, 'user_name')
    who_end = '네가' if c.get('end_by') == 'ai' else f'{u}이(가)'
    talk = '\n'.join(f"{who(cfg, x)}: {x.get('tr') or x.get('text') or ''}" for x in (c.get('lines') or [])[-40:])
    prompt = (fix_josa(f"지금은 {date_label(day)} {t.strftime('%H:%M')}. 방금 {u}와(과) 전화 통화를 했고, {who_end} 끊었어. "
                       f"통화가 끝나자마자 네가 메신저로 {u}에게 짧은 메시지를 보내.\n\n") +
              f"# 기억 (지금까지 알게 된 것)\n{memory(store)}\n\n"
              f"# 일정 (오늘부터 2주)\n{events_ctx(store, cfg)}\n\n"
              f"# 대화 (마지막이 방금 끝난 통화)\n{history(store, cfg)}\n\n"
              f"# 방금 끝난 통화 전체 (마지막이 끊기 직전에 한 말)\n{talk}\n\n"
              "# 이번에 보낼 것\n"
              "- 통화 끊고 바로 보내는 톡: 통화의 여운, 못다 한 말, 통화에서 나온 얘기에 이어지는 한마디 (예: 목소리 들으니까 더 보고 싶어졌잖아 / 조심히 들어가 / 잘 자).\n"
              + fix_josa(f"- 통화가 어떤 분위기로 끝났는지(다정했는지, 장난쳤는지, {u}이(가) 삐지거나 화났는지)를 끝부분에서 꼭 읽고, 그 분위기에서 바로 이어지게 써. "
                         f"{u}이(가) 서운해하거나 화난 채로 끊었으면 장난치지 말고 그 마음부터 챙겨.\n") +
              "- 통화에서 이미 한 말을 그대로 되풀이하지 마. 말풍선 1~2개로 짧게.\n\n"
              f"# 쓰는 법\n{names(cfg, P(cfg, 'chat', '짧은 말풍선 1~3개. 메신저처럼 자연스럽게.'))}\n"
              f"- 말풍선마다 줄을 바꿔. 메시지 본문만, 최대 2줄.\n"
              f"{tr_rule(cfg)}\n"
              f"{kao_rule(store)}"
              f"{names(cfg, STATUS_RULE.replace('{status}', cur_status(store, cfg)))}\n"
              f"{names(cfg, SLEEP_RULE)}\n"
              f"{stamp_rule(cfg, stamps)}")
    text, model = gemini(models(cfg, 'light'), system_prompt(cfg), prompt, temperature=float(C(cfg, 'temperature')),
                         think_level=think(cfg, 'chat'), wait=30)
    text, status, sleep = take_tags(text)
    text, _ = take_call(text)
    at = stamp()
    rows = make_rows(cfg, text, at, model, stamps, {'kind': 'aftercall'})[:2]
    patch = {'chat': rows, 'call_after': {'id': c['id'], 'at': at}}
    if status:
        patch['status'] = {'text': status, 'at': at}
    if sleep:
        patch['sleep'] = at
    mem = make_memory(store, cfg, extra_chat=rows)
    if mem:
        patch['memory'] = mem
    print('통화 뒤 톡 만듦')
    return patch


def make_call(store, cfg, cid):
    c = CALLS.get(cid)
    if not c:
        print('통화를 못 찾았어요.')
        return None
    st = call_state(c)
    if st == 'end' and c.get('start') and c.get('end'):
        return make_after(store, cfg, c)
    if st not in ('ring', 'on') or (st == 'ring' and c.get('by') != 'me'):
        print(f'통화가 이미 끝났어요 ({st}).')
        return None
    lines = c.get('lines') or []
    upto = c.get('upto') or ''
    new = [x for x in lines if x['from'] == 'me' and x['at'] > upto]
    first = not any(x['from'] == 'ai' for x in lines)
    if not new and not first:
        print('답할 말이 없어요.')
        return None
    t = now()
    day = t.strftime('%Y-%m-%d')
    u = C(cfg, 'user_name')
    if first and c.get('by') == 'me':
        what = f'방금 {u}이(가) 너에게 전화를 걸었고, 네가 받았어. 전화 받는 첫마디를 해.'
    elif first:
        what = f'네가 {u}에게 전화를 걸었고, {u}이(가) 받았어. 왜 전화했는지 자연스럽게 첫마디를 해.'
    else:
        what = f'{u}이(가) 방금 한 말에 이어서 대답해.'
    talk = '\n'.join(f"{who(cfg, x)}: {x.get('text') or ''}" + (f" [[해석: {x['tr']}]]" if x.get('tr') else '') for x in lines[-40:])
    ja_me = [x for x in new if KANA.search(x.get('text') or '') and not x.get('tr')]      # 세이가 일본어로 한 말 → 해석도 같이
    ja_rule = (fix_josa(f"- {u}이(가) 일본어로 한 말이 있어. 답 맨 마지막에 한 줄씩 [[번역: 번호 | 자연스러운 한국어 해석]]을 붙여 (화면엔 안 보여):\n") +
               ''.join(f"  {i + 1}) {x['text']}\n" for i, x in enumerate(ja_me))) if ja_me else ''
    prompt = (fix_josa(f"지금은 {date_label(day)} {t.strftime('%H:%M')}. 너와 {u}은(는) 지금 전화 통화 중이야. {what}\n\n") +
              f"# 기억 (지금까지 알게 된 것)\n{memory(store)}\n\n"
              f"# 일정 (오늘부터 2주)\n{events_ctx(store, cfg)}\n\n"
              f"# 통화 전 메신저 대화 (마지막이 가장 최근)\n{history(store, cfg, n=20)}\n\n"
              f"# 지금 통화 (마지막이 방금 한 말)\n{talk or '(아직 아무 말도 안 함)'}\n\n"
              f"{names(cfg, CALL_HOW)}"
              f"{tr_rule(cfg)}\n"
              f"{ja_rule}")
    text, model = gemini(models(cfg, 'light'), system_prompt(cfg), prompt, temperature=float(C(cfg, 'temperature')),
                         think_level=think(cfg, 'chat'), wait=15)   # 통화: 15초 안에 답 없으면 바로 다음 키·모델로
    hang = bool(HANG_MARK.search(text))
    me_tr = {}
    for n, tr in ME_TR.findall(text):
        if 0 < int(n) <= len(ja_me):
            me_tr[ja_me[int(n) - 1]['id']] = tr.strip()
    text, _, _ = take_tags(ME_TR.sub('\n', HANG_MARK.sub('\n', text)))
    at = stamp()
    out = []
    for b, tr in bubbles(cfg, text):
        b = REPLY_MARK.sub(' ', b).strip()
        if not b or special(b) or is_action(b):
            continue
        x = {'id': new_id('l'), 'from': 'ai', 'text': b, 'at': at}
        if tr:
            x['tr'] = fix_kao(b, tr)
        out.append(x)
    if not out and not hang:
        out = [{'id': new_id('l'), 'from': 'ai', 'text': '…', 'at': at}]
    cp = {'id': cid, 'lines': out, 'upto': max([x['at'] for x in new] or [upto]) or at}
    if first:
        cp['start'] = at
    if hang:
        cp['end'] = at
    if me_tr:
        cp['me_tr'] = me_tr
    print('통화 답 만듦' + (' · 끊음' if hang else ''))
    return {'call': cp}


# ---------------------------------------------------------------- 결과 덧붙이기
def archive(chat):
    month = now().strftime('%Y-%m')
    by = {}
    for r in chat:
        if r['at'][:7] < month:
            by.setdefault(r['at'][:7], []).append(r)
    for mth, rows in by.items():
        f = f'{ARCHIVE}chat-{mth}.json'
        old = load(f, None) or {'month': mth, 'chat': []}
        have = {x.get('id'): x for x in old['chat']}
        changed = not os.path.exists(path(f))
        for r in rows:
            if have.get(r['id']) != r:
                have[r['id']] = r
                changed = True
        if changed:
            write(f, {'month': mth, 'chat': sorted(have.values(), key=lambda x: x.get('at', ''))})


def apply(store, patch):
    store.pop('view', None)
    ids = {r.get('id') for r in store['chat']}
    for r in patch.get('chat') or []:
        if r['id'] not in ids:
            store['chat'].append(r)
    for x in patch.get('react') or []:          # 쿄헤이가 세이 말풍선에 단 반응
        r = next((y for y in store['chat'] if y.get('id') == x['id']), None)
        if r is not None:
            r.setdefault('react', {})['ai'] = x['e']
    if patch.get('answered_upto') and patch['answered_upto'] > (store.get('answered_upto') or ''):
        store['answered_upto'] = patch['answered_upto']
    st = patch.get('status')
    if st and str(st.get('at') or '') > str((store.get('status') or {}).get('at') or ''):
        store['status'] = st
    if patch.get('sleep') and patch['sleep'] > (store.get('sleep_at') or ''):
        store['sleep_at'] = patch['sleep']
    lt = patch.get('letter')
    if lt and (lt['date'] not in store['letters'] or patch.get('force')):
        store['letters'][lt['date']] = lt
    rp = patch.get('reply')
    if rp and rp['date'] in store['letters']:
        reps = store['letters'][rp['date']].setdefault('replies', [])
        if rp['item']['id'] not in {x.get('id') for x in reps}:
            reps.append(rp['item'])
    notes = store.setdefault('notes', [])
    for a in patch.get('notes_add') or []:            # 같은 제목의 쿄헤이 노트가 있으면 새 문장만 뒤에 덧붙이기
        day = a['at'][:10]
        cut = (now() - timedelta(days=2)).strftime('%Y-%m-%d')
        log = [x for x in store.get('note_log') or [] if x[:10] >= cut]
        add_log = [x for x in store.get('note_add_log') or [] if x[:10] >= cut]
        key = re.sub(r'\s+', '', a['title'])
        same = next((n for n in notes if n.get('from') == 'ai' and re.sub(r'\s+', '', n.get('title') or '') == key), None)
        if same and sum(1 for x in add_log if x[:10] == day) >= NOTE_ADD_PER_DAY:
            print('노트 안 덧붙임 (오늘 덧붙이기 다 씀)')
            continue
        if not same and sum(1 for x in log if x[:10] == day) >= NOTE_PER_DAY:
            print('노트 안 씀 (오늘 새 노트 횟수 다 씀)')
            continue
        if same:
            last = same.get('ai_upd') or same.get('upd') or same.get('at') or ''
            if last and datetime.fromisoformat(a['at']) - datetime.fromisoformat(last) < NOTE_GAP:
                print('노트 안 덧붙임 (방금 썼음)')
                continue
            old = re.sub(r'\s+', '', same.get('body') or '')
            new = [x for x in NOTE_SENT.split(a['body']) if x.strip() and re.sub(r'\s+', '', x) not in old]
            if not new:
                continue
            same['body'] = ((same.get('body') or '').rstrip() + '\n' + ' '.join(x.strip() for x in new)).strip()
            same['upd'] = same['edited'] = same['ai_upd'] = a['at']
            store['note_add_log'] = add_log + [a['at']]
        else:
            notes.append({'id': new_id('n'), 'from': 'ai', 'title': a['title'], 'body': a['body'],
                          'at': a['at'], 'upd': a['at'], 'ai_upd': a['at'], 'model': a.get('model'), 'comments': []})
            store['note_log'] = log + [a['at']]
    evs = store.setdefault('events', [])
    have = {e.get('id') for e in evs}
    for e in patch.get('events_add') or []:
        if e['id'] not in have:
            evs.append(e)
    nc = patch.get('note_comment')
    if nc:
        n = next((x for x in notes if x.get('id') == nc['note']), None)
        if n is not None:
            cms = n.setdefault('comments', [])
            if nc['item']['id'] not in {c.get('id') for c in cms}:
                cms.append(nc['item'])
                n['upd'] = nc['item']['at']
    dy = patch.get('diary')
    if dy:
        store.setdefault('diary', {}).setdefault(dy['day'], dict(dy, comments=[]))
    dc = patch.get('diary_comment')
    if dc and dc['day'] in store.setdefault('diary', {}):
        cms = store['diary'][dc['day']].setdefault('comments', [])
        if dc['item']['id'] not in {c.get('id') for c in cms}:
            cms.append(dc['item'])
    qa = patch.get('qna')
    if qa:
        e = store.setdefault('qna', {}).get(qa['day'])
        if e is not None:
            if qa.get('ai') and not e.get('ai'):
                e['ai'] = qa['ai']
            cm = qa.get('comment')
            if cm:
                cms = e.setdefault('comments', [])
                if cm['id'] not in {c.get('id') for c in cms}:
                    cms.append(cm)
    fd = patch.get('feed')
    if fd:
        f = feed_of(store)
        have = {p['id'] for p in f['posts']}
        for p in fd.get('add') or []:
            if p['id'] not in have:
                f['posts'].append(p)
        for pid, acc, at in fd.get('likes') or []:
            p = next((x for x in f['posts'] if x['id'] == pid), None)
            if p is not None:
                p.setdefault('likes', {}).setdefault(acc, at)
        if fd.get('tick'):
            f['ticks'] = (f.get('ticks') or [])[-20:] + [fd['tick']]
        cut = (now() - timedelta(days=FEED_KEEP_DAYS)).strftime('%Y-%m-%d')
        f['posts'] = sorted((p for p in f['posts'] if p['at'][:10] >= cut), key=lambda p: p['at'])[-FEED_MAX:]
        store['feed'] = f
    calls = store.setdefault('calls', [])
    cn = patch.get('call_new')
    if cn and cn['id'] not in {c.get('id') for c in calls}:
        calls.append(cn)
    cp = patch.get('call')
    if cp:
        c = next((x for x in calls if x.get('id') == cp['id']), None)
        if c is not None and c.get('state') in ('ring', 'on'):          # 세이가 이미 끊었으면 버림
            have = {x.get('id') for x in c.setdefault('lines', [])}
            for x in c['lines']:
                if x.get('id') in (cp.get('me_tr') or {}) and not x.get('tr'):
                    x['tr'] = cp['me_tr'][x['id']]
            c['lines'] += [x for x in cp.get('lines') or [] if x['id'] not in have]
            if cp.get('upto') and cp['upto'] > (c.get('upto') or ''):
                c['upto'] = cp['upto']
            if c.get('state') == 'ring':
                c['state'], c['start'] = 'on', cp.get('start') or stamp()
            if cp.get('end'):
                c['state'], c['end'], c['end_by'] = 'end', cp['end'], 'ai'
    ca = patch.get('call_after')
    if ca:
        c = next((x for x in calls if x.get('id') == ca['id']), None)
        if c is not None:
            c.setdefault('after', ca['at'])
    store['calls'] = calls[-30:]
    if patch.get('memory'):
        old = store.get('memory') or {}
        if old.get('summary'):
            log = store.setdefault('memory_log', [])
            if not any(x.get('summary') == old['summary'] for x in log):
                log.append(old)
            store['memory_log'] = log[-40:]
        store['memory'] = patch['memory']
    archive(store['chat'])                       # 지난달까지 대화는 월별 기록으로 (지워지기 전에)
    cut = (now() - timedelta(days=KEEP_DAYS)).strftime('%Y-%m-%d')
    store['chat'] = sorted((r for r in store['chat'] if r['at'][:10] >= cut), key=lambda r: r['at'])
    store['updated_at'] = stamp()
    return store


def main():
    global TZ
    ap = argparse.ArgumentParser()
    ap.add_argument('mode', choices=['chat', 'letter', 'reply', 'memory', 'nudge', 'note', 'qna', 'diary', 'feed', 'call', 'apply', 'usage'])
    ap.add_argument('patch', nargs='?')
    ap.add_argument('--date', default='')
    ap.add_argument('--force', action='store_true')
    ap.add_argument('--out')
    a = ap.parse_args()
    cfg = load(CONFIG, None) or {}
    try:
        TZ = ZoneInfo(C(cfg, 'timezone'))
    except Exception:
        pass
    global PROVIDER
    PROVIDER = str(cfg.get('provider') or 'aistudio')
    if a.mode == 'usage':
        try:
            with open(a.patch, encoding='utf-8') as f:
                events = json.load(f)
        except (OSError, TypeError, ValueError):
            print('더할 사용량이 없어요.')
            return
        write(USAGE, add_usage(load(USAGE, {}), events))
        print('사용량 적었어요.')
        return
    if a.mode == 'apply':
        try:
            with open(a.patch, encoding='utf-8') as f:
                patch = json.load(f)
        except (OSError, TypeError):
            print('덧붙일 결과가 없어요.')
            return
        write(STORE, apply(load_store(), patch))
        print('저장했어요.')
        return
    if not cfg:
        sys.exit(f'{CONFIG} 를 읽지 못했어요. 사이트 설정에서 먼저 저장해 주세요.')
    store = load_store()
    if a.mode == 'chat':
        patch = make_chat(store, cfg)
    elif a.mode == 'letter':
        patch = make_letter(store, cfg, a.date or letter_day(), a.force)
    elif a.mode == 'nudge':
        t = now()
        patch = None
        if not a.force and DIARY_LATE <= t.hour < QUIET[1]:      # 새벽 2시 예약 실행: 아직 '잘게'가 없었으면 일기를 알아서
            patch = make_diary(store, cfg, diary_day(t)) if diary_day(t) not in store['diary'] else None
        elif not a.force and QUIET[1] <= t.hour < DIARY_CATCHUP:  # 새벽에 못 썼으면 아침에 늦게라도 어제 일기 (그다음 선톡도 같이 봄)
            y = (t - timedelta(days=1)).strftime('%Y-%m-%d')
            if y not in store['diary'] and any(diary_day(datetime.fromisoformat(r['at'])) <= y for r in store['view']):
                print('어제 일기 늦게 씀')
                try:
                    patch = make_diary(store, cfg, y)
                except SystemExit as e:
                    print(f'일기는 다음에 ({e})')          # 일기가 막혀도 아침 인사·선톡은 그대로 봄
        nd = make_nudge(store, cfg, a.force, a.date == 'app')     # date=app: 앱이 깨운 실행
        if nd:
            patch = dict(patch or {}, **nd)
        if not a.force and feed_due(store, t):                   # 피드도 가끔 저절로 (실패해도 선톡은 그대로)
            try:
                fp = make_feed(store, cfg)
                if fp:
                    patch = dict(patch or {}, **fp)
            except SystemExit as e:
                print(f'피드는 건너뜀 ({e})')
    elif a.mode == 'call':
        patch = make_call(store, cfg, a.date)
    elif a.mode == 'feed':
        patch = make_feed_reply(store, cfg, a.date) if a.date else make_feed(store, cfg)
    elif a.mode == 'diary':
        patch = make_diary(store, cfg, a.date or diary_day())
    elif a.mode == 'note':
        patch = make_note(store, cfg, a.date)
    elif a.mode == 'qna':
        patch = make_qna(store, cfg, a.date)
    elif a.mode == 'reply':
        patch = make_reply(store, cfg, a.date or letter_day())
    else:
        mem = make_memory(store, cfg, force=True)
        patch = {'memory': mem} if mem else None
    if patch and a.out:
        write_plain(a.out, patch)
        print('만들었어요.')


if __name__ == '__main__':
    main()
