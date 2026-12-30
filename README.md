# Слово.Проповеди — Landing page

Лендинг для Android-приложения «[Слово.Проповеди](https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-mobile)» —
прямая загрузка APK без магазинов.
Работает на <https://slovo-propovedi.ru>.

## Как работает загрузка APK

APK-файлы не хранятся в этом репозитории. Скрипт обновления
(`scripts/vps-refresh-apk.sh`) работает на VPS и выполняет следующее:

1. Дважды в день по таймеру `slovo-landing-refresh.timer` (04:30 / 16:30 UTC,
   `RandomizedDelaySec=30m`), а также пост-деплой и вручную через
   `refresh-apk.yml` (workflow_dispatch).
2. Загружает последний релиз мобильного приложения: Forgejo (первичный), затем
   зеркало GitHub — первый успешный источник побеждает. Если уже обслуживаемая версия совпадает — выход 0 без
   повторной загрузки ~30MB архива. Если у последнего релиза вообще нет
   APK-ассета (JS-only релиз, доставляется по OTA) — выход 0 с поясняющей
   строкой в логе: обновлять нечего, а фолбэк на зеркало отдал бы более
   старую версию как «последнюю».
3. Проверяет архив (только https, лимит размера распаковки против zip-бомбы)
   и **подпись APK**: `apksigner` должен подтвердить подпись, а SHA-256
   сертификата — совпасть с закреплённым отпечатком release-ключа из переменной
   `APK_SIGNER_SHA256` (тот же, что в `public/.well-known/assetlinks.json`
   мобильного репозитория). APK с чужой подписью не публикуется ни из одного
   источника — взлом хоста релизов или зеркала не подсунет подделку новым
   пользователям. Отпечаток публичен, секретен только ключ, поэтому это
   переменная, а не секрет. Пустое или неверно оформленное значение
   останавливает обновление (fail-closed), а не отключает проверку.
   **Смена ключа подписи:** на время перехода указать оба отпечатка через
   запятую (`старый,новый`), после — оставить только новый; `assetlinks.json`
   в мобильном репозитории обновить так же.
4. Извлекает APK, публикует `slovo-propovedi-vX.Y.Z.apk`, релизные архивы
   `slovo-propovedi-vX.Y.Z.zip` (+ `slovo-propovedi-tv-vX.Y.Z.zip`, когда есть
   ТВ-сборка), `SHA256SUMS.txt` и `latest.json` (версия, размер, SHA-256, дата)
   в `/slovo/landing/apk`, который nginx отдаёт с MIME-типом
   `application/vnd.android.package-archive`. Архивы и `SHA256SUMS.txt`
   публикуются до `latest.json`; релиз без sums-ассета не принимается
   (fail-closed).
   Если в релизе есть второй ассет `slovo-propovedi-tv-vX.Y.Z.zip` (сборка для
   Android TV), он проходит те же проверки (лимиты распаковки, закреплённая
   подпись) и публикуется как `slovo-propovedi-tv-vX.Y.Z.apk`, а в `latest.json`
   добавляется необязательное поле `tv` (`filename`, `downloadUrl`, `size`,
   `sha256`). Нет ассета — нет поля `tv`: обычный релиз, обновление работает
   как прежде. Ассет есть, но проверку не прошёл — обновление падает целиком,
   предыдущее состояние сохраняется (частичный релиз не публикуется).
   Восстановление: удалить сбойный ТВ-ассет из релиза (или дождаться
   следующего релиза) — следующий запуск таймера опубликует телефонный APK и
   сам уберёт поле `tv` из `latest.json`; посетители всё это время получают
   ранее проверенный APK.
5. Страница показывает версию, размер и SHA-256 с кнопкой копирования и QR-кодом
   для скачивания с телефона.
6. Хранятся последние 3 версии (`KEEP_VERSIONS=3`); телефонные и ТВ-файлы
   (APK и zip) прунятся независимо. `SHA256SUMS.txt` — один перезаписываемый
   файл, не прунится. При ошибке сохраняется предыдущее состояние.

