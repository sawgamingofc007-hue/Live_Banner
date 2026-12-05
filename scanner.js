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

// Fast scanning settings
const MAX_CONCURRENT = 150;
const REQUEST_TIMEOUT_MS = 2500;
const FOUND_FILE = './found.json';
const COMPLETED_KEYWORDS_FILE = './completed_keywords.json';

function normalizeStr(val) {
  return String(val || '').trim();
}

function loadJsonSet(filePath) {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (Array.isArray(raw)) {
      return new Set(raw.map(normalizeStr).filter(Boolean));
    }
  } catch {
    // Start fresh if file is missing/invalid
  }
  return new Set();
}

function saveJsonSet(filePath, set) {
  fs.writeFileSync(filePath, JSON.stringify(Array.from(set), null, 2) + '\n');
}

const allKeywords = JSON.parse(fs.readFileSync('./keywords.json', 'utf8'));
const foundSet = loadJsonSet(FOUND_FILE);
const completedKeywordsSet = loadJsonSet(COMPLETED_KEYWORDS_FILE);

// Filter out keywords whose banner was already found in a previous run
const activeKeywords = allKeywords
  .map(normalizeStr)
  .filter(kw => kw && !completedKeywordsSet.has(kw));

const newlyFoundUrls = new Set();
const newlyCompletedKeywords = new Set();
let newFindsCount = 0;

// Live Telegram state per keyword so 1st link sends immediately and more links edit the SAME message
const liveMessages = new Map();
const kwUpdateLocks = new Map();

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function tgApi(method, payload) {
  if (!BOT_TOKEN || !CHAT_ID) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) return data.result;
      if (data.error_code === 429 && data.parameters?.retry_after) {
        await new Promise(r => setTimeout(r, (data.parameters.retry_after + 1) * 1000));
        continue;
      }
      if (String(data.description || '').includes('message is not modified')) {
        return true;
      }
      return null;
    } catch {
      await new Promise(r => setTimeout(r, 800));
    }
  }
  return null;
}

function buildCaptionAndOverflow(kw, tasks) {
  const header = `🔥 <b>NEW ASSET LIVE: ${escapeHtml(kw)}</b>\n📦 <b>Links Found:</b> ${tasks.length}\n\n`;
  const lines = tasks.map((t, idx) => {
    const label = `${escapeHtml(t.type)} • ${escapeHtml(t.grp)} (${escapeHtml(t.pre)})`;
    return `${idx + 1}. <a href="${escapeHtml(t.url)}">${label}</a>\n<code>${escapeHtml(t.fname)}</code>`;
  });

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

  return { caption: caption.trim(), overflowLines };
}

