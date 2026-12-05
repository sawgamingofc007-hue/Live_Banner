import fs from 'fs';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

const SERVER = "https://dl.dir.freefiremobile.com";
const CONFIG_PATH = "/common/Local/IND/config/";
const SPLASH_PATH = "/common/Local/BD/Splashanno/";

const REGIONS = ['IND', 'BD', 'SG', 'PK', 'EU', 'NA'];
const SPLASH_REGIONS = ['SG', 'IND', 'BD', 'EU', 'PK'];
const SUFFIXES = ["en.jpg", "en.png", "ru.jpg"];
const DATE_CODES = [
  "26D01", "26D02", "26D03", "26D04", "26D05",
  "26D06", "26D07", "26D08", "26D09", "26D10",
  "26D11", "26D12", "26D13", "26D14", "26D15"
];
const EVENT_CODES = [
  "TW1", "TW2", "TW3", "TW4", "TW5", "TW6",
  "WV1", "WV2", "WV3", "WV4",
  "FW1", "FW2", "FW3", "FW4",
  "MocoStore", "MocoStore1", "MocoStore2", "MocoStore3",
  "TT1", "TT2", "OT1", "OT2", "OT3"
];

const MAX_CONCURRENT = 60;
const FOUND_FILE = './found.json';

function normalizeUrl(url) {
  return String(url || '').trim();
}

function loadFoundSet() {
  try {
    const raw = JSON.parse(fs.readFileSync(FOUND_FILE, 'utf8'));
    if (Array.isArray(raw)) {
      return new Set(raw.map(normalizeUrl).filter(Boolean));
    }
  } catch {
    // If file is missing or invalid, start fresh
  }
  return new Set();
}

function saveFoundSet(set) {
  fs.writeFileSync(FOUND_FILE, JSON.stringify(Array.from(set), null, 2) + '\n');
}

const keywords = JSON.parse(fs.readFileSync('./keywords.json', 'utf8'));
const foundSet = loadFoundSet();
const newlyFoundByKeyword = new Map();
const newlyFoundUrls = new Set();
let newFindsCount = 0;

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getPosterScore(task) {
  let score = 40;
  const t = (task.type || '').toUpperCase();
  if (t.includes('POSTER')) score = 100;
  else if (t.includes('SPLASH')) score = 90;
  else if (t.includes('BG')) score = 80;
  else if (t.includes('BANNER') || t.includes('1500x750') || t === 'TOP UP') score = 70;
  else if (t.includes('TAB')) score = 60;

  if (task.grp === 'IND') score += 10;
  else if (task.grp === 'SG') score += 8;
  else if (task.grp === 'BD') score += 6;
  else if (task.grp === 'EU') score += 4;
  else if (task.grp === 'NA') score += 2;

  if (task.fname.endsWith('en.jpg')) score += 5;
  else if (task.fname.endsWith('en.png')) score += 4;

  return score;
}

