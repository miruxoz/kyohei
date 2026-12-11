"""쿄헤이 답장 · 편지가 저장된 뒤 폰으로 웹 푸시 알림 보내기 (GitHub Actions에서 실행)

  python push.py <mode> <patch.json>

- 구독 정보는 data/push.json (암호화)에 있음. 사이트 설정 → 알림에서 이 기기를 등록하면 생김.
- 필요한 Secret: VAPID_PRIVATE_KEY (사이트 설정 → 알림에서 만든 '알림 비밀 키'), VAULT_KEY
- 공개 저장소의 Actions 기록은 누구나 볼 수 있으니 대화 내용·주소·키는 print 하지 않음.
- 알림 내용은 기기별로 암호화돼서 전달됨 (Apple·Google 서버도 못 읽음).
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ai import C, PHOTO, clip, load, write  # noqa: E402  (같은 암호화 방식)

PUSH = 'data/push.json'


def message(mode, patch, cfg, preview):
    name = C(cfg, 'ai_name')
    if mode in ('chat', 'nudge') and patch.get('call_new'):
        return name, '📞 전화가 왔어요', 'chat'
    if mode in ('chat', 'nudge', 'call'):
        rows = [r for r in patch.get('chat') or [] if r.get('kind') != 'call']
        if not rows:
            return None
        if not preview:
            return name, '새 메시지가 왔어요', 'chat'
        rows = [r for r in rows if r.get('kind') != 'event'] or rows
        lines = ['🧸 스탬프' if r.get('stamp') else '📷 사진' if PHOTO.fullmatch(r.get('text') or '') else r.get('tr') or r.get('text') or '' for r in rows]
        return name, clip('\n'.join(lines), 140), 'chat'
    if mode == 'letter' and patch.get('letter'):
        return name, '💌 오늘의 편지가 도착했어요', 'letter'
    if mode == 'note' and patch.get('note_comment'):
        t = (patch['note_comment'].get('item') or {}).get('text') or ''
        return name, ('📝 노트 댓글: ' + clip(t, 110)) if preview else '📝 노트에 댓글이 달렸어요', 'chat'
    if mode == 'reply' and patch.get('reply'):
        t = (patch['reply'].get('item') or {}).get('text') or ''
        return name, ('💌 편지 답글: ' + clip(t, 110)) if preview else '💌 편지에 답글이 달렸어요', 'letter'
    if mode == 'feed' and patch.get('feed'):
        rs = [p for p in patch['feed'].get('add') or [] if p.get('reply_to') and p.get('acc') == 'ksub']
        if rs:
            t = rs[0].get('tr') or rs[0].get('text') or ''
            return name, ('🐦 피드 답글: ' + clip(t, 110)) if preview else '🐦 피드에 답글이 달렸어요', 'feed'
    return None


def main():
    mode, patch_file = sys.argv[1], sys.argv[2]
    secret = ''.join((os.environ.get('VAPID_PRIVATE_KEY') or '').split())
    if not secret:
        print('알림 비밀 키(VAPID_PRIVATE_KEY)가 없어서 알림은 건너뜀')
        return
    with open(patch_file, encoding='utf-8') as f:
        patch = json.load(f)
    box = load(PUSH, None) or {}
    subs = box.get('subs') or []
    if not subs:
        print('알림 받을 기기가 없음')
        return
    cfg = load('data/config.json', None) or {}
    msg = message(mode, patch, cfg, box.get('preview', True))
    if not msg:
        return

    from pywebpush import WebPushException, webpush
    title, body, tab = msg
    site = box.get('site') or ''
    data = json.dumps({'title': title, 'body': body, 'tab': tab, 'tag': tab, 'url': site + '#' + tab}, ensure_ascii=False)
    # Apple 은 sub(연락처)가 https 주소나 mailto 여야 받아 줌 → 사이트 주소를 씀
    origin = re.match(r'https://[^/]+', site)
    claims = {'sub': origin.group(0) if origin else 'mailto:noreply@github.com'}
    ok, gone = 0, []
    for s in subs:
        try:
            webpush(subscription_info={'endpoint': s['endpoint'], 'keys': s['keys']}, data=data,
                    vapid_private_key=secret, vapid_claims=dict(claims), ttl=60 * 60 * 12,
                    headers={'Urgency': 'high'}, timeout=20)
            ok += 1
        except WebPushException as e:
            code = getattr(e.response, 'status_code', 0)
            print(f'[알림 실패] {s.get("device") or "기기"} · HTTP {code}')
            if code in (404, 410):          # 구독이 끝난 기기 (앱 지움·권한 끔)
                gone.append(s.get('endpoint'))
        except Exception as e:
            print(f'[알림 실패] {s.get("device") or "기기"} · {type(e).__name__}')
    print(f'알림 보냄: {ok}/{len(subs)}')
    if gone:
        box['subs'] = [s for s in subs if s.get('endpoint') not in gone]
        write(PUSH, box)
        print(f'끝난 구독 {len(gone)}개 정리')


if __name__ == '__main__':
    main()