function queueLiveTelegramUpdate(task) {
  const kw = task.kw;
  const prevLock = kwUpdateLocks.get(kw) || Promise.resolve();

  const nextLock = prevLock.then(async () => {
    if (!liveMessages.has(kw)) {
      liveMessages.set(kw, {
        tasks: [],
        mainMessageId: null,
        isPhoto: true,
        overflowMessageId: null
      });
    }

    const state = liveMessages.get(kw);
    if (state.tasks.some(t => t.url === task.url)) return;
    state.tasks.push(task);

    const { caption, overflowLines } = buildCaptionAndOverflow(kw, state.tasks);

    // 1st link for this keyword -> send immediately with poster
    if (!state.mainMessageId) {
      const photoRes = await tgApi('sendPhoto', {
        chat_id: CHAT_ID,
        photo: task.url,
        caption,
        parse_mode: 'HTML'
      });

      if (photoRes && photoRes.message_id) {
        state.mainMessageId = photoRes.message_id;
        state.isPhoto = true;
      } else {
        const textRes = await tgApi('sendMessage', {
          chat_id: CHAT_ID,
          text: caption,
          parse_mode: 'HTML',
          disable_web_page_preview: false
        });
        if (textRes && textRes.message_id) {
          state.mainMessageId = textRes.message_id;
          state.isPhoto = false;
        }
      }
      return;
    }

    // 2nd+ link for the SAME keyword -> edit the SAME message (no multiple posters)
    if (state.isPhoto) {
      await tgApi('editMessageCaption', {
        chat_id: CHAT_ID,
        message_id: state.mainMessageId,
        caption,
        parse_mode: 'HTML'
      });
    } else {
      await tgApi('editMessageText', {
        chat_id: CHAT_ID,
        message_id: state.mainMessageId,
        text: caption,
        parse_mode: 'HTML',
        disable_web_page_preview: false
      });
    }

    // If links exceed 1024-char photo caption, send/edit 1 reply message without extra poster previews
    if (overflowLines.length > 0) {
      const overflowText = (`🔗 <b>More Links (${escapeHtml(kw)}):</b>\n\n` + overflowLines.join('\n')).slice(0, 4090);
      if (!state.overflowMessageId) {
        const res = await tgApi('sendMessage', {
          chat_id: CHAT_ID,
          text: overflowText,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_to_message_id: state.mainMessageId
        });
        if (res && res.message_id) {
          state.overflowMessageId = res.message_id;
        }
      } else {
        await tgApi('editMessageText', {
          chat_id: CHAT_ID,
          message_id: state.overflowMessageId,
          text: overflowText,
          parse_mode: 'HTML',
          disable_web_page_preview: true
        });
      }
    }
  });

  kwUpdateLocks.set(kw, nextLock.catch(() => {}));
  return nextLock;
}

async function checkUrl(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: 'HEAD', signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function buildInitialTasks(keywordsList) {
  const tasks = [];
  for (const kw of keywordsList) {
    // 1. SPLASH (highest priority first so best poster appears immediately)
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
  if (activeKeywords.length === 0) {
    console.log(`All ${allKeywords.length} keywords are already completed (banner found). Nothing to scan.`);
    return;
  }

  const rawQueue = buildInitialTasks(activeKeywords);
  const queue = [];
  const seen = new Set();
  const unlockedDates = new Set();

  for (const t of rawQueue) {
    const cleanUrl = normalizeStr(t.url);
    if (!foundSet.has(cleanUrl) && !seen.has(cleanUrl)) {
      seen.add(cleanUrl);
      queue.push({ ...t, url: cleanUrl });
    }
  }

  console.log(`Scanning ${activeKeywords.length} active keywords (${completedKeywordsSet.size} completed & skipped, ${queue.length} URLs)...`);

  async function worker() {
    while (queue.length > 0) {
      const task = queue.shift();
      if (!task || foundSet.has(task.url) || newlyFoundUrls.has(task.url)) continue;

      const exists = await checkUrl(task.url);
      if (exists && !foundSet.has(task.url) && !newlyFoundUrls.has(task.url)) {
        newlyFoundUrls.add(task.url);
        foundSet.add(task.url);
        newlyCompletedKeywords.add(task.kw);
        newFindsCount++;
        console.log(`LIVE FOUND: ${task.fname}`);

        // Send/update Telegram immediately without blocking the scanner
        queueLiveTelegramUpdate(task);

        if (task.matchedDate && task.matchedKeyword) {
          const lockKey = `${task.matchedDate}_${task.matchedKeyword}`;
          if (!unlockedDates.has(lockKey)) {
            unlockedDates.add(lockKey);
            for (const extra of buildUnlockedTasks(task.matchedDate, task.matchedKeyword)) {
              const extraUrl = normalizeStr(extra.url);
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
  await Promise.all(Array.from(kwUpdateLocks.values()));

  if (newFindsCount > 0) {
    for (const kw of newlyCompletedKeywords) {
      completedKeywordsSet.add(kw);
    }
    saveJsonSet(FOUND_FILE, foundSet);
    saveJsonSet(COMPLETED_KEYWORDS_FILE, completedKeywordsSet);
    console.log(`Done! Found ${newFindsCount} links. Marked ${newlyCompletedKeywords.size} keyword(s) as completed so they won't scan again.`);
  } else {
    console.log('Scan complete. No new banners found.');
  }
}

runScanner();
