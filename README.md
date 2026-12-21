# فيديوهاتي — VidSave

تطبيق أندرويد عربي ينزّل فيديوهات من تيك توك وإنستجرام وفيسبوك وأي لينك مباشر، ويحفظها في استوديو الموبايل مباشرة.
An Arabic Android video downloader: paste a link (or share one from another app) and the video is saved to the phone's gallery at the best available quality.

- Package: `com.moffr77.vidsave`
- Min Android: 6.0 (API 23), target API 34
- No account, no ads, no keys, nothing paid. The only server part is a free Cloudflare Worker that does the extraction and can stream the file.

## How it works

1. The app sends the link to `https://vidsave.moffr77.workers.dev/resolve`.
2. The worker fetches the page server-side with the right headers, extracts the direct media URL(s) and verifies them (real `video/*` response, byte size).
3. The phone streams the file into `MediaStore` (`Movies/فيديوهاتي`), so it appears in the gallery and opens from there.
4. If a CDN link only works from the network that resolved it (TikTok does this), the app retries once through `/proxy`, which streams the bytes through the worker.
5. If the worker is unreachable, the app falls back to resolving on the device with the same logic (`Resolver.java`).
6. Instagram: server-side is a login wall, so the app has an in-app browser. Sign in to Instagram once inside the app, open the reel, and the app catches the video request and downloads it.

## Sources

| Source | Path | Status |
| --- | --- | --- |
| TikTok | page JSON (`__UNIVERSAL_DATA_FOR_REHYDRATION__`) + cookies to the CDN | working |
| X / Twitter | public tweet-result JSON, highest-bitrate MP4 | server refused on 2026-12-22 (`x_api_403`): X blocks server IPs; device-side capture not built yet |
| Facebook | page JSON (`browser_native_hd_url` / `sd`), desktop crawler UA | working |
| Direct video links | `og:video` / `<video src>` / raw `.mp4` | working |
| Instagram | in-app browser + sniffer (needs one login inside the app) | needs login |
| YouTube | innertube player is blocked without a PO token | not supported |

## Build

No Gradle. `aapt2` + `ecj` + `d8` + `zipalign` + `apksigner`, driven by `build.sh` at the repo root:

```bash
# needs Android build-tools 34, platform android-34 (android.jar) and ecj.jar
ANDROID_HOME=/path/to/sdk \
ECJ=/path/to/ecj.jar \
KEYSTORE=app/vidsave.keystore \
KS_PASS="$(cat app/.kspass)" \
KEY_ALIAS=vidsave \
./build.sh
# -> dist/VidSave-<VERSION>.apk  (versionCode = major*10000 + minor*100 + patch)
```

The version lives only in the root `VERSION` file; the build stamps it into the manifest, the page and `assets/VERSION`.

The keystore password is kept in the owner's vault, never here.

## Worker

`worker/worker.js` is the whole server. Deploy it to a free Cloudflare account:

```bash
curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT/workers/scripts/vidsave" \
  -H "Authorization: Bearer $CF_TOKEN" \
  -F 'metadata={"main_module":"worker.js","compatibility_date":"2024-11-01"};type=application/json' \
  -F 'worker.js=@worker/worker.js;type=application/javascript+module'
```

Routes: `/health`, `/resolve?url=`, `/proxy?u=&r=&k=` (Range aware). No keys or cookies are stored in it.

## Tests

- `tests/live.mjs` — resolves and downloads from every source through the deployed worker, writes the real files to `tests/out/`.
- `tests/ui.test.js` — loads the real `index.html` + `app.js` in jsdom with a fake native bridge and drives paste → resolve → quality pick → download → progress → cancel → done → history → open/share/delete → settings → sniffer (41 checks).
- `Resolver.java` / `Net.java` also run on a plain JVM against the live sites (`tests/jvm/`), which is how the download path was verified end to end.
