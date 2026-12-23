# Картинки «Итогов года»

Объёмные картинки карточек (`apps/miniapp/public/art/rewind/*.webp`) отрисованы из примитивов three.js, без
скачанных моделей и чужой графики. Чтобы перерисовать:

```bash
mkdir /tmp/rewind-art && cp scripts/rewind-art/* /tmp/rewind-art && cd /tmp/rewind-art
npm init -y && npm i three@0.170 && mkdir out
NODE_PATH=$(npm root -g) node render.cjs /tmp/rewind-art   # глобальный playwright с Chromium
```

PNG 640×640 с прозрачным фоном появятся в `out/`; в мини-апп кладутся WebP 400×400 (качество 88).
Объекты задаются в `builders` в `scene.html`.