`latest.json` nginx отдаёт с заголовком `Access-Control-Allow-Origin` с адресом
веб-версии приложения (`https://__WEB_HOSTNAME__`, хостнейм подставляется при
сборке образа): у публичных метаданных единственный кросс-доменный потребитель —
мобильная веб-версия, запрашивающая их, чтобы предложить посетителю скачать APK;
wildcard не используется (минимальные привилегии). Заголовок стоит только на
`latest.json` и `SHA256SUMS.txt` — скачивание `*.apk` является навигацией и CORS
не требует.
`SHA256SUMS.txt` отдаётся точным location с `Cache-Control: no-cache`,
`Content-Type: text/plain` и `try_files $uri =404` (fail-closed): без него
отсутствующий файл попал бы в SPA-фолбэк и вернул 200 с `index.html`, замаскировав
сбой обновления под ошибку разбора. Релизные zip-архивы (`slovo-propovedi-vX.Y.Z.zip`,
`slovo-propovedi-tv-vX.Y.Z.zip`) отдаются отдельным regex-location
`~* ^/apk/.+\.zip$` с `application/zip`, immutable-кэшем (как у APK), без
`Content-Disposition` (архивы скачивает апдейтер приложения, а не браузер) и тем же
`try_files $uri =404` (fail-closed): без него отсутствующий zip получил бы 200 с
`index.html`, скрыв сбой обновления.

Ссылки на страницу релизов адаптивные: `assets/js/main.js` последовательно
проверяет доступность API Forgejo (адрес — baked-плейсхолдеры, см. ниже), затем
GitHub и подставляет первую ответившую страницу релизов в кнопки «Другие
версии» и «Релизы» (а также в резервный href кнопки скачивания, пока
`latest.json` не заменил его на APK). Проверка — GET с `cache: 'no-store'` и
таймаутом 4 с на источник; ответом считается любой HTTP-статус (404 — «релизов
ещё нет», хост жив), сбой — только сетевая ошибка или таймаут. Без JS и при
недоступности обоих хостов остаётся статическая ссылка Forgejo из
`index.html`. CSP (`nginx.conf`) разрешает `connect-src` только для этих двух
хостов.

Адреса и названия репозитория не зашиты в код: ссылки в `index.html`, источники
в `main.js` и хосты в CSP `nginx.conf` записаны плейсхолдерами
(`__REPOSITORY_URL__`, `__REPOSITORY_OWNER__`, `__MIRROR_GITHUB_URL__`,
`__MOBILE_REPOSITORY_NAME__`),
которые Dockerfile подставляет при сборке из одноимённых build-args: значения
берутся из контекста раннера (`GITHUB_SERVER_URL` / `github.repository_owner`),
зеркало — из переменной организации (с проверкой формата: основная строка — голая
`https://`-origin, зеркало — один `https://`-URL с владельцем в пути,
название — slug). Скрипты
обновления на VPS собирают URL API из тех же переменных, а dev-сервер
подставляет их из `.env`. `validate.mjs` не даёт вернуть литеральные хосты.

Кнопка скачивания выбирает артефакт по платформе посетителя. Android TV
(User-Agent содержит «TV» как устройство — в том числе `AndroidTV`/Google TV —
код модели Fire TV `AFT…`, Sony Bravia, Chromecast, SmartTV, MiTV, Mi Box,
Nvidia Shield TV/Android или «Projector») получает кнопку «Скачать APK для
Android TV» с ТВ-иконкой и поле `tv` из `latest.json`; остальные Android —
обычный APK с логотипом Android; iOS и десктоп — веб-версию, как раньше.
Выбор можно задать вручную: `?target=tv|phone` запоминается в localStorage
(`landing_target`) и переживает следующие визиты; клик по APK-ссылке в строке
альтернатив запоминает выбранный таргет для следующего визита.
Карточка метаданных показывает размер и SHA-256 того артефакта, который отдаёт
кнопка. Пока в `latest.json` нет поля `tv` (мобильный релизный workflow ещё не
прикладывает ТВ-архив), ТВ-посетителю отдаётся обычный APK с обычной иконкой.
Определение по User-Agent — эвристика: ТВ-браузер, притворяющийся телефоном,
получит обычный APK, пока посетитель не задаст таргет вручную.

Строка альтернатив под кнопкой перечисляет все уместные для платформы способы
получить приложение и никогда не дублирует то, что уже отдаёт кнопка. Десктопу
и iOS (кнопка — веб-версия): «Скачайте APK» и «APK для Android TV» с подводкой
«Хотите установить приложение на Android?». На Android TV (кнопка — ТВ APK):
«Скачать APK для телефона» и веб-версия. На остальных Android (кнопка —
обычный APK): «Скачать APK для Android TV» и веб-версия — обе с подводкой
«Также доступно:». Ссылка на ТВ-сборку (или, на ТВ, на телефонную) появляется
только когда в `latest.json` есть поле `tv`; без него строка сводится к
«Открыть веб-версию» на Android и к «Скачайте APK» на десктопе. Пока метаданные
не загрузились или загрузить их не удалось, десктопная APK-ссылка указывает на
страницу релизов — как и резервная кнопка скачивания. Статический HTML без JS
показывает вариант Android-телефона с ТВ-ссылкой, ведущей на страницу релизов.

