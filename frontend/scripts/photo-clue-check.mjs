// Explicit opt-in. One disposable standalone room, no real accounts or camera input.
// Local mode uses a loopback server and an in-memory fake CDN. Gamma writes three
// synthetic images to its upload prefix. Only the second seat previews local JS.
import { chromium } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const local = process.argv[2] === '--loopback';
if (process.argv.length !== 3 || (!local && process.argv[2] !== '--gamma-upload')) {
    throw new Error('Choose --loopback or --gamma-upload explicitly');
}
const origin = local ? 'http://127.0.0.1:9151' : 'https://gamesapi-gamma.revelryapp.me';
const cdn = local ? origin : 'https://media.revelryapp.me/apps/localplay';
const upload = cdn + (local ? '/fake-upload' : '/upload.php');
const prefix = cdn + (local ? '/local/uploads/' : '/gamma/uploads/');
const dist = resolve(process.env.PHOTO_PREVIEW_DIST || 'dist');
const entry = readFileSync(resolve(dist, 'index.html'), 'utf8').match(/src="\/assets\/(index-[\w-]+\.js)"/)?.[1];
if (!entry) throw new Error('Missing preview entry');
const device = randomUUID();
const browser = await chromium.launch();
let phase = 'preflight', finished = false, sent = 0, signed = 0, finalized = 0;
let code, host, closeOwnedRoom, aborted = false;
const allowedAssets = new Set();
const simulated = new Map();
const check = (ok) => { if (!ok) throw new Error('Check failed'); };
const wait = async (test) => {
    for (let i = 0; i < 150; i++) {
        if (await test()) return;
        await new Promise(resolve => setTimeout(resolve, 150));
    }
    throw new Error('No acknowledgment');
};

async function pageFor(preview = false) {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
    await context.addInitScript(id => localStorage.setItem('revelry_device_id', id), device);
    let target, previewLoaded = false;
    await context.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        try {
            if (req.redirectedFrom()) return await route.abort();
            if (req.url() === upload && req.method() === 'POST') {
                check(target && !allowedAssets.has(target) && sent < 3);
                allowedAssets.add(target);
                sent++;
                if (local) {
                    const bytes = req.postDataBuffer();
                    const start = bytes.indexOf(Buffer.from('\r\n\r\n'), bytes.indexOf(Buffer.from('filename='))) + 4;
                    simulated.set(target, bytes.subarray(start, bytes.indexOf(Buffer.from('\r\n--'), start)));
                    return await route.fulfill({ status: 200, json: {} });
                }
                return await route.continue();
            }
            if (allowedAssets.has(req.url()) && req.method() === 'GET') {
                if (local) return await route.fulfill({ contentType: req.url().endsWith('.jpg') ? 'image/jpeg' : 'image/png', body: simulated.get(req.url()) });
                return await route.continue();
            }
            if (url.origin !== origin) return await route.abort();
            if (req.method() === 'POST' && url.pathname === '/media/upload-url') {
                const meta = req.postDataJSON();
                check(!target && signed < 3 && meta.purpose === 'photo_clue_submission' && meta.bytes <= 2097152);
                if (preview) check(previewLoaded && meta.filename === 'clue.jpg' && meta.mime_type === 'image/jpeg');
                const res = await route.fetch({ maxRedirects: 0 });
                check(res.ok());
                const record = await res.json();
                target = record.asset.public_url;
                check(target.startsWith(prefix) && new URL(target).href === target && !target.includes('#')
                    && record.upload.url === upload && cdn + '/' + record.upload.fields.path === target);
                signed++;
                return await route.fulfill({ response: res });
            }
            if (req.method() === 'POST' && /^\/media\/img_[a-f0-9]+\/finalize$/.test(url.pathname)) {
                check(target && allowedAssets.has(target) && finalized < 3);
                const res = await route.fetch({ maxRedirects: 0 });
                check(res.ok() && (await res.json()).asset.status === 'ready');
                finalized++;
                return await route.fulfill({ response: res });
            }
            if (req.method() !== 'GET' || /^\/(tokens|auth|iap|payments|admin|referral|referrals|achievements|stats|entitlements|purchases)(\/|$)/.test(url.pathname)) return await route.abort();
            if (preview && url.pathname === '/assets/index-DGy-BmTC.js') {
                previewLoaded = true;
                return await route.fulfill({ path: resolve(dist, 'assets', entry) });
            }
            if (preview && /^\/assets\/[a-zA-Z0-9_.-]+$/.test(url.pathname)) {
                return await route.fulfill({ path: resolve(dist, url.pathname.slice(1)) });
            }
            return await route.continue();
        } catch {
            aborted = true;
            await route.abort().catch(() => {});
        }
    });
    await context.routeWebSocket('**', socket => {
        const url = new URL(socket.url());
        if (!code || url.origin !== origin.replace(/^http/, 'ws') || !url.pathname.startsWith('/ws/' + code + '/')) {
            aborted = true;
            return socket.close();
        }
        const server = socket.connectToServer();
        if (url.searchParams.get('organizer') === 'true' && page === host?.page) {
            closeOwnedRoom = () => server.send(JSON.stringify({ type: 'CANCEL_GAME' }));
        }
    });
    const page = await context.newPage();
    const wire = { updates: [], podium: null, closed: false, reconnects: 0 };
    page.on('websocket', socket => socket.on('framereceived', ({payload}) => {
        const msg = JSON.parse(String(payload));
        if (msg.type === 'PHOTO_CLUE_SYNC') wire.updates.push(msg.photo_clue);
        if (msg.type === 'PODIUM') wire.podium = msg;
        if (msg.type === 'ROOM_CLOSED') wire.closed = true;
        if (msg.type === 'RECONNECTED') wire.reconnects++;
    }));
    page.setDefaultTimeout(18000);
    return { page, wire };
}