async function sendGroupedTelegramAlert(kw, tasks) {
  if (!BOT_TOKEN || !CHAT_ID || tasks.length === 0) return false;

  // Strict per-URL deduplication inside the alert
  const uniqueMap = new Map();
  for (const t of tasks) {
    const cleanUrl = normalizeUrl(t.url);
    if (!uniqueMap.has(cleanUrl)) {
      uniqueMap.set(cleanUrl, { ...t, url: cleanUrl });
    }
  }
  const uniqueTasks = Array.from(uniqueMap.values());
  if (uniqueTasks.length === 0) return false;

  // Sort so best poster is first, and links are cleanly ordered
  const sorted = [...uniqueTasks].sort((a, b) => getPosterScore(b) - getPosterScore(a));
  const mainPoster = sorted[0];

  const header = `🔥 <b>NEW ASSET LIVE: ${escapeHtml(kw)}</b>\n📦 <b>New Links:</b> ${sorted.length}\n\n`;
  const lines = sorted.map((t, idx) => {
    const label = `${escapeHtml(t.type)} • ${escapeHtml(t.grp)} (${escapeHtml(t.pre)})`;
    return `${idx + 1}. <a href="${escapeHtml(t.url)}">${label}</a>\n<code>${escapeHtml(t.fname)}</code>`;
  });

  // Telegram sendPhoto caption max length is 1024 characters
  let caption = header;
  const overflowLines = [];

  for (const line of lines) {
    const candidate = caption + line + '\n';
    if (overflowLines.length === 0 && candidate.length <= 1020) {
      caption = candidate;
    } else {
      overflowLines.push(line);
    }
  }

  let sentMessageId = null;

  try {
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendPhoto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: CHAT_ID,
        photo: mainPoster.url,
        caption: caption.trim(),
        parse_mode: 'HTML'
      })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.description || 'Photo send failed');
    sentMessageId = data.result?.message_id || null;
  } catch {
    // Fallback to single text message with all links (no multiple posters)
    const fullText = (header + lines.join('\n')).slice(0, 4090);
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: CHAT_ID,
        text: fullText,
        parse_mode: 'HTML',
        disable_web_page_preview: false
      })
    });
    const data = await res.json().catch(() => ({}));
    return Boolean(res.ok && data.ok);
  }

  // Send remaining links as a reply without link preview (so no extra posters appear)
  if (overflowLines.length > 0) {
    let chunk = `🔗 <b>More Links (${escapeHtml(kw)}):</b>\n\n`;
    for (const line of overflowLines) {
      if ((chunk + line + '\n').length > 4000) {
        await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: CHAT_ID,
            text: chunk.trim(),
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            ...(sentMessageId ? { reply_to_message_id: sentMessageId } : {})
          })
        });
        chunk = '';
      }
      chunk += line + '\n';
    }
    if (chunk.trim()) {
      await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: CHAT_ID,
          text: chunk.trim(),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...(sentMessageId ? { reply_to_message_id: sentMessageId } : {})
        })
      });
    }
  }

  return true;
}