Оба скрипта обновления работают **не от root**: systemd-юниты запускают их от
пользователя `slovo` в песочнице (`ProtectSystem=strict`, запись только в свой
каталог `apk/` или `screenshots/`, `NoNewPrivileges`, без capabilities).
Конфигурация (`/etc/default/slovo-landing`) читается как данные
(`EnvironmentFile=`), а не исполняется как shell. Зависимости (`curl`, `jq`,
`unzip`, `apksigner`) ставит `vps-deploy.sh` от root.

Репозитории мобильного приложения публичные, поэтому скрипты читают релизы и
дерево файлов анонимно — API-токены не нужны и не хранятся. Оставшийся от
старых деплоев каталог `/slovo/landing/tokens/` не используется, его можно
удалить.

## Скриншоты

Скриншоты **не хранятся в этом репозитории**. Скрипт
(`scripts/vps-refresh-screenshots.sh`) работает на VPS и выполняет следующее:

1. Дважды в день по таймеру `slovo-landing-refresh-shots.timer` (04:30 / 16:30 UTC,
   `RandomizedDelaySec=30m`), а также пост-деплой.
2. Получает git-дерево мобильного репозитория (Forgejo — первичный, затем
   зеркало GitHub) и выбирает канонические PNG из `assets/screenshots/`.
3. Проверяет каждый файл: магические байты PNG и git-blob sha1
   (`sha1("blob <size>\0" + содержимое)` должен совпасть с sha из дерева).
4. Публикует файлы с именами `<stem>-<sha8>.png` (sha в имени → immutable-кеш)
   и `manifest.json` (fingerprint, updatedAt, sourceUrl, sourcePath, images)
   в `/slovo/landing/screenshots`, который nginx отдаёт как `/screenshots`.
5. Если fingerprint уже совпадает с удалённым деревом — выход 0 без повторной
   загрузки и перезаписи (устаревшие файлы всё равно удаляются — галерея
   самовосстанавливается).
   При ошибке сохраняется предыдущее состояние (keep-last-good).

Страница показывает галерею из `manifest.json` с обязательной строкой
«Скриншоты: © 2026 Slovo.Propovedi, GPL-3.0-or-later» (лицензия GPL-3.0-or-later
из REUSE.toml мобильного репозитория).

## Разработка

### Запуск локально

```bash
docker build -t slovo-propovedi-landing .
docker run --rm -p 8080:8080 \
  -v /path/to/apk+latest.json:/usr/share/nginx/html/apk:ro \
  slovo-propovedi-landing
```

Для локального тестирования положите APK и `latest.json` в директорию
`test-apk/` (gitignored).

### npm-команды

```bash
npm ci                           # установка зависимостей (husky)
npm run validate                 # проверка согласованности файлов (CI parity)
npm run generate-qr              # пересоздать assets/img/qr.svg (DOMAIN-PINNED к https://slovo-propovedi.ru)
npm run generate-og              # пересоздать assets/img/og.png (нужен rsvg-convert или ImageMagick)
npm run dev                      # локальный просмотр на http://localhost:8377 (Node, читает .env; остановка Ctrl+C)
```

## Процесс релиза

1. **Bump версии:**
   ```bash
   npm run bump-version <version|patch|minor|major>
   ```
   Скрипт обновляет `package.json`, `CHANGELOG.md`, `package-lock.json` и
   `?v=` cache-busting в `index.html` (включая `theme-init.js`), коммитит с
   DCO signoff и создаёт тег `vX.Y.Z`.

2. **Пush:**
   ```bash
   git push --follow-tags origin main
   ```

3. **CI проверяет** (`ci.yml`): `npm run validate` на ubuntu-26.04.

