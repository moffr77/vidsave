/* Resume-on-drop, tested on a JVM against a local server that really drops the
   connection mid-stream. This is the part of the download that used to restart
   a 16 MB video from zero every time the mobile network hiccuped. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const ROOT = '/home/sandbox/vidsave';
const CLASSES = path.join(ROOT, 'app/out/classes');
const ANDROID_JAR = '/tmp/android-sdk/android-34-ext12/android.jar';
const OUT = '/tmp/fetcher-test';

let fails = 0;
function check(name, cond, detail) {
  if (!cond) fails++;
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (detail ? '  [' + detail + ']' : ''));
}

// 12 MB of predictable bytes
const SIZE = 12 * 1024 * 1024;
const body = Buffer.alloc(SIZE);
for (let i = 0; i < SIZE; i++) body[i] = i % 251;

let dropsLeft = 0;
let ignoreRange = false;
let rangeRequests = 0;
let fullRequests = 0;

const server = http.createServer((req, res) => {
  if (req.url.indexOf('/missing') === 0) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('nope');
    return;
  }
  const range = req.headers.range;
  let start = 0;
  if (range && !ignoreRange) {
    rangeRequests++;
    start = parseInt(range.replace(/bytes=(\d+)-.*/, '$1'), 10) || 0;
    res.writeHead(206, {
      'Content-Type': 'video/mp4',
      'Content-Length': SIZE - start,
      'Content-Range': `bytes ${start}-${SIZE - 1}/${SIZE}`,
      'x-media-url': 'https://cdn.example/real.mp4',
      'Content-Disposition': 'attachment; filename="clip.mp4"',
    });
  } else {
    fullRequests++;
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Content-Length': SIZE,
      'x-media-url': 'https://cdn.example/real.mp4',
      'Content-Disposition': 'attachment; filename="clip.mp4"',
    });
  }
  const chunk = 256 * 1024;
  let sent = start;
  const pump = () => {
    if (dropsLeft > 0 && sent - start >= 1024 * 1024) {
      dropsLeft--;
      res.destroy(); // the network drops here
      return;
    }
    if (sent >= SIZE) { res.end(); return; }
    const end = Math.min(sent + chunk, SIZE);
    res.write(body.subarray(sent, end));
    sent = end;
    setImmediate(pump);
  };
  pump();
});

/* async on purpose: the test server lives in this process, so a blocking spawn
   would starve the event loop and every request would time out. */
function java(args) {
  return new Promise((resolve) => {
    const p = spawn('/tmp/jdk-17.0.2/bin/java', args);
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, out: out.trim(), err }));
  });
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  // a tiny driver that uses the shipped Fetcher
  const dir = OUT;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, 'com/moffr77/vidsave'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'com/moffr77/vidsave/Drive.java'), `
package com.moffr77.vidsave;

import java.io.*;
import java.util.*;

public class Drive {
    public static void main(String[] a) throws Exception {
        final File target = new File(a[0]);
        final long[] last = new long[]{0};
        final String[] seen = new String[]{""};
        long written = Fetcher.fetch(a[1], null, "", "",
            new Fetcher.Head() {
                public void onResponse(int code, String ctype, long len, Map<String,String> h) {
                    seen[0] = code + "|" + ctype + "|" + len + "|" + h.get("x-media-url") + "|" + h.get("content-disposition");
                }
            },
            new Fetcher.Output() {
                public OutputStream open(long offset) throws IOException {
                    return new FileOutputStream(target, offset > 0);
                }
            },
            new Fetcher.Progress() {
                public boolean onBytes(long done, long total) { last[0] = done; return true; }
            });
        System.out.println("written=" + written + " progress=" + last[0] + " head=" + seen[0]);
    }
}
`);

  try {
    execFileSync('/tmp/jdk-17.0.2/bin/javac', [
      '-nowarn', '-encoding', 'UTF-8', '-cp', `${CLASSES}:${ANDROID_JAR}`,
      '-d', dir, path.join(dir, 'com/moffr77/vidsave/Drive.java'),
    ], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    console.log('compile failed:', e.stdout || e.message);
    process.exit(1);
  }

  const run = async (file, url) => {
    const r = await java(['-cp', `${dir}:${CLASSES}:${ANDROID_JAR}`, 'com.moffr77.vidsave.Drive', file, url]);
    const bytes = fs.existsSync(file) ? fs.statSync(file).size : -1;
    return { out: r.out, err: r.err, code: r.code, bytes };
  };

  // 1. a clean download
  let r = await run(path.join(dir, 'a.bin'), `http://127.0.0.1:${port}/v.mp4`);
  check('clean: the whole file arrives', r.bytes === SIZE, `bytes=${r.bytes}`);
  check('clean: it is byte-for-byte the same', fs.readFileSync(path.join(dir, 'a.bin')).equals(body));
  check('clean: the response head is reported',
    r.out.indexOf('video/mp4') > 0 && r.out.indexOf('https://cdn.example/real.mp4') > 0, r.out.slice(0, 120));

  // 2. the connection drops twice mid-stream -> resume, no restart
  dropsLeft = 2;
  rangeRequests = 0;
  fullRequests = 0;
  r = await run(path.join(dir, 'b.bin'), `http://127.0.0.1:${port}/v.mp4`);
  check('drop: the file still completes', r.bytes === SIZE, `bytes=${r.bytes}`);
  check('drop: the bytes are correct after resuming', fs.readFileSync(path.join(dir, 'b.bin')).equals(body));
  check('drop: it resumed with Range instead of starting over',
    rangeRequests === 2 && fullRequests === 1, `range=${rangeRequests} full=${fullRequests}`);

  // 3. a server that ignores Range must not corrupt the file
  dropsLeft = 1;
  ignoreRange = true;
  rangeRequests = 0;
  fullRequests = 0;
  r = await run(path.join(dir, 'c.bin'), `http://127.0.0.1:${port}/v.mp4`);
  check('no-range: completes anyway', r.bytes === SIZE, `bytes=${r.bytes}`);
  check('no-range: the file is not duplicated or corrupted',
    fs.readFileSync(path.join(dir, 'c.bin')).equals(body));
  check('no-range: it asked for the whole file again', fullRequests >= 2, `full=${fullRequests}`);

  // 4. a 404 is an error, not a silent empty file
  ignoreRange = false;
  const missing = await run(path.join(dir, 'd.bin'), `http://127.0.0.1:${port}/missing`);
  check('404: reported as an error',
    missing.code !== 0 && (missing.err || '').indexOf('HTTP 404') >= 0, (missing.err || '').slice(0, 60));

  server.close();
  console.log('\n' + (fails === 0 ? 'all resume checks passed' : fails + ' FAILED'));
  process.exit(fails === 0 ? 0 : 1);
})();
