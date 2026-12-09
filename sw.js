/* sw.js — 알림(웹 푸시) 전용 서비스 워커
   - GitHub Actions(push.py)가 보낸 알림을 받아서 띄움. 알림 내용은 기기에서만 풀림.
   - 파일을 저장(캐시)하지 않음: 앱을 고치면 바로 새 화면이 보이게 */
'use strict';

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('push', function (e) {
    var d = {};
    try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
    e.waitUntil((async function () {
        await self.registration.showNotification(d.title || '쿄헤이', {
            body: d.body || '새 메시지가 왔어요',
            tag: d.tag || 'chat',
            renotify: true,
            icon: 'icons/icon2-192.png',
            badge: 'icons/icon2-192.png',
            data: { url: d.url || './', tab: d.tab || 'chat' }
        });
        try {
            var n = (await self.registration.getNotifications()).length;
            if (self.navigator.setAppBadge) await self.navigator.setAppBadge(n || 1);
        } catch (err) { /* 배지 안 되는 기기 */ }
    })());
});

self.addEventListener('notificationclick', function (e) {
    e.notification.close();
    var data = e.notification.data || {};
    e.waitUntil((async function () {
        var list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (var i = 0; i < list.length; i++) {
            if ('focus' in list[i]) {
                list[i].postMessage({ type: 'open', tab: data.tab || 'chat' });
                return list[i].focus();
            }
        }
        return self.clients.openWindow(data.url || './');
    })());
});