async function checkUrl(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, { method: 'HEAD', signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function buildInitialTasks() {
  const tasks = [];
  for (const kw of keywords) {
    // 1. SPLASH
    for (const suf of SUFFIXES) {
      tasks.push({ kw, url: `${SERVER}${SPLASH_PATH}1750x1070_${kw}_${suf}`, grp: 'SPLASH', type: 'SPLASH', pre: 'PRIORITY', fname: `1750x1070_${kw}_${suf}` });
      tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}${kw}SG_1400x700_${suf}`, grp: 'SPLASH', type: 'SPLASH', pre: 'SG', fname: `${kw}SG_1400x700_${suf}` });
    }
    for (const sReg of SPLASH_REGIONS) {
      for (const suf of SUFFIXES) {
        tasks.push({ kw, url: `${SERVER}${SPLASH_PATH}1750x1070_${kw}_${sReg}_${suf}`, grp: sReg, type: 'SPLASH', pre: sReg, fname: `1750x1070_${kw}_${sReg}_${suf}` });
        tasks.push({ kw, url: `${SERVER}${SPLASH_PATH}1750x1070_${kw}${sReg}_${suf}`, grp: sReg, type: 'SPLASH', pre: sReg, fname: `1750x1070_${kw}${sReg}_${suf}` });
      }
    }

    // 2. TOPUP & TT STATIC
    for (const suf of SUFFIXES) {
      tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}${kw}TopUp_${suf}`, grp: 'TOPUP', type: 'TOP UP', pre: 'PRIORITY', fname: `${kw}TopUp_${suf}` });
      tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}${kw}_${suf}`, grp: 'TOPUP', type: 'TOP UP', pre: 'PRIORITY', fname: `${kw}_${suf}` });
      tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}${kw}TopupSG_${suf}`, grp: 'SG', type: 'TOP UP', pre: 'SG', fname: `${kw}TopupSG_${suf}` });
      tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}${kw}TopupSG_LobbyIcon_${suf}`, grp: 'SG', type: 'TOP UP ICON', pre: 'SG', fname: `${kw}TopupSG_LobbyIcon_${suf}` });
      tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}${kw}TopupSG_SmallBanner_${suf}`, grp: 'SG', type: 'TOP UP BANNER', pre: 'SG', fname: `${kw}TopupSG_SmallBanner_${suf}` });
      tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}1500x750_${kw}_${suf}`, grp: 'IND', type: 'TT BANNER', pre: 'STATIC', fname: `1500x750_${kw}_${suf}` });
      tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}540x108_${kw}_${suf}`, grp: 'IND', type: 'TT BAR', pre: 'STATIC', fname: `540x108_${kw}_${suf}` });
      tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}512x182_${kw}_${suf}`, grp: 'IND', type: 'TT ICON', pre: 'STATIC', fname: `512x182_${kw}_${suf}` });
      tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}${kw}_256x107_${suf}`, grp: 'STORE', type: 'STORE BANNER', pre: 'STORE', fname: `${kw}_256x107_${suf}` });
      tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}${kw}SG_256x107_${suf}`, grp: 'STORE', type: 'STORE BANNER', pre: 'SG', fname: `${kw}SG_256x107_${suf}` });

      for (const dc of DATE_CODES) {
        tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}252x256_${kw}TopUp_${dc}_${suf}`, grp: 'TOPUP', type: 'TOP UP', pre: dc, fname: `252x256_${kw}TopUp_${dc}_${suf}` });
        tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}252x256_${kw}_${dc}_${suf}`, grp: 'TOPUP', type: 'TOP UP', pre: dc, fname: `252x256_${kw}_${dc}_${suf}` });
      }
    }

    // 3. STORE DATES & PHASE-1 TAB SCOUT
    for (const dc of DATE_CODES) {
      for (const reg of REGIONS) {
        for (const suf of SUFFIXES) {
          tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}252x256_${kw}_${dc}_${reg}_${suf}`, grp: 'STORE', type: 'STORE 252x256', pre: dc, fname: `252x256_${kw}_${dc}_${reg}_${suf}` });
          tasks.push({ kw, url: `${SERVER}${CONFIG_PATH}1500x750_${kw}_${dc}_${reg}_${suf}`, grp: 'STORE', type: 'STORE 1500x750', pre: dc, fname: `1500x750_${kw}_${dc}_${reg}_${suf}` });
        }
      }
      for (const ec of EVENT_CODES) {
        for (const reg of REGIONS) {
          for (const suf of SUFFIXES) {
            const fname = `${dc}_${ec}_${kw}_Tab_${reg}_${suf}`;
            tasks.push({
              kw,
              url: `${SERVER}${CONFIG_PATH}${fname}`,
              grp: reg,
              type: ec.startsWith('OT') ? 'ROYALE TAB' : 'EVENT TAB',
              pre: `${dc}_${ec}`,
              fname,
              matchedDate: dc,
              matchedKeyword: kw
            });
          }
        }
      }
    }
  }
  return tasks;
}

function buildUnlockedTasks(dc, kw) {
  const unlocked = [];
  for (const ec of EVENT_CODES) {
    for (const r of REGIONS) {
      for (const s of SUFFIXES) {
        const add = (label, type) => {
          const fname = `${dc}_${ec}_${kw}_${label}_${r}_${s}`;
          unlocked.push({ kw, url: `${SERVER}${CONFIG_PATH}${fname}`, grp: r, type, pre: `${dc}_${ec}`, fname });
        };
        add('Poster', ec.startsWith('OT') ? 'ROYALE POSTER' : 'EVENT POSTER');
        if (ec.startsWith('OT') || ec.startsWith('TW') || ec.startsWith('WV') || ec.startsWith('FW')) add('LobbyBG', 'LOBBY BG');
        if (ec.startsWith('TW')) { add('WheelBG', 'WHEEL BG'); add('Title', 'TITLE'); }
        if (ec.startsWith('WV')) { add('Title', 'STEPUP TITLE'); add('DoubleWheelBG', 'DOUBLE WHEEL BG'); }
        if (ec.startsWith('TT')) { add('LobbyBubble', 'TT BUBBLE'); add('Title', 'TT TITLE'); }
      }
    }
  }
  return unlocked;
}