async function synthetic(page, large) {
    // Flat fixture with deterministic pixel noise for the oversized camera path.
    const b64 = await page.evaluate(big => {
        const canvas = document.createElement('canvas');
        canvas.width = big ? 2048 : 48;
        canvas.height = big ? 720 : 48;
        const ctx = canvas.getContext('2d');
        const pixels = ctx.createImageData(canvas.width, canvas.height);
        let n = 17;
        for (let i = 0; i < pixels.data.length; i++) {
            n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
            pixels.data[i] = i % 4 === 3 ? 255 : n >>> 24;
        }
        ctx.putImageData(pixels, 0, 0);
        return canvas.toDataURL().split(',')[1];
    }, large);
    const buffer = Buffer.from(b64, 'base64');
    check((buffer.length > 2097152) === large);
    return { name: 'fixture.png', mimeType: 'image/png', buffer };
}

try {
    host = await pageFor();
    const api = host.page.request;
    const status = await api.get(origin + '/media/status', { maxRedirects: 0 });
    check(status.ok() && (await status.json()).upload_available);
    const files = await Promise.all([synthetic(host.page, false), synthetic(host.page, true)]);
    const landing = await api.get(origin + '/', { maxRedirects: 0 });
    check(landing.ok() && (await landing.text()).includes('/assets/index-DGy-BmTC.js'));
    phase = 'owned room';
    const room = await api.post(origin + '/room/create', {
        headers: { 'X-Device-Id': device, 'X-Platform': 'web', 'X-Idempotency-Key': randomUUID() },
        data: { game_type: 'photo_clue', photo_clue_config: { round_count: 3 } },
        maxRedirects: 0,
    });
    check(room.ok());
    const { room_code, organizer_token } = await room.json();
    check(/^[A-Z0-9]{6}$/.test(room_code) && organizer_token);
    code = room_code;
    await host.page.addInitScript(session => localStorage.setItem('localplay_organizer_session', JSON.stringify(session)),
        { roomCode: code, organizerToken: organizer_token, savedAt: Date.now(), gameType: 'photo_clue' });
    await host.page.goto(origin + '/');
    await wait(async () => (await host.page.locator('.room-code').textContent()) === code);
    phase = 'join';
    const players = [];
    for (const nickname of ['Blue', 'Green', 'Red']) {
        phase = 'join ' + nickname;
        const seat = await pageFor(nickname === 'Green');
        players.push(seat);
        await seat.page.goto(origin + '/join/' + code);
        await seat.page.getByPlaceholder('Your nickname').fill(nickname);
        await seat.page.getByRole('button', { name: 'Join', exact: true }).click();
        await seat.page.getByRole('heading', { name: "You're in!" }).waitFor();
    }
    phase = 'spectator';
    const tv = await pageFor();
    await tv.page.goto(origin + '/spectator?room=' + code);
    await host.page.getByText(/3\s+connected players/i).waitFor();
    await host.page.getByRole('button', { name: 'Start Game' }).evaluate(button => button.click());
    for (const [i, answer] of ['birthday cake', 'dancing shoes', 'secret smile'].entries()) {
        phase = 'upload ' + (i + 1);
        const giver = players[i].page;
        const guesser = players[(i + 1) % 3].page;
        await giver.getByRole('button', { name: 'Choose Photo' }).waitFor();
        await giver.locator('input[type=file]').setInputFiles(files[Number(i === 1)]);
        await guesser.getByPlaceholder('Type your guess').waitFor();
        await wait(() => tv.wire.updates.at(-1)?.phase === 'PHOTO_GUESSING');
        const photo = tv.wire.updates.at(-1);
        check(!photo.answer && !photo.secret_prompt && allowedAssets.has(photo.image_url));
        await wait(() => tv.page.locator('.game-image img').evaluate(img => img.complete && img.naturalWidth > 0));
        phase = 'guess ' + (i + 1);
        await guesser.getByPlaceholder('Type your guess').fill(answer);
        await guesser.getByRole('button', { name: 'Submit Guess' }).click();
        await wait(() => host.wire.updates.at(-1)?.guess_count === 1);
        if (i === 0) {
            phase = 'reconnect';
            await guesser.reload();
            await wait(() => players[1].wire.reconnects === 1);
            await guesser.getByText(/Your guess/i).waitFor();
        }
        phase = 'reveal ' + (i + 1);
        await host.page.getByRole('button', { name: 'Reveal', exact: true }).click();
        await wait(() => tv.wire.updates.at(-1)?.answer === answer);
        await host.page.getByRole('button', { name: 'Next Round', exact: true }).click();
        console.log('Round passed', i + 1);
    }
    phase = 'podium';
    await wait(() => [host, ...players, tv].every(s => s.wire.podium));
    finished = true;
    check([host, ...players, tv].every(({wire}) => wire.podium.leaderboard.length === 3
        && wire.podium.leaderboard.every(row => row.score === 150)));
    check(!aborted && sent === 3 && signed === 3 && finalized === 3);
    console.log('PASS three uploads, redaction, reconnect, reveals and five matching podiums');
} catch {
    console.error('Stopped at', phase, { signed, sent, finalized, aborted });
    process.exitCode = 1;
} finally {
    if (code && !finished && !host.wire.podium && !host.wire.closed && phase !== 'podium') {
        // Only the owned, authenticated organizer may close its unfinished game.
        if (closeOwnedRoom) {
            closeOwnedRoom();
            await wait(() => host.wire.closed).catch(() => console.error('Closure unconfirmed'));
        }
    }
    await browser.close();
}