4. **Тег запускает `release.yml`:**
   - Проверяет согласованность версий (tag vs package.json).
   - Ждёт прохождения CI на закоммиченном коммите.
   - Передаёт исходный код на VPS через tar+ssh.
   - Пушит собранный образ в реестр с ретраем: до 3 попыток (задержки 30/60 с)
     при транзиентных ошибках реестра (например, 429 Too Many Requests).
   - Запускает `scripts/vps-deploy.sh` (buildx-сборка, read-only контейнер за
     Traefik с apex + www хостами и www→apex редиректом, LE-сертификат).
   - Прокидывает опциональные токены и запускает обновление APK.
   - Создаёт Forgejo Release с секцией из CHANGELOG.md.

> **Граница ответственности.** `vps-deploy.sh` владеет только контейнером
> `slovo-landing`, его сетью `slovo-landing` и таймерами обновления APK/скриншотов.
> Общая инфра — Docker, пользователь `slovo`, buildx-билдер `slovo-constrained`,
> Traefik (`slovo-traefik.service`) и сеть `traefik` — принадлежит внешнему
> `slovo-propovedi-playbook` и должна быть развёрнута заранее (`just setup-all`).
> Скрипт её только проверяет и падает с ошибкой, если чего-то нет.

## Настройка нового VPS

1. Создайте репозиторий в организации Slovo_Propovedi на
   `git.lightnode.ru` и запушьте main.
2. Разверните общую инфру на VPS через `slovo-propovedi-playbook` (`just setup-all`) —
   Docker, пользователь `slovo`, buildx-билдер, Traefik.
3. Добавьте секреты (Settings → Actions → Secrets):

   | Секрет | Описание |
   |---|---|
   | `VPS_SSH_PRIVATE_KEY` | SSH-ключ (ed25519) для доступа к VPS |
   | `VPS_SSH_KNOWN_HOSTS` | Закреплённый ключ хоста VPS: вывод `ssh-keyscan <VPS_HOST> 2>/dev/null`, сверенный с отпечатками на сервере. Без него деплой падает: `ssh-keyscan` на каждом прогоне не используется, так как не защищает от подмены сервера |
   | `VPS_HOST` | Хостнейм или IP VPS |
   | `VPS_SSH_USER` | SSH-пользователь на VPS |

   И переменные организации (Settings → Actions → Variables) — все
   обязательны, релиз проверяет их формат до деплоя:

   | Переменная | Пример |
   |---|---|
   | `LANDING_HOSTNAME` / `WWW_HOSTNAME` | `slovo-propovedi.ru` / `www.slovo-propovedi.ru` |
   | `WEB_HOSTNAME` / `DOCS_HOSTNAME` | `app.slovo-propovedi.ru` / `docs.slovo-propovedi.ru` |
   | `MIRROR_GITHUB_URL` | `https://github.com/Slovo-Propovedi` — полное зеркало-ссылка, владелец — единственный сегмент пути |
   | `MOBILE_REPOSITORY_NAME` | `slovo-propovedi-mobile` |
   | `TRAEFIK_NETWORK` / `TRAEFIK_SERVICE` / `BUILDX_BUILDER` | `traefik` / `slovo-traefik.service` / `slovo-constrained` — имена из playbook |
   | `APK_SIGNER_SHA256` | `43f8df039d37ade81a17b7ae8edf8e431c7fd87ba160fd8c09c6281a54706d9b` — SHA-256 сертификата release-ключа (64 hex, как печатает `apksigner verify --print-certs`); при смене ключа — список через запятую |

   Координаты основного Forgejo раннер сам предоставляет как
   `GITHUB_SERVER_URL` / `GITHUB_REPOSITORY` (org —
   `github.repository_owner`).

4. Раннер: `ubuntu-26.04`.
5. DNS: A-записи для apex (`slovo-propovedi.ru`) и `www` указывают на VPS.
6. Первый релиз — тег `v0.1.0`.

## Лицензия

Приложение распространяется под лицензией **GPL-3.0-or-later** — см.
[репозиторий мобильного приложения](https://git.lightnode.ru/Slovo_Propovedi/slovo-propovedi-mobile).

## Атрибуция

- **Иконка приложения** (`assets/img/icon.png`, логотип в шапке) — это иконка
  приложения «Слово.Проповеди», скопированная без изменений из мобильного
  репозитория. Распространяется под **GPL-3.0-or-later** (та же лицензия, что и
  у ассетов приложения).
- **Иконки интерфейса** — Ionicons v5 (<https://ionicons.com>), © Ionic — MIT
  (<https://github.com/ionic-team/ionicons/blob/main/LICENSE>).