async function runScanner() {
  const rawQueue = buildInitialTasks();
  const queue = [];
  const seen = new Set();
  const unlockedDates = new Set();

  // Pre-filter already found URLs and duplicates before scanning
  for (const t of rawQueue) {
    const cleanUrl = normalizeUrl(t.url);
    if (!foundSet.has(cleanUrl) && !seen.has(cleanUrl)) {
      seen.add(cleanUrl);
      queue.push({ ...t, url: cleanUrl });
    }
    // Even if a Tab URL was already found in a previous run, unlock its extra assets so newly active posters/BGs get detected
    if (foundSet.has(cleanUrl) && t.matchedDate && t.matchedKeyword) {
      const lockKey = `${t.matchedDate}_${t.matchedKeyword}`;
      if (!unlockedDates.has(lockKey)) {
        unlockedDates.add(lockKey);
        for (const extra of buildUnlockedTasks(t.matchedDate, t.matchedKeyword)) {
          const extraUrl = normalizeUrl(extra.url);
          if (!foundSet.has(extraUrl) && !seen.has(extraUrl)) {
            seen.add(extraUrl);
            queue.push({ ...extra, url: extraUrl });
          }
        }
      }
    }
  }

  console.log(`Scanning ${keywords.length} keywords (${queue.length} new URLs to check, ${foundSet.size} already saved)...`);

  async function worker() {
    while (queue.length > 0) {
      const task = queue.shift();
      if (!task || foundSet.has(task.url) || newlyFoundUrls.has(task.url)) continue;

      const exists = await checkUrl(task.url);
      if (exists && !foundSet.has(task.url) && !newlyFoundUrls.has(task.url)) {
        newlyFoundUrls.add(task.url);
        newFindsCount++;
        console.log(`NEW FOUND: ${task.fname}`);

        if (!newlyFoundByKeyword.has(task.kw)) {
          newlyFoundByKeyword.set(task.kw, []);
        }
        newlyFoundByKeyword.get(task.kw).push(task);

        if (task.matchedDate && task.matchedKeyword) {
          const lockKey = `${task.matchedDate}_${task.matchedKeyword}`;
          if (!unlockedDates.has(lockKey)) {
            unlockedDates.add(lockKey);
            for (const extra of buildUnlockedTasks(task.matchedDate, task.matchedKeyword)) {
              const extraUrl = normalizeUrl(extra.url);
              if (!seen.has(extraUrl) && !foundSet.has(extraUrl) && !newlyFoundUrls.has(extraUrl)) {
                seen.add(extraUrl);
                queue.unshift({ ...extra, url: extraUrl });
              }
            }
          }
        }
      }
    }
  }

  await Promise.all(Array.from({ length: MAX_CONCURRENT }, worker));

  if (newFindsCount > 0) {
    // Send 1 grouped Telegram message per asset, then immediately persist those URLs so they never repeat
    for (const [kw, tasks] of newlyFoundByKeyword.entries()) {
      await sendGroupedTelegramAlert(kw, tasks);
      for (const t of tasks) {
        foundSet.add(t.url);
      }
      saveFoundSet(foundSet);
    }

    console.log(`Saved ${newFindsCount} new unique links across ${newlyFoundByKeyword.size} keyword(s) to found.json`);
  } else {
    console.log('Scan complete. No new links active.');
  }
}

runScanner();
